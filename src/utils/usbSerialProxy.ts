/** @format */

// src/utils/usbSerialProxy.ts
//
// [#31] Main-thread stand-in for UsbSerial. Forks an Electron UtilityProcess (serialIoHost)
// that OWNS the port in its own process — required because @serialport's native poller binds to
// uv_default_loop(), so it can only run correctly on a process's own main loop, NOT a
// worker_threads Worker (which crashes). The utility process drains the driver off the main
// process's loop and forwards every chunk; this proxy re-emits them as 'data' so MainWindow's
// existing handleSerialRx path is unchanged.
//
// Presents the consumed UsbSerial surface: async methods are RPC'd to the host and return a
// Promise; synchronous getters are served from a cache the host keeps fresh; the EventEmitter
// 'data' surface is preserved. This is the production serial path (always used).

import { EventEmitter } from 'events';
import * as path from 'path';
import * as fs from 'fs';
import type { Context } from './context';
import { UsbSerial } from './usb.serial';
import type { P1LoadResult } from './p1Exchange';

interface ChecksumStatus {
  verified: boolean;
  valid: boolean;
  response: string;
}

export class UsbSerialProxy extends EventEmitter {
  private child: any;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void }>();
  private outbox: any[] = []; // calls buffered until the host says 'hello' + we've sent init
  private hostReady = false; // host has constructed UsbSerial ('ready')
  private helloSeen = false;
  // True once we deliberately kill the host (close()/shutdown). The host then exits with a
  // non-zero (signal) code, which is EXPECTED — distinguish it from a genuine host crash so a
  // shutdown that races an in-flight op (e.g. a download) doesn't surface a scary error. The
  // rejection reason for pending ops is marked accordingly. [serial teardown-race]
  private intentionalClose = false;
  // Handshake watchdog. Every RPC issued before 'hello' is parked in `outbox` by send(), and RPC
  // promises carry no timeout of their own — so a host that neither greets us nor exits leaves the
  // FIRST call (waitForPortOpen, from MainWindow.openSerialPort) unsettled FOREVER. openSerialPort
  // then never returns, the Downloader is never created, and a CLI-initiated download dies quietly
  // in waitForConnectionReady's timeout with nothing printed anywhere: no port, no reset, no
  // P2 output, no error, exit 0. Bound the handshake so that failure is reported instead of hung.
  // The host posts 'hello' at module top level as soon as its listener attaches, so a real startup
  // is effectively instantaneous; this window only has to outlast a cold first launch — an
  // AV-scanned Windows one, or a Raspberry Pi loading Electron and the serialport addon from a
  // cold SD card (its main window alone took >8 s). Expiry is fatal to the session, so be generous.
  // MainWindow.CONNECT_OPEN_TIMEOUT_MS must stay above this plus the 2 s open poll.
  private static readonly HELLO_TIMEOUT_MS = 30000;
  private helloTimer: ReturnType<typeof setTimeout> | undefined;
  // Set once the host is known to be unusable (never greeted us, or exited). Latching it lets
  // call() reject immediately instead of parking yet another promise nobody will ever settle —
  // the same leak the 'exit' handler already drains for calls issued BEFORE the exit.
  private hostFailed: Error | undefined;

  private cached: {
    currentBaudRate: number;
    downloadBaudRate: number;
    checksumStatus: ChecksumStatus;
    isDownloading: boolean;
  } = {
    currentBaudRate: 0,
    downloadBaudRate: 0,
    checksumStatus: { verified: false, valid: false, response: '' },
    isDownloading: false
  };

  constructor(ctx: Context, deviceNode: string) {
    super();
    this.cached.currentBaudRate = UsbSerial.desiredCommsBaudRate;

    // utilityProcess is only available in the Electron main process.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { utilityProcess } = require('electron');
    const hostPath = UsbSerialProxy.resolveHostPath();

    const initMessage = {
      kind: 'init',
      deviceNode,
      baudRate: UsbSerial.desiredCommsBaudRate,
      runEnvironment: {
        loggingEnabled: (ctx as any).runEnvironment?.loggingEnabled,
        rtsOverride: (ctx as any).runEnvironment?.rtsOverride,
        controlLine: (ctx as any).runEnvironment?.controlLine,
        resetOnConnection: (ctx as any).runEnvironment?.resetOnConnection,
        matchVendorOnly: (ctx as any).runEnvironment?.matchVendorOnly,
        // MUST be forwarded: the serial layer runs in this worker, so a flag missing
        // from this whitelist is silently false there — the exact class of bug that
        // kept the channel invisible.
        serialDiagnostics: (ctx as any).runEnvironment?.serialDiagnostics
      }
    };

    this.child = utilityProcess.fork(hostPath, [], { stdio: 'inherit', serviceName: 'pnut-serial-io' });

    this.helloTimer = setTimeout(() => {
      if (this.helloSeen) return;
      this.failHost(new Error(`serial host did not start within ${UsbSerialProxy.HELLO_TIMEOUT_MS}ms (${hostPath})`));
    }, UsbSerialProxy.HELLO_TIMEOUT_MS);
    // Never let the watchdog itself hold the process open on a clean exit. [unref your poll timers]
    this.helloTimer.unref?.();

    this.child.on('message', (msg: any) => this.onMessage(ctx, initMessage, msg));
    this.child.on('exit', (code: number) => {
      // A deliberate close()/shutdown kills the host (non-zero signal exit) — that is expected,
      // not a crash. Only flag an UNEXPECTED exit, and tag the pending-op rejection so callers
      // (e.g. the downloader during a scripted shutdown) can treat it as benign teardown rather
      // than a hard failure.
      if (code !== 0 && !this.intentionalClose) {
        console.error(`[SERIAL-PROXY] serial utility process exited UNEXPECTEDLY code=${code}`);
      }
      const reason = this.intentionalClose
        ? 'serial host closed (shutdown)'
        : 'serial utility process exited';
      const err: any = new Error(reason);
      err.serialHostClosed = true;
      err.intentionalClose = this.intentionalClose;
      // Latch BEFORE draining, so any call issued after this point fails fast rather than
      // parking a promise in a map nobody drains again.
      this.hostFailed = err;
      if (this.helloTimer) {
        clearTimeout(this.helloTimer);
        this.helloTimer = undefined;
      }
      for (const [, p] of this.pending) p.reject(err);
      this.pending.clear();
      this.outbox = [];
    });
  }

  private static resolveHostPath(): string {
    const candidates = [
      path.join(__dirname, 'workers/serialIoHost.bundled.js'),
      path.join(__dirname, '../workers/serialIoHost.bundled.js'),
      path.join(__dirname, '../../workers/serialIoHost.bundled.js'),
      path.join(process.cwd(), 'dist/workers/serialIoHost.bundled.js'),
      path.join(__dirname, 'workers/serialIoHost.js'),
      path.join(process.cwd(), 'dist/workers/serialIoHost.js')
    ];
    return candidates.find((p) => fs.existsSync(p)) || candidates[0];
  }

  private onMessage(ctx: Context, initMessage: any, msg: any): void {
    switch (msg?.kind) {
      case 'hello':
        // Host's listener is attached — now it's safe to send init, then flush buffered calls.
        this.helloSeen = true;
        if (this.helloTimer) {
          clearTimeout(this.helloTimer);
          this.helloTimer = undefined;
        }
        this.child.postMessage(initMessage);
        for (const m of this.outbox) this.child.postMessage(m);
        this.outbox = [];
        break;
      case 'ready':
        this.hostReady = true;
        break;
      case 'result': {
        // Apply the piggybacked state BEFORE settling. The awaiting continuation runs as a
        // microtask off this resolve — ahead of every later port message — so a caller that
        // does `await port.download(); port.getChecksumStatus()` must see the post-call
        // snapshot here or it will never see it in time. See snapshotState() in the host for
        // the defect this ordering fixes (a verified download reported as unverified).
        if (msg.state) Object.assign(this.cached, msg.state);
        const p = this.pending.get(msg.id);
        if (p) {
          this.pending.delete(msg.id);
          if (msg.ok) p.resolve(msg.value);
          else p.reject(new Error(msg.error));
        } else {
          console.warn(`[SERIAL-PROXY] result id=${msg.id} had NO pending promise (id mismatch?)`);
        }
        break;
      }
      case 'data':
        this.emit('data', Buffer.from(msg.data));
        break;
      case 'state':
        Object.assign(this.cached, msg.state);
        break;
      case 'log': {
        // The serial layer runs in the UtilityProcess, so EVERYTHING it logs —
        // port open/close, DTR/RTS transitions, the P2 download handshake — used
        // to land only on ctx.logger (the app console). On a packaged GUI build
        // that goes nowhere the user can see, which is why a Windows download
        // failure produced a debug log with no serial events in it at all.
        //
        // Per LOGGING-STANDARDS ("system advice ... DTR/RTS resets" = always
        // live), these belong in the debug log. Emit them so MainWindow can put
        // them there; keep the console path too.
        const text = (msg.args || []).join(' ');
        try {
          (ctx as any).logger?.forceLogMessage?.(text);
        } catch {
          /* ignore */
        }
        this.emit('hostLog', text);
        break;
      }
      case 'fatal':
        console.error(`[SERIAL-PROXY] serial host FATAL: ${msg.error}`);
        this.emit('error', new Error(msg.error));
        break;
    }
  }

  /**
   * Mark the host unusable and fail everything waiting on it. Used by the handshake watchdog;
   * the 'exit' handler does the same inline with its own teardown-aware reason string.
   */
  private failHost(error: Error): void {
    if (this.hostFailed) return;
    (error as any).serialHostClosed = true;
    this.hostFailed = error;
    console.error(`[SERIAL-PROXY] ${error.message}`);
    for (const [, p] of this.pending) p.reject(error);
    this.pending.clear();
    this.outbox = [];
    // Surface it to MainWindow, which turns it into a visible connection failure.
    this.emit('error', error);
  }

  private send(message: any): void {
    if (this.helloSeen) this.child.postMessage(message);
    else this.outbox.push(message); // buffer until host listener is up (avoids lost messages)
  }

  private call(method: string, ...args: any[]): Promise<any> {
    // The host is already known dead — reject now. Parking this promise would leave it unsettled
    // for the life of the process, because the drain in the 'exit' handler has already run.
    if (this.hostFailed) return Promise.reject(this.hostFailed);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ kind: 'call', id, method, args });
    });
  }

  private fire(method: string, ...args: any[]): void {
    this.send({ kind: 'call', id: 0, method, args });
  }

  // --- async methods (RPC to the host) ---
  public changeBaudRate(baud: number): Promise<void> {
    this.cached.currentBaudRate = baud;
    return this.call('changeBaudRate', baud);
  }
  public clearGarbageBytes(discardMs?: number): Promise<number> {
    return this.call('clearGarbageBytes', discardMs);
  }
  public drain(): Promise<void> {
    return this.call('drain');
  }
  public flushReceiveBuffer(): Promise<void> {
    return this.call('flushReceiveBuffer');
  }
  public setDTR(value: boolean): Promise<void> {
    return this.call('setDTR', value);
  }
  public setRTS(value: boolean): Promise<void> {
    return this.call('setRTS', value);
  }
  public toggleDTR(): Promise<void> {
    return this.call('toggleDTR');
  }
  public toggleRTS(): Promise<void> {
    return this.call('toggleRTS');
  }
  public waitForPortOpen(): Promise<boolean> {
    return this.call('waitForPortOpen');
  }
  public write(value: string | Buffer): Promise<void> {
    return this.call('write', value);
  }
  public deviceIsPropellerV2(): Promise<boolean> {
    return this.call('deviceIsPropellerV2');
  }
  public download(uint8Bytes: Uint8Array, needsP2ChecksumVerify: boolean): Promise<void> {
    return this.call('download', uint8Bytes, needsP2ChecksumVerify);
  }
  public downloadP1(request: { image: Uint8Array; toEeprom: boolean; runBaud: number }): Promise<P1LoadResult> {
    // The host reports a failed load in its result. A rejection means the host itself has gone.
    return this.call('downloadP1', request).catch((error: any) => ({
      ok: false,
      stage: 'connect',
      message: error?.message ?? String(error)
    }));
  }
  public downloadNoCheck(uint8Bytes: Uint8Array): Promise<void> {
    return this.call('downloadNoCheck', uint8Bytes);
  }

  public async close(): Promise<void> {
    // Mark BEFORE anything so the host's exit (from close/kill below) is recognized as a
    // deliberate teardown, not a crash — see the 'exit' handler.
    this.intentionalClose = true;
    try {
      await this.call('close');
    } catch {
      /* host may already be gone */
    }
    try {
      this.child.kill();
    } catch {
      /* ignore */
    }
  }

  // --- synchronous setters (fire-and-forget; FIFO keeps ordering) ---
  public setShuttingDown(value: boolean): void {
    this.fire('setShuttingDown', value);
  }
  public setIgnoreFrontTraffic(value: boolean): void {
    this.fire('setIgnoreFrontTraffic', value);
  }
  public setDownloadBaudRate(baud: number): void {
    this.cached.downloadBaudRate = baud;
    this.fire('setDownloadBaudRate', baud);
  }
  public setResetLine(line: 'DTR' | 'RTS'): void {
    this.fire('setResetLine', line);
  }

  // --- synchronous getters (served from host-pushed cache) ---
  public getCurrentBaudRate(): number {
    return this.cached.currentBaudRate;
  }
  public getDownloadBaudRate(): number {
    return this.cached.downloadBaudRate;
  }
  public getChecksumStatus(): ChecksumStatus {
    return this.cached.checksumStatus;
  }
  public isDownloading(): boolean {
    return this.cached.isDownloading;
  }
}
