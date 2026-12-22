/** @format */

/**
 * Saving preferences keeps the known-device list.
 *
 * The list (each device's name and reset line) lives in the user settings file, which
 * saveUserGlobalSettings() writes whole. The settings it is given have no list, or the one
 * read at startup.
 */

import * as fs from 'fs';
import * as path from 'path';

const mockHome = fs.mkdtempSync(path.join(jest.requireActual<typeof import('os')>('os').tmpdir(), 'pnut-plugs-'));

jest.mock('os', () => ({ ...jest.requireActual('os'), homedir: () => mockHome }));

import { Context, PropPlugEntry } from '../src/utils/context';

const settingsFile = path.join(mockHome, '.pnut-term-ts-settings.json');
const appData = process.env.APPDATA;

function plug(serialNumber: string, controlLine: 'DTR' | 'RTS'): PropPlugEntry {
  return {
    serialNumber,
    vendorId: 0x0403,
    productId: 0x6015,
    friendlyName: `${serialNumber} plug`,
    controlLine,
    lastSeen: '2026-01-01T00:00:00.000Z',
    lastUsed: ''
  };
}

/** What the Preferences dialog sends: every setting it shows, and no device list. */
function dialogSettings(context: Context, defaultBaud: number): any {
  const settings = JSON.parse(JSON.stringify((context as any).getAppDefaults()));
  settings.serialPort.defaultBaud = defaultBaud;
  return settings;
}

beforeEach(() => {
  process.env.APPDATA = mockHome; // Windows keeps the file under here
  fs.rmSync(settingsFile, { force: true });
  // Never run against real settings.
  expect((Context as any).getUserGlobalSettingsPath().startsWith(mockHome)).toBe(true);
});

afterAll(() => {
  if (appData === undefined) delete process.env.APPDATA;
  else process.env.APPDATA = appData;
  fs.rmSync(mockHome, { recursive: true, force: true });
});

test('a list started this session survives a save that has nothing else to write', () => {
  const context = new Context();
  context.addOrUpdateKnownPropPlug(plug('A', 'DTR'));
  context.saveUserGlobalSettings(context.preferences);
  expect(new Context().getKnownPropPlugs()).toEqual([plug('A', 'DTR')]);
});

test('a line changed this session is not put back to the one read at startup', () => {
  new Context().addOrUpdateKnownPropPlug(plug('A', 'DTR'));
  const context = new Context(); // reads the list with A on DTR
  context.updateKnownPropPlug('A', { controlLine: 'RTS' });
  context.saveUserGlobalSettings(context.preferences);
  expect(new Context().getKnownPropPlugs()).toEqual([plug('A', 'RTS')]);
});

test('applying the Preferences dialog keeps every device and saves the settings', () => {
  const context = new Context();
  context.addOrUpdateKnownPropPlug(plug('A', 'RTS'));
  context.addOrUpdateKnownPropPlug(plug('B', 'DTR'));
  context.saveUserGlobalSettings(dialogSettings(context, 115200));
  const reread = new Context();
  expect(reread.getKnownPropPlugs()).toEqual([plug('A', 'RTS'), plug('B', 'DTR')]);
  expect(reread.preferences.serialPort.defaultBaud).toBe(115200);
});

test('a deleted device does not come back from the list read at startup', () => {
  new Context().addOrUpdateKnownPropPlug(plug('A', 'RTS'));
  const context = new Context(); // reads the list with A in it
  context.deleteKnownPropPlug('A');
  context.saveUserGlobalSettings(context.preferences);
  expect(new Context().getKnownPropPlugs()).toEqual([]);
});

test('applying the Preferences dialog keeps the settings it does not show', () => {
  const context = new Context();
  context.preferences.suppressedDirectoryWarnings = ['/work'];
  context.preferences.suppressScreenRecordingPrompt = true;
  context.preferences.serialPort.defaultBaud = 115200;
  context.saveUserGlobalSettings(context.preferences);

  const defaultBaud = (context as any).getAppDefaults().serialPort.defaultBaud;
  context.saveUserGlobalSettings(dialogSettings(context, defaultBaud));
  const reread = new Context().preferences;
  expect(reread.suppressedDirectoryWarnings).toEqual(['/work']);
  expect(reread.suppressScreenRecordingPrompt).toBe(true);
  expect(reread.serialPort.defaultBaud).toBe(defaultBaud); // shown, and set back to the default
});

test('settings equal to the defaults, with nothing else saved, leave no file', () => {
  const context = new Context();
  context.preferences.serialPort.defaultBaud = 115200;
  context.saveUserGlobalSettings(context.preferences);
  expect(fs.existsSync(settingsFile)).toBe(true);
  context.saveUserGlobalSettings((context as any).getAppDefaults());
  expect(fs.existsSync(settingsFile)).toBe(false);
});
