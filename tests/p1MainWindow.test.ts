/** @format */

/**
 * The main window loading a Propeller 1: the real window, downloader and serial class, against the
 * simulated boot ROM. The serial class runs in this process, where the app puts it in its own.
 */

import { jest } from '@jest/globals';

jest.mock('serialport', () => ({
  __esModule: true,
  SerialPort: (jest.requireActual('./fixtures/serialPortFixture') as any).FakeSerialPort
}));
jest.mock('../src/utils/usbSerialProxy', () => ({
  __esModule: true,
  UsbSerialProxy: (jest.requireActual('../src/utils/usb.serial') as any).UsbSerial
}));
jest.mock('electron', () => {
  // mainWindow.ts loads electron, and registers its message handlers, only under Electron.
  Object.defineProperty(process, 'versions', { value: { ...process.versions, electron: '0.0.0-test' } });
  return {
    app: {
      on: jest.fn(),
      whenReady: jest.fn(() => Promise.resolve()),
      quit: jest.fn(),
      getPath: jest.fn().mockReturnValue('/tmp')
    },
    BrowserWindow: jest.fn(() => createMockBrowserWindow()),
    Menu: { buildFromTemplate: jest.fn(), setApplicationMenu: jest.fn() },
    MenuItem: jest.fn(),
    dialog: { showSaveDialog: jest.fn(), showOpenDialog: jest.fn(), showMessageBox: jest.fn() },
    screen: { getPrimaryDisplay: jest.fn().mockReturnValue({ workAreaSize: { width: 1920, height: 1080 } }) },
    ipcMain: { on: jest.fn(), once: jest.fn(), removeAllListeners: jest.fn() }
  };
});
jest.mock('../src/classes/preferencesDialog');
jest.mock('../src/classes/loggerWin', () => ({ LoggerWindow: { getInstance: jest.fn() } }));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { dialog, ipcMain } from 'electron';

import { MainWindow } from '../src/classes/mainWindow';
import { LoggerWindow } from '../src/classes/loggerWin';
import { ExtractionCore } from '../src/classes/shared/extractionCore';
import { SharedCircularBuffer } from '../src/classes/shared/sharedCircularBuffer';
import { SharedMessagePool } from '../src/classes/shared/sharedMessagePool';
import { WindowRouter } from '../src/classes/shared/windowRouter';
import { UsbSerial } from '../src/utils/usb.serial';
import { createMockBrowserWindow } from './shared/mockHelpers';
import { setupDebugWindowTests } from './shared/debugWindowTestUtils';
import { P1BootRom, RomOptions } from './fixtures/p1BootRom';
import { attachChip, clearLog, clearPorts, events, ports, sendFromChip } from './fixtures/serialPortFixture';

const BLINK = path.join(__dirname, 'fixtures', 'p1', 'blink.binary');
const HELLO = { programOutput: Buffer.from('hello\r\n') };

let window: any;
let environment: any;
let cleanup: () => void;
let heard: Buffer[];
let logged: string[];
let shown: string[]; // rates put in the status bar

