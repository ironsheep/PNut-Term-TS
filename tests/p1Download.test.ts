/**
 * @format
 * @jest-environment node
 */

/**
 * UsbSerial.downloadP1 against a simulated Propeller 1 boot ROM, on both serial transports, with
 * bytes taking their real time on the wire.
 */

jest.mock('serialport', () => ({
  __esModule: true,
  SerialPort: jest.requireActual('./fixtures/serialPortFixture').FakeSerialPort
}));

import { EventEmitter } from 'events';

/** The two ends of the channel between the proxy and the serial process. */
const mockChild = new EventEmitter() as any;
const mockHostPort = new EventEmitter() as any;
jest.mock('electron', () => ({ __esModule: true, utilityProcess: { fork: () => mockChild } }));

import * as fs from 'fs';
import * as path from 'path';

import { UsbSerial } from '../src/utils/usb.serial';
import { UsbSerialProxy } from '../src/utils/usbSerialProxy';
import { __setKernel32ForTesting } from '../src/utils/winSyncPort';
import { P1BootRom, RomOptions } from './fixtures/p1BootRom';
import {
  attachChip,
  clearLog,
  clearPorts,
  events,
  fakeKernel32,
  faults,
  longestBlock,
  onceSent,
  ports,
  readsAcrossReset,
  sendFromChip
} from './fixtures/serialPortFixture';

type Line = 'DTR' | 'RTS';
type Transport = 'node' | 'windows';

const PAYLOAD = fs.readFileSync(path.join(__dirname, 'fixtures', 'p1', 'blink.binary'));
const TERMINAL_BAUD = 2000000;

/** A full-size image: 32 KB less the call frame, every byte used. */
function fullImage(): Buffer {
  const image = Buffer.alloc(32760);
  for (let index = 16; index < image.length; index++) image[index] = (index * 31 + (index >> 8)) & 0xff;
  image.writeUInt16LE(0x0010, 0x6);
  image.writeUInt16LE(32760, 0x8);
  image.writeUInt16LE(32768, 0xa);
  image.writeUInt16LE(0x0018, 0xc);
  image.writeUInt16LE(32768, 0xe);
  image[5] = 0;
  const sum = image.reduce((total, byte) => total + byte, 0xec);
  image[5] = (256 - (sum % 256)) % 256;
  return image;
}

beforeEach(() => {
  jest.useFakeTimers();
  clearPorts();
  UsbSerial.setCommBaudRate(TERMINAL_BAUD);
});

afterEach(() => {
  const reads = readsAcrossReset();
  clearPorts();
  __setKernel32ForTesting(null);
  jest.useRealTimers();
  expect(reads).toBe(0);
});

interface Bench {
  port: any;
  rom: P1BootRom;
  /** What the rest of the app received. */
  heard: () => string;
  said: string[];
}

async function openBench(transport: Transport, rom: RomOptions = {}, line: Line = 'DTR'): Promise<Bench> {
  if (transport === 'windows') __setKernel32ForTesting(fakeKernel32().api, 'win32');
  const said: string[] = [];
  const logger = new Proxy({}, { get: () => (text: string) => void said.push(text) });
  const port: any = new UsbSerial(
    { runEnvironment: { controlLine: line, resetOnConnection: false }, logger } as any,
    'COM6'
  );
  const received: Buffer[] = [];
  port.on('data', (data: Buffer) => received.push(data));
  await jest.advanceTimersByTimeAsync(400);
  expect(port.getCurrentBaudRate()).toBe(TERMINAL_BAUD);
  const chip = new P1BootRom(rom);
  attachChip(chip, line);
  clearLog();
  said.length = 0;
  return { port, rom: chip, heard: () => Buffer.concat(received).toString('latin1'), said };
}

