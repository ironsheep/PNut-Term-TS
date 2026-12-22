/** @format */

/**
 * A simulated Propeller 1 boot ROM: give it the bytes sent to the chip, and it returns the bytes
 * the chip would send back.
 *
 * It reads the serial line as the chip does, by the width of each low pulse: one bit time is a
 * 1, two are a 0. It must never import src/utils/p1Loader.ts: sharing code with the encoder
 * would let both be wrong together.
 *
 * It is strict where the references say nothing exact, so that a loader which strays from them
 * fails: it hears a host only from 60 to 150 ms after reset is released (they send at 90 to 100),
 * at 115200, and gives up on a host that pauses for more than 250 ms.
 *
 * Times use Date.now(), so they follow Jest's fake timers. A fake port must hand bytes over in
 * small slices, each when it would arrive on the wire: an image delivered whole, before or after
 * the 7.8 s it can take, looks like a pause.
 */

export type RomStage = 'connect' | 'version' | 'ram' | 'program' | 'verify';

export interface RomOptions {
  failAt?: RomStage; // answer this stage wrongly: a wrong bit, another version, or a "failed" verdict
  silentAt?: RomStage; // answer nothing from this stage on
  wrongReplyBit?: number; // which of the 250 connect bits failAt 'connect' gets wrong
  deafResets?: number; // stay silent after this many resets, then answer
  verdictMs?: Partial<Record<'ram' | 'program' | 'verify', number>>; // time each verdict takes
  programOutput?: Uint8Array; // sent by the loaded program the moment it starts
}

const LFSR_BITS = 250;
const HUB_SIZE = 0x8000;
const POLL_BYTE = 0xf9;
const LINE_RATE = 115200;
const LISTENS_FROM_MS = 60;
const LISTENS_UNTIL_MS = 150;
const LONGEST_PAUSE_MS = 250;

/**
 * The connect sequence as a recurrence on its own output: each bit is the XOR of the bits 2, 5, 6
 * and 8 places before it. The 8 bits before the first come from the seed, 'P'.
 */
function connectSequence(length: number): number[] {
  const seed = [0, 1, 0, 1, 0, 0, 0, 0]; // oldest first; the last is the first bit sent
  const bits = [...seed];
  while (bits.length < length + 7) {
    const n = bits.length;
    bits.push(bits[n - 2] ^ bits[n - 5] ^ bits[n - 6] ^ bits[n - 8]);
  }
  return bits.slice(7, length + 7);
}

const SEQUENCE = connectSequence(2 * LFSR_BITS);

/** The low pulses of one 8N1 byte, in bit times. */
function lowPulses(byte: number): number[] {
  const levels = [0, ...Array.from({ length: 8 }, (_, bit) => (byte >> bit) & 1), 1];
  const pulses: number[] = [];
  let low = 0;
  for (const level of levels) {
    if (level === 0) low++;
    else if (low > 0) {
      pulses.push(low);
      low = 0;
    }
  }
  return pulses;
}

type State = 'program' | 'off' | 'calibrate' | 'sequence' | 'reply' | 'command' | 'count' | 'image' | 'verdict';

export class P1BootRom {
  /** Hub RAM of the last image accepted, and what was written to EEPROM. */
  public ram: Buffer = Buffer.alloc(HUB_SIZE);
  public eeprom: Buffer | null = null;
  public command = -1;
  public longs: number[] = [];
  /** The loaded program is running. */
  public started = false;
  /** Bytes that reached a running program, which a loader must not send. */
  public strayBytes: number[] = [];
  public resets = 0;

  private state: State = 'program';
  private bits: number[] = [];
  private longCount = 0;
  private replies = 0;
  private verdicts: Array<'ram' | 'program' | 'verify'> = [];
  private verdictAt = 0;
  private verdictFails = false;
  private held = false; // in reset
  private releasedAt = 0;
  private lastByteAt = 0;

  constructor(private readonly options: RomOptions = {}) {}

  /** The reset line. The chip starts again when it is released. */
  public setReset(asserted: boolean): void {
    const released = this.held && !asserted;
    this.held = asserted;
    if (asserted) this.started = false;
    if (!released) return;
    this.releasedAt = Date.now();
    this.resets++;
    this.state = this.resets <= (this.options.deafResets ?? 0) ? 'off' : 'calibrate';
    this.bits = [];
    this.longs = [];
    this.command = -1;
    this.replies = 0;
  }

  /** Bytes sent to the chip, arriving now at this rate. Returns what it sends back. */
  public receive(bytes: Uint8Array, baud: number): Buffer {
    const out: number[] = [];
    if (this.held || bytes.length === 0) return Buffer.from(out);
    this.checkTiming(baud);
    if (this.state === 'calibrate' && Date.now() - this.releasedAt < LISTENS_FROM_MS) return Buffer.from(out);
    for (const byte of bytes) {
      if (this.state === 'program') {
        this.strayBytes.push(byte);
        continue;
      }
      if (this.state === 'reply' || this.state === 'verdict') {
        // One reply for each pair of timing pulses, 1 then 0.
        if (byte === POLL_BYTE) this.answer(out);
        else this.state = 'off';
        continue;
      }
      for (const width of lowPulses(byte)) this.pulse(width);
    }
    return Buffer.from(out);
  }