async function open(environmentChanges: Record<string, unknown> = {}): Promise<void> {
  const setup = setupDebugWindowTests({ windowType: 'term', displayName: 'P1' });
  cleanup = setup.cleanup;
  const context: any = setup.mockContext;
  environment = {
    selectedPropPlug: 'COM6',
    selectedPropPlugSerial: 'A',
    controlLine: 'DTR',
    rtsOverride: false,
    ideMode: false,
    loggingEnabled: false,
    resetOnConnection: false,
    debugBaudRateFromCLI: false,
    ...environmentChanges
  };
  context.runEnvironment = environment;
  context.currentFolder = '/test/workspace';
  context.getKnownPropPlug = () => undefined;
  context.updateKnownPropPlug = () => undefined;
  context.updatePreferences = () => undefined;
  logged = [];
  context.logger = new Proxy({}, { get: () => () => undefined });
  (LoggerWindow.getInstance as jest.Mock).mockReturnValue({
    updateContent: jest.fn(),
    on: jest.fn(),
    handleDTRReset: jest.fn(),
    handleRTSReset: jest.fn(),
    handleDownloadStart: jest.fn(),
    logSystemMessage: (text: string) => void logged.push(text)
  });
  window = new MainWindow(context);
  window.mainWindow = createMockBrowserWindow();
  window.debugLoggerWindow = (LoggerWindow.getInstance as any)();
  shown = [];
  window.safeExecuteJS = jest.fn(async (script: string) => {
    const rate = /#baud-value[\s\S]*textContent = '(\d+)'/.exec(script);
    if (rate) shown.push(rate[1]);
  });
  heard = [];
  window.serialProcessor.receiveData = (data: Buffer) => void heard.push(Buffer.from(data));
  const opening = window.openSerialPort('COM6');
  await jest.advanceTimersByTimeAsync(600);
  await opening;
  clearLog();
}

function chip(options: RomOptions = {}): P1BootRom {
  const rom = new P1BootRom(options);
  attachChip(rom, 'DTR');
  return rom;
}

async function download(file = BLINK, toFlash = false, during?: () => void): Promise<void> {
  let done = false;
  void window.performDownloadFromPath(file, toFlash).then(() => (done = true));
  for (let i = 0; i < 4000 && !done; i++) {
    await jest.advanceTimersByTimeAsync(5);
    during?.();
  }
  expect(done).toBe(true);
  await jest.advanceTimersByTimeAsync(100);
}

const text = (): string => Buffer.concat(heard).toString('latin1');
const baudChanges = (): string[] =>
  events()
    .map((e) => e.what)
    .filter((what) => what.startsWith('baud'));

/** Download a P2 file, with a chip that accepts it. */
async function downloadP2(): Promise<void> {
  const port = window.downloader.serialPort;
  port.deviceIsPropellerV2 = async () => true;
  port.download = async () => undefined;
  port.getChecksumStatus = () => ({ verified: true, valid: true, response: '.' });
  await download(fileWith('p2.bin', P2_IMAGE));
}

const P2_IMAGE = Buffer.alloc(64, 0x5a);
let folder: string;

function fileWith(name: string, content: Buffer): string {
  const file = path.join(folder, name);
  fs.writeFileSync(file, content);
  return file;
}

const portBaud = ():number => ports[ports.length - 1].baudRate;
const failure = (): any => (dialog.showMessageBox as jest.Mock).mock.calls.map((call) => call[1])[0];

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pnut-p1-gui-'));
  jest.useFakeTimers();
  jest.clearAllMocks();
  clearPorts();
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  WindowRouter.resetInstance(); // it keeps the first context it is given
  jest.restoreAllMocks();
  clearPorts();
  jest.useRealTimers();
  fs.rmSync(folder, { recursive: true, force: true });
});

test.each<[string, boolean]>([
  ['RAM', false],
  ['EEPROM', true]
])('loads %s, and the program is heard from its first byte', async (memory, toFlash) => {
  await open();
  const rom = chip(HELLO);
  await download(BLINK, toFlash);
  sendFromChip(Buffer.from('more'));
  await jest.advanceTimersByTimeAsync(50);
  expect(rom.command).toBe(toFlash ? 3 : 1);
  expect(text()).toBe('hello\r\nmore');
  expect(rom.strayBytes).toEqual([]);
  expect(portBaud()).toBe(115200);
  expect(shown[shown.length - 1]).toBe('115200');
  expect(logged.join('\n')).toContain(`[DOWNLOAD SUCCESS] blink.binary successfully downloaded to Propeller 1 ${memory}`);
  expect(logged.join('\n')).not.toMatch(/flash/i);
  expect(failure()).toBeUndefined();
});

