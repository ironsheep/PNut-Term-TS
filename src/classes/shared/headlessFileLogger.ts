/**
 * HeadlessFileLogger - File-only logging for headless mode
 *
 * This is a simplified logger that writes directly to a file without
 * any GUI components. Used by HeadlessController when running without
 * Electron windows (for CI/AI agent automation).
 *
 * Pattern adapted from LoggerWindow's file I/O, but without:
 * - BrowserWindow creation
 * - IPC communication
 * - Render queue / DOM updates
 * - UI batching
 */

import * as fs from 'fs';
import * as path from 'path';
import { Context } from '../../utils/context';
import { ensureDirExists, getFormattedDateTime, getFormattedDateTimeISO } from '../../utils/files';
import { endSessionEscIndex, formatEndSessionLine } from './endSessionSentinel';

// Developer console tracing for the headless log's own plumbing. Off for releases (G7).
// The headless RUN NARRATIVE (log path, end-marker hit, log closed) is NOT gated — in
// headless mode that output is the feedback loop an agent or CI script reads.
const ENABLE_CONSOLE_LOG: boolean = false;

export class HeadlessFileLogger {
  private context: Context;
  private logFilePath: string = '';
  private logFile: fs.WriteStream | null = null;
  private writeBuffer: string[] = [];
  private writeTimer: NodeJS.Timeout | null = null;
  private logFileReady: boolean = false;
  private pendingLogMessages: string[] = [];

  // Why the capture can no longer be trusted, or null while it can. Sticky: the FIRST
  // reason wins, because that is the one that explains everything after it.
  //
  // The contract this serves: exit 0 means the captured data is complete and trustworthy.
  // Every path that loses bytes used to report itself with a bare console.error and let
  // the run exit 0 anyway — a CI script saw success and a log with holes in it. Anything
  // that sets this makes the run non-zero (FlushTimeout) AND says so out loud, in the
  // console and in the log itself.
  private captureFault: string | null = null;

  // Buffering configuration
  private readonly WRITE_INTERVAL_MS = 100; // Flush every 100ms
  private readonly MAX_BUFFER_SIZE = 4096; // Force flush at 4KB

  // Line reassembly: accumulate partial USB chunks until CR/LF confirms a complete line
  private lineAccumulator: string = '';
  private lineFlushTimer: NodeJS.Timeout | null = null;
  private readonly LINE_FLUSH_TIMEOUT_MS = 50; // Flush partial lines after 50ms idle
  // Safety bound on an unterminated line — the idle timer cannot rescue a stream that never
  // pauses, so this is the only backstop against unbounded accumulation (see logMessage).
  private static readonly MAX_UNTERMINATED_LINE_BYTES = 64 * 1024;
  // Bounded look at a line's head for DEBUG_END_SESSION (longest real form is 29 bytes).
  private static readonly END_SESSION_HEAD_CHARS = 64;

  // Callback for end-marker detection
  private onEndMarkerDetected: (() => void) | null = null;
  private endMarkers: string[] = [];
  // The same markers as byte strings, the form the serial text is searched in (see logMessage).
  private endMarkerBytes: string[] = [];
  private markerSearchBuffer: string = ''; // Rolling buffer for cross-chunk marker detection
  private maxMarkerLength: number = 0;
  // The run's end (a marker or DEBUG_END_SESSION) is announced once. Serial data that
  // arrives after it, while the port is still open, is still logged.
  private endFired: boolean = false;
  // DEBUG_END_SESSION seen with no line ending yet: the CR LF that follows it belongs to it.
  private swallowSentinelEol: boolean = false;
  // Bytes of serial text written since the last line ending. Non-zero at close means the
  // P2's last line had no line ending, and the log says so.
  private unterminatedTailBytes: number = 0;

  // Settles once the header is written (or the file has failed). close() waits on it, so a
  // run that ends before the file opens still gets everything it buffered.
  private ready: Promise<void> = Promise.resolve();

  constructor(context: Context) {
    this.context = context;

    // Set up end-markers if configured
    if (context.runEnvironment.headlessEndMarker) {
      this.endMarkers = context.runEnvironment.headlessEndMarker;
      this.endMarkerBytes = this.endMarkers.map((m) => HeadlessFileLogger.toByteString(m));
      this.maxMarkerLength = Math.max(...this.endMarkerBytes.map((m) => m.length));
    }
  }

