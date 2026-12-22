/** @format */

/**
 * The main window tells the serial port which reset line the connected device uses: before
 * the port opens, and each time the line changes while it is open.
 */

import { jest } from '@jest/globals';
import { ipcMain } from 'electron';
import { UsbSerial } from '../src/utils/usb.serial';
import { MainWindow } from '../src/classes/mainWindow';
import { LoggerWindow } from '../src/classes/loggerWin';
import { UsbSerialProxy } from '../src/utils/usbSerialProxy';
import { PreferencesDialog } from '../src/classes/preferencesDialog';
import { createMockBrowserWindow } from './shared/mockHelpers';
import { setupDebugWindowTests } from './shared/debugWindowTestUtils';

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
    dialog: { showSaveDialog: jest.fn(), showMessageBox: jest.fn() },
    screen: {
      getPrimaryDisplay: jest.fn().mockReturnValue({ workAreaSize: { width: 1920, height: 1080 } })
    },
    ipcMain: { on: jest.fn(), once: jest.fn(), removeAllListeners: jest.fn() }
  };
});

jest.mock('fs');
jest.mock('../src/utils/usb.serial');
jest.mock('../src/utils/usbSerialProxy');
jest.mock('../src/classes/preferencesDialog');
jest.mock('../src/classes/loggerWin', () => ({
  LoggerWindow: { getInstance: jest.fn() }
}));

type Line = 'DTR' | 'RTS';