test.each(['.dots', '!bang'])('program output that looks like a P2 reply is kept: %s', async (first) => {
  await open();
  chip({ programOutput: Buffer.from(first) });
  await download();
  expect(text()).toBe(first);
});

test('the program runs at the rate given with -b', async () => {
  await open({ debugBaudrate: 57600, debugBaudRateFromCLI: true });
  const rom = chip();
  await download();
  expect(rom.started).toBe(true);
  expect(portBaud()).toBe(57600);
  expect(baudChanges()).toEqual(['baud 115200', 'baud 57600']); // never the P2 download rate
  expect(shown[shown.length - 1]).toBe('57600');
});

test('preferences applied while a P1 runs leave the port alone, and the next P2 download uses them', async () => {
  await open();
  chip(HELLO);
  await download();
  clearLog();
  window.applyPreferences({ serialPort: { defaultBaud: 921600 } });
  await jest.advanceTimersByTimeAsync(100);
  expect(events()).toEqual([]);
  expect(portBaud()).toBe(115200);

  await downloadP2();
  expect(baudChanges()).toEqual(['baud 2000000', 'baud 921600']);
  expect(shown[shown.length - 1]).toBe('921600');
});

test('a P2 download after a P1 returns to the normal rate', async () => {
  await open();
  chip(HELLO);
  await download();
  await downloadP2();
  expect(portBaud()).toBe(2000000);
  expect(shown[shown.length - 1]).toBe('2000000');
});

test('no Propeller 1 answering is shown with the file and the port, and the rate comes back', async () => {
  await open();
  chip({ silentAt: 'connect' });
  await download();
  expect(failure()).toMatchObject({
    title: 'Download Failed',
    message: 'Failed to download to Propeller 1 RAM',
    detail: `${BLINK} is a Propeller 1 image; no Propeller 1 answered on COM6`
  });
  expect(portBaud()).toBe(2000000);
  expect(window._p1Baud).toBeUndefined();
});

test('a failed load in a batch run ends it with exit code 3 and no dialog', async () => {
  await open({ exitOnEndSession: true });
  window.gracefulShutdown = jest.fn(async () => undefined);
  chip({ silentAt: 'connect' });
  await download();
  expect(window.shutdownExitCode).toBe(3);
  expect(window.gracefulShutdown).toHaveBeenCalledWith('download-failed');
  expect(failure()).toBeUndefined();
});

test('a batch run ends with exit code 0 when the P1 program prints the marker', async () => {
  await open({ exitOnEndSession: true, headlessEndMarker: ['END_SESSION'] });
  // The extraction worker's own engine, run here: the worker needs real time, the chip simulated
  const ring = new SharedCircularBuffer(1 << 16);
  const pool = new SharedMessagePool();
  const core = new ExtractionCore(ring, pool, (id) => {
    const slot = pool.get(id);
    window.windowRouter.routeTextMessage({ type: slot.readType(), data: slot.readData(), timestamp: 0 });
    pool.release(id);
  });
  window.serialProcessor.receiveData = (data: Buffer) => {
    heard.push(Buffer.from(data));
    ring.appendAtTail(Uint8Array.from(data));
  };
  window.serialProcessor.drain = async () => core.finish();
  const pump = setInterval(() => core.pump(), 5);
  try {
    chip({ programOutput: Buffer.from('1 passed\r\nEND_SESSION\r\nbye\r\n') });
    await download();
    await jest.advanceTimersByTimeAsync(500);
    await window.shutdownPromise;
  } finally {
    clearInterval(pump);
  }
  expect(text()).toBe('1 passed\r\nEND_SESSION\r\nbye\r\n');
  expect(window.mainWindow.close).toHaveBeenCalledTimes(1);
  expect(window.shutdownExitCode).toBe(0);
});

test('an unusable image is refused with its reason', async () => {
  await open();
  const image = Buffer.from(fs.readFileSync(BLINK));
  image[image.length - 1] ^= 0xff;
  const bad = fileWith('bad.binary', image);
  await download(bad);
  expect(failure().detail).toContain(`${bad} is a Propeller 1 image that cannot be loaded: `);
  expect(events().some((e) => e.what.startsWith('write'))).toBe(false);
});