/** Run a load to its end, and return its result and how long it took. */
async function load(
  bench: Bench,
  options: { image?: Buffer; toEeprom?: boolean; runBaud?: number; limitMs?: number } = {}
): Promise<{ ok: boolean; stage: string; message: string; ms: number }> {
  const { image = PAYLOAD, toEeprom = false, runBaud = 115200, limitMs = 30000 } = options;
  const start = Date.now();
  let result: any;
  void bench.port.downloadP1({ image, toEeprom, runBaud }).then((r: any) => (result = { ...r, ms: Date.now() - start }));
  while (result === undefined && Date.now() - start < limitMs) await jest.advanceTimersByTimeAsync(5);
  expect(result).toBeDefined();
  return result;
}

const settle = (ms = 100): Promise<void> => jest.advanceTimersByTimeAsync(ms);

/** The port and everything else is as it was before a failed load. */
async function expectRestored(bench: Bench): Promise<void> {
  expect(bench.port.getCurrentBaudRate()).toBe(TERMINAL_BAUD);
  await settle();
  expect(bench.heard()).toBe('');
  expect(bench.rom.strayBytes).toEqual([]);
  bench.port._serialPort.emit('data', Buffer.from('later'));
  expect(bench.heard()).toBe('later');
}

describe.each<Transport>(['node', 'windows'])('a P1 load (%s)', (transport) => {
  test.each<[string, boolean, Line]>([
    ['RAM', false, 'DTR'],
    ['RAM', false, 'RTS'],
    ['EEPROM', true, 'DTR'],
    ['EEPROM', true, 'RTS']
  ])('into %s, and the program is heard from its first byte (%s, %s)', async (_memory, toEeprom, line) => {
    const bench = await openBench(transport, { programOutput: Buffer.from('.first\r\n') }, line);
    const result = await load(bench, { toEeprom });
    expect(result).toMatchObject({ ok: true, stage: 'done' });
    expect(bench.rom.command).toBe(toEeprom ? 3 : 1);
    expect(bench.rom.started).toBe(true);
    expect(bench.rom.ram.subarray(0, PAYLOAD.length)).toEqual(PAYLOAD);
    expect(bench.rom.eeprom === null).toBe(!toEeprom);
    expect(bench.rom.resets).toBe(1 + (transport === 'node' ? 1 : 0)); // reopening the port resets it once more
    expect(bench.port.getCurrentBaudRate()).toBe(115200);

    await settle();
    sendFromChip(Buffer.from('second'));
    await settle();
    expect(bench.heard()).toBe('.first\r\nsecond');
    expect(bench.rom.strayBytes).toEqual([]);
    expect(bench.said).toEqual([
      'Checking COM6 for a Propeller 1',
      'Loading RAM',
      'Verifying RAM',
      ...(toEeprom ? ['Programming EEPROM', 'Verifying EEPROM'] : [])
    ]);
  });

  test('a full image, which takes longer to send than its verdict may take', async () => {
    const image = fullImage();
    const bench = await openBench(transport, { verdictMs: { ram: 300 } });
    const result = await load(bench, { image });
    expect(result).toMatchObject({ ok: true, stage: 'done' });
    expect(result.ms).toBeGreaterThan(7800);
    expect(bench.rom.ram.subarray(0, image.length)).toEqual(image);
    expect(longestBlock()).toBeLessThanOrEqual(100);
  });

  test('verdicts that take nearly their whole limit', async () => {
    const bench = await openBench(transport, { verdictMs: { ram: 2300, program: 4800, verify: 2300 } });
    expect(await load(bench, { toEeprom: true })).toMatchObject({ ok: true, stage: 'done' });
  });

  test('replies that arrive one byte at a time', async () => {
    const bench = await openBench(transport, { programOutput: Buffer.from('hello') });
    faults.replySplit = true;
    expect(await load(bench, { toEeprom: true })).toMatchObject({ ok: true });
    await settle();
    expect(bench.heard()).toBe('hello');
  });

  test('a slow USB link: no poll reaches the program', async () => {
    const bench = await openBench(transport);
    faults.replyDelayMs = 90;
    expect(await load(bench)).toMatchObject({ ok: true });
    await settle(500);
    expect(bench.rom.strayBytes).toEqual([]);
  });

  test('a program that is running, and talking, when the load starts', async () => {
    const bench = await openBench(transport);
    const chatter = setInterval(() => {
      if (events().some((e) => e.what.startsWith('write'))) clearInterval(chatter);
      else sendFromChip(Buffer.from([0xfe, 0xff, 0x41]));
    }, 7);
    expect(await load(bench)).toMatchObject({ ok: true });
    expect(bench.heard()).toBe('');
  });

  test('a chip that answers only the third time', async () => {
    const bench = await openBench(transport, { deafResets: transport === 'node' ? 4 : 2 });
    expect(await load(bench)).toMatchObject({ ok: true });
    expect(events().filter((e) => e.what.startsWith('write \xf9')).length).toBeGreaterThanOrEqual(3);
  });

  test('a program that runs at another rate', async () => {
    const bench = await openBench(transport);
    expect(await load(bench, { runBaud: 57600 })).toMatchObject({ ok: true });
    expect(bench.port.getCurrentBaudRate()).toBe(57600);
    const last = events().filter((e) => e.what.startsWith('baud') || e.what.startsWith('write'));
    expect(last[last.length - 1].what).toBe('baud 57600');
    expect(bench.rom.strayBytes).toEqual([]);
  });

  test('two loads, one after the other', async () => {
    const bench = await openBench(transport);
    expect(await load(bench)).toMatchObject({ ok: true });
    expect(await load(bench, { toEeprom: true })).toMatchObject({ ok: true });
    expect(bench.rom.eeprom).not.toBeNull();
  });

  test('a second load asked for during the first is refused, and the first goes on', async () => {
    const bench = await openBench(transport);
    const first = load(bench);
    await expect(bench.port.downloadP1({ image: PAYLOAD, toEeprom: false, runBaud: 115200 })).resolves.toMatchObject({
      ok: false,
      message: 'another Propeller 1 load is still running'
    });
    expect(await first).toMatchObject({ ok: true });
  });

  test.each<[string, RomOptions, string, string]>([
    ['nothing answers', { silentAt: 'connect' }, 'connect', 'no Propeller 1 answered'],
    ['the first reply bit is wrong', { failAt: 'connect' }, 'connect', 'something answered, but not as a Propeller 1 does'],
    [
      'the last reply bit is wrong',
      { failAt: 'connect', wrongReplyBit: 249 },
      'connect',
      'something answered, but not as a Propeller 1 does'
    ],
    ['another version', { failAt: 'version' }, 'version', 'the chip reports version 2, and a Propeller 1 is version 1'],
    ['no version', { silentAt: 'version' }, 'version', 'the Propeller 1 did not report its version'],
    ['the RAM checksum fails', { failAt: 'ram' }, 'ram', 'RAM checksum error'],
    ['no RAM verdict', { silentAt: 'ram' }, 'ram', 'the Propeller 1 stopped answering'],
    ['EEPROM programming fails', { failAt: 'program' }, 'program', 'EEPROM programming error'],
    ['no programming verdict', { silentAt: 'program' }, 'program', 'the Propeller 1 stopped answering'],
    ['the EEPROM reads back wrong', { failAt: 'verify' }, 'verify', 'EEPROM verify error'],
    ['no EEPROM verdict', { silentAt: 'verify' }, 'verify', 'the Propeller 1 stopped answering']
  ])('fails when %s', async (_name, options, stage, message) => {
    const bench = await openBench(transport, options);
    const result = await load(bench, { toEeprom: true });
    expect(result).toMatchObject({ ok: false, stage, message });
    expect(bench.said).toContain(`Propeller 1 load failed (${stage}): ${message}`);
    expect(bench.rom.started).toBe(false);
    await expectRestored(bench);
  });

  test('fails when the reset line cannot be driven', async () => {
    const bench = await openBench(transport);
    faults.setFails = true;
    expect(await load(bench)).toMatchObject({ ok: false, stage: 'connect' });
    await expectRestored(bench);
  });

  // The connect string is 509 bytes and a full image 90,112; what follows are verdict polls.
  const MOMENTS: Array<[string, (action: () => void) => void]> = [
    ['before the reset', (action) => void setTimeout(action, 100)],
    ['during the reset', (action) => void setTimeout(action, 295)],
    ['before the connect string', (action) => void setTimeout(action, 360)],
    ['during the connect string', (action) => onceSent(200, action)],
    ['during the image', (action) => onceSent(40000, action)],
    ['while waiting for a verdict', (action) => onceSent(509 + 90112 + 2, action)]
  ];

  test.each(MOMENTS)('ends soon after the port is lost %s', async (_when, at) => {
    const bench = await openBench(transport, { silentAt: 'ram' });
    let lostAt = 0;
    at(() => {
      lostAt = Date.now();
      if (transport === 'node') ports[ports.length - 1].unplug();
      else faults.windowsLost = true;
    });
    const result = await load(bench, { image: fullImage() });
    expect(result.ok).toBe(false);
    expect(lostAt).toBeGreaterThan(0);
    expect(Date.now() - lostAt).toBeLessThan(500);
    expect(bench.rom.started).toBe(false);
    expect(UsbSerial.desiredCommsBaudRate).toBe(TERMINAL_BAUD);
  });

  test.each(MOMENTS)('ends soon after the app shuts down %s', async (_when, at) => {
    const bench = await openBench(transport, { silentAt: 'ram' });
    let stoppedAt = 0;
    at(() => {
      stoppedAt = Date.now();
      bench.port.setShuttingDown(true);
    });
    const result = await load(bench, { image: fullImage() });
    expect(result).toMatchObject({ ok: false, message: 'the port is being closed' });
    expect(Date.now() - stoppedAt).toBeLessThan(500);
    await settle();
    expect(bench.heard()).toBe('');
    expect(UsbSerial.desiredCommsBaudRate).toBe(TERMINAL_BAUD);
  });
});

