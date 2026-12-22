/**
 * @format
 * @jest-environment node
 */

/**
 * The exact steps and times of the P2 download reset, on both transports.
 *
 * They are proven on hardware. A read under way across the pulse kills the handle on Windows
 * and loses the P2's reply, and a late or early Prop_Chk misses the boot loader.
 */

jest.mock('serialport', () => ({
  __esModule: true,
  SerialPort: jest.requireActual('./fixtures/serialPortFixture').FakeSerialPort
}));

import { UsbSerial } from '../src/utils/usb.serial';
import { __setKernel32ForTesting } from '../src/utils/winSyncPort';
import {
  clearLog,
  clearPorts,
  events,
  fakeKernel32,
  faults,
  FakeSerialPort,
  ports,
  readsAcrossReset
} from './fixtures/serialPortFixture';

type Line = 'DTR' | 'RTS';

const PROP_CHK = 'write > Prop_Chk 0 0 0 0 ';

let kernel: ReturnType<typeof fakeKernel32>;

beforeEach(() => {
  jest.useFakeTimers();
  clearPorts();
  UsbSerial.setCommBaudRate(115200);
});

afterEach(() => {
  __setKernel32ForTesting(null);
  jest.useRealTimers();
});

async function openPort(controlLine: Line, transport: 'node' | 'windows'): Promise<any> {
  if (transport === 'windows') {
    kernel = fakeKernel32();
    __setKernel32ForTesting(kernel.api, 'win32');
  }
  const quiet = new Proxy({}, { get: () => () => undefined });
  const port = new UsbSerial(
    { runEnvironment: { controlLine, resetOnConnection: false }, logger: quiet } as any,
    'COM6'
  );
  await jest.advanceTimersByTimeAsync(100);
  clearLog();
  return port;
}

/** Run the reset and Prop_Chk to the end. */
async function handshake(port: any): Promise<boolean> {
  let result: boolean | undefined;
  void port.requestPropellerVersionForDownload().then((ok: boolean) => (result = ok));
  await jest.advanceTimersByTimeAsync(1000);
  expect(result).toBeDefined();
  return result!;
}

const timeline = (): string[] => events().map((e) => `${e.at} ${e.what}`);

/** Send bytes from the device to whichever port is open now. */
async function receive(transport: 'node' | 'windows', text: string): Promise<void> {
  if (transport === 'windows') kernel.queue.push(...Buffer.from(text, 'latin1'));
  else (ports[ports.length - 1] as FakeSerialPort).receive(Buffer.from(text, 'latin1'));
  await jest.advanceTimersByTimeAsync(50);
}

describe('the P2 reset sequence', () => {
  test('macOS and Linux, DTR', async () => {
    await expect(handshake(await openPort('DTR', 'node'))).resolves.toBe(true);
    expect(timeline()).toEqual([
      '280 close',
      '280 open 115200',
      '280 dtr on, rts off',
      '280 dtr off, rts off',
      '295 reader attached',
      `312 ${PROP_CHK}`
    ]);
    expect(readsAcrossReset()).toBe(0);
  });

  test('macOS and Linux, RTS', async () => {
    await expect(handshake(await openPort('RTS', 'node'))).resolves.toBe(true);
    expect(timeline()).toEqual([
      '280 close',
      '280 open 115200',
      '280 dtr off, rts off',
      '285 dtr off, rts on',
      '295 dtr off, rts off',
      '310 reader attached',
      `327 ${PROP_CHK}`
    ]);
    expect(readsAcrossReset()).toBe(0);
  });

  test('Windows, DTR', async () => {
    await expect(handshake(await openPort('DTR', 'windows'))).resolves.toBe(true);
    expect(timeline()).toEqual([
      '285 dtr on',
      '285 rts off',
      '285 dtr off',
      '285 rts off',
      '300 purge',
      `317 ${PROP_CHK}`
    ]);
    expect(readsAcrossReset()).toBe(0);
  });

  test('Windows, RTS', async () => {
    await expect(handshake(await openPort('RTS', 'windows'))).resolves.toBe(true);
    expect(timeline()).toEqual([
      '285 dtr off',
      '285 rts off',
      '290 dtr off',
      '290 rts on',
      '300 dtr off',
      '300 rts off',
      '315 purge',
      `332 ${PROP_CHK}`
    ]);
    expect(readsAcrossReset()).toBe(0);
  });
});

