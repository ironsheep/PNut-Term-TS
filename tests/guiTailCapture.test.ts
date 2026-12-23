/** @format */

/**
 * Everything the chip sends before a GUI run ends belongs in its log, and one shutdown at a time
 * saves the files. The real window, extraction worker, router, logger and log file; only Electron
 * and the serial port are stand-ins. Runs in real time, because the worker does.
 */

import { jest } from '@jest/globals';

jest.mock('electron', () => {
  Object.defineProperty(process, 'versions', { value: { ...process.versions, electron: '0.0.0-test' } });
  return {
    app: {
      on: jest.fn(),
      whenReady: jest.fn(() => new Promise(() => undefined)),
      quit: jest.fn(),
      exit: jest.fn(),
      getPath: jest.fn().mockReturnValue('/tmp')
    },
    BrowserWindow: jest.fn(() => createMockBrowserWindow()),
    Menu: { buildFromTemplate: jest.fn(), setApplicationMenu: jest.fn() },
    MenuItem: jest.fn(),
    dialog: { showSaveDialog: jest.fn(), showMessageBox: jest.fn() },
    screen: {
      getPrimaryDisplay: jest.fn().mockReturnValue({ workAreaSize: { width: 1920, height: 1080 } }),
      getAllDisplays: jest.fn().mockReturnValue([])
    },
    ipcMain: { on: jest.fn(), once: jest.fn(), removeListener: jest.fn(), removeAllListeners: jest.fn() }
  };
});
jest.mock('../src/utils/usb.serial');
jest.mock('../src/utils/usbSerialProxy');

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { app, BrowserWindow } from 'electron';

import { MainWindow } from '../src/classes/mainWindow';
import { LoggerWindow } from '../src/classes/loggerWin';
import { WindowRouter } from '../src/classes/shared/windowRouter';
import { SHUTDOWN_DRAIN_TIMEOUT_MS } from '../src/utils/exitCodes';
import { createMockBrowserWindow } from './shared/mockHelpers';
import { setupDebugWindowTests } from './shared/debugWindowTestUtils';

const MARKER = 'Cog0  END_SESSION\r\n';

let window: any;
let folder: string;
let cleanup: () => void;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const exit = (): jest.Mock => (app as any).exit;

async function open(logOpenWaitMs = 200): Promise<void> {
  const setup = setupDebugWindowTests({ windowType: 'term', displayName: 'Tail' });
  cleanup = setup.cleanup;
  const context: any = setup.mockContext;
  context.runEnvironment = {
    selectedPropPlug: '',
    ideMode: false,
    loggingEnabled: false,
    exitOnEndSession: true,
    headlessEndMarker: ['END_SESSION']
  };
  context.currentFolder = folder;
  context.getLogDirectory = () => folder;
  context.logger = new Proxy({}, { get: () => () => undefined });
  window = new MainWindow(context);
  window.mainWindow = createMockBrowserWindow();
  window.createLoggerWindow();
  await new Promise<void>((resolve) => {
    const worker = window.serialProcessor.getComponents().workerExtractor;
    if (worker.getStats().workerReady) resolve();
    else worker.once('workerReady', () => resolve());
  });
  if (logOpenWaitMs) await sleep(logOpenWaitMs);
}

const receive = (text: string): void => window.handleSerialRx(Buffer.from(text, 'latin1'));

/** The log's lines from the chip, without the time stamps, the header and the application's notes. */
async function log(): Promise<{ lines: string[]; whole: string }> {
  await LoggerWindow.logFileClosed;
  const names = fs.readdirSync(folder).filter((name) => name.endsWith('.log'));
  expect(names).toHaveLength(1);
  const whole = fs.readFileSync(path.join(folder, names[0]), 'latin1');
  const lines = whole
    .split('\n')
    .map((line) => /^\[[^\]]+\] (.*)$/.exec(line)?.[1])
    .filter((line): line is string => line !== undefined && !line.startsWith('[') && !line.includes('Debug logger'));
  return { lines, whole };
}

