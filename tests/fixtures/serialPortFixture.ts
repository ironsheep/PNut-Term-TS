/** @format */

/**
 * Stand-ins for the two serial transports, recording what they are told to do and when.
 *
 *  - FakeSerialPort: node-serialport (macOS, Linux). Attaching a 'data' listener, or calling
 *    resume(), starts its native read, and nothing but closing the port stops it.
 *  - fakeKernel32: the driver under WinSyncPort (Windows).
 *
 * Both write to one log. Use with fake timers, so that times are exact.
 *
 * attachChip() puts a simulated chip on the line. Bytes then take their time on the wire, writes
 * and drains finish when they would, and what the chip answers comes back after a delay, garbled
 * if the port is at another rate. Without a chip, writes finish at once and nothing answers.
 */

import { EventEmitter } from 'events';

export interface PortEvent {
  at: number; // ms since clearLog()
  what: string;
}

/** What sits on the other end: tests/fixtures/p1BootRom.ts. */
export interface Chip {
  setReset(asserted: boolean): void;
  receive(bytes: Uint8Array, baud: number): Buffer;
}

const CHIP_BAUD = 115200;
const KERNEL_QUEUE_BYTES = 4096; // a node-serialport write finishes once this much or less is queued

let log: PortEvent[] = [];
let startedAt = 0;
let readsDuringPulse = 0;

/** Every FakeSerialPort opened since clearPorts(), oldest first. */
export const ports: FakeSerialPort[] = [];

export const faults = {
  setFails: false, // driving a reset line reports an error
  updateFails: false, // the next baud change in place reports an error
  windowsOpenFails: false, // the Windows driver refuses to open the port
  windowsLost: false, // the adapter was pulled out: reads and writes fail
  writeHangs: false, // writes are accepted and never finish
  linesHang: false, // driving a reset line never finishes
  openCloseMs: 0, // how long opening, closing and changing rate take (macOS, Linux)
  replyDelayMs: 2, // the time a reply takes to reach us
  replySplit: false // each byte of a reply arrives in its own read
};

export function clearLog(): void {
  log = [];
  startedAt = Date.now();
  readsDuringPulse = 0;
}

export function clearPorts(): void {
  ports.length = 0;
  Object.assign(faults, {
    setFails: false,
    updateFails: false,
    windowsOpenFails: false,
    windowsLost: false,
    writeHangs: false,
    linesHang: false,
    openCloseMs: 0,
    replyDelayMs: 2,
    replySplit: false
  });
  wire.reset();
  clearLog();
}

export function events(): PortEvent[] {
  return log;
}

/** How often a reset line was asserted, or held, while a read could be under way. */
export function readsAcrossReset(): number {
  return readsDuringPulse;
}

function after(ms: number, action: () => void): void {
  if (ms === 0) action();
  else setTimeout(action, ms);
}

function record(what: string): void {
  log.push({ at: Date.now() - startedAt, what });
}

/** The line between the port and the chip. */
class Wire {
  public baud = 0;
  public deliver: (bytes: Buffer) => void = () => undefined;
  /** The longest one call held the process, in ms. */
  public longestBlock = 0;

  private chip: Chip | null = null;
  private resetLine: 'dtr' | 'rts' = 'dtr';
  private queued: number[] = [];
  private credit = 0;
  private sent = 0;
  private trigger: { count: number; action: () => void } | null = null;
  private waiting: Array<{ until: number; done: () => void }> = [];
  private ticker: ReturnType<typeof setInterval> | null = null;

  public reset(): void {
    this.chip = null;
    this.longestBlock = 0;
    this.sent = 0;
    this.trigger = null;
    this.discard();
  }

  /** Do something once this many bytes have reached the chip. */
  public onceSent(count: number, action: () => void): void {
    this.trigger = { count, action };
  }

  public attach(chip: Chip, resetLine: 'DTR' | 'RTS'): void {
    this.chip = chip;
    this.resetLine = resetLine === 'DTR' ? 'dtr' : 'rts';
  }