  /** Give up on a host that is late, too slow, or at another rate. */
  private checkTiming(baud: number): void {
    const now = Date.now();
    const waiting = this.state === 'calibrate' && this.bits.length === 0;
    if (waiting && now - this.releasedAt > LISTENS_UNTIL_MS) {
      this.state = 'program'; // it has started what is in the EEPROM
    } else if (this.state !== 'program' && this.state !== 'off') {
      const paused = !waiting && now - this.lastByteAt > LONGEST_PAUSE_MS;
      if (paused || baud !== LINE_RATE) this.state = 'off';
    }
    this.lastByteAt = now;
  }

  private pulse(width: number): void {
    if (this.state === 'off') return;
    if (width > 2) {
      this.state = 'off'; // neither a 1 nor a 0
      return;
    }
    this.bits.push(width === 1 ? 1 : 0);
    switch (this.state) {
      case 'calibrate':
        if (this.bits.length === 2) this.next(this.bits[0] === 1 && this.bits[1] === 0 ? 'sequence' : 'off');
        break;
      case 'sequence':
        if (this.bits[this.bits.length - 1] !== SEQUENCE[this.bits.length - 1]) this.state = 'off';
        else if (this.bits.length === LFSR_BITS) this.next('reply');
        break;
      case 'command':
      case 'count':
      case 'image':
        if (this.bits.length === 32) this.long();
        break;
    }
  }

  private next(state: State): void {
    this.state = state;
    this.bits = [];
  }

  private long(): void {
    const value = this.bits.reduce((total, bit, index) => total + bit * 2 ** index, 0);
    if (this.state === 'command') {
      this.command = value;
      this.next(value >= 1 && value <= 3 ? 'count' : 'off');
    } else if (this.state === 'count') {
      this.longCount = value;
      this.next(value >= 1 && value * 4 <= HUB_SIZE ? 'image' : 'off');
    } else {
      this.longs.push(value);
      this.bits = [];
      if (this.longs.length === this.longCount) this.imageComplete();
    }
  }

  private imageComplete(): void {
    this.ram = Buffer.alloc(HUB_SIZE);
    this.longs.forEach((value, index) => {
      this.ram.writeUInt32LE(value, index * 4);
    });
    // The initial call frame, just below the stack
    const dbase = this.ram.readUInt16LE(0xa);
    if (dbase >= 8 && dbase <= HUB_SIZE) Buffer.from('fffff9fffffff9ff', 'hex').copy(this.ram, dbase - 8);
    this.verdicts = this.command === 1 ? ['ram'] : ['ram', 'program', 'verify'];
    this.next('verdict');
    this.beginVerdict();
  }

  private beginVerdict(): void {
    const stage = this.verdicts[0];
    this.verdictAt = Date.now() + (this.options.verdictMs?.[stage] ?? 0);
    const badSum = stage === 'ram' && this.ram.reduce((sum, byte) => sum + byte, 0) % 256 !== 0;
    this.verdictFails = badSum || this.options.failAt === stage;
  }

  private answer(out: number[]): void {
    if (this.state === 'reply') this.connectReply(out);
    else this.verdict(out);
  }

  private connectReply(out: number[]): void {
    const { failAt, silentAt, wrongReplyBit = 0 } = this.options;
    const index = this.replies++;
    if (silentAt === 'connect' || (silentAt === 'version' && index === LFSR_BITS)) {
      this.next('off');
      return;
    }
    if (index < LFSR_BITS) {
      const wrong = failAt === 'connect' && index === wrongReplyBit ? 1 : 0;
      out.push(0xfe | (SEQUENCE[LFSR_BITS + index] ^ wrong));
      return;
    }
    const version = failAt === 'version' ? 2 : 1;
    out.push(0xfe | ((version >> (index - LFSR_BITS)) & 1));
    if (this.replies === LFSR_BITS + 8) this.next('command');
  }

  private verdict(out: number[]): void {
    const stage = this.verdicts[0];
    if (this.options.silentAt === stage || Date.now() < this.verdictAt) return;
    out.push(0xfe | (this.verdictFails ? 1 : 0));
    if (this.verdictFails) {
      this.next('off');
      return;
    }
    if (stage === 'program') this.eeprom = Buffer.from(this.ram);
    this.verdicts.shift();
    if (this.verdicts.length > 0) {
      this.beginVerdict();
      return;
    }
    if (this.command === 2) {
      this.next('off');
      return;
    }
    this.next('program');
    this.started = true;
    out.push(...(this.options.programOutput ?? []));
  }
}
