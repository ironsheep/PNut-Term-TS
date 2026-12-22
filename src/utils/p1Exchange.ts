/** @format */

/**
 * The conversation that loads a program into a Propeller 1 through its boot ROM.
 *
 * Pascal: /pascal-source/p1serialstuff/SerialUnit.pas (TalkToHardware, HardwareFound, RBit).
 * It differs on purpose in two places: it tries to connect three times, as the P2 download does,
 * and it waits 110 ms for the answer to each verdict poll where the Pascal waits 25. A poll sent
 * while an answer is still crossing a slow USB link would reach the program just started.
 *
 * The caller owns the port: it sets the rate, passes received bytes to receive(), and takes what
 * is left when the load ends.
 */

import {
  P1_CONNECT_BITS,
  P1_LOAD_BAUD,
  P1_POLL,
  P1_PROGRAM_EEPROM_AND_RUN,
  P1_RUN_FROM_RAM,
  P1_VERSION,
  P1_VERSION_BITS,
  p1ConnectReply,
  p1ConnectString,
  p1EncodeLong,
  p1EncodeLongs,
  p1ReplyBit
} from './p1Loader';

const CONNECT_ATTEMPTS = 3;
const RESET_LIMIT_MS = 5000;
const SEND_AFTER_RELEASE_MS = 90;
const REPLY_BIT_MS = 100;
const POLL_MS = 110;
const RAM_VERDICT_MS = 2500;
const PROGRAM_VERDICT_MS = 5000;
const VERIFY_VERDICT_MS = 2500;

/** 100 longs, 95 ms on the wire: the longest a blocking write holds the process. */
const CHUNK_BYTES = 1100;
/** How long the port may take beyond the time the bytes need on the wire. */
const SEND_MARGIN_MS = 5000;
/** How soon an interruption is noticed while waiting. */
const CHECK_MS = 20;

/** Where a load ended: at a stage that failed, or 'done'. At 'run' the program is already running. */
export type P1LoadStage = 'connect' | 'version' | 'send' | 'ram' | 'program' | 'verify' | 'run' | 'done';

export interface P1LoadResult {
  ok: boolean;
  stage: P1LoadStage;
  message: string;
}

export interface P1Link {
  /** Reset the chip with no read under way. Resolves, reads live, with the time of release. */
  reset(): Promise<number>;
  write(bytes: Buffer): Promise<void>;
  /** Resolves when everything written has left the port. */
  drain(): Promise<void>;
  /** Why the load cannot go on, or null. */
  interrupted(): string | null;
  log(message: string): void;
}

export class P1LoadError extends Error {
  constructor(
    public readonly stage: P1LoadStage,
    message: string
  ) {
    super(message);
  }
}

export class P1Exchange {
  private received: number[] = [];
  private wake: () => void = () => undefined;

  constructor(private readonly link: P1Link) {}

  public receive(data: Uint8Array): void {
    for (const byte of data) this.received.push(byte);
    this.wake();
  }

  /** The bytes that followed the last verdict, which are the program's own. */
  public takeRest(): Buffer {
    return Buffer.from(this.received.splice(0));
  }

  /** Load and start the program. Throws a P1LoadError naming the stage that failed. */
  public async load(image: Uint8Array, toEeprom: boolean): Promise<void> {
    await this.connect();

    this.link.log('Loading RAM');
    const command = toEeprom ? P1_PROGRAM_EEPROM_AND_RUN : P1_RUN_FROM_RAM;
    const header = [p1EncodeLong(command), p1EncodeLong(image.length / 4)];
    await this.send('send', Buffer.concat([...header, p1EncodeLongs(image)]));

    this.link.log('Verifying RAM');
    await this.verdict('ram', RAM_VERDICT_MS, 'RAM checksum error');
    if (toEeprom) {
      this.link.log('Programming EEPROM');
      await this.verdict('program', PROGRAM_VERDICT_MS, 'EEPROM programming error');
      this.link.log('Verifying EEPROM');
      await this.verdict('verify', VERIFY_VERDICT_MS, 'EEPROM verify error');
    }
  }

  private async connect(): Promise<void> {
    let problem = '';
    for (let attempt = 1; attempt <= CONNECT_ATTEMPTS; attempt++) {
      this.check('connect');
      const releasedAt = await this.reset();
      while (Date.now() < releasedAt + SEND_AFTER_RELEASE_MS) {
        this.check('connect');
        await this.pause(releasedAt + SEND_AFTER_RELEASE_MS - Date.now());
      }
      this.received = []; // from before the reset
      await this.send('connect', p1ConnectString());
      const failure = await this.connectFailure();
      if (failure === null) {
        await this.checkVersion();
        return;
      }
      problem = failure;
    }
    throw new P1LoadError('connect', problem);
  }

