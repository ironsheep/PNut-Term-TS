/** @format */

/**
 * Stand-ins for the two serial transports, recording what they are told to do and when.
 *
 *  - FakeSerialPort: node-serialport (macOS, Linux). Attaching a 'data' listener, or calling
 *    resume(), starts its native read, and nothing but closing the port stops it.
 *  - fakeKernel32: the driver under WinSyncPort (Windows).
 *
 * Both write to one log. Use with fake timers, so that times are exact.
 */

import { EventEmitter } from 'events';

export interface PortEvent {
  at: number; // ms since clearLog()
  what: string;
}

let log: PortEvent[] = [];
let startedAt = 0;
let readsDuringPulse = 0;

/** Every FakeSerialPort opened since clearPorts(), oldest first. */
export const ports: FakeSerialPort[] = [];

export const faults = {
  setFails: false, // driving a reset line reports an error
  updateFails: false, // the next baud change in place reports an error
  windowsOpenFails: false // the Windows driver refuses to open the port
};

export function clearLog(): void {
  log = [];
  startedAt = Date.now();
  readsDuringPulse = 0;
}

export function clearPorts(): void {
  ports.length = 0;
  faults.setFails = false;
  faults.updateFails = false;
  faults.windowsOpenFails = false;
  clearLog();
}

export function events(): PortEvent[] {
  return log;
}

/** How often a reset line was asserted, or held, while a read could be under way. */
export function readsAcrossReset(): number {
  return readsDuringPulse;
}

function record(what: string): void {
  log.push({ at: Date.now() - startedAt, what });
}

export class FakeSerialPort extends EventEmitter {
  public isOpen = false;
  public readonly path: string;
  public baudRate: number;
  private reading = false; // the native read is under way
  private asserted = false; // a reset line is asserted

  constructor(options: { path: string; baudRate: number }) {
    super();
    this.path = options.path;
    this.baudRate = options.baudRate;
    this.on('newListener', (event: string) => {
      if (event !== 'data') return;
      record('reader attached');
      this.startReading();
    });
    ports.push(this);
  }

  private startReading(): void {
    this.reading = true;
    if (this.asserted) readsDuringPulse++;
  }

  /** Bytes from the device. */
  public receive(data: Buffer): void {
    this.emit('data', data);
  }

  public open(cb: (err: Error | null) => void): void {
    record(`open ${this.baudRate}`);
    this.isOpen = true;
    cb(null);
    this.emit('open');
  }

  public close(cb: (err: Error | null) => void): void {
    record('close');
    this.isOpen = false;
    this.reading = false;
    cb(null);
  }

  public set(lines: { dtr: boolean; rts: boolean }, cb: (err: Error | null) => void): void {
    record(`dtr ${lines.dtr ? 'on' : 'off'}, rts ${lines.rts ? 'on' : 'off'}`);
    this.asserted = lines.dtr || lines.rts;
    if (this.asserted && this.reading) readsDuringPulse++;
    cb(faults.setFails ? new Error('line control failed') : null);
  }

  public write(data: string | Uint8Array, cb: (err: Error | null) => void): void {
    record(`write ${Buffer.from(data as any).toString('latin1')}`);
    cb(null);
  }

  public drain(cb: (err: Error | null) => void): void {
    cb(null);
  }

  public flush(cb: (err: Error | null) => void): void {
    record('purge');
    cb(null);
  }

  public update(options: { baudRate: number }, cb: (err: Error | null) => void): void {
    if (faults.updateFails) {
      faults.updateFails = false;
      cb(new Error('update failed'));
      return;
    }
    record(`baud ${options.baudRate}`);
    this.baudRate = options.baudRate;
    cb(null);
  }

  public pause(): void {
    /* does not stop the native read */
  }

  public resume(): void {
    this.startReading();
  }
}

const ESCAPES: Record<number, string> = { 3: 'rts on', 4: 'rts off', 5: 'dtr on', 6: 'dtr off' };

/** A kernel32 for WinSyncPort. `queue` is what the driver holds for the next read. */
export function fakeKernel32(): { queue: number[]; api: any } {
  const queue: number[] = [];
  let resetting = false; // from asserting a line until the driver is purged
  const api = {
    CreateFileW: () => (faults.windowsOpenFails ? 0xffffffffffffffffn : 0x1234n),
    BuildCommDCBW: () => 1,
    SetCommState: () => {
      const fails = faults.updateFails;
      faults.updateFails = false;
      return fails ? 0 : 1;
    },
    GetCommState: () => 1,
    SetCommTimeouts: () => 1,
    SetupComm: () => 1,
    EscapeCommFunction: (_handle: bigint, code: number) => {
      record(ESCAPES[code]);
      if (code === 3 || code === 5) resetting = true;
      return faults.setFails ? 0 : 1;
    },
    GetCommModemStatus: (_handle: bigint, status: Buffer) => {
      status.writeUInt32LE(0, 0);
      return 1;
    },
    PurgeComm: () => {
      record('purge');
      queue.length = 0;
      resetting = false;
      return 1;
    },
    WriteFile: (_handle: bigint, data: Buffer, length: number, written: Buffer) => {
      record(`write ${data.subarray(0, length).toString('latin1')}`);
      written.writeUInt32LE(length, 0);
      return 1;
    },
    ReadFile: (_handle: bigint, into: Buffer, max: number, count: Buffer) => {
      if (resetting) readsDuringPulse++;
      const bytes = queue.splice(0, max);
      Buffer.from(bytes).copy(into);
      count.writeUInt32LE(bytes.length, 0);
      return 1;
    },
    FlushFileBuffers: () => 1,
    CloseHandle: () => {
      record('close');
      return 1;
    },
    GetLastError: () => 87
  };
  return { queue, api };
}
