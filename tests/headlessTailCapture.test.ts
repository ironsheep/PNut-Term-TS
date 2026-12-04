/** @format */

/**
 * Every byte the P2 sends before the port closes belongs in the headless log.
 *
 * The headless log is what an agent or CI script reads to judge a run, and the end of a
 * run is where the verdict usually is: "N passed", a final status, the marker itself. The
 * ways the end of a capture went missing, each pinned below:
 *
 *   - the chunk that carried the end marker was never written (the marker check returned
 *     before the chunk reached the line buffer), so the marker line and every line that
 *     shared its USB read vanished;
 *   - once a shutdown began, every later byte was dropped, so output still in flight when
 *     the marker, the timeout or Ctrl-C landed never arrived;
 *   - the log was decoded one chunk at a time as UTF-8: any byte that is not valid UTF-8,
 *     and any multi-byte character split across two reads, became U+FFFD;
 *   - a close() before the log file opened lost everything buffered so far, and the
 *     late 'open' handler then dereferenced the stream close() had already released;
 *   - DEBUG_END_SESSION discarded the rest of its chunk, and the end could fire again
 *     for every later chunk.
 *
 * And the case that is not a loss but must not look like one: a run whose last bytes have
 * no line ending. That tail is written, and the log says it had no line ending.
 */

jest.mock('../src/utils/usb.serial', () => {
  const UsbSerial: any = jest.fn().mockImplementation(() => ({}));
  UsbSerial.setCommBaudRate = jest.fn();
  UsbSerial.desiredCommsBaudRate = 2_000_000;
  return { UsbSerial, __esModule: true };
});

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { HeadlessController } from '../src/classes/headlessController';
import { HeadlessFileLogger } from '../src/classes/shared/headlessFileLogger';
import { ExitCode } from '../src/utils/exitCodes';

let scratchDir: string;

function makeContext(overrides: Record<string, unknown> = {}): any {
  return {
    runEnvironment: {
      selectedPropPlug: '/dev/ttyTEST',
      controlLine: 'DTR',
      debugBaudrate: 2_000_000,
      debugBaudRateFromCLI: false,
      downloadBaudRateFromCLI: false,
      usbTrafficLogging: false,
      ...overrides
    },
    getLogDirectory: () => scratchDir,
    logger: { logMessage: jest.fn(), errorMsg: jest.fn(), verboseMsg: jest.fn(), debugMsg: jest.fn() }
  };
}