/** A display window with a save that takes `ms`; `saved` turns true once it is complete. */
function slowSave(ms: number): { saved: boolean; closedUnsaved: boolean } {
  const state = { saved: false, closedUnsaved: false };
  let saving: Promise<boolean> | undefined;
  window.displays['slow'] = {
    flushPending: () => (saving ??= sleep(ms).then(() => (state.saved = true))),
    closeDebugWindow: () => {
      if (!state.saved) state.closedUnsaved = true;
    }
  };
  return state;
}

async function shutdownStarted(): Promise<void> {
  for (let i = 0; i < 300 && !window.shutdownPromise; i++) await sleep(5);
  expect(window.shutdownPromise).toBeDefined();
}

// A shutdown arms a last-resort exit and never cancels it, because in the application the
// process is gone by then. Here the process goes on, and it would call exit() in a later test.
let lastResortExits: NodeJS.Timeout[] = [];

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pnut-tail-'));
  jest.clearAllMocks();
  const realSetTimeout = global.setTimeout;
  jest.spyOn(global, 'setTimeout').mockImplementation(((run: () => void, ms?: number, ...args: []) => {
    const timer = realSetTimeout(run, ms, ...args);
    if (ms !== undefined && ms > SHUTDOWN_DRAIN_TIMEOUT_MS) lastResortExits.push(timer);
    return timer;
  }) as typeof setTimeout);
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
  await window.serialProcessor.getComponents().workerExtractor.shutdown();
  (LoggerWindow as any).instance?.closeDebugWindow();
  await LoggerWindow.logFileClosed;
  WindowRouter.resetInstance();
  cleanup();
  jest.restoreAllMocks();
  lastResortExits.forEach(clearTimeout);
  lastResortExits = [];
  fs.rmSync(folder, { recursive: true, force: true });
});

test('output after the marker, in the same read, is in the log', async () => {
  await open();
  receive(`Cog0  one\r\n${MARKER}Cog0  two\r\nthree\r\n`);
  await shutdownStarted();
  await window.shutdownPromise;
  expect((await log()).lines).toEqual(['Cog0  one', 'Cog0  END_SESSION', 'Cog0  two', 'three']);
  expect(window.shutdownExitCode).toBe(0);
});

test('a marker in plain terminal output ends the run, and its line is in the log', async () => {
  await open();
  receive('one\r\nEND_SESSION\r\ntwo\r\n');
  await shutdownStarted();
  await window.shutdownPromise;
  expect((await log()).lines).toEqual(['one', 'END_SESSION', 'two']);
  expect(window.shutdownExitCode).toBe(0);
});

test.each([
  ['with no line ending', ['results\r\nEND_SESSION'], 'END_SESSION'],
  ['cut in two by a pause', ['results\r\nEND_', 'SESSION\r\n'], 'END_SESSION'],
  ['cut in two, late in a long line', [`results\r\n${'.'.repeat(300)}END_SES`, 'SION'], `${'.'.repeat(300)}END_SESSION`]
])('a marker in plain terminal output %s ends the run', async (_name, reads, line) => {
  await open();
  for (const read of reads) {
    receive(read);
    await sleep(150);
  }
  await shutdownStarted();
  await window.shutdownPromise;
  expect((await log()).lines).toEqual(['results', line]);
  expect(window.shutdownExitCode).toBe(0);
});

test.each([
  ['on two lines', (): void => receive('\r\n')],
  ['with a cog line between them', (): void => receive('Cog0  x\r\n')],
  ['with a reset between them', (): void => void window.serialProcessor.onDTRReset()]
])('the halves of a marker phrase %s do not end the run', async (_name, between) => {
  await open();
  receive('END_');
  await sleep(150);
  between();
  await sleep(150);
  receive('SESSION\r\n');
  await sleep(150);
  expect(window.shutdownPromise).toBeUndefined();
});