  public get hasChip(): boolean {
    return this.chip !== null;
  }

  public setLines(lines: { dtr?: boolean; rts?: boolean }): void {
    const asserted = lines[this.resetLine];
    if (asserted !== undefined) this.chip?.setReset(asserted);
  }

  /** Drop what is queued; its writes and drains never finish. */
  public discard(): void {
    this.queued = [];
    this.credit = 0;
    this.waiting = [];
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
  }

  public send(bytes: Uint8Array): void {
    if (!this.chip) return;
    for (const byte of bytes) this.queued.push(byte);
    if (!this.ticker) this.ticker = setInterval(() => this.advance(), 1);
  }

  /** Call back once this many bytes or fewer are queued. */
  public when(until: number, done: () => void): void {
    if (this.queued.length <= until) done();
    else this.waiting.push({ until, done });
  }

  /** Hold the process until everything has gone, as a Windows drain does. */
  public block(): void {
    let held = 0;
    for (; this.queued.length > 0; held++) {
      jest.setSystemTime(Date.now() + 1);
      this.advance();
    }
    this.longestBlock = Math.max(this.longestBlock, held);
  }

  /** What the chip sends, on its way to us. */
  public reply(bytes: Buffer): void {
    if (bytes.length === 0) return;
    const pieces = faults.replySplit ? Array.from(bytes, (byte) => Buffer.from([byte])) : [bytes];
    for (const piece of pieces) {
      setTimeout(() => {
        this.deliver(this.baud === CHIP_BAUD ? piece : Buffer.alloc(piece.length));
      }, faults.replyDelayMs);
    }
  }

  /** One millisecond of wire time. */
  private advance(): void {
    this.credit += this.baud / 10000;
    const count = Math.min(Math.floor(this.credit), this.queued.length);
    this.credit -= count;
    this.sent += count;
    if (this.trigger && this.sent >= this.trigger.count) {
      setImmediate(this.trigger.action); // as an event would arrive: not inside a blocking call
      this.trigger = null;
    }
    if (count > 0) this.reply(this.chip!.receive(Uint8Array.from(this.queued.splice(0, count)), this.baud));
    const ready = this.waiting.filter((w) => this.queued.length <= w.until);
    this.waiting = this.waiting.filter((w) => this.queued.length > w.until);
    if (this.queued.length === 0) {
      if (this.ticker) clearInterval(this.ticker);
      this.ticker = null;
      this.credit = 0;
    }
    ready.forEach((w) => w.done());
  }
}

const wire = new Wire();

/** Put a chip on the line, reset by this control line. Do it once the port is open. */
export function attachChip(chip: Chip, resetLine: 'DTR' | 'RTS'): void {
  wire.attach(chip, resetLine);
}

/** Bytes the chip sends unasked, at 115200. */
export function sendFromChip(bytes: Buffer): void {
  wire.reply(bytes);
}

/** Do something once this many bytes have reached the chip. */
export function onceSent(count: number, action: () => void): void {
  wire.onceSent(count, action);
}

export function longestBlock(): number {
  return wire.longestBlock;
}

