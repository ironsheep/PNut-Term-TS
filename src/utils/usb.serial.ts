/* eslint-disable @typescript-eslint/no-unused-vars */

const ENABLE_CONSOLE_LOG: boolean = false; // DIAGNOSTIC: Enable for Windows ARM64 debugging

('use strict');

import { SerialPort } from 'serialport';
// ReadlineParser REMOVED - was corrupting binary data and killing performance!
import { waitMSec, waitSec } from './timerUtils';
import { Context } from './context';
import { WinSyncPort, ISerialPort } from './winSyncPort';
import { P1Exchange, P1Link, P1LoadError, P1LoadResult, P1LoadStage } from './p1Exchange';
import { P1_LOAD_BAUD } from './p1Loader';
import { EventEmitter } from 'events';

// DIAGNOSTIC: Check which native binding is actually loaded
if (ENABLE_CONSOLE_LOG) {
  try {
    const bindings = require('@serialport/bindings-cpp');
    console.log('[BINDING CHECK] Platform:', process.platform);
    console.log('[BINDING CHECK] Architecture:', process.arch);
    console.log('[BINDING CHECK] Bindings module keys:', Object.keys(bindings));

    // Try to get the actual binding instance
    const WindowsBinding = bindings.WindowsBinding;
    console.log('[BINDING CHECK] WindowsBinding:', WindowsBinding);

    // Check which .node file is actually loaded by checking require.cache
    const loadedModules = Object.keys(require.cache).filter(
      (key) => key.includes('bindings-cpp') && key.endsWith('.node')
    );
    console.log('[BINDING CHECK] Loaded .node files:', loadedModules);
  } catch (e: any) {
    console.error('[BINDING CHECK] Failed to load bindings:', e.message);
  }
}

// Download baud rate: Fixed at 2 Mbps for fast, reliable binary transfers
// Future: Will be configurable via preferences/CLI
const DEFAULT_DOWNLOAD_BAUD = 2000000;

// Device info returned during enumeration
export interface DeviceInfo {
  path: string; // Device path (e.g., "/dev/ttyUSB0", "COM3")
  serialNumber: string; // Device serial number
  vendorId: number; // USB Vendor ID (numeric)
  productId: number; // USB Product ID (numeric)
}

export class UsbSerial extends EventEmitter {
  // Console logging control
  private static logConsoleMessageStatic(...args: any[]): void {
    if (ENABLE_CONSOLE_LOG) {
      console.log(...args);
    }
  }

  private logConsoleMessage(...args: any[]): void {
    if (ENABLE_CONSOLE_LOG) {
      console.log(...args);
    }
  }

  // Communication baud rate: Used for runtime debug/terminal communication.
  // Set via setCommBaudRate() from (in precedence order) the CLI -b flag, the
  // downloaded binary's own _baud_ (see utils/p2DebugHeader.ts), preferences, or
  // this default.
  //
  // 2,000,000 is not a taste: it is what the ENTIRE P2 debug system defaults to.
  // With no DEBUG_BAUD in the source the compiler installs download_baud as the
  // image's _baud_ (p2com.asm:7141-7146, 7418-7419), and PNut's download baud
  // defaults to 2,000,000 (SerialUnit.pas:49). There is NO handshake anywhere in
  // the system — it works precisely BECAUSE every party defaults to the same
  // number. We used to default to 115200, which made us the single disagreeing
  // party and turned the zero-configuration case into garbage output.
  static desiredCommsBaudRate: number = 2000000; // Will be overridden by setCommBaudRate()

  private context: Context;
  private endOfLineStr: string = '\r\n';
  private _deviceNode: string = '';
  // The transport. On macOS/Linux this is a node-serialport SerialPort; on Windows it is a
  // WinSyncPort (synchronous kernel32 handle) presenting the same surface. Everything below
  // this line — detect, download, checksum, streaming — is transport-agnostic and identical
  // on all three platforms. See createPort() and winSyncPort.ts for why Windows differs.
  private _serialPort: ISerialPort;
  // Parser removed - was corrupting binary data! Now using manual P2 detection
  private _p2DetectionBuffer: string = '';
  // Download baud rate: Always 2 Mbps currently (future: user-configurable)
  // Accessed via getDownloadBaudRate() by MainWindow during downloads
  private _downloadBaud: number = DEFAULT_DOWNLOAD_BAUD;
  private _p2DeviceId: string = '';
  private _p2loadLimit: number = 0;
  private _latestError: string = '';
  private _dtrValue: boolean = false;
  private _rtsValue: boolean = false;
  private _downloadChecksumGood = false;
  private _downloadResponse: string = '';
  private _checksumVerified: boolean = false;
  // The P2's checksum reply ('.' or '!'), captured byte-wise off the raw RX Buffer.
  // MUST NOT be derived from _p2DetectionBuffer: that buffer is line-oriented and is
  // truncated at the last newline on every chunk, which silently destroys this byte.
  private _checksumResponseChar: string | null = null;
  // When the latch was armed (just before the '?' is written), when it latched, and what
  // arrived meanwhile. They make the verdict line honest about timing, and a timeout able
  // to say whether the P2 sent nothing at all or sent bytes that were not a reply.
  private _checksumArmedAt: number = 0;
  private _checksumLatchedAt: number = 0;
  private _checksumBytesSinceArm: number = 0;
  private _checksumFirstChunkHead: string = '';
  private checkedForP2: boolean = false;
  private _isDownloading: boolean = false; // Track download state
  private _expectingP2Response: boolean = false; // Flag to track when we're expecting P2 ID responses that should be consumed
  private _expectingChecksumResponse: boolean = false; // Flag to track when we're expecting checksum responses that should be consumed
  private _isShuttingDown: boolean = false; // Flag to stop processing data during shutdown
  // True once the port has successfully opened at least once. Separates a mid-run
  // transport failure (which nothing was listening for) from an open failure (which
  // waitForPortOpen() already reports). See handleSerialError().
  private _hasOpened: boolean = false;
  private _ignoreFrontTraffic: boolean = false; // Flag to drop incoming data (quiesce/startup control)
  private _loaderReceive: ((data: Buffer) => void) | null = null; // While set, takes every received byte
  private _closePromise: Promise<void> | null = null; // In-flight close() — makes close idempotent (see close())
  private _usingSyncPort: boolean = false; // true when the transport is the Windows WinSyncPort
  private _savedResetLine: 'DTR' | 'RTS'; // The line this device resets over; read it through resetLine