test('through the serial process, as the GUI loads', async () => {
  mockHostPort.postMessage = (msg: any) => void setImmediate(() => mockChild.emit('message', structuredClone(msg)));
  mockChild.postMessage = (msg: any) =>
    void setImmediate(() => mockHostPort.emit('message', { data: structuredClone(msg) }));
  (process as any).parentPort = mockHostPort;
  try {
    const logger = new Proxy({}, { get: () => () => undefined });
    const port: any = new UsbSerialProxy({ runEnvironment: { controlLine: 'DTR' }, logger } as any, 'COM6');
    require('../src/workers/serialIoHost');
    const received: Buffer[] = [];
    port.on('data', (data: Buffer) => received.push(data));
    await settle(400);
    const rom = new P1BootRom({ programOutput: Buffer.from('hello') });
    attachChip(rom, 'DTR');
    const bench: Bench = { port, rom, heard: () => Buffer.concat(received).toString('latin1'), said: [] };

    expect(await load(bench, { toEeprom: true, runBaud: 57600 })).toMatchObject({ ok: true, stage: 'done' });
    expect(port.getCurrentBaudRate()).toBe(57600);
    expect(rom.ram.subarray(0, PAYLOAD.length)).toEqual(PAYLOAD);
    await settle();
    expect(bench.heard()).toBe('hello');

    attachChip(new P1BootRom({ failAt: 'ram' }), 'DTR');
    expect(await load(bench)).toMatchObject({ ok: false, stage: 'ram', message: 'RAM checksum error' });
    expect(port.getCurrentBaudRate()).toBe(57600);

    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    attachChip(new P1BootRom({ silentAt: 'ram' }), 'DTR');
    const running = load(bench);
    await settle(1000);
    mockChild.emit('exit', 1);
    expect(await running).toMatchObject({ ok: false, message: 'serial utility process exited' });
  } finally {
    jest.restoreAllMocks();
    delete (process as any).parentPort;
  }
});