describe.each<'node' | 'windows'>(['node', 'windows'])('receiving after a reset (%s)', (transport) => {
  test.each([
    ['a normal reset', false],
    ['a reset whose pulse fails', true]
  ])('%s: each byte arrives once', async (_name, fails) => {
    const port = await openPort('DTR', transport);
    const received: string[] = [];
    port.on('data', (data: Buffer) => received.push(data.toString('latin1')));
    faults.setFails = fails;
    await expect(handshake(port)).resolves.toBe(!fails);
    await receive(transport, 'hello');
    expect(received.join('')).toBe('hello');
  });
});

test.each<'node' | 'windows'>(['node', 'windows'])(
  'a loader that has taken receive gets every byte, across a reset, and nobody else does (%s)',
  async (transport) => {
    const port = await openPort('DTR', transport);
    const logged: string[] = [];
    const loader: string[] = [];
    port.on('data', (data: Buffer) => logged.push(data.toString('latin1')));

    port._loaderReceive = (data: Buffer) => loader.push(data.toString('latin1'));
    await receive(transport, 'one');
    await handshake(port);
    await receive(transport, 'two');
    port.setIgnoreFrontTraffic(true); // a half-done toolbar reset does not starve the loader
    await receive(transport, '2b');
    expect(loader.join('')).toBe('onetwo2b');
    expect(logged).toEqual([]);

    port._loaderReceive = null;
    port.setIgnoreFrontTraffic(false);
    await receive(transport, 'three');
    expect(loader.join('')).toBe('onetwo2b');
    expect(logged.join('')).toBe('three');
  }
);

describe.each<'node' | 'windows'>(['node', 'windows'])('each byte arrives once (%s)', (transport) => {
  test.each([
    ['in place', false],
    ['by closing and reopening the port', true]
  ])('after a baud change %s', async (_name, reopens) => {
    const port = await openPort('DTR', transport);
    const received: string[] = [];
    port.on('data', (data: Buffer) => received.push(data.toString('latin1')));
    faults.updateFails = reopens;
    await port.changeBaudRate(230400);
    expect(events().some((e) => e.what === 'close')).toBe(reopens);
    expect(port.getCurrentBaudRate()).toBe(230400);
    await receive(transport, 'hello');
    expect(received.join('')).toBe('hello');
  });

  test('after the discard that follows a baud change', async () => {
    const port = await openPort('DTR', transport);
    const received: string[] = [];
    port.on('data', (data: Buffer) => received.push(data.toString('latin1')));
    const discarded = port.clearGarbageBytes(25);
    await receive(transport, 'noise');
    await expect(discarded).resolves.toBe(5);
    await receive(transport, 'hello');
    expect(received.join('')).toBe('hello');
  });

  test('after a reset that starts during that discard', async () => {
    const port = await openPort('DTR', transport);
    const received: string[] = [];
    port.on('data', (data: Buffer) => received.push(data.toString('latin1')));
    let discarded: Promise<number> | undefined;
    setTimeout(() => (discarded = port.clearGarbageBytes(20)), 270); // ends while the port is read-idle
    await expect(handshake(port)).resolves.toBe(true);
    await expect(discarded).resolves.toBe(0);
    await receive(transport, 'hello');
    expect(received.join('')).toBe('hello');
  });
});

test('when Windows cannot open the port and node-serialport takes over, each byte arrives once', async () => {
  faults.windowsOpenFails = true;
  const port = await openPort('DTR', 'windows');
  const received: string[] = [];
  port.on('data', (data: Buffer) => received.push(data.toString('latin1')));
  expect(ports).toHaveLength(1);
  await receive('node', 'hello');
  expect(received).toEqual(['hello']);
});