  constructor(ctx: Context, deviceNode: string) {
    super();
    this.context = ctx;
    this._deviceNode = deviceNode;
    // Known before the port opens, because the reset on connection fires as it opens.
    this._savedResetLine = ctx.runEnvironment.controlLine === 'RTS' ? 'RTS' : 'DTR';
    if (this.context.runEnvironment.loggingEnabled) {
      this.logMessage('Spin/Spin2 USB.Serial log started.');
    }
    this.logMessage(`* Connecting to ${this._deviceNode}`);

    // Decide the transport ONCE, here, and log the decision — every later behavior difference
    // keys off this one flag. See createPort()/winSyncPort.ts for the why.
    //
    // The decision is still logged either way; what differs is who is told. Announce the
    // EXCEPTION, not the norm: the sync transport IS the norm on Windows, so saying so on
    // every run puts an implementation detail in front of a user who has no decision to
    // make about it. Its absence is the reportable event, because it breaks downloading.
    this._usingSyncPort = UsbSerial.syncPortSelected();
    if (process.platform === 'win32') {
      if (this._usingSyncPort) {
        this.logChannelDiag(`* Windows: using the synchronous COM transport (single handle, survives the P2 reset)`);
      } else {
        // Capability gate, NOT a preference: the only way to land here is a broken install
        // (koffi native module missing or ABI-mismatched). Say so loudly — downloading will
        // fail on the P2 reset, and the user needs the reason, not a mystery.
        this.logSystemEvent(
          `* WARNING: Windows synchronous COM transport UNAVAILABLE (${WinSyncPort.unavailableReason()}) — ` +
            `falling back to node-serialport. The terminal and debug windows work; DOWNLOAD (-r/-f) will FAIL ` +
            `on this build because the overlapped handle cannot survive the P2 reset. Reinstall to restore it.`
        );
      }
    }

    // WORKAROUND for macOS/Windows ARM64 FTDI bug with high baud rates:
    // Initialize at a standard rate, then immediately update to the desired rate.
    // NOT needed on the sync port: it writes the DCB BaudRate field directly, so a high rate
    // applies on the first open with nothing to step around.
    const initialBaudRate =
      !this._usingSyncPort &&
      UsbSerial.desiredCommsBaudRate > 230400 &&
      (process.platform === 'darwin' || (process.platform === 'win32' && process.arch === 'arm64'))
        ? 115200 // Use standard rate first on macOS and Windows ARM64 for high speeds
        : UsbSerial.desiredCommsBaudRate;

    if (initialBaudRate !== UsbSerial.desiredCommsBaudRate) {
      this.logConsoleMessage(
        `[USB] Platform workaround (${process.platform}/${process.arch}): Opening at ${initialBaudRate}, will update to ${UsbSerial.desiredCommsBaudRate}`
      );
    }

    // TEST: Try enabling DTR on Windows ARM64 to see if that allows port to open
    // Some USB-serial drivers may require DTR enabled for CreateFile to succeed
    const portOptions: any = {
      path: this._deviceNode,
      baudRate: initialBaudRate,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      autoOpen: false,
      highWaterMark: 1024 * 1024 // 1MB buffer (up from 16KB default) to prevent USB data loss
    };

    // Start with the reset line IDLE on every platform.
    //
    // hupcl is NOT POSIX-only, despite what this once claimed. The Windows
    // binding implements it directly (@serialport/bindings-cpp serialport_win.cpp):
    //     if (hupcl) { dcb.fDtrControl = DTR_CONTROL_ENABLE; }
    //     else       { dcb.fDtrControl = DTR_CONTROL_DISABLE; // disable DTR to avoid reset }
    //
    // Windows used to be excluded here by an unresolved experiment ("try WITHOUT
    // hupcl to see if that allows the port to open"), so it opened with
    // DTR_CONTROL_ENABLE — asserting DTR, and thus P2 reset, the instant the port
    // opened. The PropPlug derives its 17us reset pulse from a DTR EDGE, so with
    // DTR already high, setDtr(true) produced no edge, the P2 was never reset, and
    // it never answered Prop_Chk: "No Propeller v2 device found" on Windows only,
    // while POSIX (which did get hupcl:false) worked. See v0.9.98 Windows testing.
    portOptions.hupcl = false; // Prevent automatic DTR/RTS assertion on port open

    this._serialPort = this.createPort(portOptions);
    this.logConsoleMessage(`[USB OPEN] SerialPort created for ${this._deviceNode}`);
    this.logConsoleMessage(`[USB OPEN] Options: ${JSON.stringify(portOptions)}`);

    // Open errors will be emitted as an error event
    this._serialPort.on('error', (err) => {
      this.logConsoleMessage(`[USB OPEN] ERROR event received: ${err.message}`);
      this.handleSerialError(err.message);
    });
    this._serialPort.on('open', () => {
      this.logConsoleMessage(`[USB OPEN] OPEN event received - port is now open`);
      // An EventEmitter callback has nowhere to reject to, and handleSerialOpen()
      // is async (it retunes the baud rate on macOS). Route a failure into our own
      // error channel — waitForPortOpen() reads _latestError — instead of letting it
      // escape as an unhandled rejection that would kill the process.
      this.handleSerialOpen().catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        this.logConsoleMessage(`[USB OPEN] handleSerialOpen() failed: ${message}`);
        this.handleSerialError(message);
      });
    });

    // Handle ALL data through raw handler - no parser interference!
    // Parser was corrupting binary data and destroying performance
    this.attachDataHandler();

    // now open the port
    this.logConsoleMessage(`[USB OPEN] Calling serialPort.open() for ${this._deviceNode}`);
    this._serialPort.open((err) => {
      if (err) {
        this.logConsoleMessage(`[USB OPEN] open() callback received ERROR: ${err.message}`);
        // ALWAYS-LIVE: a port that never opens is the difference between "the app is working"
        // and "the app is sitting there mute". This used to be swallowed into _latestError
        // behind gated logging, which is exactly how a v0.11.0 Windows run produced a log with
        // no explanation in it. The run narrative must carry it. [LOGGING-STANDARDS]
        this.logSystemEvent(`* PORT OPEN FAILED on ${this._deviceNode}: ${err.message}`);
        this.handleSerialError(err.message);
        // Windows: if the SYNC transport could not open, do not leave the user with a dead
        // app and no recourse. node-serialport cannot survive the P2 reset (so downloading
        // will still fail) but it CAN carry the terminal and debug stream from an
        // already-running P2 — which is worth having while the real cause is sorted out.
        if (this._usingSyncPort) {
          this.fallBackToNodeSerialport(portOptions);
        }
      } else {
        this.logConsoleMessage(`[USB OPEN] open() callback received SUCCESS`);
      }
    });
  }

  // Dispose method
  /*
  private dispose(): void {
    if (this._serialPort) {
      // Remove all listeners to prevent memory leaks
      this._serialPort.removeAllListeners();

      // Set the port to null
      this._serialPort = null;
    }
  }
  */

  // ----------------------------------------------------------------------------
  //   CLASS Methods (static)
  // ----------------------------------------------------------------------------
  //
  static setCommBaudRate(baudRate: number): void {
    UsbSerial.desiredCommsBaudRate = baudRate;
  }

  /**
   * Change baud rate of active serial port
   * Uses the update() method which is the proper way to change baud rate on an open port.
   * If that fails it closes and reopens the port, which can reset the chip: pass
   * `mayReopen` false to have it reject instead.
   */
  public async changeBaudRate(newBaudRate: number, mayReopen: boolean = true): Promise<void> {
    if (this._serialPort && this._serialPort.isOpen) {
      const oldBaudRate = this._serialPort.baudRate;
      this.logMessage(`* Changing baud rate from ${oldBaudRate} to ${newBaudRate}`);
      this.logConsoleMessage(
        `[USB BAUD] Attempting to change baud rate from ${oldBaudRate} to ${newBaudRate} using update()`
      );

      try {
        // Use the update() method - this is the proper way to change baud rate
        // Note: Only baudRate can be changed on an open port
        await new Promise<void>((resolve, reject) => {
          this._serialPort.update({ baudRate: newBaudRate }, (err) => {
            if (err) {
              this.logConsoleMessage(`[USB BAUD] update() failed: ${err.message}`);
              reject(err);
            } else {
              resolve();
            }
          });
        });

        // Verify the baud rate actually changed
        const actualBaud = this._serialPort.baudRate;
        if (actualBaud !== newBaudRate) {
          this.logConsoleMessage(`[USB BAUD] WARNING: Baud rate is ${actualBaud}, expected ${newBaudRate}`);
        } else {
          this.logConsoleMessage(`[USB BAUD] Successfully updated to ${newBaudRate} using update()`);
        }

        // WORKAROUND for SerialPort v8.x.x bug: RTS gets cleared on update()
        // Restore RTS if it was previously set
        if (this._rtsValue) {
          this.logConsoleMessage(`[USB BAUD] Restoring RTS after update() bug workaround`);
          await this.setRts(true);
        }

        // Update the static desired baud rate
        UsbSerial.desiredCommsBaudRate = newBaudRate;

        this.logMessage(`* Baud rate changed successfully to ${newBaudRate}`);
        this.logConsoleMessage(`[USB BAUD] Baud rate change complete`);
        return;
      } catch (updateError: any) {
        if (!mayReopen) throw updateError;
        this.logConsoleMessage(
          `[USB BAUD] update() method failed, falling back to close/reopen: ${updateError.message}`
        );
      }

      // FALLBACK: If update() fails, try the close/reopen method
      // This shouldn't normally be needed, but kept as a backup
      this.logConsoleMessage(`[USB BAUD] Falling back to close/reopen method`);
      const portPath = this._serialPort.path;

      // Remove listeners from old port before closing
      this._serialPort.removeAllListeners();

      // Close current port
      await new Promise<void>((resolve, reject) => {
        this._serialPort.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });

      // Reopen with new baud rate - MUST include all original settings!
      const reopenOptions: any = {
        path: portPath,
        baudRate: newBaudRate,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        autoOpen: false,
        highWaterMark: 1024 * 1024 // CRITICAL: 1MB buffer to prevent USB data loss
      };

      // Same as the initial open: hupcl:false on EVERY platform so reopening for a
      // baud change does not assert DTR (= P2 reset) on Windows. See the detailed
      // note at the initial-open site.
      reopenOptions.hupcl = false; // Prevent automatic DTR/RTS assertion on port open

      this._serialPort = this.createPort(reopenOptions);

      // Re-attach all event listeners
      this._serialPort.on('error', (err) => this.handleSerialError(err.message));
      this._serialPort.on('open', () => {
        // Don't call handleSerialOpen() here as it would trigger reset
        this.logMessage(`* Port reopened at ${newBaudRate} baud`);
      });

      // CRITICAL: Re-attach data handler - this is what receives all serial data!
      this.attachDataHandler();

      // Open the port with new settings
      await new Promise<void>((resolve, reject) => {
        this._serialPort.open((err) => {
          if (err) reject(err);
          else resolve();
        });
      });

      // CRITICAL: Only flush if switching TO download speed (clearing old debug data)
      // When switching BACK to debug speed after download, we want to catch the first bytes immediately
      if (newBaudRate === 2000000) {
        // Switching TO download speed - flush old debug data
        try {
          await new Promise<void>((resolve, reject) => {
            this._serialPort.flush((err) => {
              if (err) reject(err);
              else resolve();
            });
          });
          this.logMessage(`* Buffers flushed before download`);
        } catch (flushErr: any) {
          this.logMessage(`* Flush warning: ${flushErr.message}`);
        }
      }
      // NO delay when switching back to debug baud - we need to catch the first bytes from the P2!

      // Update the static desired baud rate
      UsbSerial.desiredCommsBaudRate = newBaudRate;

      this.logMessage(`* Baud rate changed successfully to ${newBaudRate}`);
      this.logConsoleMessage(`[USB BAUD] Baud rate changed successfully to ${newBaudRate}`);
    } else {
      throw new Error('Cannot change baud rate: serial port not open');
    }
  }

  public getCurrentBaudRate(): number {
    if (this._serialPort && this._serialPort.isOpen) {
      return this._serialPort.baudRate;
    }
    return 0;
  }

  /**
   * Get the download baud rate used for binary transfers
   * Currently hardcoded at 2 Mbps, future: user-configurable
   */
  public getDownloadBaudRate(): number {
    return this._downloadBaud;
  }

  /**
   * Set the download baud rate (for future configuration support)
   * @param baudRate - Baud rate for downloads (typically 2000000)
   */
  public setDownloadBaudRate(baudRate: number): void {
    this._downloadBaud = baudRate;
    this.logConsoleMessage(`[DOWNLOAD BAUD] Set to ${baudRate}`);
  }

  /** Change the line this device resets over. --rts, when given, still wins. */
  public setResetLine(line: 'DTR' | 'RTS'): void {
    this._savedResetLine = line;
  }

  /** The line every reset uses. A device answers to one line only, never both. */
  private get resetLine(): 'DTR' | 'RTS' {
    return this.context.runEnvironment.rtsOverride ? 'RTS' : this._savedResetLine;
  }

  /**
   * Flush the receive buffer to clear any corrupted/stale data
   * Useful after baud rate changes to prevent garbage bytes
   *
   * Note: The flush() method is unreliable on macOS/FTDI for clearing receive buffers.
   * Consider using waitForCleanDataStream() instead for more reliable operation.
   */
  public async flushReceiveBuffer(): Promise<void> {
    if (!this._serialPort || !this._serialPort.isOpen) {
      throw new Error('Serial port is not open');
    }

    // Also clear our internal P2 detection buffer
    this._p2DetectionBuffer = '';

    return new Promise<void>((resolve, reject) => {
      // Flush discards data in both receive and transmit buffers
      // We only care about receive, but this is the only method available
      this._serialPort.flush((err) => {
        if (err) {
          this.logMessage(`FlushRx: ERROR: ${err.message}`);
          reject(err);
        } else {
          this.logMessage(`FlushRx: Receive buffer cleared`);
          resolve();
        }
      });
    });
  }

  /**
   * Clear garbage bytes from the receive stream using a simple time-based approach
   * This is more reliable than flush() which doesn't work properly on macOS/FTDI.
   *
   * Strategy: Discard ALL data for a fixed time period after baud rate switch.
   * Everything within this time window is considered garbage.
   *
   * @param discardMs Time to discard ALL incoming data (default 25ms)
   * @returns Number of garbage bytes discarded
   */
  public async clearGarbageBytes(discardMs: number = 25): Promise<number> {
    if (!this._serialPort || !this._serialPort.isOpen) {
      throw new Error('Serial port is not open');
    }

    let garbageBytes = 0;
    // Kept so the drop can be SHOWN, not just counted: the window cannot tell scrambled
    // switch bytes from the program's first real output, and only the content can.
    const kept: Buffer[] = [];
    let keptBytes = 0;
    const startedAt = Date.now();

    this.logMessage(`[GARBAGE_CLEAR] Discarding ALL data for ${discardMs}ms`);

    // Temporarily store the original data handler
    const port = this._serialPort;
    const originalHandlers = port.listeners('data');

    // Simple handler: discard everything within the time window
    const garbageHandler = (data: Buffer) => {
      garbageBytes += data.length;
      if (keptBytes < UsbSerial.GARBAGE_DUMP_MAX_BYTES) {
        const slice = Buffer.from(data.subarray(0, UsbSerial.GARBAGE_DUMP_MAX_BYTES - keptBytes));
        kept.push(slice);
        keptBytes += slice.length;
      }
      this.logMessage(
        `[GARBAGE_CLEAR] Discarded ${data.length} bytes: ${Array.from(data.slice(0, Math.min(data.length, 20)))
          .map((b) => `$${b.toString(16).padStart(2, '0').toUpperCase()}`)
          .join(' ')}`
      );
    };

    // Replace data handlers temporarily
    port.removeAllListeners('data');
    port.on('data', garbageHandler);

    try {
      // Wait for the discard period - everything within this window is garbage
      await new Promise((resolve) => setTimeout(resolve, discardMs));

      this.logMessage(`[GARBAGE_CLEAR] Time window complete. Discarded ${garbageBytes} total bytes`);
    } finally {
      // Restore the original handlers, unless the port was reopened during the window: a new
      // port gets its reader from whoever opened it, and a second one delivers bytes twice.
      if (this._serialPort === port) {
        port.removeAllListeners('data');
        for (const handler of originalHandlers) {
          port.on('data', handler as any);
        }
      }
    }

    // ALWAYS-LIVE: dropped bytes are lost data, and the only way to judge them is to see them.
    // (The window is a timer: a slow host overruns it, which is why the actual length is shown.)
    if (garbageBytes > 0) {
      for (const line of UsbSerial.describeDiscardedBytes(Buffer.concat(kept), garbageBytes, Date.now() - startedAt)) {
        this.logSystemEvent(line);
      }
    }

    return garbageBytes;
  }

  /** How much of a post-baud-switch discard is reproduced in the log. */
  private static readonly GARBAGE_DUMP_MAX_BYTES = 256;

  /**
   * Log lines for bytes discarded after a baud switch: the count, the real window length, then
   * the bytes as hex and as text (non-printables as '.'), 32 per line, up to GARBAGE_DUMP_MAX_BYTES.
   */
  static describeDiscardedBytes(bytes: Buffer, total: number, windowMs: number): string[] {
    const lines = [
      `[BAUD SWITCH] Discarded ${total} byte(s) received in the ${windowMs}ms after the baud switch — ` +
        `scrambled switch bytes, or the program's first output:` +
        (total > bytes.length ? ` (first ${bytes.length} shown)` : '')
    ];
    for (let offset = 0; offset < bytes.length; offset += 32) {
      const row = bytes.subarray(offset, offset + 32);
      const hex = Array.from(row)
        .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
        .join(' ');
      const text = Array.from(row)
        .map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.'))
        .join('');
      lines.push(`[BAUD SWITCH]   ${offset.toString(16).toUpperCase().padStart(4, '0')}: ${hex.padEnd(95)}  |${text}|`);
    }
    return lines;
  }

  static async serialDeviceList(ctx?: Context): Promise<string[]> {
    const devicesFound: string[] = [];
    try {
      const ports = await SerialPort.list();

      // Always log to context if provided
      if (ctx) {
        ctx.logger.debugMsg(`* SerialPort.list() returned ${ports.length} total serial port(s)`);
      }
      UsbSerial.logConsoleMessageStatic(`[USB] Found ${ports.length} total serial ports`);

      ports.forEach((port) => {
        const tmpSerialNumber: string | undefined = port.serialNumber;
        const serialNumber: string = tmpSerialNumber !== undefined ? tmpSerialNumber : '{unknownSN}';
        const deviceNode: string = port.path;

        // Log all ports for debugging
        UsbSerial.logConsoleMessageStatic(
          `[USB] Port: ${deviceNode}, VID:${port.vendorId}, PID:${port.productId}, SN:${serialNumber}`
        );

        if (ctx) {
          ctx.logger.debugMsg(
            `*   Port: ${deviceNode}, VID:${port.vendorId || 'none'}, PID:${
              port.productId || 'none'
            }, SN:${serialNumber}`
          );
        }

        // Check if match-vendor-only mode is enabled
        const vendorOnlyMode = ctx?.runEnvironment.matchVendorOnly ?? false;

        // Apply filtering based on mode
        // VID 0x0403 = FTDI (USB-to-serial chip manufacturer)
        // PID 0x6015 = Parallax Prop Plug (specific FTDI-based product)
        const isMatch = vendorOnlyMode
          ? port.vendorId == '0403' // Match any FTDI device
          : port.vendorId == '0403' && port.productId == '6015'; // Match exact Parallax Prop Plug

        if (isMatch) {
          devicesFound.push(`${deviceNode},${serialNumber}`);
          if (ctx) {
            const matchDesc = vendorOnlyMode
              ? `FTDI device (VID:${port.vendorId}, PID:${port.productId})`
              : 'Parallax Prop Plug';
            ctx.logger.verboseMsg(`*   ✓ ${matchDesc} found: ${deviceNode} (SN: ${serialNumber})`);
          }
        }
      });

      if (devicesFound.length === 0 && ports.length > 0) {
        if (ctx) {
          const vendorOnlyMode = ctx.runEnvironment.matchVendorOnly ?? false;
          if (vendorOnlyMode) {
            ctx.logger.debugMsg(`* No FTDI devices (VID:0403) found among ${ports.length} serial port(s)`);
            ctx.logger.verboseMsg(`* Hint: Match-vendor-only mode - looking for any VID:0403 device`);
          } else {
            ctx.logger.debugMsg(
              `* No Parallax PropPlug devices (0403:6015) found among ${ports.length} serial port(s)`
            );
            ctx.logger.verboseMsg(`* Hint: Looking specifically for VID:0403 PID:6015 (Parallax PropPlug)`);
          }
        }
      }
    } catch (error: any) {
      const errorMsg = error?.message || String(error);
      if (ctx) {
        ctx.logger.errorMsg(`* Failed to list USB devices: ${errorMsg}`);
        if (errorMsg.includes('permission') || errorMsg.includes('access') || errorMsg.includes('EACCES')) {
          ctx.logger.errorMsg(`* Try running with sudo or check USB device permissions`);
        } else if (errorMsg.includes('ENOENT')) {
          ctx.logger.errorMsg(`* System tools for USB enumeration may be missing`);
        }
      }
      // Re-throw to let caller handle
      throw error;
    }
    return devicesFound;
  }

  /**
   * Get detailed device information for all matching USB devices
   * Returns full DeviceInfo including VID, PID for PropPlug tracking
   */
  static async getDeviceInfoList(ctx?: Context): Promise<DeviceInfo[]> {
    const devicesFound: DeviceInfo[] = [];
    try {
      const ports = await SerialPort.list();

      ports.forEach((port) => {
        const tmpSerialNumber: string | undefined = port.serialNumber;
        const serialNumber: string = tmpSerialNumber !== undefined ? tmpSerialNumber : '{unknownSN}';
        const deviceNode: string = port.path;

        // Check if match-vendor-only mode is enabled
        const vendorOnlyMode = ctx?.runEnvironment.matchVendorOnly ?? false;

        // Apply filtering based on mode
        const isMatch = vendorOnlyMode ? port.vendorId == '0403' : port.vendorId == '0403' && port.productId == '6015';

        if (isMatch) {
          devicesFound.push({
            path: deviceNode,
            serialNumber: serialNumber,
            vendorId: parseInt(port.vendorId || '0', 16),
            productId: parseInt(port.productId || '0', 16)
          });
        }
      });
    } catch (error: any) {
      if (ctx) {
        ctx.logger.errorMsg(`* Failed to get device info: ${error?.message || error}`);
      }
      throw error;
    }
    return devicesFound;
  }

  // ----------------------------------------------------------------------------
  //   PUBLIC Instance Methods
  // ----------------------------------------------------------------------------
  //
  get deviceError(): string | undefined {
    let desiredText: string | undefined = undefined;
    if (this._latestError.length > 0) {
      desiredText = this._latestError;
    }
    return desiredText;
  }

  get deviceInfo(): string {
    return this._p2DeviceId;
  }

  get foundP2(): boolean {
    return this._p2DeviceId === '' ? false : true;
  }

  get usbConnected(): boolean {
    return this._serialPort.isOpen;
  }

  public getChecksumStatus(): { verified: boolean; valid: boolean; response: string } {
    return {
      verified: this._checksumVerified,
      valid: this._downloadChecksumGood,
      response: this._downloadResponse
    };
  }

  public getIdStringOrError(): [string, string] {
    return [this._p2DeviceId, this._latestError];
  }

  public isDownloading(): boolean {
    return this._isDownloading;
  }

  /**
   * Set shutdown flag to stop processing incoming data
   * Called during app shutdown to prevent race conditions
   */
  public setShuttingDown(shuttingDown: boolean): void {
    this._isShuttingDown = shuttingDown;
  }

  /**
   * Control whether incoming USB traffic is processed or dropped
   * Used for startup control and manual quiesce/reset operations
   */
  public setIgnoreFrontTraffic(ignore: boolean): void {
    this._ignoreFrontTraffic = ignore;
    this.logMessage(`[USB] Traffic control: ${ignore ? 'BLOCKING' : 'FLOWING'}`);
  }

  public async close(): Promise<void> {
    // IDEMPOTENT close: the teardown sequence below (control-line preserve,
    // drain, flush, removeAllListeners, native close + libuv poller close) must
    // run exactly ONCE. During automated --exit-on-end-session shutdown, two
    // paths race to close the same port: gracefulShutdown() and the
    // window-all-closed handler. Two concurrent native closes drive the
    // @serialport/bindings-cpp Poller into onData on a half-torn-down env, whose
    // C++ exception escapes the uv_poll callback and aborts the whole process
    // (SIGABRT). Collapse all concurrent/repeat callers onto a single in-flight
    // promise so the native port + poller are torn down once, cleanly.
    if (this._closePromise) {
      this.logMessage(`* USBSer close() already in progress — awaiting existing teardown`);
      return this._closePromise;
    }
    this._closePromise = this._doClose();
    return this._closePromise;
  }

  private async _doClose(): Promise<void> {
    // (alternate suggested by perplexity search)
    // release the usb port
    // ALWAYS-LIVE (diagnostic v0.10.4): a port close during a session is exactly what
    // "GetOverlappedResult: Invalid handle" on a write implies (the handle went away mid-
    // write). If ANY close fires during the download handshake, this line names it and
    // timestamps it — distinguishing a close-race from an intrinsic overlapped-write failure.
    // Handle lifecycle, not run narrative: a class name and an isOpen flag tell the user
    // nothing about what their run did. The narrative end-of-session marker is written
    // by the logger ("=== Session ended … ==="), not here.
    this.logChannelDiag(`* USBSer closing... (isOpen=${this._serialPort ? this._serialPort.isOpen : 'no-port'})`);
    if (this._serialPort && this._serialPort.isOpen) {
      await waitMSec(10); // 500 allowed prop to restart? use 10 mSec instead

      // CRITICAL: Preserve DTR/RTS state before close to prevent P2 reset
      // Even with hupcl:false, some platforms may toggle control lines on close
      // Explicitly ensure DTR/RTS stay de-asserted (HIGH) to keep P2 running
      try {
        await this.setDtr(false); // false = HIGH = de-asserted (no reset)
        await this.setRts(false); // false = HIGH = de-asserted (no reset)
        this.logMessage(`  -- close() DTR/RTS preserved in de-asserted state`);
      } catch (controlLineErr: any) {
        this.logMessage(`  -- close() Control line warning (non-fatal): ${controlLineErr.message}`);
      }

      // CRITICAL: Drain outgoing data and flush incoming buffers before closing
      // This prevents stale data from being picked up on next app start
      try {
        // First: Drain TX buffer (ensure outgoing data is sent)
        await this.drain();
        this.logMessage(`  -- close() TX buffer drained`);
      } catch (drainErr: any) {
        this.logMessage(`  -- close() Drain warning (non-fatal): ${drainErr.message}`);
      }

      try {
        // Then: Flush RX/TX buffers (discard any stale incoming data)
        await new Promise<void>((resolve, reject) => {
          this._serialPort.flush((err) => {
            if (err) reject(err);
            else resolve();
          });
        });
        this.logMessage(`  -- close() RX/TX buffers flushed`);
      } catch (flushErr: any) {
        this.logMessage(`  -- close() Flush warning (non-fatal): ${flushErr.message}`);
      }
    }
    // Remove all listeners to prevent memory leaks and allow port to be reused.
    // GUARDED, like every other _serialPort use above it: this line was the one
    // exception, so a port that had already been torn down threw a TypeError from
    // inside an async method — i.e. a REJECTED close(), which a caller that did not
    // await it could never see. That was one of the two ways v1.0.3's headless exit
    // code got silently rewritten to 1.
    if (this._serialPort) {
      this._serialPort.removeAllListeners();
    }

    return new Promise((resolve, reject) => {
      if (this._serialPort && this._serialPort.isOpen) {
        this._serialPort.close((err) => {
          if (err) {
            this.logMessage(`  -- close() Error: ${err.message}`);
            reject(err);
          } else {
            this.logMessage(`  -- close() - port close: isOpen=(${this._serialPort.isOpen})`);
            resolve();
          }
        });
      } else if (!this._serialPort.isOpen) {
        this.logMessage(`  -- close() ?? port already closed ??`);
        resolve();
      } else {
        this.logMessage(`  -- close() ?? no port to close ??`);
        resolve();
      }
      this.logMessage(`* USBSer closed`);
    });
  }

  /**
   * Reopen the port with a FRESH handle at the current comms baud — Windows recovery.
   *
   * The P2 reset invalidates our OVERLAPPED handle (HW-confirmed: isOpen=true yet the
   * overlapped write raises "GetOverlappedResult: Invalid handle"; nothing of ours closed
   * the port). A fresh open gets a valid handle. Same options + handler wiring as the
   * changeBaudRate close/reopen fallback; hupcl:false so the reopen does not itself reset.
   */
  /**
   * Attach the raw data consumer to the current serial port.
   *
   * Attaching a 'data' listener puts the stream in flowing mode, which is what makes
   * node-serialport arm a native overlapped read (@serialport/stream _read → binding.read).
   * That is exactly what we must NOT have in flight during a P2 reset pulse on Windows, so
   * the download reset deliberately reopens WITHOUT a consumer and calls this only AFTER the
   * pulse. Every open and reopen uses this one handler. Attach it once per port: a second
   * one delivers every byte twice.
   */
  private attachDataHandler(): void {
    this._serialPort.on('data', (data: Buffer) => {
      // Shutdown drops everything, so nothing races the exit.
      if (this._isShuttingDown) return;

      // A loader that has taken receive gets every byte, and nobody else sees them.
      if (this._loaderReceive) {
        this._loaderReceive(data);
        return;
      }

      // Quiesced, or awaiting a reset
      if (this._ignoreFrontTraffic) return;

      // P2 detection comes before the emit, so its state is ready for any routing decision.
      this.checkForP2Response(data);
      this.emit('data', data); // the raw bytes, unparsed
    });
  }

  /**
   * Reopen the port with a FRESH handle at the current comms baud — Windows recovery.
   *
   * The P2 reset invalidates our OVERLAPPED handle (HW-confirmed: isOpen=true yet the
   * overlapped write raises "GetOverlappedResult: Invalid handle"; nothing of ours closed
   * the port). A fresh open gets a valid handle. Same options + handler wiring as the
   * changeBaudRate close/reopen fallback; hupcl:false so the reopen does not itself reset.
   *
   * `attachDataListener` (default true) controls whether the data consumer is wired up as
   * part of the reopen. The download reset path passes FALSE: it needs an open-but-read-idle
   * handle so no native overlapped read is armed while it pulses DTR, then re-attaches the
   * consumer via attachDataHandler() once the pulse + ROM-loader settle time have passed.
   */
  private async reopenPortFresh(opts?: { attachDataListener?: boolean; baud?: number }): Promise<void> {
    const attachData = opts?.attachDataListener !== false; // default true
    if (!this._serialPort) return;
    this.refuseIfClosed();
    const portPath = this._serialPort.path;
    const baud = opts?.baud || this._serialPort.baudRate || UsbSerial.desiredCommsBaudRate;
    // Channel internals, not run narrative: reopening the handle is a step INSIDE the
    // download/reset mechanism, so it belongs behind --diag-serial with the rest of the
    // handshake detail. It was in the always-live bucket, which put a function name and a
    // file handle in front of every ordinary user.
    this.logChannelDiag(
      `* reopenPortFresh() - fresh handle on ${portPath} @ ${baud}${attachData ? '' : ' (read-idle: no consumer)'}`
    );

    try {
      this._serialPort.removeAllListeners();
      if (this._serialPort.isOpen) {
        await new Promise<void>((resolve) => this._serialPort.close(() => resolve()));
      }
    } catch (closeErr: any) {
      // Non-fatal internal of the reopen step, which is itself already --diag-serial.
      this.logChannelDiag(`* reopenPortFresh() - close warning (non-fatal): ${closeErr?.message ?? closeErr}`);
    }

    this.refuseIfClosed();

    const reopenOptions: any = {
      path: portPath,
      baudRate: baud,
      dataBits: 8,
      stopBits: 1,
      parity: 'none',
      autoOpen: false,
      highWaterMark: 1024 * 1024,
      hupcl: false // do NOT reset on this reopen
    };
    this._serialPort = this.createPort(reopenOptions);
    this._serialPort.on('error', (err) => this.handleSerialError(err.message));
    this._serialPort.on('open', () => this.logMessage(`* reopenPortFresh() - port reopened @ ${baud}`));
    // Only wire the consumer when asked. Leaving it OFF keeps the stream paused so no native
    // overlapped read is armed — required to pulse the P2 reset without the Windows handle dying.
    if (attachData) {
      this.attachDataHandler();
    }
    await new Promise<void>((resolve, reject) => {
      this._serialPort.open((err) => (err ? reject(err) : resolve()));
    });
    if (this._closePromise) {
      await new Promise<void>((resolve) => this._serialPort.close(() => resolve()));
      this.refuseIfClosed();
    }
  }

  /**
   * close() is final. While a handle is being replaced it finds nothing open to close, so the
   * replacement has to look for it before, between and after its own steps.
   */
  private refuseIfClosed(): void {
    if (this._closePromise) throw new Error('the port is being closed');
  }

  /**
   * Is the Windows synchronous transport the one to use? Platform capability ONLY — there is
   * no user-facing switch. Windows has exactly one P2 transport, the same way macOS and Linux
   * do; the only way this returns false on win32 is a broken install (koffi missing/ABI
   * mismatch), which the constructor reports loudly.
   */
  private static syncPortSelected(): boolean {
    return WinSyncPort.isAvailable();
  }

  /** True when THIS instance is driving the Windows synchronous handle. */
  private get isSyncPort(): boolean {
    return this._usingSyncPort;
  }

  /**
   * Build the transport. The two implementations present the same surface, so every caller
   * below is transport-agnostic — including the whole P2 protocol (detect / image / checksum),
   * which is why Windows no longer carries a second copy of it.
   */
  private createPort(portOptions: any): ISerialPort {
    if (this._usingSyncPort) {
      return new WinSyncPort({ path: portOptions.path, baudRate: portOptions.baudRate }, this.syncLogger()) as unknown as ISerialPort;
    }
    return new SerialPort(portOptions) as unknown as ISerialPort;
  }

  private syncLogger() {
    return {
      diag: (m: string) => this.logChannelDiag(m),
      sys: (m: string) => this.logSystemEvent(m)
    };
  }

  /**
   * Last-resort recovery: the Windows synchronous transport could not open the port, so retry
   * once with node-serialport rather than leaving the session with no port at all.
   *
   * This is NOT a transport choice coming back through the side door — it is degraded operation
   * after a hard failure, and it is announced as such. node-serialport still cannot survive the
   * P2 reset (that is the whole reason the sync transport exists), so DOWNLOAD remains broken on
   * this path; what it buys is a working terminal + debug stream against an already-running P2,
   * and a log that says plainly which transport is live.
   */
  private fallBackToNodeSerialport(portOptions: any): void {
    this._usingSyncPort = false;
    this.logSystemEvent(
      `* FALLING BACK to node-serialport for this session — the terminal and debug windows will work ` +
        `against an already-running P2, but DOWNLOAD (-r/-f) will fail because that transport cannot ` +
        `survive the P2 reset. Fix the port problem above to restore downloading.`
    );
    try {
      this._serialPort = this.createPort(portOptions); // _usingSyncPort is now false → SerialPort
      this._closePromise = null;
      this._serialPort.on('error', (err: any) => this.handleSerialError(err.message));
      this._serialPort.on('open', () => this.handleSerialOpen());
      this.attachDataHandler();
      this._serialPort.open((err) => {
        if (err) {
          this.logSystemEvent(`* FALLBACK PORT OPEN ALSO FAILED on ${this._deviceNode}: ${err.message}`);
          this.handleSerialError(err.message);
        }
      });
    } catch (e: any) {
      this.logSystemEvent(`* FALLBACK transport could not be created: ${e?.message ?? e}`);
    }
  }

  public async deviceIsPropellerV2(): Promise<boolean> {
    this.logConsoleMessage(`[USB-P2] * deviceIsPropellerV2() ENTER - current _p2DeviceId: '${this._p2DeviceId}'`);

    // Retry the reset+identify cycle. Bounded so a genuinely-absent P2 still fails fast; the
    // P2 ROM loader can also miss the first Prop_Chk while its autobaud settles, which is why
    // both proven-good references (PNut, SpinTools/jSSC) retry after a single reset too.
    const MAX_ATTEMPTS = 3;
    let foundPropellerStatus = false;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      // Clear stale state from any prior attempt.
      this._latestError = '';
      this._p2DeviceId = '';

      // For downloads: ALWAYS reset and check P2
      await this.requestPropellerVersionForDownload(); // Always reset for download

      // The reply usually takes 0.09 s. Keep the proven 200 ms as a MINIMUM (fast hosts behave
      // exactly as before), then keep watching for a LATE reply instead of declaring the attempt
      // failed: on a slow host (Raspberry Pi) the reply can be delivered after 200 ms, and a miss
      // costs a fresh reset — three misses and the download reports "No Propeller v2 device".
      // The ROM loader holds its serial window for 60 s on the default boot pattern, so waiting
      // longer for an answer already in flight costs nothing. The data handler sets the id/error.
      const REPLY_MIN_MS = 200;
      const REPLY_MAX_MS = 1000;
      const waitStart = Date.now();
      this.logConsoleMessage(`[USB-P2] * deviceIsPropellerV2() - Waiting ${REPLY_MIN_MS}-${REPLY_MAX_MS}ms for P2 response...`);
      await waitMSec(REPLY_MIN_MS);
      while (this._p2DeviceId === '' && this._latestError === '' && Date.now() - waitStart < REPLY_MAX_MS) {
        await waitMSec(10);
      }

      this.logChannelDiag(
        `[P2-HANDSHAKE] attempt ${attempt}/${MAX_ATTEMPTS} after ${Date.now() - waitStart}ms: id='${this._p2DeviceId}' buffer(${this._p2DetectionBuffer.length})='${this._p2DetectionBuffer}'`
      );

      if (this._p2DetectionBuffer.length > 0) {
        const bufferData = Buffer.from(this._p2DetectionBuffer, 'utf8');
        this.checkForP2Response(bufferData);
      }

      const [deviceString, deviceErrorString] = this.getIdStringOrError();
      this.logChannelDiag(
        `[P2-HANDSHAKE] attempt ${attempt} result: device='${deviceString}' error='${deviceErrorString}'`
      );

      if (deviceString.length > 0 && deviceErrorString.length === 0) {
        foundPropellerStatus = true;
        break;
      }

      // Retry if we have attempts left. The reset inside requestPropellerVersionForDownload()
      // now reopens a fresh, read-idle handle every time (Tier 1), so each attempt already gets
      // a clean handle and pulses with no overlapped read in flight — no separate reopen needed
      // here. If the P2 is simply absent we still fail out after MAX_ATTEMPTS.
      if (attempt < MAX_ATTEMPTS) {
        this.logSystemEvent(
          `[P2-HANDSHAKE] attempt ${attempt} failed (error='${deviceErrorString}') — retrying (reset reopens a fresh read-idle handle)`
        );
      }
    }

    // Clear flag after processing P2 response - resume normal data forwarding
    this._expectingP2Response = false;
    this.logConsoleMessage(
      `[USB-P2] * deviceIsPropeller() -> (${foundPropellerStatus}) with _p2DeviceId: '${this._p2DeviceId}'`
    );
    return foundPropellerStatus;
  }

  /**
   * Reset the Propeller with no read in flight: quiet the port, run `pulse`, wait `settleMs`,
   * then bring the reader back, even if the pulse fails. Returns with reads live.
   *
   * Quiesced reads are the one property BOTH proven-good references share (PNut's
   * SerialUnit.pas ResetHardware stops its read thread; SpinTools/jSSC reads on demand only,
   * so nothing is pending during hwreset). HOW we quiesce depends on the transport, because
   * they fail differently:
   *
   *  - SYNC PORT (Windows): pause() genuinely stops the pump — no ReadFile is in flight, on
   *    the SAME handle we keep for the rest of the session. Nothing is closed or reopened,
   *    so nothing can trip the reset line, and the P2 we just loaded is still ours.
   *  - node-serialport (macOS/Linux): its stream.pause() does NOT stop the native read
   *    (falsified v0.10.3), so the only reliable quiesce is a FRESH handle with no data
   *    consumer attached — the stream never enters flowing mode, so no native read is armed.
   */
  private async resetWhileReadIdle(pulse: () => Promise<void>, settleMs: number): Promise<void> {
    const resetBaud = this.getCurrentBaudRate();
    if (this.isSyncPort) {
      await this.pauseReads();
      this.logChannelDiag(`[RESET] sync port: read pump paused for the pulse @ ${resetBaud} (same handle, no reopen)`);
    } else {
      await this.reopenPortFresh({ attachDataListener: false, baud: resetBaud });
      this.logChannelDiag(
        `[RESET] handle reopened read-idle @ ${resetBaud} (no consumer → no overlapped read armed) isOpen=${
          this._serialPort ? this._serialPort.isOpen : 'no-port'
        }`
      );
    }
    try {
      await pulse();
      await waitMSec(settleMs);
    } finally {
      // SYNC PORT ONLY: purge the driver's RX before reads resume — Pascal ResetHardware does
      // exactly this. The node-serialport path gets clean buffers for free because it reopened
      // a fresh handle; we deliberately keep ONE handle, so bytes the pre-reset program emitted
      // are still queued in the driver and would be taken for the loader's reply. Purge while
      // reads are still paused, so nothing races in.
      if (this.isSyncPort) {
        await new Promise<void>((resolve) => this._serialPort.flush(() => resolve()));
        this.logChannelDiag(`[RESET] sync port: driver RX purged after the pulse (pre-reset bytes discarded)`);
      }
      // The sync port keeps its ORIGINAL consumer (nothing was closed), so re-attaching here
      // would double-wire 'data' and deliver every chunk twice — the same defect class as the
      // debugger's double-Phase-1 delivery. Resume the pump instead; only the reopened
      // node-serialport handle needs a fresh consumer.
      if (!this.isSyncPort) {
        this.attachDataHandler();
      }
      this.resumeReads();
      this.logChannelDiag(
        `[RESET] complete — reads live again (${this.isSyncPort ? 'pump resumed on the same handle' : 'consumer attached to fresh handle'})`
      );
    }
  }

  /**
   * Request P2 version for download — ALWAYS performs the reset sequence.
   *
   * The download OWNS its stabilization: it resets the P2 into its serial loader and sends
   * Prop_Chk, unconditionally, regardless of the Reset-on-Connect preference. "Do whatever
   * it takes to download correctly." This is why a download must never depend on the
   * observe-mode connect reset (and, per [download-owns-reset], why that redundant reset
   * must be skipped in download mode). This reset also establishes the downloaded program's
   * t=0 origin. See DTR-RTS-CONTROL-LINES.md, "Two kinds of reset".
   */
  private async requestPropellerVersionForDownload(): Promise<boolean> {
    const requestPropType: string = 'Prop_Chk';

    this.logConsoleMessage(`[USB-P2] * requestPropellerVersionForDownload() - ALWAYS resetting for download`);
    this.logConsoleMessage(`[USB-P2] * requestPropellerVersionForDownload() - port open (${this._serialPort.isOpen})`);

    // Set flag to consume P2 ID responses (don't forward to mainWindow during download)
    this._expectingP2Response = true;

    try {
      await this.waitForPortOpen();
      // continue with ID effort...
      await waitMSec(250);

      await this.resetWhileReadIdle(async () => {
        if (this.resetLine === 'RTS') {
          this.logChannelDiag(`[P2-HANDSHAKE] reset via RTS (no read in flight)`);
          // FTDI workaround: Toggle twice for proper pulse
          await this.setRts(false); // Ensure we start HIGH
          await waitMSec(5); // Let it settle
          await this.setRts(true); // Pull LOW (assert)
          await waitMSec(10); // Hold for 10ms
          await this.setRts(false); // Return HIGH (de-assert)
        } else {
          this.logConsoleMessage(`[USB-P2] * requestPropellerVersionForDownload() - Using DTR reset`);
          // The Prop Plug hardware generates a 17µs reset pulse automatically when DTR toggles
          // We just need to trigger it and time our Prop_Chk correctly

          // Toggle DTR to trigger the Prop Plug's built-in 17µs reset pulse
          await this.setDtr(true); // This triggers the hardware's 17µs reset pulse
          await this.setDtr(false); // Return DTR to idle state

          this.logChannelDiag(`[P2-HANDSHAKE] reset via DTR (toggle complete, no read in flight)`);
        }
      }, 15); // The P2 ROM loader comes up while the handle is still read-idle (PNut Sleep(15))

      // Fm Silicon Doc:
      //   Unless preempted by a program in a SPI memory chip with a pull-up resistor on P60 (SPI_CK), the
      //     serial loader becomes active within 15ms of reset being released.
      //
      //   If nothing sent, and Edge Module default switch settings, the prop will boot in 142 mSec
      //
      // The 17µs pulse is enough to reset the P2, now wait for bootloader to be ready
      // PNut v51 sends Prop_Chk at 17ms after reset (not within 15ms window as documented)
      await waitMSec(17); // Match PNut v51 timing: 17ms after reset

      // CRITICAL: Clear stale data from detection buffer before sending Prop_Chk
      // Any data received BEFORE the reset (from old program) must be discarded
      this._p2DetectionBuffer = '';
      this.logConsoleMessage(`[USB-P2] * requestPropellerVersionForDownload() - Detection buffer cleared`);

      // Probe the handle state at the exact moment of the write. If isOpen is FALSE here,
      // something closed the port between the reset and now (close-race). If isOpen is TRUE
      // yet the write still fails "Invalid handle", the overlapped write itself is failing on
      // a nominally-open handle (intrinsic Windows overlapped-I/O problem). [v0.10.4 diag]
      this.logChannelDiag(
        `[P2-HANDSHAKE] sending Prop_Chk at ${this.getCurrentBaudRate()} baud (port isOpen=${
          this._serialPort ? this._serialPort.isOpen : 'no-port'
        })`
      );
      // Use space terminator as observed in PNut v51, not CR
      await this.write(`> ${requestPropType} 0 0 0 0 `);
      this.logConsoleMessage(`[USB-P2] * requestPropellerVersionForDownload() - Command sent, waiting for response`);
      // drain() now called inside write() for guaranteed delivery
      return true;
    } catch (error) {
      this.logConsoleMessage(
        `[USB-P2] * requestPropellerVersionForDownload() ERROR: ${JSON.stringify(error, null, 2)}`
      );
      return false;
    }
  }

  /**
   * Load a Propeller 1 image (P1Image.payload) through the boot ROM and start it.
   *
   * On success the port is at `runBaud`, and everything the program has sent is delivered as
   * received data, from its first byte. On failure the port is back at the rate it had. Never
   * rejects: the result says what failed, and it travels with the reply through the proxy.
   */
  public async downloadP1(request: { image: Uint8Array; toEeprom: boolean; runBaud: number }): Promise<P1LoadResult> {
    if (this._loaderReceive) {
      return { ok: false, stage: 'connect', message: 'another Propeller 1 load is still running' };
    }
    const exchange = new P1Exchange(this.p1Link());
    this._loaderReceive = (data) => exchange.receive(data);
    let earlierBaud = 0;
    let stage: P1LoadStage = 'connect';
    try {
      this._latestError = '';
      await this.waitForPortOpen();
      await waitMSec(250); // the port may still be changing from its opening rate
      earlierBaud = this.getCurrentBaudRate();
      this.logSystemEvent(`Checking ${this._deviceNode} for a Propeller 1`);
      await exchange.load(request.image, request.toEeprom);
      stage = 'run';
      if (request.runBaud !== P1_LOAD_BAUD) await this.changeBaudRate(request.runBaud, false);
      return { ok: true, stage: 'done', message: 'Propeller 1 program started' };
    } catch (error: any) {
      if (error instanceof P1LoadError) stage = error.stage;
      const message: string = error?.message ?? String(error);
      this.logSystemEvent(`Propeller 1 load failed (${stage}): ${message}`);
      const running = stage === 'run';
      await this.restoreBaudAfterP1(earlierBaud, !running);
      if (!running) exchange.takeRest(); // the loader's, not a program's
      return { ok: false, stage, message };
    } finally {
      this._loaderReceive = null;
      const programOutput = exchange.takeRest();
      if (programOutput.length > 0 && !this._isShuttingDown) this.emit('data', programOutput);
    }
  }

  private async restoreBaudAfterP1(baud: number, mayReopen: boolean): Promise<void> {
    if (baud === 0) return;
    if (this.p1Interruption() !== null) {
      UsbSerial.setCommBaudRate(baud); // this port is finished; the next one opens at the earlier rate
      return;
    }
    if (this.getCurrentBaudRate() === baud) return;
    try {
      await this.changeBaudRate(baud, mayReopen);
    } catch (error: any) {
      this.logSystemEvent(`Could not return to ${baud} baud: ${error?.message ?? error}`);
    }
  }

  private p1Interruption(): string | null {
    if (this._isShuttingDown || this._closePromise) return 'the port is being closed';
    if (this._latestError) return this._latestError;
    if (!this._serialPort || !this._serialPort.isOpen) return 'the port was lost';
    return null;
  }

  private p1Link(): P1Link {
    return {
      reset: async () => {
        // On every attempt: a rate change begun when the port opened may only now have landed.
        if (this.getCurrentBaudRate() !== P1_LOAD_BAUD) await this.changeBaudRate(P1_LOAD_BAUD);
        const drive = (asserted: boolean): Promise<void> =>
          this.resetLine === 'RTS' ? this.setRts(asserted) : this.setDtr(asserted);
        let releasedAt = 0;
        await this.resetWhileReadIdle(async () => {
          await drive(false); // opening a port may have asserted the line already
          await waitMSec(5);
          await drive(true);
          await waitMSec(25);
          await drive(false);
          releasedAt = Date.now();
        }, 5);
        return releasedAt;
      },
      write: async (bytes) => {
        await new Promise<void>((resolve, reject) => {
          this._serialPort.write(bytes, (err) => (err ? reject(err) : resolve()));
        });
        // Windows queues a write and blocks in the drain, so drain each piece. Elsewhere the drain
        // waits off this thread, and waiting for each piece would leave gaps on the wire.
        if (this.isSyncPort) await this.drain();
      },
      drain: () => this.drain(),
      interrupted: () => this.p1Interruption(),
      log: (message) => this.logSystemEvent(message)
    };
  }

  public async downloadNoCheck(uint8Bytes: Uint8Array) {
    // Set download flag to prevent data routing
    this._isDownloading = true;

    // PNut v51 format: 'Prop_Txt 0 0 0 0' with space terminator
    const requestStartDownload: string = 'Prop_Txt 0 0 0 0';
    const byteCount: number = uint8Bytes.length < this._p2loadLimit ? uint8Bytes.length : this._p2loadLimit;
    if (this.usbConnected && uint8Bytes.length > 0) {
      const dataBase64: string = Buffer.from(uint8Bytes).toString('base64');
      // Use space terminator as observed in PNut v51, not CR
      await this.write(`> ${requestStartDownload} `); // > triggers P2 autobaud
      //await this.write(dataBase64);
      // Break this up into lines with > sync chars starting each
      const LINE_LENGTH: number = 1024;
      // silicon doc says: It's a good idea to start each Base64 data line with a ">" character, to keep the baud rate tightly calibrated.
      const lineCount: number = Math.ceil(dataBase64.length / LINE_LENGTH);
      const lastLineLength: number = dataBase64.length % LINE_LENGTH || LINE_LENGTH;
      for (let index = 0; index < lineCount; index++) {
        const lineLength = index == lineCount - 1 ? lastLineLength : LINE_LENGTH;
        const singleLine = dataBase64.substring(index * LINE_LENGTH, index * LINE_LENGTH + lineLength);
        await this.write('>' + singleLine);
      }
      // Send terminator - just ~ character as seen in PNut v51
      await this.write('~'); // Terminator only, no > or CR needed
    }

    // Clear download flag when done
    this._isDownloading = false;
    this.logMessage(`* downloadNoCheck() - Download complete, isolation mode disabled`);
  }

  public async download(uint8Bytes: Uint8Array, needsP2ChecksumVerify: boolean): Promise<void> {
    // Set download flag to prevent data routing
    this._isDownloading = true;

    // reset our status indicators
    this._downloadChecksumGood = false;
    this._downloadResponse = '';
    this._checksumVerified = false;

    //
    // PNut v51 format: 'Prop_Txt 0 0 0 0' with space terminator
    const requestStartDownload: string = 'Prop_Txt 0 0 0 0';
    const byteCount: number = uint8Bytes.length < this._p2loadLimit ? uint8Bytes.length : this._p2loadLimit;
    this.logMessage(`* download() - port open (${this._serialPort.isOpen})`);
    // wait for port to be open...
    try {
      const didOpen = await this.waitForPortOpen();
      this.logMessage(`* download() port opened = (${didOpen}) `);

      // PNut v51 waits 12-16ms between Prop_Chk response and Prop_Txt command
      this.logMessage(`* download() - waiting 15ms before sending Prop_Txt (matching PNut v51 timing)`);
      await waitMSec(15); // Use 15ms (middle of 12-16ms range observed)

      // Continue with download...
      if (this.usbConnected && uint8Bytes.length > 0) {
        // * Setup for download
        // NOTE: Base64 encoding in typescript works by taking 3 bytes of data and encoding it as 4 printable
        //  characters.If the total number of bytes is not a multiple of 3, the output is padded with one or
        //  two = characters to make the length a multiple of 4.
        const dataBase64: string = Buffer.from(uint8Bytes).toString('base64');
        // Break this up into lines with > sync chars starting each
        const LINE_LENGTH: number = 512;
        // silicon doc says: It's a good idea to start each Base64 data line with a ">" character, to keep the baud rate tightly calibrated.
        const lineCount: number = Math.ceil(dataBase64.length / LINE_LENGTH); // Corrected lineCount calculation
        const lastLineLength: number = dataBase64.length % LINE_LENGTH || LINE_LENGTH;
        // log what we are sending (or first part of it)
        this.dumpBytes(uint8Bytes, 0, 99, 'download-source');
        const dumpBytes = dataBase64.length < 100 ? dataBase64 : `${dataBase64.substring(0, 99)}...`;
        this.logMessage(`* download() SENDING [${dumpBytes}](${dataBase64.length})`);

        // * Now do the download
        // Log which command format we're using
        this.logMessage(
          `* download() - Using command: > ${requestStartDownload} (${
            needsP2ChecksumVerify ? 'with response expected' : 'silent mode'
          })`
        );
        // Use space terminator as observed in PNut v51, not CR
        await this.write(`> ${requestStartDownload} `); // > triggers P2 autobaud
        for (let index = 0; index < lineCount; index++) {
          const lineLength = index == lineCount - 1 ? lastLineLength : LINE_LENGTH;
          const singleLine = dataBase64.substring(index * LINE_LENGTH, index * LINE_LENGTH + lineLength);
          await this.write('>' + singleLine);
        }
        // Send terminator:
        // '~' = Execute immediately (silent, no response)
        // '?' = Validate checksum and respond ('.' = valid, '!' = invalid)
        const terminator = needsP2ChecksumVerify ? '?' : '~';
        this.logMessage(
          `* download() - Sending terminator: '${terminator}' (${
            needsP2ChecksumVerify ? 'checksum validation mode' : 'immediate execution'
          })`
        );

        if (needsP2ChecksumVerify) {
          // After the '?' terminator the P2 WILL respond with:
          // '.' = checksum valid, program started
          // '!' = checksum invalid
          //
          // ARM THE LATCH BEFORE THE '?' GOES OUT — never after. write() resolves only once
          // drain() completes, and on node-serialport (macOS/Linux) the drain callback and
          // the RX 'data' event complete independently: nothing orders "the '?' is confirmed
          // sent" before "the P2's reply was read". The P2 answers at once, so its reply
          // races the drain callback. Armed after write(), a reply that won the race was read
          // while the latch was still disarmed — it went to the log, not the latch, and the
          // wait then timed out 1000 ms later on a good download (~14% of downloads on a
          // macOS bench against v1.0.9). The P2 loader transmits nothing while it receives
          // Base64, so arming early cannot mistake anything else for the reply.
          this._p2DetectionBuffer = '';
          // Clear BEFORE arming, or a leftover from a prior download would satisfy this wait
          // instantly. (This flag gates the latch only — it does not suppress the byte
          // downstream; the raw chunk is emitted to main either way.)
          this._checksumResponseChar = null;
          this._checksumBytesSinceArm = 0;
          this._checksumFirstChunkHead = '';
          this._checksumArmedAt = Date.now();
          this._expectingChecksumResponse = true;
        }

        await this.write(terminator); // Terminator only, no > or CR needed

        if (needsP2ChecksumVerify) {
          await this.awaitChecksumVerdict();
        }
      }
    } catch (error) {
      this.logMessage(`* download() ERROR: ${JSON.stringify(error, null, 2)}`);
    } finally {
      // ALWAYS clear download flag when done
      this._isDownloading = false;
      this.logMessage(`* download() - Download complete, isolation mode disabled`);
    }
  }


  /**
   * Wait for the P2's answer to the '?' terminator and record the verdict.
   *
   * Extracted from download() so the verdict — and the LOG LINES that carry it — can be
   * exercised without an open port. The caller arms the latch (clears _checksumResponseChar,
   * sets _expectingChecksumResponse) before calling; this method only waits and decides.
   *
   * The three verdict lines below are ALWAYS LIVE on purpose. See the comments at each.
   */
  private async awaitChecksumVerdict(): Promise<void> {
    this.logChannelDiag(`* Waiting for P2 checksum verification response (. or !)...`);

    // P2 will ALWAYS respond, so we wait for the character with a safety timeout.
    const startTime = Date.now();
    const timeout = 1000; // safety timeout - should NEVER be hit unless protocol is out of sync

    while (true) {
      if (this._checksumResponseChar !== null) {
        // Measured from arming (just before the '?' was written) to the moment the latch
        // caught the reply. The reply may already be latched before this wait begins,
        // because the P2 can answer before drain() completes, so the wait's own start
        // time would understate it. Direct callers that set the latch without arming fall
        // back to the wait's clock.
        const responseTime =
          this._checksumArmedAt > 0 && this._checksumLatchedAt >= this._checksumArmedAt
            ? this._checksumLatchedAt - this._checksumArmedAt
            : Date.now() - startTime;

        if (this._checksumResponseChar === '.') {
          this._downloadChecksumGood = true;
          this._checksumVerified = true;
          // ALWAYS-LIVE: this IS the download's pass/fail result, which logSystemEvent()'s own
          // contract puts in the always-live bucket ("download start/success/fail, the P2
          // handshake result"). It sat behind logMessage()'s `loggingEnabled` gate — a field
          // initialized false in context.ts and assigned NOWHERE, so no flag reaches it and
          // this line was dead in every shipped build. That is why a v1.0.7 log could say
          // [DOWNLOAD FAILED] and carry no reason: the one line that distinguishes "CRC
          // failed" from "CRC timed out" from "verdict never read" was unreachable.
          // [LOGGING-STANDARDS]
          this.logSystemEvent(`* P2 checksum verification: SUCCESS - '.' received after ${responseTime}ms`);
          // Redundant with the caller's own success line ([DOWNLOAD SUCCESS] headed,
          // "Download completed successfully" headless) — keep it off the normal log.
          this.logChannelDiag(`* Download completed successfully with verified checksum`);
        } else if (this._checksumResponseChar === '!') {
          this._downloadChecksumGood = false;
          this._checksumVerified = true;
          this.logSystemEvent(`* P2 checksum verification: FAILED - '!' received after ${responseTime}ms`);
          this.logChannelDiag(`* Download failed - checksum invalid, binary may be corrupted`);
        }

        this._expectingChecksumResponse = false;
        break;
      }

      // Safety timeout - this should NEVER happen.
      if (Date.now() - startTime > timeout) {
        this._checksumVerified = false;
        // ALWAYS-LIVE for the same reason as the verdicts above: a download that could not be
        // verified is a download failure, and the log must say so.
        // Say WHICH timeout. "Nothing arrived" (the P2 never answered, or the link died) and
        // "bytes arrived that were not a reply" (the latch saw something else first) have
        // different causes, and the always-live line is the only one a stock build keeps.
        const arrived =
          this._checksumBytesSinceArm === 0
            ? `0 bytes received since the '?' was sent`
            : `${this._checksumBytesSinceArm} bytes received since the '?' was sent; ` +
              `first chunk began ${this._checksumFirstChunkHead}`;
        this.logSystemEvent(`* CRITICAL ERROR: P2 checksum response timeout after ${timeout}ms — ${arrived}`);
        // Report the line buffer only as context. It is NOT what this loop waits on any more —
        // the wait is on the byte-wise latch in checkForP2Response() — so an empty buffer here
        // no longer implies the reply never arrived.
        this.logChannelDiag(`* Prop_Ver line buffer (context only): '${this._p2DetectionBuffer}'`);
        this.logChannelDiag(`* Protocol out of sync - P2 ALWAYS responds to '?' with '.' or '!'`);
        this.logChannelDiag(`* Something is seriously wrong with the serial communication`);

        this._expectingChecksumResponse = false;
        break;
      }

      // Small yield to let data arrive.
      await waitMSec(1);
    }

    this._downloadResponse = this._downloadChecksumGood ? '.' : '!';
  }

  public async write(value: string | Buffer): Promise<void> {
    //this.logMessage(`--> Tx ...`);
    return new Promise((resolve, reject) => {
      if (this.usbConnected) {
        this._serialPort.write(value, async (err) => {
          if (err) {
            reject(err);
          } else {
            // NOTE: a Buffer passed across the serial-worker boundary arrives here as a
            // plain Uint8Array (structured clone drops the Buffer prototype), so guard on
            // "is it a string?" rather than Buffer.isBuffer — otherwise .split() throws and
            // the unhandled error in this write callback tears down the serial process.
            const logValue =
              typeof value === 'string'
                ? value.split(/\r?\n/).filter(Boolean)[0]
                : `<Buffer ${value.length} bytes>`;
            this.logMessage(`--> Tx [${logValue}]`);
            // Ensure data is fully transmitted before returning
            try {
              await this.drain();
              resolve();
            } catch (drainErr) {
              reject(drainErr);
            }
          }
        });
      } else {
        reject(new Error('Serial port not connected'));
      }
    });
  }

  // ----------------------------------------------------------------------------
  //   PRIVATE Instance Methods
  // ----------------------------------------------------------------------------
  //
  private handleSerialError(errMessage: string) {
    this.logMessage(`* handleSerialError() Error: ${errMessage}`);
    this._latestError = errMessage;
    // A transport error AFTER the port opened is a different animal from one during the
    // open. The open path reports itself: waitForPortOpen() polls isOpen and REJECTS on
    // its 2 s timeout, so the caller already learns the port never came up. (It does not
    // read _latestError, despite what the comment at the open site claims.) A MID-RUN
    // failure — the Prop Plug pulled, the FTDI dropping off
    // the bus — had no listener at all: _latestError is read nowhere else, so the capture
    // simply stopped. Headless then either exited 124 with no explanation, or (with
    // --end-marker and no --timeout) waited forever for a marker that could never arrive.
    //
    // Deliberately NOT named 'error': an EventEmitter with no 'error' listener THROWS,
    // which would take the GUI down for a fault it already handles through the proxy.
    if (this._hasOpened && !this._isShuttingDown) {
      this.emit('serialError', errMessage);
    }
  }

  private async handleSerialOpen() {
    this.logConsoleMessage(`[USB] handleSerialOpen() - port opened`);
    this._hasOpened = true;

    // WORKAROUND for macOS high baud rates: If we opened at a standard rate,
    // now update to the desired rate
    const currentBaud = this._serialPort.baudRate;
    if (currentBaud !== UsbSerial.desiredCommsBaudRate) {
      this.logConsoleMessage(
        `[USB] macOS workaround: Updating from ${currentBaud} to ${UsbSerial.desiredCommsBaudRate}`
      );
      try {
        await this.changeBaudRate(UsbSerial.desiredCommsBaudRate);
      } catch (updateErr: any) {
        this.logConsoleMessage(`[USB] Failed to update to desired baud rate: ${updateErr.message}`);
        // Continue anyway - we're at least connected
      }
    }

    // DEFENSIVE: Flush any stale data from buffers before reset
    // This prevents old data from previous session being picked up
    try {
      await new Promise<void>((resolve, reject) => {
        this._serialPort.flush((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
      this.logConsoleMessage(`[USB] handleSerialOpen() - RX/TX buffers flushed before reset`);
    } catch (flushErr: any) {
      this.logConsoleMessage(`[USB] handleSerialOpen() - Flush warning (non-fatal): ${flushErr.message}`);
    }

    // Reset on Connect is an OBSERVE-mode feature: its purpose is a known origin (t=0),
    // not the reboot itself. Attaching to an already-running P2 and resetting it restarts
    // the program from the beginning, so the captured debug() stream has a reference frame
    // (you can tell WHERE in the run you are). Join mid-stream and the output is anchorless.
    // Same principle as the golden-sync-point log rotation on reset.
    //
    // NOTE (download mode): when a -r/-f download is pending this reset is REDUNDANT — the
    // download's own handshake (requestPropellerVersionForDownload) resets unconditionally,
    // and a fresh load is a cleaner t=0 than rebooting stale code. On Windows it is also
    // HARMFUL: on Windows an in-flight overlapped read during the reset blip invalidates the
    // COM handle. That is now fixed at the source — toggleDTR/toggleRTS quiesce reads around
    // the pulse (pauseReads/resumeReads), the PNut ResetHardware method — so this connect
    // reset is safe again. Skipping it in download mode remains worthwhile (don't reset twice)
    // but is now an optimization, not a correctness fix. See DTR-RTS-CONTROL-LINES.md.
    // [download-owns-reset]
    if (this.context.runEnvironment.resetOnConnection) {
      this.logConsoleMessage(`[USB] Reset on connection enabled - performing DTR/RTS reset`);
      if (this.resetLine === 'RTS') {
        await this.toggleRTS();
      } else {
        await this.toggleDTR();
      }
      this.logConsoleMessage(`[USB] Reset pulse completed`);
    } else {
      this.logConsoleMessage(`[USB] Reset on connection disabled - passive monitoring mode`);
    }
  }

  // Check raw data for P2 version response (no parser needed!)
  // Sets _p2DeviceId when Prop_Ver response detected
  // Data is always emitted regardless - suppression happens downstream if needed
  private checkForP2Response(data: Buffer): void {
    // Checksum reply FIRST — before any of the line handling below.
    //
    // The P2 emits its checksum byte and then immediately starts running user code, so
    // the '.'/'!' routinely arrives as the first byte of a chunk whose tail is app
    // output (the same fact Downloader.handleProtocolData documents). The Prop_Ver
    // handling further down does `_p2DetectionBuffer = lines.pop()`, discarding
    // everything before the last newline — so one newline in that tail deleted the
    // reply before download()'s wait loop could ever see it. The loop then spun its
    // full 1000 ms safety timeout for a byte already received and thrown away, which
    // (a) delayed the completion message behind a second of P2 traffic and (b) left
    // _checksumVerified false, so the CRC check silently did not happen.
    //
    // Byte-wise on the raw Buffer, mirroring Downloader.handleProtocolData(): skip
    // leading whitespace, then test the first real byte. Latched — the first reply
    // after arming wins, so app output containing '.' cannot overwrite it.
    if (this._expectingChecksumResponse && this._checksumResponseChar === null) {
      if (this._checksumBytesSinceArm === 0 && data.length > 0) {
        this._checksumFirstChunkHead = Array.from(data.subarray(0, 8))
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ');
      }
      this._checksumBytesSinceArm += data.length;
      let idx = 0;
      while (
        idx < data.length &&
        (data[idx] === 0x20 || data[idx] === 0x09 || data[idx] === 0x0d || data[idx] === 0x0a)
      ) {
        idx++;
      }
      if (idx < data.length && (data[idx] === 0x2e /* '.' */ || data[idx] === 0x21) /* '!' */) {
        this._checksumResponseChar = String.fromCharCode(data[idx]);
        this._checksumLatchedAt = Date.now();
        this.logChannelDiag(`  -- Checksum response detected: '${this._checksumResponseChar}'`);
      }
    }

    // Convert to string for P2 detection only
    const text = data.toString('utf8', 0, data.length);
    this.logConsoleMessage(
      `[P2-CHECK] Received ${data.length} bytes, _expectingP2Response=${this._expectingP2Response}`
    );
    this.logConsoleMessage(`[P2-CHECK] Text: '${text.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`);

    this._p2DetectionBuffer += text;
    this.logConsoleMessage(
      `[P2-CHECK] Buffer now: '${this._p2DetectionBuffer.replace(/\r/g, '\\r').replace(/\n/g, '\\n')}'`
    );

    // Look for complete lines
    const lines = this._p2DetectionBuffer.split(/\r?\n/);
    this.logConsoleMessage(`[P2-CHECK] Split into ${lines.length} lines`);

    // Keep incomplete line in buffer
    this._p2DetectionBuffer = lines.pop() || '';
    this.logConsoleMessage(`[P2-CHECK] Incomplete line kept in buffer: '${this._p2DetectionBuffer}'`);

    // (The string-based checksum sniff that used to sit here has been removed: it only
    // logged, never satisfied the wait, and required the whole chunk to trim to exactly
    // '.' — false in the common case where the reply arrives glued to app output. The
    // byte-wise latch at the top of this method replaces it and does set the state.)

    // Process complete lines for Prop_Ver responses
    for (const line of lines) {
      this.logConsoleMessage(`[P2-CHECK] Processing line: '${line}'`);
      if (line.startsWith('Prop_Ver ')) {
        this.logConsoleMessage(`  -- P2 DETECTED [${line}]`);
        // Extract version code after "Prop_Ver " - could be 1 or 2 chars (e.g., "A" or "Au")
        const versionCode = line.substring(9).trim();
        // Use first character for version identification
        const idLetter = versionCode.charAt(0);
        this._p2DeviceId = this.descriptionForVerLetter(idLetter);
        this._p2loadLimit = this.limitForVerLetter(idLetter);
        this.logConsoleMessage(
          `* FOUND Prop: [${this._p2DeviceId}] limit=${this._p2loadLimit} (version: ${versionCode})`
        );
        this.logConsoleMessage(`[P2-CHECK] Set _p2DeviceId to: '${this._p2DeviceId}'`);

        // Clear buffer after successful detection
        this._p2DetectionBuffer = '';
        this.logConsoleMessage(`[P2-CHECK] Buffer cleared after detection`);
        break;
      }
    }

    // Prevent buffer from growing too large
    if (this._p2DetectionBuffer.length > 1000) {
      this._p2DetectionBuffer = this._p2DetectionBuffer.slice(-100);
    }
  }

  public async setDTR(value: boolean): Promise<void> {
    // Set the DTR line state
    this.logConsoleMessage(`[USB] PUBLIC setDTR(${value})`);
    if (!this._serialPort || !this._serialPort.isOpen) {
      throw new Error('Serial port is not open');
    }
    await this.setDtr(value);
  }

  public async setRTS(value: boolean): Promise<void> {
    // Set the RTS line state
    this.logConsoleMessage(`[USB] PUBLIC setRTS(${value})`);
    if (!this._serialPort || !this._serialPort.isOpen) {
      throw new Error('Serial port is not open');
    }
    await this.setRts(value);
  }

  /**
   * Quiesce the port's reads around a reset pulse — the analog of PNut's
   * SerialThreadStop/SerialThreadStart (SerialUnit.pas ResetHardware).
   *
   * ⚠️ Its strength depends on the transport, and the difference is load-bearing:
   *
   *  - **WinSyncPort** — pause() REALLY stops reading (the pump checks the flag), so no
   *    ReadFile is in flight across the pulse. This is the genuine SerialThreadStop analog.
   *  - **node-serialport** — stream.pause() does NOT cancel the native overlapped read; it
   *    stays parked (falsified on hardware, v0.10.3). Callers that must guarantee no read is
   *    in flight on that transport reopen a fresh handle with no data consumer instead; this
   *    is only a best-effort quiesce there, used for the observe-mode connect reset.
   *
   * Idempotent and safe if the port is closed.
   */
  private async pauseReads(): Promise<void> {
    try {
      if (this._serialPort && this._serialPort.isOpen && typeof (this._serialPort as any).pause === 'function') {
        (this._serialPort as any).pause();
        this.logMessage(`* pauseReads() - read stream paused for reset`);
        // Give any in-flight overlapped read a moment to settle before the line toggles.
        await waitMSec(5);
      }
    } catch (err: any) {
      this.logMessage(`* pauseReads() - warning (non-fatal): ${err?.message ?? err}`);
    }
  }

  private resumeReads(): void {
    try {
      if (this._serialPort && this._serialPort.isOpen && typeof (this._serialPort as any).resume === 'function') {
        (this._serialPort as any).resume();
        this.logMessage(`* resumeReads() - read stream resumed after reset`);
      }
    } catch (err: any) {
      this.logMessage(`* resumeReads() - warning (non-fatal): ${err?.message ?? err}`);
    }
  }

  public async toggleDTR(): Promise<void> {
    // toggle the propPlug DTR line
    this.logConsoleMessage(`[USB] PUBLIC toggleDTR() ENTER - pulse sequence`);
    this.logMessage(`* toggleDTR() - port open (${this._serialPort.isOpen})`);
    // Quiesce reads across the pulse — see pauseReads(): a P2 reset blips the USB device
    // and an in-flight overlapped read invalidates the Windows handle. This covers the
    // connect-time reset (handleSerialOpen); the download path quiesces its own sequence.
    await this.pauseReads();
    try {
      await this.setDtr(true);
      await waitMSec(10); // 10ms pulse is sufficient per spec
      await this.setDtr(false);
    } finally {
      this.resumeReads();
    }
    this.logConsoleMessage(`[USB] PUBLIC toggleDTR() EXIT`);
  }

  public async toggleRTS(): Promise<void> {
    // toggle the propPlug RTS line
    this.logConsoleMessage(`[USB] PUBLIC toggleRTS() ENTER - pulse sequence`);
    this.logMessage(`* toggleRTS() - port open (${this._serialPort.isOpen})`);
    await this.pauseReads(); // see toggleDTR
    try {
      await this.setRts(true);
      await waitMSec(10); // 10ms pulse is sufficient per spec
      await this.setRts(false);
    } finally {
      this.resumeReads();
    }
    this.logConsoleMessage(`[USB] PUBLIC toggleRTS() EXIT`);
  }

  private startReadListener() {
    // P2 detection now handled in checkForP2Response
    // No separate listener needed - performance improvement!
  }

  private stopReadListener() {
    // P2 detection now handled in checkForP2Response
    // No separate listener needed - performance improvement!
  }

  private async requestP2IDString(): Promise<void> {
    // request P2 ID-String
    const requestPropType: string = 'Prop_Chk';
    this.logMessage(`* requestP2IDString() - port open (${this._serialPort.isOpen})`);
    await waitMSec(100); // Brief delay for stabilization

    if (this.resetLine === 'RTS') {
      await this.setRts(true);
      await waitMSec(10); // 10ms pulse per spec
      await this.setRts(false);
    } else {
      await this.setDtr(true);
      await waitMSec(10); // 10ms pulse per spec
      await this.setDtr(false);
    }
    //this.logMessage(`  -- plug reset!`);
    // NO wait yields a 1.5 mSec delay on my mac Studio
    // NOTE: if nothing sent, and Edge Module default switch settings, the prop will boot in 142 mSec
    await waitMSec(15);
    await this.write(`> ${requestPropType} 0 0 0 0\r`); // > triggers P2 autobaud with zeros
    // drain() now called inside write() for guaranteed delivery
    /*return new Promise((resolve, reject) => {
      //this.logMessage(`* requestP2IDString() - EXIT`);
      resolve();
    });*/
  }

  private async requestPropellerVersion(): Promise<boolean> {
    const requestPropType: string = 'Prop_Chk';
    const didCheck = this.checkedForP2 == false;
    if (this.checkedForP2 == false) {
      this.logMessage(`* requestPropellerVersion() - port open (${this._serialPort.isOpen})`);
      this.checkedForP2 = true;
      try {
        await this.waitForPortOpen();
        // continue with ID effort...
        await waitMSec(250);

        if (this.resetLine === 'RTS') {
          await this.setRts(true);
          await waitMSec(10);
          await this.setRts(false);
        } else {
          await this.setDtr(true);
          await waitMSec(10);
          await this.setDtr(false);
        }
        // Fm Silicon Doc:
        //   Unless preempted by a program in a SPI memory chip with a pull-up resistor on P60 (SPI_CK), the
        //     serial loader becomes active within 15ms of reset being released.
        //
        //   If nothing sent, and Edge Module default switch settings, the prop will boot in 142 mSec
        //
        // NO wait yields a 102 mSec delay on my mac Studio
        await waitMSec(15); // at least a  15 mSec delay, yields a 230mSec delay when 2nd wait above is 100 mSec
        await this.write(`> ${requestPropType}\r`); // > triggers P2 autobaud
        // drain() now called inside write() for guaranteed delivery
      } catch (error) {
        this.logMessage(`* requestPropellerVersion() ERROR: ${JSON.stringify(error, null, 2)}`);
      }
    }
    return didCheck;
  }

  public async waitForPortOpen(): Promise<boolean> {
    this.logConsoleMessage(`[USB OPEN] waitForPortOpen() started - polling isOpen status`);
    return new Promise((resolve, reject) => {
      let attempts = 0;
      const maxAttempts = 2000 / 30; // 2 seconds / 30 ms

      const intervalId = setInterval(async () => {
        const isOpen = this._serialPort.isOpen;
        // Log every 10th attempt to avoid flooding
        if (attempts % 10 === 0) {
          this.logConsoleMessage(`[USB OPEN] Poll attempt ${attempts}/${maxAttempts}: isOpen = ${isOpen}`);
        }

        if (isOpen) {
          this.logConsoleMessage(`[USB OPEN] Port is OPEN! Resolving waitForPortOpen()`);
          clearInterval(intervalId);
          resolve(true);
        } else if (attempts >= maxAttempts) {
          this.logConsoleMessage(`[USB OPEN] TIMEOUT after ${attempts} attempts - port never opened`);
          clearInterval(intervalId);
          reject(new Error('Port did not open within 2 seconds'));
        } else {
          attempts++;
        }
      }, 30); // Check every 30ms
    });
  }

  /*
  private async downloadNew(uint8Bytes: Uint8Array) {
    const byteCount: number = uint8Bytes.length;
    const base64String: string = Buffer.from(uint8Bytes).toString('base64');
    this.dumpStringHex(base64String, 'builtin64');
  }

  private dumpBufferHex(uint6Buffer: Uint8Array, callerId: string) {
    //
    const byteCount: number = uint6Buffer.length;
    /// dump hex and ascii data
    let displayOffset: number = 0;
    let currOffset = 0;
    this.logMessage(`-- -------- ${callerId} ------------------ --`);
    while (displayOffset < byteCount) {
      let hexPart = '';
      let asciiPart = '';
      const remainingBytes = byteCount - displayOffset;
      const lineLength = remainingBytes > 16 ? 16 : remainingBytes;
      for (let i = 0; i < lineLength; i++) {
        const byteValue = uint6Buffer[currOffset + i];
        hexPart += byteValue.toString(16).padStart(2, '0').toUpperCase() + ' ';
        asciiPart += byteValue >= 0x20 && byteValue <= 0x7e ? String.fromCharCode(byteValue) : '.';
      }
      const offsetPart = displayOffset.toString(16).padStart(5, '0').toUpperCase();

      this.logMessage(`${offsetPart}- ${hexPart.padEnd(48, ' ')}  '${asciiPart}'`);
      currOffset += lineLength;
      displayOffset += lineLength;
    }
    this.logMessage(`-- -------- -------- ------------------ --`);
  }

  private dumpStringHex(uint6Buffer: string, callerId: string) {
    //
    const byteCount: number = uint6Buffer.length;
    let displayOffset: number = 0;
    let currOffset = 0;
    this.logMessage(`-- -------- ${callerId} ------------------ --`);
    while (displayOffset < byteCount) {
      let hexPart = '';
      let asciiPart = '';
      const remainingBytes = byteCount - displayOffset;
      const lineLength = remainingBytes > 16 ? 16 : remainingBytes;
      for (let i = 0; i < lineLength; i++) {
        const byteValue = uint6Buffer.charCodeAt(currOffset + i);
        hexPart += byteValue.toString(16).padStart(2, '0').toUpperCase() + ' ';
        asciiPart += byteValue >= 0x20 && byteValue <= 0x7e ? String.fromCharCode(byteValue) : '.';
      }
      const offsetPart = displayOffset.toString(16).padStart(5, '0').toUpperCase();

      this.logMessage(`${offsetPart}- ${hexPart.padEnd(48, ' ')}  '${asciiPart}'`);
      currOffset += lineLength;
      displayOffset += lineLength;
    }
    this.logMessage(`-- -------- -------- ------------------ --`);
  }
  */

  public async drain(): Promise<void> {
    this.logMessage(`--> Tx drain`);
    return new Promise((resolve, reject) => {
      this._serialPort.drain((err) => {
        if (err) reject(err);
        else {
          this.logMessage(`--> Tx {empty}`);
          resolve();
        }
      });
    });
  }

  private async setDtr(value: boolean): Promise<void> {
    this.logConsoleMessage(`[USB] INTERNAL setDtr(${value})`);
    return new Promise((resolve, reject) => {
      // Drive BOTH lines explicitly. serialport's set() merges the caller's
      // object over defaults of { dtr: true, rts: true } (@serialport/stream
      // defaultSetFlags), so `set({ dtr })` silently ASSERTS RTS as a side
      // effect — and `set({ rts })` silently asserts DTR. Passing the other
      // line's tracked value keeps it where we left it.
      this._serialPort.set({ dtr: value, rts: this._rtsValue }, (err) => {
        if (err) {
          this.logSystemEvent(`DTR: ERROR:${err.name} - ${err.message}`);
          reject(err);
        } else {
          this._dtrValue = value;
          // Channel internals, not run narrative. LOGGING-STANDARDS.md puts "DTR/RTS
          // resets" in the always-live bucket, and that is the RESET EVENT — the
          // `[DTR RESET]` line mainWindow emits once. This is the individual line
          // transition that implements it, and a single reset drives several, so an
          // ordinary run printed a column of bare `DTR: true/false` at the user.
          // Same reclassification already applied to reopenPortFresh() above.
          this.logChannelDiag(`DTR: ${value}`);
          // Force a drain to ensure the command is sent
          this._serialPort.drain((drainErr) => {
            if (drainErr) {
              this.logConsoleMessage(`[USB] DTR drain error: ${drainErr}`);
            }
            resolve();
          });
        }
      });
    });
  }

  private async setRts(value: boolean): Promise<void> {
    this.logConsoleMessage(`[USB] INTERNAL setRts(${value})`);
    return new Promise((resolve, reject) => {
      // Drive BOTH lines explicitly — see the note in setDtr(): a partial set()
      // asserts the omitted line rather than leaving it alone.
      this._serialPort.set({ rts: value, dtr: this._dtrValue }, (err) => {
        if (err) {
          this.logSystemEvent(`RTS: ERROR:${err.name} - ${err.message}`);
          reject(err);
        } else {
          this._rtsValue = value;
          this.logChannelDiag(`RTS: ${value}`); // see the note in setDtr()
          resolve();
        }
      });
    });
  }

  private limitForVerLetter(idLetter: string): number {
    let desiredvalue: number = 0;
    if (idLetter === 'A') {
      desiredvalue = 0x100000;
    } else if (idLetter === 'B') {
      desiredvalue = 0x040000;
    } else if (idLetter === 'C') {
      desiredvalue = 0x008000;
    } else if (idLetter === 'D') {
      desiredvalue = 0x020000;
    } else if (idLetter === 'E') {
      desiredvalue = 0x080000;
    } else if (idLetter === 'F') {
      desiredvalue = 0x100000;
    } else if (idLetter === 'G') {
      desiredvalue = 0x100000;
    }
    return desiredvalue;
  }

  private descriptionForVerLetter(idLetter: string): string {
    let desiredInterp: string = '?unknown-propversion?';
    // Note: Spec indicates "Au" for revision A silicon (production)
    // We use the first letter for version identification
    if (idLetter === 'A') {
      desiredInterp = 'P2X8C4M64P Rev A - 8 cogs, 512KB hub, 64 smart pins (production silicon)';
    } else if (idLetter === 'B') {
      desiredInterp = 'FPGA - 4 cogs, 256KB hub, 12 smart pins 63..60/7..0, 80MHz';
    } else if (idLetter === 'C') {
      desiredInterp = 'unsupported';
    } else if (idLetter === 'D') {
      desiredInterp = 'unsupported';
    } else if (idLetter === 'E') {
      desiredInterp = 'FPGA - 4 cogs, 512KB hub, 18 smart pins 63..62/15..0, 80MHz';
    } else if (idLetter === 'F') {
      desiredInterp = 'unsupported';
    } else if (idLetter === 'G') {
      desiredInterp = 'P2X8C4M64P Rev B/C - 8 cogs, 512KB hub, 64 smart pins';
    }
    return desiredInterp;
  }

  private dumpBytes(bytes: Uint8Array, startOffset: number, maxBytes: number, dumpId: string) {
    /// dump hex and ascii data
    let displayOffset: number = 0;
    let currOffset = startOffset;
    const byteCount = bytes.length > maxBytes ? maxBytes : bytes.length;
    this.logMessage(`-- -------- ${dumpId} ------------------ --`);
    while (displayOffset < byteCount) {
      let hexPart = '';
      let asciiPart = '';
      const remainingBytes = byteCount - displayOffset;
      const lineLength = remainingBytes > 16 ? 16 : remainingBytes;
      for (let i = 0; i < lineLength; i++) {
        const byteValue = bytes[currOffset + i];
        hexPart += byteValue.toString(16).padStart(2, '0').toUpperCase() + ' ';
        asciiPart += byteValue >= 0x20 && byteValue <= 0x7e ? String.fromCharCode(byteValue) : '.';
      }
      const offsetPart = displayOffset.toString(16).padStart(5, '0').toUpperCase();

      this.logMessage(`${offsetPart}- ${hexPart.padEnd(48, ' ')}  '${asciiPart}'`);
      currOffset += lineLength;
      displayOffset += lineLength;
    }
    this.logMessage(`-- -------- ${'-'.repeat(dumpId.length)} ------------------ --`);
    this.logMessage(`-- ${bytes.length} Bytes --`);
  }

  public logMessage(message: string): void {
    if (this.context.runEnvironment.loggingEnabled) {
      // USB serial status messages are system diagnostics, should go to console
      this.context.logger.forceLogMessage(message);
    }
  }

  /**
   * Serial events that are ALWAYS logged — the run narrative, not developer diagnostics.
   *
   * TWO DISTINCT MECHANISMS, do not conflate them:
   *
   *  1. **Developer, file-by-file diagnostics** — `runEnvironment.loggingEnabled` (which
   *     gates logMessage() above) and the per-file `ENABLE_CONSOLE_LOG` consts. These are
   *     deliberately OFF and are switched on by hand, for one file at a time, while
   *     diagnosing that file. They are noisy by design. **Leave them off.**
   *
   *  2. **System advice** — DTR/RTS resets, download start/success/fail, the P2 handshake
   *     result. LOGGING-STANDARDS.md classifies these as *always live*: they are what a
   *     user or agent needs to understand what a run did, and what makes a failure
   *     diagnosable from a captured log without a special build.
   *
   * This method serves (2). It must not be used for (1) — anything high-volume or
   * file-internal belongs behind logMessage()/ENABLE_CONSOLE_LOG instead.
   */
  private logSystemEvent(message: string): void {
    this.context.logger.forceLogMessage(message);
  }

  /**
   * Serial-CHANNEL troubleshooting detail, emitted only under `--diag-serial`.
   *
   * Distinct from logSystemEvent() above: the spec's "system advice" bucket (DTR/RTS
   * resets, download start/success/fail) is always live because it is the run narrative.
   * The step-by-step internals of the P2 handshake are not — they are only interesting
   * when the channel itself is being diagnosed, and --diag-serial exists so they never
   * ride along in ordinary runs. Deliberately NOT tied to -d/--debug, which is reached
   * for too casually to carry channel internals.
   *
   * Also distinct from the per-file developer toggles (runEnvironment.loggingEnabled and
   * the per-file ENABLE_CONSOLE_LOG consts), which stay hand-flipped and off.
   */
  private logChannelDiag(message: string): void {
    if (this.context.runEnvironment.serialDiagnostics) {
      this.context.logger.forceLogMessage(message);
    }
  }
}