  /**
   * Text the program writes about itself (system lines, warnings) as a byte string: its
   * UTF-8 encoding, one character per byte. Serial data arrives in that form already.
   */
  private static toByteString(text: string): string {
    return Buffer.from(text, 'utf8').toString('latin1');
  }

  /**
   * Initialize the log file
   */
  public initialize(): void {
    this.initializeLogFile();
  }

  /**
   * Set callback for when end-marker is detected in output
   */
  public setEndMarkerCallback(callback: () => void): void {
    this.onEndMarkerDetected = callback;
  }

  /**
   * Initialize log file for capturing debug output
   */
  private initializeLogFile(): void {
    try {
      // Use context-based log directory with user preferences
      const logsDir = this.context.getLogDirectory();
      if (ENABLE_CONSOLE_LOG) console.log('[HEADLESS] Creating logs directory at:', logsDir);
      ensureDirExists(logsDir);

      // Generate timestamped filename
      const timestamp = getFormattedDateTime();
      const basename = 'headless';
      this.logFilePath = path.join(logsDir, `${basename}_${timestamp}.log`);
      if (ENABLE_CONSOLE_LOG) console.log('[HEADLESS] Log file path:', this.logFilePath);

      // Create write stream. The handlers below use this local, never `this.logFile`,
      // which close() releases.
      const stream = fs.createWriteStream(this.logFilePath, { flags: 'a' });
      this.logFile = stream;
      let settleReady: () => void = () => undefined;
      this.ready = new Promise<void>((resolve) => (settleReady = resolve));

      // Wait for the stream to be ready before writing
      stream.once('open', (fd) => {
        // Write header
        stream.write(`=== Headless Mode Session Started at ${getFormattedDateTimeISO()} ===\n`);
        // Record the exact build that produced this log. LOGGING-STANDARDS.md
        // requires this of EVERY session, and headless logs are the agent/CI
        // feedback loop — they need it most. Only the GUI logger had it.
        stream.write(`PNut-Term-TS: v${APP_VERSION}\n`);
        stream.write(`Mode: Headless (no GUI)\n`);
        if (this.endMarkers.length > 0) {
          stream.write(`End Markers: ${this.endMarkers.map((m) => `"${m}"`).join(', ')}\n`);
        }
        if (this.context.runEnvironment.headlessTimeout) {
          stream.write(`Timeout: ${this.context.runEnvironment.headlessTimeout} seconds\n`);
        }
        stream.write(`=====================================\n\n`, (err) => {
          if (err) {
            // logFileReady stays false, so EVERY later message queues in
            // pendingLogMessages and is never flushed: an empty log, and (before this)
            // exit 0. The log cannot report its own failure, so the console and the
            // exit code have to carry it.
            this.markCaptureFault(`log header could not be written (${err.message}) — the log file is empty`);
          } else {
            // Sync to disk
            try {
              fs.fsyncSync(fd);
            } catch (syncErr) {
              console.error('[HEADLESS] Failed to sync log file:', syncErr);
            }

            // Mark log file as ready and flush any pending messages
            this.logFileReady = true;
            this.flushPendingMessages();
          }
          settleReady();
        });
      });

      // Handle stream errors. `on`, not `once`: a stream that errors repeatedly (a full
      // disk, a yanked volume) reported only its FIRST error and then went quiet, which
      // reads exactly like a healthy log.
      stream.on('error', (err) => {
        this.markCaptureFault(`log write stream error (${err.message}) — this log is missing data`);
        settleReady(); // a stream that failed to open never fires 'open'
      });

      console.log('[HEADLESS] Log file initialized:', this.logFilePath);
    } catch (error) {
      this.markCaptureFault(`log file could not be created (${error}) — nothing was captured`);
    }
  }

  /**
   * Record that the capture is no longer complete. First reason wins; always loud.
   */
  private markCaptureFault(reason: string): void {
    if (this.captureFault !== null) {
      return; // already compromised — do not bury the original cause under its aftershocks
    }
    this.captureFault = reason;
    console.error(`[HEADLESS] LOG CAPTURE COMPROMISED: ${reason}`);
  }

  /**
   * The reason the capture is untrustworthy, or null if it is complete.
   * HeadlessController reads this at shutdown to decide the exit code.
   */
  public getCaptureFault(): string | null {
    return this.captureFault;
  }

  /**
   * Get the path to the current log file
   */
  public getLogFilePath(): string {
    return this.logFilePath;
  }