export class FakeSerialPort extends EventEmitter {
  public isOpen = false;
  public readonly path: string;
  public baudRate: number;
  private reading = false; // the native read is under way
  private asserted = false; // a reset line is asserted
  private unread: Buffer[] = []; // arrived with no read under way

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
    if (this.unread.length > 0) setTimeout(() => this.unread.splice(0).forEach((data) => this.emit('data', data)), 0);
  }

  /** Bytes from the device. */
  public receive(data: Buffer): void {
    if (!this.isOpen) return;
    if (this.reading) this.emit('data', data);
    else this.unread.push(data);
  }

  /** The adapter is pulled out. */
  public unplug(): void {
    this.isOpen = false;
    this.reading = false;
    wire.discard();
    this.emit('close', new Error('disconnected'));
  }

  public open(cb: (err: Error | null) => void): void {
    after(faults.openCloseMs, () => {
      record(`open ${this.baudRate}`);
      this.isOpen = true;
      wire.baud = this.baudRate;
      wire.deliver = (bytes) => this.receive(bytes);
      wire.setLines({ dtr: true, rts: true }); // the operating system asserts both
      cb(null);
      this.emit('open');
    });
  }

  public close(cb: (err: Error | null) => void): void {
    record('close');
    this.isOpen = false;
    this.reading = false;
    wire.discard();
    wire.setLines({ dtr: false, rts: false });
    after(faults.openCloseMs, () => cb(null));
  }

  public set(lines: { dtr: boolean; rts: boolean }, cb: (err: Error | null) => void): void {
    if (faults.linesHang) return;
    record(`dtr ${lines.dtr ? 'on' : 'off'}, rts ${lines.rts ? 'on' : 'off'}`);
    this.asserted = lines.dtr || lines.rts;
    if (this.asserted && this.reading) readsDuringPulse++;
    if (!faults.setFails) wire.setLines(lines);
    cb(faults.setFails ? new Error('line control failed') : null);
  }

  public write(data: string | Uint8Array, cb: (err: Error | null) => void): void {
    record(`write ${Buffer.from(data as any).toString('latin1')}`);
    if (faults.writeHangs) return;
    wire.send(Buffer.from(data as any));
    wire.when(KERNEL_QUEUE_BYTES, () => cb(null));
  }

  public drain(cb: (err: Error | null) => void): void {
    wire.when(0, () => cb(null));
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
    after(faults.openCloseMs, () => {
      record(`baud ${options.baudRate}`);
      this.baudRate = options.baudRate;
      wire.baud = options.baudRate;
      cb(null);
    });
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
  wire.deliver = (bytes) => void queue.push(...bytes);
  const api = {
    CreateFileW: () => (faults.windowsOpenFails ? 0xffffffffffffffffn : 0x1234n),
    BuildCommDCBW: () => 1,
    SetCommState: (_handle: bigint, dcb: Buffer) => {
      const fails = faults.updateFails;
      faults.updateFails = false;
      if (fails) return 0;
      wire.baud = dcb.readUInt32LE(4);
      record(`baud ${wire.baud}`);
      return 1;
    },
    GetCommState: () => 1,
    SetCommTimeouts: () => 1,
    SetupComm: () => 1,
    EscapeCommFunction: (_handle: bigint, code: number) => {
      record(ESCAPES[code]);
      if (code === 3 || code === 5) resetting = true;
      if (faults.setFails) return 0;
      wire.setLines(code === 3 || code === 4 ? { rts: code === 3 } : { dtr: code === 5 });
      return 1;
    },
    GetCommModemStatus: (_handle: bigint, status: Buffer) => {
      status.writeUInt32LE(0, 0);
      return 1;
    },
    PurgeComm: () => {
      record('purge');
      queue.length = 0;
      resetting = false;
      wire.discard();
      return 1;
    },
    WriteFile: (_handle: bigint, data: Buffer, length: number, written: Buffer) => {
      if (faults.windowsLost) return 0;
      record(`write ${data.subarray(0, length).toString('latin1')}`);
      written.writeUInt32LE(length, 0);
      wire.send(data.subarray(0, length));
      return 1;
    },
    ReadFile: (_handle: bigint, into: Buffer, max: number, count: Buffer) => {
      if (faults.windowsLost) return 0;
      if (resetting) readsDuringPulse++;
      const bytes = queue.splice(0, max);
      Buffer.from(bytes).copy(into);
      count.writeUInt32LE(bytes.length, 0);
      return 1;
    },
    FlushFileBuffers: () => {
      wire.block();
      return 1;
    },
    CloseHandle: () => {
      record('close');
      wire.discard();
      return 1;
    },
    GetLastError: () => 87
  };
  return { queue, api };
}
