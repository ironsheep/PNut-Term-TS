/**
 * @format
 * @jest-environment node
 */

/**
 * A whole headless run that loads a Propeller 1: the real controller, downloader, serial class and
 * log file, against the simulated boot ROM.
 */

jest.mock('serialport', () => ({
  __esModule: true,
  SerialPort: jest.requireActual('./fixtures/serialPortFixture').FakeSerialPort
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { HeadlessController } from '../src/classes/headlessController';
import { UsbSerial } from '../src/utils/usb.serial';
import { P1BootRom, RomOptions } from './fixtures/p1BootRom';
import { attachChip, clearPorts, events, ports, sendFromChip } from './fixtures/serialPortFixture';

const FIXTURES = path.join(__dirname, 'fixtures', 'p1');
const BLINK = path.join(FIXTURES, 'blink.binary');
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGUSR1'] as const;
const realImmediate = setImmediate;
const realTimeout = setTimeout;

let folder: string;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pnut-p1-headless-'));
  // The log file is really written, and streams run on nextTick.
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask'] });
  clearPorts();
  UsbSerial.setCommBaudRate(2000000);
  for (const method of ['log', 'warn', 'error'] as const) jest.spyOn(console, method).mockImplementation(() => undefined);
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  for (const signal of SIGNALS) process.removeAllListeners(signal);
  clearPorts();
  fs.rmSync(folder, { recursive: true, force: true });
});

interface RunOptions {
  file?: string;
  toEeprom?: boolean;
  rom?: RomOptions;
  environment?: Record<string, unknown>;
  /** Called about every 5 ms of the run. */
  during?: (rom: P1BootRom, elapsed: number) => void;
}

interface Outcome {
  code: number;
  rom: P1BootRom;
  log: string;
  baud: number;
  bauds: string[];
  portClosedAt: number; // ms into the run
}

async function run(options: RunOptions = {}): Promise<Outcome> {
  const context: any = {
    runEnvironment: {
      selectedPropPlug: 'COM6',
      controlLine: 'DTR',
      resetOnConnection: true,
      debugBaudrate: undefined,
      debugBaudRateFromCLI: false,
      downloadBaudRateFromCLI: false,
      headlessEndMarker: ['ALL DONE'],
      headlessTimeout: 60,
      ...options.environment
    },
    getLogDirectory: () => folder,
    logger: new Proxy({}, { get: () => () => undefined })
  };
  const rom = new P1BootRom(options.rom);
  const controller = new HeadlessController(context, options.file ?? BLINK, options.toEeprom ?? false);
  let code: number | undefined;
  const start = Date.now();
  let attached = false;
  let portClosedAt = 0;
  void controller.run().then((result) => (code = result));
  while (code === undefined && Date.now() - start < 90000) {
    await jest.advanceTimersByTimeAsync(5);
    // Let the log file's own work happen. Once the port has closed that is all that is left, and
    // simulated time must not run ahead of a busy disk.
    const portOpen = ports.some((port) => port.isOpen);
    if (portOpen) portClosedAt = Date.now() - start;
    await new Promise<void>((resolve) => (portOpen ? realImmediate(resolve) : realTimeout(resolve, 2)));
    if (!attached && ports.length > 0 && ports[0].isOpen) {
      attached = true;
      attachChip(rom, 'DTR');
    }
    options.during?.(rom, Date.now() - start);
  }
  expect(code).toBeDefined();
  const logs = fs.readdirSync(folder).filter((name) => name.endsWith('.log'));
  expect(logs).toHaveLength(1);
  return {
    code: code!,
    rom,
    log: fs.readFileSync(path.join(folder, logs[0]), 'latin1').replace(/\r/g, ''),
    baud: ports[ports.length - 1].baudRate,
    bauds: events().filter((e) => e.what.startsWith('baud')).map((e) => e.what),
    portClosedAt
  };
}

test.each<[string, boolean]>([
  ['RAM', false],
  ['EEPROM', true]
])('a program in %s is loaded, started and logged from its first byte', async (memory, toEeprom) => {
  const outcome = await run({ toEeprom, rom: { programOutput: Buffer.from('#1 hello\r\nALL DONE\r\n') } });
  expect(outcome.code).toBe(0);
  expect(outcome.rom.command).toBe(toEeprom ? 3 : 1);
  expect(outcome.rom.started).toBe(true);
  expect(outcome.rom.strayBytes).toEqual([]);
  expect(outcome.log).toContain('#1 hello\n');
  expect(outcome.log).toContain(`Starting download: ${BLINK} to Propeller 1 ${memory}`);
  expect(outcome.log).toContain('Download completed successfully');
  expect(outcome.log).not.toMatch(/flash/i);
  expect(outcome.baud).toBe(115200);
});

test.each(['.dots first', '!bang first'])('program output that looks like a P2 reply is kept: %s', async (text) => {
  const outcome = await run({ rom: { programOutput: Buffer.from(`${text}\r\nALL DONE\r\n`) } });
  expect(outcome.code).toBe(0);
  expect(outcome.log.split('\n').filter((line) => line.endsWith(text))).toHaveLength(1);
});

test('the terminal uses the rate given with -b, and --downloadbaud does nothing', async () => {
  const outcome = await run({
    environment: {
      debugBaudrate: 57600,
      debugBaudRateFromCLI: true,
      downloadBaudrate: 921600,
      downloadBaudRateFromCLI: true
    },
    rom: { programOutput: Buffer.from('x\r\nALL DONE\r\n') }
  });
  expect(outcome.code).toBe(0);
  expect(outcome.rom.started).toBe(true);
  expect(outcome.baud).toBe(57600);
  expect(outcome.bauds).toEqual(['baud 115200', 'baud 57600']);
});

test('--timeout ends a run whose program never prints the marker, with everything it did print', async () => {
  let sent = false;
  const outcome = await run({
    environment: { headlessTimeout: 5 },
    during: (rom, elapsed) => {
      if (sent || !rom.started || elapsed < 4000) return;
      sent = true;
      sendFromChip(Buffer.from('late line\r\n'));
    }
  });
  expect(outcome.code).toBe(124);
  expect(outcome.log).toContain('late line\n');
});

test('no Propeller 1 answering is a failed download that names the file and the port', async () => {
  const outcome = await run({ rom: { silentAt: 'connect' } });
  expect(outcome.code).toBe(3);
  expect(outcome.log).toContain(`${BLINK} is a Propeller 1 image; no Propeller 1 answered on COM6`);
  expect(outcome.baud).toBe(2000000);
});

test('a load that fails part way is a failed download that says why', async () => {
  const outcome = await run({ toEeprom: true, rom: { failAt: 'verify' } });
  expect(outcome.code).toBe(3);
  expect(outcome.log).toContain('Propeller 1 load failed: EEPROM verify error');
  expect(outcome.baud).toBe(2000000);
});

test('an unusable image is refused with its reason, and nothing is sent', async () => {
  const bad = path.join(folder, 'bad.binary');
  const image = Buffer.from(fs.readFileSync(BLINK));
  image[image.length - 1] ^= 0xff; // the checksum no longer holds
  fs.writeFileSync(bad, image);
  const outcome = await run({ file: bad });
  expect(outcome.code).toBe(3);
  expect(outcome.log).toContain(`${bad} is a Propeller 1 image that cannot be loaded: `);
  expect(events().some((e) => e.what.startsWith('write'))).toBe(false);
});

/** What the run said on the console. */
function said(): string {
  return ['log', 'warn', 'error']
    .flatMap((method) => (console as any)[method].mock.calls)
    .map((call) => call.join(' '))
    .join('\n');
}

test.each<[string, RomOptions]>([
  ['connecting', { silentAt: 'connect' }],
  ['waiting for the RAM verdict', { silentAt: 'ram' }],
  ['waiting for the EEPROM', { silentAt: 'program' }]
])('--timeout while %s ends the run with the timeout code, and blames nothing else', async (_stage, rom) => {
  const outcome = await run({ toEeprom: true, environment: { headlessTimeout: 0.7 }, rom });
  expect(outcome.code).toBe(124);
  expect(outcome.portClosedAt).toBeGreaterThanOrEqual(700);
  expect(outcome.portClosedAt).toBeLessThan(1200);
  expect(ports.filter((port) => port.isOpen)).toEqual([]);
  expect(said()).toContain('Download stopped: the run ended before the load did');
  expect(said()).not.toMatch(/Download failed|is a Propeller 1 image/);
});

test.each(['SIGINT', 'SIGTERM'] as const)('%s during the load ends the run as it does a P2 run', async (signal) => {
  let sent = false;
  const outcome = await run({
    rom: { silentAt: 'ram' },
    during: (rom) => {
      if (sent || rom.command !== 1) return;
      sent = true;
      process.emit(signal, signal);
    }
  });
  expect(sent).toBe(true);
  expect(outcome.code).toBe(0);
  expect(ports.filter((port) => port.isOpen)).toEqual([]);
  expect(said()).not.toContain('Download failed');
});

const posixTest = process.platform === 'win32' ? test.skip : test;
posixTest('a reset asked for during the load is ignored, and the load goes on', async () => {
  let asked = false;
  const outcome = await run({
    rom: { programOutput: Buffer.from('ok\r\nALL DONE\r\n'), verdictMs: { ram: 1000 } },
    during: (rom) => {
      if (asked || rom.command !== 1) return;
      asked = true;
      process.emit('SIGUSR1', 'SIGUSR1');
    }
  });
  expect(asked).toBe(true);
  expect(outcome.code).toBe(0);
  expect(outcome.log).toContain('Reset ignored: a Propeller 1 load is under way');
});