test('typing, resets and another download during the load are ignored, and work after it', async () => {
  await open();
  const rom = chip({ ...HELLO, verdictMs: { ram: 500 } });
  let interfered = false;
  await download(BLINK, false, () => {
    if (interfered || rom.command !== 1) return;
    interfered = true;
    window.sendSerialData('typed');
    void window.toggleDTR();
    void window.toggleRTS();
    void window.resetHardware();
    void window.performDownloadFromPath(BLINK, false);
  });
  expect(interfered).toBe(true);
  expect(rom.started).toBe(true);
  expect(rom.strayBytes).toEqual([]);
  expect(text()).toBe('hello\r\n');
  expect(failure()).toBeUndefined();
  expect(window.debugLoggerWindow.handleDownloadStart).toHaveBeenCalledTimes(1); // one log, not two
  window.sendSerialData('typed');
  await jest.advanceTimersByTimeAsync(50);
  expect(Buffer.from(rom.strayBytes).toString()).toBe('typed');
});

/** The handler behind the PropPlug list, for the one device there is. */
function choosePropPlug(): () => Promise<void> {
  window.context.preferences = { serialPort: {} };
  window.context.saveUserGlobalSettings = jest.fn();
  window.selectDevice = jest.fn();
  jest.spyOn(UsbSerial, 'serialDeviceList').mockImplementation(async () => ['COM6,A']);
  window.setupIPCHandlers();
  const calls = (ipcMain.on as jest.Mock).mock.calls as [string, (...args: unknown[]) => Promise<void>][];
  const handler = calls.filter(([channel]) => channel === 'select-propplug').pop()![1];
  return () => handler({}, 'A');
}

test('choosing a device during the load is ignored', async () => {
  await open();
  const choose = choosePropPlug();
  const rom = chip({ ...HELLO, verdictMs: { ram: 500 } });
  let chosen = false;
  await download(BLINK, false, () => {
    if (chosen || rom.command !== 1) return;
    chosen = true;
    void choose();
  });
  expect(chosen).toBe(true);
  expect(failure()).toBeUndefined();
  expect(text()).toBe('hello\r\n');
  expect(window.context.saveUserGlobalSettings).not.toHaveBeenCalled();
});

test('a load started while a device is being chosen is not cut off', async () => {
  await open();
  const choose = choosePropPlug();
  let list: (devices: string[]) => void = () => undefined;
  jest.spyOn(UsbSerial, 'serialDeviceList').mockImplementation(() => new Promise((resolve) => (list = resolve)));
  void choose();
  const rom = chip({ ...HELLO, verdictMs: { ram: 500 } });
  await download(BLINK, false, () => {
    if (rom.command === 1) list(['COM6,A']);
  });
  expect(failure()).toBeUndefined();
  expect(text()).toBe('hello\r\n');
});

test('choosing a device after a load shows the rate the port reopens at', async () => {
  await open();
  const choose = choosePropPlug();
  chip(HELLO);
  await download();
  expect(shown[shown.length - 1]).toBe('115200');
  void choose();
  await jest.advanceTimersByTimeAsync(2000);
  expect(portBaud()).toBe(2000000);
  expect(shown[shown.length - 1]).toBe('2000000');
});

test('a reset line chosen during the load is used once it ends', async () => {
  await open();
  const rom = chip({ ...HELLO, verdictMs: { ram: 500 } });
  const setResetLine = jest.spyOn(window._serialPort, 'setResetLine');
  let duringLoad = -1;
  await download(BLINK, false, () => {
    if (duringLoad >= 0 || rom.command !== 1) return;
    window.setControlLineMode('RTS');
    duringLoad = setResetLine.mock.calls.length;
  });
  expect(duringLoad).toBe(0);
  expect(text()).toBe('hello\r\n');
  expect(setResetLine.mock.calls).toEqual([['RTS']]);
  expect(window.controlLineMode).toBe('RTS');
});