test.each<Transport>(['node', 'windows'])(
  'when only the change to its rate fails, the program keeps running and is heard (%s)',
  async (transport) => {
    const bench = await openBench(transport, { programOutput: Buffer.from('hello'), verdictMs: { ram: 200 } });
    onceSent(660, () => (faults.updateFails = true)); // the load itself is 663 bytes
    expect(await load(bench, { runBaud: 57600 })).toMatchObject({ ok: false, stage: 'run' });
    const resets = bench.rom.resets;
    await settle();
    expect(bench.rom.started).toBe(true);
    expect(bench.rom.resets).toBe(resets);
    expect(resets).toBe(transport === 'node' ? 2 : 1);
    expect(bench.heard()).toBe('hello');
  }
);

test.each([1, 3, 6, 8, 12, 20])('closing the port %i ms into the reset leaves it closed', async (ms) => {
  const bench = await openBench('node');
  faults.openCloseMs = 5;
  const running = load(bench, { toEeprom: true });
  while (ports[0].isOpen) await jest.advanceTimersByTimeAsync(1); // the reset opens a fresh port
  await jest.advanceTimersByTimeAsync(ms - 1);
  void bench.port.close();
  expect(await running).toMatchObject({ ok: false, message: 'the port is being closed' });
  await settle(200);
  expect(ports.filter((port) => port.isOpen)).toEqual([]);
  expect(bench.rom.command).toBe(-1); // it never got as far as a command
});

