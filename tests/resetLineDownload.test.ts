/**
 * @format
 * @jest-environment node
 */

/**
 * The line saved for a device (DTR or RTS) is the line every reset uses.
 *
 * A device resets over one line only, so a pulse on the other one leaves the P2 running and
 * the download finds no Propeller. These tests record what each transport is told to drive,
 * on the direct port (headless) and through the proxy and its serial host (GUI).
 */

import { EventEmitter } from 'events';

type Lines = { dtr: boolean; rts: boolean };

// Every line state any port was told to drive, in order.
const mockDriven: Lines[] = [];

jest.mock('serialport', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { EventEmitter: Emitter } = require('events');
  /** An FTDI-like port with a P2 behind it that answers Prop_Chk. */
  class SerialPort extends Emitter {
    public isOpen = false;
    public path: string;
    public baudRate: number;
    constructor(options: any) {
      super();
      this.path = options.path;
      this.baudRate = options.baudRate;
    }
    public open(cb?: (err: Error | null) => void): void {
      setImmediate(() => {
        this.isOpen = true;
        cb?.(null);
        this.emit('open');
      });
    }
    public close(cb?: (err: Error | null) => void): void {
      this.isOpen = false;
      setImmediate(() => cb?.(null));
    }
    public set(lines: Lines, cb: (err: Error | null) => void): void {
      mockDriven.push({ dtr: lines.dtr, rts: lines.rts });
      cb(null);
    }
    public write(data: any, cb?: any, cb2?: any): boolean {
      const done = typeof cb === 'function' ? cb : cb2;
      setImmediate(() => done?.(null));
      if (Buffer.from(data).toString('latin1').includes('Prop_Chk')) {
        setTimeout(() => this.emit('data', Buffer.from('\r\nProp_Ver G\r\n', 'latin1')), 5);
      }
      return true;
    }
    public drain(cb: (err: Error | null) => void): void {
      cb(null);
    }
    public flush(cb: (err: Error | null) => void): void {
      cb(null);
    }
    public update(options: { baudRate: number }, cb: (err: Error | null) => void): void {
      this.baudRate = options.baudRate;
      cb(null);
    }
    public pause(): void {
      /* nothing to stop */
    }
    public resume(): void {
      /* nothing to start */
    }
  }
  return { __esModule: true, SerialPort };
});

/** The two ends of the channel between the proxy and the serial host, in one process. */
const mockChild = new EventEmitter() as any;
const hostPort = new EventEmitter() as any;
mockChild.postMessage = (msg: any): void => {
  setImmediate(() => hostPort.emit('message', { data: structuredClone(msg) }));
};
mockChild.kill = (): void => undefined;
hostPort.postMessage = (msg: any): void => {
  setImmediate(() => mockChild.emit('message', structuredClone(msg)));
};

jest.mock('electron', () => ({ __esModule: true, utilityProcess: { fork: () => mockChild } }));

import { UsbSerial } from '../src/utils/usb.serial';
import { UsbSerialProxy } from '../src/utils/usbSerialProxy';
import { HeadlessController } from '../src/classes/headlessController';

type Line = 'DTR' | 'RTS';

function makeContext(environment: Record<string, unknown>): any {
  const quiet = new Proxy({}, { get: () => () => undefined });
  return {
    runEnvironment: { loggingEnabled: false, resetOnConnection: false, ...environment },
    logger: quiet
  };
}

/** Lines asserted since the last call. */
function pulsed(): Line[] {
  const seen = mockDriven.splice(0);
  const lines: Line[] = [];
  if (seen.some((s) => s.dtr)) lines.push('DTR');
  if (seen.some((s) => s.rts)) lines.push('RTS');
  return lines;
}

function openDirect(environment: Record<string, unknown>): UsbSerial {
  return new UsbSerial(makeContext(environment), '/dev/fake');
}

function openThroughProxy(environment: Record<string, unknown>): UsbSerialProxy {
  mockChild.removeAllListeners();
  hostPort.removeAllListeners();
  (process as any).parentPort = hostPort;
  const proxy = new UsbSerialProxy(makeContext(environment), '/dev/fake');
  jest.isolateModules(() => {
    require('../src/workers/serialIoHost');
  });
  return proxy;
}

beforeEach(() => {
  mockDriven.length = 0;
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
  delete (process as any).parentPort;
});

describe.each([
  ['direct port', openDirect],
  ['through the proxy', openThroughProxy]
])('%s', (_name, open) => {
  test.each<[string, Record<string, unknown>, Line]>([
    ['saved DTR', { controlLine: 'DTR' }, 'DTR'],
    ['saved RTS', { controlLine: 'RTS' }, 'RTS'],
    ['--rts over saved DTR', { controlLine: 'DTR', rtsOverride: true }, 'RTS'],
    ['a device with nothing saved', {}, 'DTR']
  ])('%s: a download pulses only that line', async (_case, environment, line) => {
    const port = open(environment);
    await port.waitForPortOpen();
    pulsed();
    await expect(port.deviceIsPropellerV2()).resolves.toBe(true);
    expect(pulsed()).toEqual([line]);
    await port.close();
  });

  test('the reset on connection uses the saved line', async () => {
    const port = open({ controlLine: 'RTS', resetOnConnection: true });
    await port.waitForPortOpen();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pulsed()).toEqual(['RTS']);
    await port.close();
  });

  test('a line changed while connected is used by the next download, unless --rts was given', async () => {
    const port = open({ controlLine: 'DTR' });
    await port.waitForPortOpen();
    port.setResetLine('RTS');
    await port.deviceIsPropellerV2();
    expect(pulsed()).toEqual(['RTS']);
    port.setResetLine('DTR');
    await port.deviceIsPropellerV2();
    expect(pulsed()).toEqual(['DTR']);
    await port.close();

    const forced = open({ controlLine: 'RTS', rtsOverride: true });
    await forced.waitForPortOpen();
    forced.setResetLine('DTR');
    await forced.deviceIsPropellerV2();
    expect(pulsed()).toEqual(['RTS']);
    await forced.close();
  });
});

test.each<Line>(['DTR', 'RTS'])('headless opens the port on the saved line: %s', async (line) => {
  const controller: any = new HeadlessController(
    makeContext({ controlLine: line, selectedPropPlug: '/dev/fake' })
  );
  controller.logger = new Proxy({}, { get: () => () => undefined });
  await expect(controller.openSerialPort()).resolves.toBe(true);
  pulsed();
  await controller.serialPort.deviceIsPropellerV2();
  expect(pulsed()).toEqual([line]);
  await controller.serialPort.close();
});