  /**
   * Log serial data, given as a BYTE STRING: one character per received byte
   * (`buffer.toString('latin1')`), so every byte reaches the file exactly as received.
   * Decoding each chunk as UTF-8 instead turned every byte that is not valid UTF-8, and
   * every multi-byte character split across two reads, into U+FFFD.
   *
   * Reassembles arbitrary USB chunks into complete lines before writing,
   * so each log entry corresponds to a logical line (CR/LF terminated).
   *
   * Every chunk is written in full, including the one that carries the end marker or
   * DEBUG_END_SESSION, and so is anything that arrives after the end while the port is
   * still open. The end itself is announced once, after the lines that came with it.
   */
  public logMessage(message: string): void {
    if (this.swallowSentinelEol) {
      // DEBUG_END_SESSION's own CR LF, which arrived after the line was already written.
      let eol = 0;
      while (eol < message.length && eol < 2 && (message[eol] === '\r' || message[eol] === '\n')) {
        eol++;
      }
      message = message.substring(eol);
      if (message.length > 0 || eol === 2) {
        this.swallowSentinelEol = false;
      }
      if (message.length === 0) {
        return;
      }
    }

    // Check for end-markers using rolling buffer to handle markers split across chunks
    // (serial data arrives in arbitrary-sized chunks that can split marker strings).
    // The hit is only noted here; it is acted on below, once this chunk is in the log.
    let markerHit: string | null = null;
    if (!this.endFired && this.endMarkerBytes.length > 0 && this.onEndMarkerDetected) {
      this.markerSearchBuffer += message;

      const hitIndex = this.endMarkerBytes.findIndex((marker) => this.markerSearchBuffer.includes(marker));
      if (hitIndex >= 0) {
        markerHit = this.endMarkers[hitIndex];
        this.markerSearchBuffer = '';
      } else if (this.markerSearchBuffer.length > this.maxMarkerLength * 2) {
        // Keep only enough tail to detect markers split across the next chunk boundary
        this.markerSearchBuffer = this.markerSearchBuffer.slice(-(this.maxMarkerLength - 1));
      }
    }

    // Accumulate text and extract complete lines (terminated by \n or \r\n).
    //
    // Everything before `scanFrom` has already been searched and holds no '\n', so only the
    // newly-appended text can contain one. Rescanning from index 0 on every chunk is quadratic
    // in the accumulated size the moment a stream arrives WITHOUT line terminators — a long run
    // of binary DEBUG payload does exactly that. The headed logger hit precisely this and froze
    // the app for minutes (see loggerWin.writeToLog); this is the same defect on the headless
    // path, where there is no UI to reveal it — it would simply appear to hang.
    const scanFrom = this.lineAccumulator.length;
    this.lineAccumulator += message;

    // Reset idle timer on every chunk
    if (this.lineFlushTimer) {
      clearTimeout(this.lineFlushTimer);
      this.lineFlushTimer = null;
    }

    // Extract and write all complete lines
    let newlineIdx: number = this.lineAccumulator.indexOf('\n', scanFrom);
    while (newlineIdx !== -1) {
      // Extract line including the \n
      const line = this.lineAccumulator.substring(0, newlineIdx + 1);
      this.lineAccumulator = this.lineAccumulator.substring(newlineIdx + 1);
      if (!this.writeIfEndSessionSentinel(line)) {
        this.writeSerialText(line);
      }
      newlineIdx = this.lineAccumulator.indexOf('\n');
    }

    // A sentinel with no CR LF after it ends the run now, not after the idle flush.
    if (this.writeIfEndSessionSentinel(this.lineAccumulator)) {
      this.lineAccumulator = '';
      this.swallowSentinelEol = true;
    }

    // The marker's chunk is in the log; a marker in an unterminated tail goes in with it,
    // so the marker always precedes the line announcing it.
    if (markerHit !== null) {
      this.flushLineAccumulator();
      console.log(`[HEADLESS] End marker "${markerHit}" detected!`);
      this.fireEnd(`End marker "${markerHit}" detected - initiating shutdown`);
      return;
    }

    // HARD BOUND: a stream that never presents a line terminator must not accumulate forever.
    // The idle timer cannot rescue it — while data keeps arriving the timer keeps being reset.
    if (this.lineAccumulator.length >= HeadlessFileLogger.MAX_UNTERMINATED_LINE_BYTES) {
      this.writeSerialText(this.lineAccumulator);
      this.lineAccumulator = '';
    }

    // If there's remaining text without a newline, start idle timer to flush it
    if (this.lineAccumulator.length > 0) {
      this.lineFlushTimer = setTimeout(() => this.flushLineAccumulator(), this.LINE_FLUSH_TIMEOUT_MS);
    }
  }