test('a prompt is in the terminal and the log before its line ends, and its answer joins it', async () => {
  await open();
  receive('Enter a number: ');
  await sleep(400);
  expect(window.pstGrid[0].join('').trimEnd()).toBe('Enter a number:');
  const [name] = fs.readdirSync(folder).filter((file) => file.endsWith('.log'));
  expect(fs.readFileSync(path.join(folder, name), 'latin1')).toMatch(/\] Enter a number: $/);

  receive('42\r\nthanks\r\nName? ');
  await sleep(150);
  receive('Cog0  busy\r\nAda\r\n');
  await sleep(150);
  receive(MARKER);
  await shutdownStarted();
  await window.shutdownPromise;
  expect(window.pstGrid.slice(0, 3).map((row: string[]) => row.join('').trimEnd())).toEqual([
    'Enter a number: 42',
    'thanks',
    'Name? Ada'
  ]);
  expect((await log()).lines).toEqual([
    'Enter a number: 42',
    'thanks',
    'Name? ',
    'Cog0  busy',
    'Ada',
    'Cog0  END_SESSION'
  ]);
});

test('output arriving in later reads is in the log, to a last line with no ending', async () => {
  await open();
  receive(`Cog0  one\r\n${MARKER}`);
  await shutdownStarted();
  receive('Cog0  two\r\nthr');
  await sleep(30);
  receive('ee\r\nlast, no ending');
  await window.shutdownPromise;
  const { lines, whole } = await log();
  expect(lines).toEqual(['Cog0  one', 'Cog0  END_SESSION', 'Cog0  two', 'three', 'last, no ending']);
  expect(whole).not.toContain('may be missing');
});

test('a burst of many lines after the marker arrives whole and in order', async () => {
  await open();
  const burst = Array.from({ length: 3000 }, (_, i) => `line ${i} ${'x'.repeat(i % 60)}`);
  receive(MARKER + burst.join('\r\n') + '\r\n');
  await shutdownStarted();
  await window.shutdownPromise;
  expect((await log()).lines).toEqual(['Cog0  END_SESSION', ...burst]);
});

test('a second marker during the wait neither restarts it nor shuts down twice', async () => {
  await open();
  receive(MARKER);
  await shutdownStarted();
  const first = window.shutdownPromise;
  receive(`Cog0  two\r\n${MARKER}Cog0  three\r\n`);
  await first;
  expect(window.shutdownPromise).toBe(first);
  expect(window.mainWindow.close).toHaveBeenCalledTimes(1);
  expect((await log()).lines).toEqual(['Cog0  END_SESSION', 'Cog0  two', 'Cog0  END_SESSION', 'Cog0  three']);
});

test('a marker before the log file is open loses nothing', async () => {
  await open(0);
  receive(`Cog0  one\r\n${MARKER}`);
  await shutdownStarted();
  await window.shutdownPromise;
  const { lines, whole } = await log();
  expect(lines).toEqual(['Cog0  one', 'Cog0  END_SESSION']);
  expect(whole.match(/Session Started/g)).toHaveLength(1);
});

test.each([
  ['before it is created', 0],
  ['while it is opening', 1]
])('a log closed %s holds its header and the lines waiting for it', async (_when, opening) => {
  await open(0);
  const logger = window.debugLoggerWindow;
  logger.logSystemMessage('waiting');
  if (opening) {
    clearTimeout(logger.openLogTimer);
    logger.openLogTimer = null;
    logger.initializeLogFile();
  }
  logger.closeDebugWindow();
  await sleep(50);
  const { whole } = await log();
  expect(whole.match(/Session Started/g)).toHaveLength(1);
  expect(whole).toContain('waiting\n');
  expect(whole.indexOf('waiting')).toBeLessThan(whole.indexOf('Session Ended'));
});