  /** An interruption is not looked for here: the port may be closed for a moment during a reset. */
  private async reset(): Promise<number> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new P1LoadError('connect', 'the reset did not finish')), RESET_LIMIT_MS);
    });
    try {
      return await Promise.race([this.link.reset(), limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Read the ROM's half of the sequence. Returns what is wrong with it, or null. */
  private async connectFailure(): Promise<string | null> {
    const expected = p1ConnectReply();
    for (let index = 0; index < P1_CONNECT_BITS; index++) {
      const byte = await this.nextByte('connect', REPLY_BIT_MS);
      if (byte === null) return index === 0 ? 'no Propeller 1 answered' : 'the Propeller 1 stopped answering';
      if (p1ReplyBit(byte) !== expected[index]) {
        await this.letAnswerPass();
        return 'something answered, but not as a Propeller 1 does';
      }
    }
    return null;
  }

  /** Give the rest of a wrong answer time to arrive, so that nobody else receives it. */
  private async letAnswerPass(): Promise<void> {
    const end = Date.now() + REPLY_BIT_MS;
    while (Date.now() < end) {
      this.check('connect');
      await this.pause(end - Date.now());
    }
  }

  private async checkVersion(): Promise<void> {
    let version = 0;
    for (let index = 0; index < P1_VERSION_BITS; index++) {
      const byte = await this.nextByte('version', REPLY_BIT_MS);
      const bit = byte === null ? null : p1ReplyBit(byte);
      if (bit === null) throw new P1LoadError('version', 'the Propeller 1 did not report its version');
      version |= bit << index;
    }
    if (version !== P1_VERSION) {
      throw new P1LoadError('version', `the chip reports version ${version}, and a Propeller 1 is version ${P1_VERSION}`);
    }
  }

  private async verdict(stage: P1LoadStage, limitMs: number, failure: string): Promise<void> {
    const end = Date.now() + limitMs;
    while (Date.now() < end) {
      await this.bounded(stage, this.link.write(Buffer.from([P1_POLL])), SEND_MARGIN_MS);
      const byte = await this.nextByte(stage, POLL_MS);
      if (byte === null) continue;
      const bit = p1ReplyBit(byte);
      if (bit === 0) return;
      throw new P1LoadError(stage, bit === 1 ? failure : 'the Propeller 1 sent something unexpected');
    }
    throw new P1LoadError(stage, 'the Propeller 1 stopped answering');
  }

  /** Send bytes, and wait until they have all left the port. */
  private async send(stage: P1LoadStage, bytes: Buffer): Promise<void> {
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      await this.bounded(stage, this.link.write(bytes.subarray(offset, offset + CHUNK_BYTES)), SEND_MARGIN_MS);
      await new Promise<void>((resolve) => setImmediate(resolve)); // let a shutdown request in
    }
    const wireMs = (bytes.length * 10 * 1000) / P1_LOAD_BAUD;
    await this.bounded(stage, this.link.drain(), wireMs + SEND_MARGIN_MS);
  }

  /** Wait for a port operation, but not past its limit or an interruption. */
  private async bounded(stage: P1LoadStage, operation: Promise<void>, limitMs: number): Promise<void> {
    let settled = false;
    let error: any = null;
    operation.then(
      () => {
        settled = true;
        this.wake();
      },
      (reason) => {
        settled = true;
        error = reason;
        this.wake();
      }
    );
    const end = Date.now() + limitMs;
    await Promise.resolve();
    while (!settled) {
      this.check(stage);
      if (Date.now() >= end) throw new P1LoadError(stage, 'the port stopped sending');
      await this.pause(end - Date.now());
    }
    if (error) throw new P1LoadError(stage, error?.message ?? String(error));
    this.check(stage);
  }

  private async nextByte(stage: P1LoadStage, limitMs: number): Promise<number | null> {
    const end = Date.now() + limitMs;
    while (this.received.length === 0) {
      this.check(stage);
      if (Date.now() >= end) return null;
      await this.pause(end - Date.now());
    }
    return this.received.shift()!;
  }

  private check(stage: P1LoadStage): void {
    const reason = this.link.interrupted();
    if (reason !== null) throw new P1LoadError(stage, reason);
  }

  /** Wait until something happens, for at most this long. */
  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, Math.max(1, Math.min(ms, CHECK_MS)));
      this.wake = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}