test.each([1, 7, 14, 16])('closing the port %i ms into the change to the load rate leaves it closed', async (ms) => {
  const bench = await openBench('node');
  faults.openCloseMs = 15;
  const running = load(bench, { toEeprom: true });
  while (!bench.said.some((line) => line.startsWith('Checking'))) await jest.advanceTimersByTimeAsync(1);
  await jest.advanceTimersByTimeAsync(ms);
  let closed = false;
  void bench.port.close().then(() => (closed = true));
  expect(await running).toMatchObject({ ok: false, message: 'the port is being closed' });
  await settle(200);
  expect(closed).toBe(true);
  expect(ports.filter((port) => port.isOpen)).toEqual([]);
  expect(bench.rom.command).toBe(-1);
});

test('a wrong answer that is still arriving while the rate is restored reaches nobody', async () => {
  const bench = await openBench('node', { failAt: 'ram' });
  faults.openCloseMs = 10;
  const chatter = setInterval(() => {
    if (bench.said.some((line) => line.includes('failed'))) {
      sendFromChip(Buffer.from('late'));
      clearInterval(chatter);
    }
  }, 1);
  expect(await load(bench)).toMatchObject({ ok: false, stage: 'ram' });
  await settle();
  expect(bench.heard()).toBe('');
});

test('fails when the reset never finishes', async () => {
  const bench = await openBench('node');
  faults.linesHang = true;
  expect(await load(bench)).toMatchObject({ ok: false, stage: 'connect', message: 'the reset did not finish' });
});

test('fails when the port accepts a write and never finishes it', async () => {
  const bench = await openBench('node');
  faults.writeHangs = true;
  const result = await load(bench);
  expect(result).toMatchObject({ ok: false, stage: 'connect', message: 'the port stopped sending' });
  expect(result.ms).toBeLessThan(6000);
});

test('the connect string leaves 90 ms after the reset line is released, which is held 25 ms', async () => {
  const bench = await openBench('windows');
  await load(bench);
  const at = (what: string): number => events().find((e) => e.what.startsWith(what))!.at;
  const released = events().filter((e) => e.what === 'dtr off')[1].at;
  expect(released - at('dtr on')).toBe(25);
  expect(at('write') - released).toBeGreaterThanOrEqual(90);
  expect(at('write') - released).toBeLessThanOrEqual(92);
});