test.each([
  ['Ctrl-C', (): void => void window.gracefulShutdown('SIGINT'), 0],
  [
    'a fatal display error',
    (): void => void window.windowRouter.emit('fatalDisplayError', { windowId: 'x', message: 'twice' }),
    4
  ]
])('%s ends the wait, and a slow save still completes', async (_what, stop, code) => {
  await open();
  const save = slowSave(300);
  receive(MARKER);
  await shutdownStarted();
  const chip = setInterval(() => receive('Cog0  more\r\n'), 5);
  const began = Date.now();
  stop();
  await window.shutdownPromise;
  clearInterval(chip);
  expect(Date.now() - began).toBeLessThan(450); // the save alone, not the 500 ms wait before it
  expect(save).toEqual({ saved: true, closedUnsaved: false });
  expect(window.shutdownExitCode).toBe(code);
});

test('closing the window during the wait is put off until a slow save completes', async () => {
  await open();
  window.createApplicationMenu = jest.fn();
  window.setupApplicationMenu();
  const onClose = window.mainWindow.on.mock.calls.find(([event]: [string]) => event === 'close')[1];
  const save = slowSave(300);
  receive(MARKER);
  await shutdownStarted();
  const event = { preventDefault: jest.fn() };
  onClose(event);
  expect(event.preventDefault).toHaveBeenCalled();
  await window.shutdownPromise;
  expect(save).toEqual({ saved: true, closedUnsaved: false });
  expect(window.mainWindow.close).toHaveBeenCalledTimes(1);
  const last = { preventDefault: jest.fn() };
  onClose(last); // the shutdown's own close is let through
  expect(last.preventDefault).not.toHaveBeenCalled();
});

test('output arriving while the extractor is being emptied is in the log', async () => {
  await open();
  const burst = Array.from({ length: 3000 }, (_, i) => `line ${i}`);
  window.serialProcessor.getComponents().workerExtractor.once('drained', () => {
    receive('Cog0  late\r\nlate, no ending');
  });
  receive(MARKER + burst.join('\r\n') + '\r\n');
  await shutdownStarted();
  await window.shutdownPromise;
  const { lines, whole } = await log();
  expect(lines).toEqual(['Cog0  END_SESSION', ...burst, 'Cog0  late', 'late, no ending']);
  expect(whole).not.toContain('may be missing');
});

test('an internal error once the program has ended does not change the exit code', async () => {
  await open();
  receive(MARKER);
  await shutdownStarted();
  expect(window.isShuttingDown).toBe(false); // still receiving
  expect(window.reportInternalError()).toBe(0);
  await window.shutdownPromise;
});

/** Register the application's own handlers, and have closing the window do what Electron does. */
function wireExit(): (name: string, ...args: unknown[]) => void {
  window.initialize();
  window.createApplicationMenu = jest.fn();
  window.setupApplicationMenu();
  const appHandlers = (app.on as jest.Mock).mock.calls as [string, (...args: unknown[]) => void][];
  const emit = (name: string, ...args: unknown[]): void =>
    appHandlers.filter(([event]) => event === name).forEach(([, handler]) => handler(...args));
  const onClose = window.mainWindow.on.mock.calls.find(([event]: [string]) => event === 'close')[1];
  window.mainWindow.close = jest.fn(() => {
    let prevented = false;
    onClose({ preventDefault: () => (prevented = true) });
    if (!prevented) emit('window-all-closed');
  });
  return emit;
}

/** What the log file held at the moment the process would have ended. */
async function logAtExit(): Promise<string> {
  let held = '';
  exit().mockImplementation(() => {
    const name = fs.readdirSync(folder).find((file) => file.endsWith('.log'))!;
    held ||= fs.readFileSync(path.join(folder, name), 'latin1');
  });
  for (let i = 0; i < 600 && !exit().mock.calls.length; i++) await sleep(5);
  expect(exit()).toHaveBeenCalledTimes(1);
  return held;
}