describe('the main window and the saved reset line', () => {
  let mainWindow: any;
  let environment: any;
  let cleanup: () => void;
  let port: any;
  let lineAtOpen: Line | undefined;
  let saved: Map<string, { controlLine: Line }>;

  beforeEach(() => {
    jest.clearAllMocks();
    const testSetup = setupDebugWindowTests({ windowType: 'term', displayName: 'TestLogger' });
    const context: any = testSetup.mockContext;
    cleanup = testSetup.cleanup;
    environment = {
      selectedPropPlug: '/dev/a',
      selectedPropPlugSerial: 'A',
      controlLine: 'DTR',
      rtsOverride: false,
      ideMode: false,
      loggingEnabled: false
    };
    context.runEnvironment = environment;
    context.currentFolder = '/test/workspace';
    saved = new Map();
    context.getKnownPropPlug = (serialNumber: string) =>
      saved.has(serialNumber) ? { serialNumber, ...saved.get(serialNumber) } : undefined;
    context.updateKnownPropPlug = (serial: string, updates: { controlLine: Line }) => {
      if (saved.has(serial)) saved.set(serial, { ...saved.get(serial), ...updates });
    };
    (LoggerWindow.getInstance as jest.Mock).mockReturnValue({
      updateContent: jest.fn(),
      on: jest.fn(),
      handleDTRReset: jest.fn(),
      handleRTSReset: jest.fn(),
      logSystemMessage: jest.fn()
    });
    lineAtOpen = undefined;
    (UsbSerialProxy as unknown as jest.Mock).mockImplementation((ctx: any) => {
      lineAtOpen = ctx.runEnvironment.controlLine;
      port = {
        on: jest.fn(),
        waitForPortOpen: jest.fn(() => Promise.resolve(true)),
        setDownloadBaudRate: jest.fn(),
        getCurrentBaudRate: jest.fn(() => 2000000),
        setDTR: jest.fn(() => Promise.resolve()),
        setRTS: jest.fn(() => Promise.resolve()),
        setResetLine: jest.fn(),
        setIgnoreFrontTraffic: jest.fn(),
        close: jest.fn(() => Promise.resolve())
      };
      return port;
    });
    mainWindow = new MainWindow(context);
  });

  afterEach(() => cleanup());

  /** The line the port will use for its next reset. */
  function portLine(): Line | undefined {
    const calls = port.setResetLine.mock.calls;
    return calls.length > 0 ? calls[calls.length - 1][0] : lineAtOpen;
  }

  test.each<[string, Line | undefined, boolean, Line]>([
    ['saved DTR', 'DTR', false, 'DTR'],
    ['saved RTS', 'RTS', false, 'RTS'],
    ['--rts over saved DTR', 'DTR', true, 'RTS'],
    ['unknown device', undefined, false, 'DTR']
  ])('%s is set before the port opens and shown on the toolbar', async (_name, line, override, expected) => {
    if (line) saved.set('A', { controlLine: line });
    environment.rtsOverride = override;
    await mainWindow.openSerialPort('/dev/a');
    expect(lineAtOpen).toBe(expected);
    expect(portLine()).toBe(expected);
    expect(mainWindow.controlLineMode).toBe(expected);
  });

  /** Send a message as a window would, to every handler registered for it. */
  async function send(channel: string, ...args: unknown[]): Promise<void> {
    const handlers = (ipcMain.on as unknown as jest.Mock).mock.calls.filter((call) => call[0] === channel);
    expect(handlers.length).toBeGreaterThan(0);
    for (const [, handler] of handlers) await (handler as any)({ reply: jest.fn() }, ...args);
  }

  test('choosing another device in the menu uses its line and downloads through its port', async () => {
    saved.set('A', { controlLine: 'RTS' });
    saved.set('B', { controlLine: 'DTR' });
    mainWindow.context.preferences = { serialPort: {} };
    mainWindow.context.saveUserGlobalSettings = jest.fn();
    (UsbSerial.serialDeviceList as unknown as jest.Mock).mockImplementation(() =>
      Promise.resolve(['/dev/a,A', '/dev/b,B'])
    );
    mainWindow.setupIPCHandlers();
    await mainWindow.openSerialPort('/dev/a');
    expect(portLine()).toBe('RTS');
    const firstPort = port;

    await send('select-propplug', 'B');
    expect(port).not.toBe(firstPort);
    expect(environment.selectedPropPlugSerial).toBe('B');
    expect(portLine()).toBe('DTR');
    expect(mainWindow.downloader.serialPort).toBe(port);
  });

  test('a toolbar reset on the other line changes the port’s line and saves it for the device', async () => {
    saved.set('A', { controlLine: 'DTR' });
    await mainWindow.openSerialPort('/dev/a');
    await mainWindow.toggleRTS();
    await mainWindow.toggleRTS();
    expect(portLine()).toBe('RTS');
    expect(saved.get('A')).toEqual({ controlLine: 'RTS' });
    await mainWindow.toggleDTR();
    await mainWindow.toggleDTR();
    expect(portLine()).toBe('DTR');
    expect(saved.get('A')).toEqual({ controlLine: 'DTR' });
  });

  test('with --rts, a toolbar reset changes neither the line nor what is saved', async () => {
    saved.set('A', { controlLine: 'DTR' });
    environment.rtsOverride = true;
    await mainWindow.openSerialPort('/dev/a');
    await mainWindow.toggleRTS();
    await mainWindow.toggleRTS();
    expect(saved.get('A')).toEqual({ controlLine: 'DTR' });
    await mainWindow.toggleDTR();
    await mainWindow.toggleDTR();
    expect(mainWindow.controlLineMode).toBe('RTS');
    expect(portLine()).toBe('RTS');
  });

  test('changing the connected device in PropPlug Management takes effect at once', async () => {
    saved.set('A', { controlLine: 'DTR' });
    saved.set('B', { controlLine: 'DTR' });
    await mainWindow.openSerialPort('/dev/a');
    openPreferences();

    await send('pref-update-propplug', { serialNumber: 'B', friendlyName: '', controlLine: 'RTS' });
    expect(saved.get('B')?.controlLine).toBe('RTS');
    expect(portLine()).toBe('DTR');

    await send('pref-update-propplug', { serialNumber: 'A', friendlyName: '', controlLine: 'RTS' });
    expect(portLine()).toBe('RTS');
    expect(mainWindow.controlLineMode).toBe('RTS');

    await send('pref-delete-propplug', 'A');
    expect(portLine()).toBe('DTR');
  });

  /** The real dialog's handlers, with the callbacks the main window gives it. */
  function openPreferences(): void {
    const context = mainWindow.context;
    context.getKnownPropPlugs = jest.fn(() => []);
    context.getProjectSelectedPropPlug = jest.fn();
    context.deleteKnownPropPlug = (serial: string) => saved.delete(serial);
    mainWindow.showPreferencesDialog();
    const { PreferencesDialog: RealDialog } = jest.requireActual<any>('../src/classes/preferencesDialog');
    new RealDialog(...(PreferencesDialog as unknown as jest.Mock).mock.calls[0]).setupIPCHandlers();
  }

  test('changing the line while a toolbar reset is half done lets received data through again', async () => {
    saved.set('A', { controlLine: 'DTR' });
    await mainWindow.openSerialPort('/dev/a');
    openPreferences();
    await mainWindow.toggleDTR(); // pressed: received data is now ignored until the second press
    expect(port.setIgnoreFrontTraffic.mock.calls).toEqual([[true]]);
    await send('pref-update-propplug', { serialNumber: 'A', friendlyName: '', controlLine: 'RTS' });
    expect(port.setIgnoreFrontTraffic.mock.calls).toEqual([[true], [false]]);
  });

  test('applying preferences leaves the device’s line alone', async () => {
    saved.set('A', { controlLine: 'RTS' });
    await mainWindow.openSerialPort('/dev/a');
    mainWindow.context.updatePreferences = jest.fn();
    // Project settings arrive merged over the application defaults, which name a line.
    mainWindow.applyPreferences({ serialPort: { controlLine: 'DTR' } });
    expect(portLine()).toBe('RTS');
    expect(mainWindow.controlLineMode).toBe('RTS');
  });

  test('a slow terminal-mode load does not put the line back', async () => {
    saved.set('A', { controlLine: 'RTS' });
    let finish: (value: unknown) => void = () => undefined;
    mainWindow.safeExecuteJS = jest.fn(() => new Promise((resolve) => (finish = resolve)));
    mainWindow.loadTerminalMode();
    const loaded = finish;
    await mainWindow.openSerialPort('/dev/a');
    loaded({ mode: 'PST', controlLine: 'DTR' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(mainWindow.controlLineMode).toBe('RTS');
    expect(portLine()).toBe('RTS');
  });

  test.each<Line>(['DTR', 'RTS'])('a reset by signal pulses %s and leaves it released', async (line) => {
    saved.set('A', { controlLine: line });
    await mainWindow.openSerialPort('/dev/a');
    port.setDTR.mockClear();
    port.setRTS.mockClear();
    await mainWindow.resetHardware();
    const [used, other] = line === 'DTR' ? [port.setDTR, port.setRTS] : [port.setRTS, port.setDTR];
    expect(used.mock.calls).toEqual([[true], [false]]);
    expect(other).not.toHaveBeenCalled();
  });
});