  /**
   * Announce the end of the run (once) and hand it to the controller.
   */
  private fireEnd(systemLine: string): void {
    if (this.endFired) {
      return;
    }
    this.endFired = true;
    this.logSystem(systemLine);
    if (this.onEndMarkerDetected) {
      this.onEndMarkerDetected();
    }
  }

  /**
   * DEBUG(DEBUG_END_SESSION) ends the run with no flag needed (PNut parity,
   * DebugUnit.pas:196): the line "CogN  [ts  ]ESC", with or without CR LF after it.
   * Writes the line as "CogN  <END_SESSION>" and, the first time, ends the run.
   * Returns true when the line was the sentinel (and has been written).
   */
  private writeIfEndSessionSentinel(line: string): boolean {
    // The sentinel sits at the START of the line, and its longest form
    // ("CogN  $XXXX_XXXX_XXXX_XXXX  " + ESC) is 29 bytes. Look at a bounded head only:
    // this runs on the line accumulator for every chunk, and converting the whole
    // accumulator each time is quadratic on an unterminated stream (stream-shape I1).
    if (line.charCodeAt(0) !== 0x43 /* 'C' */) {
      return false;
    }
    const head = line.length > HeadlessFileLogger.END_SESSION_HEAD_CHARS
      ? line.substring(0, HeadlessFileLogger.END_SESSION_HEAD_CHARS)
      : line;
    // The text is a byte string, so latin1 gives back exactly the received bytes.
    const bytes = new Uint8Array(Buffer.from(head, 'latin1'));
    if (endSessionEscIndex(bytes) < 0) {
      return false;
    }
    this.writeSerialText(`${formatEndSessionLine(bytes)}\r\n`);
    if (!this.endFired) {
      console.log('[HEADLESS] DEBUG_END_SESSION received');
    }
    this.fireEnd('DEBUG_END_SESSION received - initiating shutdown');
    return true;
  }

  /**
   * Write serial text and track whether the P2's output currently ends mid-line.
   */
  private writeSerialText(text: string): void {
    this.writeToLog(text);
    const last = text.charCodeAt(text.length - 1);
    if (last === 0x0a || last === 0x0d) {
      this.unterminatedTailBytes = 0;
    } else {
      this.unterminatedTailBytes += text.length;
    }
  }

  /**
   * Flush any partial line remaining in the accumulator (on idle timeout or shutdown)
   */
  private flushLineAccumulator(): void {
    if (this.lineFlushTimer) {
      clearTimeout(this.lineFlushTimer);
      this.lineFlushTimer = null;
    }
    if (this.lineAccumulator.length > 0) {
      this.writeSerialText(this.lineAccumulator);
      this.lineAccumulator = '';
    }
  }

  /**
   * Log a system message (not from serial data)
   */
  public logSystem(message: string): void {
    this.writeToLog(HeadlessFileLogger.toByteString(`[SYSTEM] ${message}`));
  }

  /**
   * Log a warning message
   */
  public logWarning(message: string): void {
    this.writeToLog(HeadlessFileLogger.toByteString(`[WARNING] ${message}`));
    // Also output to console for visibility
    console.warn(`[HEADLESS WARNING] ${message}`);
  }

  /**
   * Log an error message
   */
  public logError(message: string): void {
    this.writeToLog(HeadlessFileLogger.toByteString(`[ERROR] ${message}`));
    console.error(`[HEADLESS ERROR] ${message}`);
  }

  /**
   * Log a rejected window command (debug window creation attempt in headless mode)
   */
  public logRejectedWindow(windowType: string, windowName: string): void {
    const message = `Window creation rejected (headless mode): ${windowType} "${windowName}"`;
    this.logWarning(message);
  }

  /**
   * Log a rejected debugger packet (416-byte debugger packet in headless mode)
   */
  public logRejectedDebugger(cogId: number): void {
    const message = `Debugger packet rejected (headless mode): COG ${cogId}`;
    this.logWarning(message);
  }