test('a P1 load is refused while a P2 download is under way', async () => {
  await open();
  const rom = chip(HELLO);
  let finish: (result: unknown) => void = () => undefined;
  const load = jest.spyOn(window.downloader, 'download').mockImplementation(() => new Promise((r) => (finish = r)));
  const p2 = window.performDownloadFromPath(fileWith('p2.bin', P2_IMAGE), false);
  await jest.advanceTimersByTimeAsync(100);
  await download(BLINK);
  expect(load).toHaveBeenCalledTimes(1);
  finish({ success: true });
  await jest.advanceTimersByTimeAsync(500);
  await p2;
  load.mockRestore();
  await download(BLINK);
  expect(rom.started).toBe(true);
});

test('a toolbar reset pressed once does not leave the program unheard', async () => {
  await open();
  chip(HELLO);
  await window.toggleDTR();
  await download();
  sendFromChip(Buffer.from('more'));
  await jest.advanceTimersByTimeAsync(50);
  expect(text()).toBe('hello\r\nmore');
  expect(window.dtrState).toBe(false);
});

test('shutting down during the load is not reported as a failure', async () => {
  await open();
  const rom = chip({ silentAt: 'ram' });
  let stopped = false;
  await download(BLINK, false, () => {
    if (stopped || rom.command !== 1) return;
    stopped = true;
    window.isShuttingDown = true;
    window._serialPort.setShuttingDown(true);
    void window._serialPort.close();
    window._serialPort = undefined;
  });
  expect(stopped).toBe(true);
  expect(failure()).toBeUndefined();
  expect(logged.join('\n')).not.toContain('FAILED');
  expect(UsbSerial.desiredCommsBaudRate).toBe(2000000);
});

test('starting a recording while one is running leaves the first one running', async () => {
  await open();
  const start = jest.spyOn(window.windowRouter, 'startRecording').mockImplementation(() => undefined);
  const active = jest.spyOn(window.windowRouter, 'isRecordingActive').mockReturnValue(false);
  window.startRecording();
  active.mockReturnValue(true);
  start.mockImplementation(() => {
    throw new Error('Recording already in progress');
  });
  expect(() => window.startRecording()).not.toThrow();
  expect(start).toHaveBeenCalledTimes(1);
});

test.each([
  ['v1.10.0', 'Update Available'],
  ['v1.2.0', 'No Updates'],
  ['v1.1.4', 'No Updates']
])('the update check in 1.2.0, when the latest release is %s, says %s', async (tag, title) => {
  jest.doMock('../package.json', () => ({ version: '1.2.0' }));
  await open();
  let asked = '';
  jest.spyOn(jest.requireActual('https') as any, 'get').mockImplementation(((url: string, _options: any, answer: any) => {
    asked = url;
    const handlers: Record<string, (chunk?: string) => void> = {};
    answer({ on: (event: string, handler: any) => (handlers[event] = handler) });
    handlers.data(JSON.stringify({ tag_name: tag, html_url: '' }));
    handlers.end();
    return { on: () => undefined };
  }) as any);
  (dialog.showMessageBox as any).mockResolvedValue({ response: 1 });
  await window.checkForUpdates();
  expect(asked).toBe('https://api.github.com/repos/ironsheep/PNut-Term-TS/releases/latest');
  expect(failure().title).toBe(title);
});

test('the file dialog offers .eeprom files', async () => {
  await open();
  (dialog.showOpenDialog as any).mockResolvedValue({ canceled: true, filePaths: [] });
  await window.performDownload(true);
  expect((dialog.showOpenDialog as jest.Mock).mock.calls[0][1]).toMatchObject({
    filters: [{ extensions: expect.arrayContaining(['binary', 'bin', 'binf', 'eeprom']) }]
  });
});