async function untilReady(logger: HeadlessFileLogger): Promise<void> {
  for (let i = 0; i < 100 && (logger as any).logFileReady !== true; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A real logger writing to the scratch dir, with an end callback that counts. */
async function openLogger(endMarkers?: string[]): Promise<{ logger: HeadlessFileLogger; ended: jest.Mock }> {
  const logger = new HeadlessFileLogger(makeContext(endMarkers ? { headlessEndMarker: endMarkers } : {}));
  const ended = jest.fn();
  logger.setEndMarkerCallback(ended);
  logger.initialize();
  await untilReady(logger);
  return { logger, ended };
}

async function closeAndRead(logger: HeadlessFileLogger): Promise<Buffer> {
  await logger.close();
  return fs.readFileSync(logger.getLogFilePath());
}

/** Index of `needle` in the log, failing loudly if it is missing. */
function at(log: string, needle: string): number {
  const i = log.indexOf(needle);
  if (i < 0) {
    throw new Error(`"${needle}" is not in the log:\n${log}`);
  }
  return i;
}

/** A controller logger stand-in. */
function makeControllerLogger(): any {
  return {
    initialize: jest.fn(),
    setEndMarkerCallback: jest.fn(),
    logSystem: jest.fn(),
    logError: jest.fn(),
    logMessage: jest.fn(),
    getLogFilePath: () => '/tmp/test.log',
    getCaptureFault: jest.fn().mockReturnValue(null),
    close: jest.fn().mockResolvedValue(undefined)
  };
}

beforeEach(() => {
  scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pnut-tail-'));
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(scratchDir, { recursive: true, force: true });
});

describe('the end marker: its own chunk reaches the log', () => {
  it('writes every line of the marker chunk, in order, before the shutdown note', async () => {
    const { logger, ended } = await openLogger(['END_SESSION']);
    logger.logMessage('result A\r\nresult B\r\nEND_SESSION\r\n');
    const log = (await closeAndRead(logger)).toString('utf8');

    expect(at(log, 'result A')).toBeLessThan(at(log, 'result B'));
    expect(at(log, 'result B')).toBeLessThan(at(log, '] END_SESSION'));
    expect(at(log, '] END_SESSION')).toBeLessThan(at(log, 'End marker "END_SESSION" detected'));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('writes a marker that arrives in an unterminated tail', async () => {
    const { logger, ended } = await openLogger(['DONE']);
    logger.logMessage('ok\r\nALL TESTS DONE');
    const log = (await closeAndRead(logger)).toString('utf8');

    expect(at(log, 'ALL TESTS DONE')).toBeLessThan(at(log, 'End marker "DONE" detected'));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('writes a marker split across two reads', async () => {
    const { logger, ended } = await openLogger(['END_SESSION']);
    logger.logMessage('summary 7/7\r\nEND_SE');
    logger.logMessage('SSION\r\n');
    const log = (await closeAndRead(logger)).toString('utf8');

    expect(log).toContain('summary 7/7');
    // One log line, reassembled — not "END_SE" flushed on its own and "SSION" dropped.
    expect(at(log, '] END_SESSION\n')).toBeLessThan(at(log, 'End marker "END_SESSION" detected'));
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('ends once, and still logs what the P2 sends after the marker', async () => {
    const { logger, ended } = await openLogger(['DONE']);
    logger.logMessage('DONE\r\n');
    logger.logMessage('late line\r\n');
    logger.logMessage('DONE again\r\n');
    const log = (await closeAndRead(logger)).toString('utf8');

    expect(ended).toHaveBeenCalledTimes(1);
    expect(log).toContain('late line');
    expect(log).toContain('DONE again');
  });
});

describe('DEBUG_END_SESSION', () => {
  it('logs the lines that share its chunk, on both sides, and ends once', async () => {
    const { logger, ended } = await openLogger();
    logger.logMessage('Cog0  before\r\nCog0  \x1b\r\nCog0  after\r\n');
    logger.logMessage('Cog0  \x1b\r\n');
    const log = (await closeAndRead(logger)).toString('utf8');

    expect(at(log, 'Cog0  before')).toBeLessThan(at(log, '<END_SESSION>'));
    expect(at(log, '<END_SESSION>')).toBeLessThan(at(log, 'Cog0  after'));
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe('the bytes are the bytes', () => {
  it('writes non-UTF-8 bytes and a character split across reads exactly as received', async () => {
    const { logger } = await openLogger();
    // 0xFF and 0x80 are not valid UTF-8 anywhere; C3 A9 is "é", split across two reads.
    logger.logMessage(Buffer.from([0x41, 0xff, 0x80, 0xc3]).toString('latin1'));
    logger.logMessage(Buffer.from([0xa9, 0x0d, 0x0a]).toString('latin1'));
    const log = await closeAndRead(logger);

    expect(log.includes(Buffer.from([0x41, 0xff, 0x80, 0xc3, 0xa9, 0x0a]))).toBe(true);
    expect(log.includes(Buffer.from([0xef, 0xbf, 0xbd]))).toBe(false); // no U+FFFD anywhere
  });

  it('still writes the log’s own messages as UTF-8', async () => {
    const { logger } = await openLogger();
    logger.logSystem('café — ok');
    const log = await closeAndRead(logger);

    expect(log.includes(Buffer.from('café — ok', 'utf8'))).toBe(true);
  });

  it('hands the logger one character per received byte', () => {
    const controller = new HeadlessController(makeContext());
    const logger = makeControllerLogger();
    (controller as any).logger = logger;
    const bytes = Buffer.from([0x43, 0xc3, 0xff, 0x80, 0x0d, 0x0a]);

    (controller as any).handleSerialData(bytes);

    const passed: string = logger.logMessage.mock.calls[0][0];
    expect(Buffer.from(passed, 'latin1').equals(bytes)).toBe(true);
  });
});

describe('a last line with no line ending', () => {
  it('is written at close, and the log says it had no line ending', async () => {
    const { logger } = await openLogger();
    logger.logMessage('line one\r\nfinal tail');
    const log = (await closeAndRead(logger)).toString('utf8');

    expect(at(log, 'final tail')).toBeLessThan(at(log, 'no line ending'));
    expect(log).toMatch(/no line ending \(10 bytes\)/);
  });

  it('is not called out when the run ends on a line ending', async () => {
    const { logger } = await openLogger();
    logger.logMessage('line one\r\nline two\r\n');
    const log = (await closeAndRead(logger)).toString('utf8');

    expect(log).not.toMatch(/no line ending/);
  });
});

describe('a close before the log file has opened', () => {
  it('loses nothing and does not throw', async () => {
    const logger = new HeadlessFileLogger(makeContext());
    logger.initialize();
    logger.logMessage('early line\r\n'); // before the stream's 'open'
    await logger.close();
    await new Promise((resolve) => setTimeout(resolve, 50)); // let any late handler run

    const log = fs.readFileSync(logger.getLogFilePath(), 'utf8');
    expect(at(log, 'Headless Mode Session Started')).toBeLessThan(at(log, 'early line'));
    expect(at(log, 'early line')).toBeLessThan(at(log, 'Headless Mode Session Ended'));
    expect(logger.getCaptureFault()).toBeNull();
  });
});

describe('the controller keeps capturing until the port closes', () => {
  function startShutdown(code: number = ExitCode.OK): {
    controller: any;
    logger: any;
    port: any;
    run: Promise<number>;
  } {
    const controller: any = new HeadlessController(makeContext());
    const logger = makeControllerLogger();
    const port = { setShuttingDown: jest.fn(), close: jest.fn().mockResolvedValue(undefined) };
    controller.logger = logger;
    controller.serialPort = port;
    const run = new Promise<number>((resolve) => (controller.resolveRun = resolve));
    controller.beginShutdown(code, 'End marker detected');
    return { controller, logger, port, run };
  }

  it('logs data that arrives after the shutdown begins, then closes the port', async () => {
    const { controller, logger, port, run } = startShutdown();

    expect(port.close).not.toHaveBeenCalled();
    controller.handleSerialData(Buffer.from('in flight\r\n'));

    await expect(run).resolves.toBe(ExitCode.OK);
    expect(logger.logMessage).toHaveBeenCalledWith('in flight\r\n');
    expect(port.close).toHaveBeenCalledTimes(1);
  });

  it('closes the port when the P2 never goes quiet, and says output was cut off', async () => {
    const { controller, logger, port, run } = startShutdown(ExitCode.RunTimeout);
    const feeder = setInterval(() => controller.handleSerialData(Buffer.from('more\r\n')), 5);
    const started = Date.now();

    try {
      await expect(run).resolves.toBe(ExitCode.RunTimeout);
    } finally {
      clearInterval(feeder);
    }
    expect(Date.now() - started).toBeLessThan(3000);
    expect(port.close).toHaveBeenCalledTimes(1);
    expect(logger.logSystem).toHaveBeenCalledWith(expect.stringMatching(/still transmitting/));
  });
});