  /**
   * Write message to log file (buffered for performance). `message` is a byte string.
   */
  private writeToLog(message: string): void {
    const timestamp = getFormattedDateTimeISO();
    // Strip trailing CR/LF — line reassembly in logMessage() ensures single logical lines
    const cleanMessage = message.replace(/[\r\n]+$/, '');
    const logEntry = `[${timestamp}] ${cleanMessage}\n`;

    if (this.logFileReady && this.logFile) {
      // Log file is ready - write normally
      this.writeBuffer.push(logEntry);

      // Schedule write if not already scheduled
      if (!this.writeTimer) {
        this.writeTimer = setTimeout(() => this.flushWriteBuffer(), this.WRITE_INTERVAL_MS);
      }

      // Force flush if buffer is getting large
      if (this.writeBuffer.join('').length > this.MAX_BUFFER_SIZE) {
        this.flushWriteBuffer();
      }
    } else {
      // Log file not ready yet - buffer the message for later
      this.pendingLogMessages.push(logEntry);

      // Limit buffer size to prevent memory issues. Reaching here at all means the log
      // file never became ready; the splice below DESTROYS captured output, so it is a
      // capture fault, not a warning.
      if (this.pendingLogMessages.length > 1000) {
        this.pendingLogMessages.splice(0, 100);
        this.markCaptureFault('log file never became writable — buffered output is being discarded');
      }
    }
  }

  /**
   * Flush pending messages that were buffered during log file initialization
   */
  private flushPendingMessages(): void {
    if (this.pendingLogMessages.length > 0) {
      if (ENABLE_CONSOLE_LOG)
        console.log(`[HEADLESS] Flushing ${this.pendingLogMessages.length} pending messages to log file`);

      // Add all pending messages to the write buffer
      this.writeBuffer.push(...this.pendingLogMessages);

      // Clear the pending buffer
      this.pendingLogMessages = [];

      // Force immediate flush
      this.flushWriteBuffer();
    }
  }

  /**
   * Flush write buffer to disk
   */
  private flushWriteBuffer(): void {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }

    if (this.writeBuffer.length === 0) {
      return;
    }

    if (!this.logFile || this.logFile.destroyed || !this.logFile.writable) {
      // There IS buffered output and there is no longer anywhere to put it. Silently
      // returning here is how a run ended with its tail missing and still reported 0.
      this.markCaptureFault(
        `${this.writeBuffer.length} buffered log line(s) could not be written — the stream is closed`
      );
      return;
    }

    // The buffer holds byte strings: latin1 turns each character back into its one byte.
    const data = Buffer.from(this.writeBuffer.join(''), 'latin1');
    this.writeBuffer = [];

    // Async write with error handling
    this.logFile.write(data, (err) => {
      if (err) {
        this.markCaptureFault(`log write failed (${err.message}) — this log is missing data`);
      }
    });
  }

  /**
   * Close the log file gracefully. Returns a promise that resolves only after
   * the write stream has fully flushed and closed — the log is the product, so
   * callers must await this before exiting or the tail of the log is truncated.
   */
  public async close(): Promise<void> {
    // A run can end before the file has opened. Everything logged so far is waiting in
    // pendingLogMessages, and it goes in once the header is down.
    await this.ready;

    // Flush any partial line waiting for more data
    this.flushLineAccumulator();

    // The P2's last line had no line ending. It is in the log as received; say so, so a
    // reader does not take a cut-off line for a lost one, or the reverse.
    if (this.unterminatedTailBytes > 0) {
      this.logSystem(
        `The P2's last line had no line ending (${this.unterminatedTailBytes} bytes); it is logged above as received`
      );
      this.unterminatedTailBytes = 0;
    }

    // Flush any remaining buffered data
    this.flushWriteBuffer();

    return new Promise<void>((resolve) => {
      if (this.logFile) {
        // Stamp the verdict INTO the log. A log that is missing data must say so in the
        // artifact itself — the exit code is gone the moment the shell moves on, and a
        // console line is gone with the terminal. This is the only copy that persists.
        if (this.captureFault !== null) {
          this.logFile.write(`\n*** WARNING: THIS LOG IS INCOMPLETE — ${this.captureFault} ***\n`);
        }
        // Write session footer
        this.logFile.write(`\n=== Headless Mode Session Ended at ${getFormattedDateTimeISO()} ===\n`);

        // Close the stream; end() flushes all pending writes before 'finish'.
        const stream = this.logFile;
        this.logFile = null;
        this.logFileReady = false;
        stream.end(() => {
          console.log('[HEADLESS] Log file closed:', this.logFilePath);
          resolve();
        });
      } else {
        resolve();
      }
    });
  }
}