test('the process ends only after the port is closed and the whole log is on disk', async () => {
  await open();
  wireExit();
  const order: string[] = [];
  window._serialPort = {
    setShuttingDown: jest.fn(),
    removeAllListeners: jest.fn(),
    close: async () => {
      await sleep(20);
      order.push('port closed');
    }
  };
  const file = window.debugLoggerWindow.logFile;
  const end = file.end.bind(file);
  file.end = (done: () => void) => setTimeout(() => end(done), 100); // a slow disk
  receive(`${MARKER}after\r\n`);
  const held = await logAtExit();
  expect(order).toEqual(['port closed']);
  expect(held).toContain('after\n');
  expect(held).toContain('Session Ended');
  expect(file.closed || file.writableFinished).toBe(true);
  expect(exit()).toHaveBeenCalledWith(0);
});

test('Quit saves what is in flight, and keeps the exit code of a crash', async () => {
  await open();
  const emit = wireExit();
  const save = slowSave(200);
  expect(window.reportInternalError()).toBe(70);
  const event = { preventDefault: jest.fn() };
  emit('before-quit', event);
  expect(event.preventDefault).toHaveBeenCalled();
  expect(await logAtExit()).toContain('Session Ended');
  expect(save).toEqual({ saved: true, closedUnsaved: false });
  expect(exit()).toHaveBeenCalledWith(70);
});

test('a Help window left open is closed too, once the saves are complete', async () => {
  await open();
  const save = slowSave(100);
  let savedFirst = false;
  const help = { isDestroyed: () => false, destroy: jest.fn(() => (savedFirst = save.saved)) };
  window.mainWindow.destroy = jest.fn();
  (BrowserWindow as any).getAllWindows = () => [window.mainWindow, help];
  try {
    await window.gracefulShutdown('quit');
  } finally {
    delete (BrowserWindow as any).getAllWindows;
  }
  expect(help.destroy).toHaveBeenCalledTimes(1);
  expect(savedFirst).toBe(true);
  expect(window.mainWindow.destroy).not.toHaveBeenCalled();
  expect(window.mainWindow.close).toHaveBeenCalledTimes(1);
});

test('a second caller of the drain waits for the first', async () => {
  await open();
  const save = slowSave(200);
  void window.drainPendingData();
  await window.drainPendingData();
  expect(save.saved).toBe(true);
});

test('a chip that never stops ends the wait at its limit, and the log says so', async () => {
  await open();
  receive(MARKER);
  await shutdownStarted();
  const began = Date.now();
  const chip = setInterval(() => receive('Cog0  more\r\n'), 5);
  await window.shutdownPromise;
  clearInterval(chip);
  expect(Date.now() - began).toBeGreaterThanOrEqual(450);
  expect(Date.now() - began).toBeLessThan(1400);
  expect((await log()).whole).toContain('still sending when the shutdown stopped listening; output may be missing');
});

test('an extractor that never empties ends the wait at its limit, and the log says so', async () => {
  await open();
  window.serialProcessor.getComponents().workerExtractor.worker.postMessage = jest.fn();
  receive(MARKER);
  await shutdownStarted();
  const began = Date.now();
  await window.shutdownPromise;
  expect(Date.now() - began).toBeGreaterThanOrEqual(900);
  expect(Date.now() - began).toBeLessThan(1400);
  expect((await log()).whole).toContain('had not been processed; output may be missing');
});

test.each([
  ['125', 0, 125],
  ['the failure already decided', 3, 3]
])('a shutdown that hangs is ended with %s', async (_what, decided, code) => {
  await open();
  jest.useFakeTimers();
  try {
    window.shutdownExitCode = decided;
    window.displays = { stuck: { flushPending: () => new Promise(() => undefined) } };
    void window.gracefulShutdown('SIGTERM');
    await jest.advanceTimersByTimeAsync(SHUTDOWN_DRAIN_TIMEOUT_MS + 5999);
    expect(exit()).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(2);
    expect(exit()).toHaveBeenCalledWith(code);
  } finally {
    jest.useRealTimers();
  }
});
