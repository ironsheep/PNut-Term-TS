/** @format */

// tests/extractionSavedPosition.test.ts
//
// The extractor scans ahead for the end of a message and steps back when the message is not
// complete yet. These tests hold it to three rules, whatever the USB read boundaries are:
//   - every byte that goes in comes out, once, in order;
//   - an incomplete message leaves the read position at its first byte;
//   - no saved read position is left behind.

import { SharedCircularBuffer } from '../src/classes/shared/sharedCircularBuffer';
import { SharedMessagePool, SharedMessageType } from '../src/classes/shared/sharedMessagePool';
import { ExtractionCore } from '../src/classes/shared/extractionCore';

const bytes = (s: string): number[] => Array.from(Buffer.from(s, 'latin1'));

const EOLS: Array<[string, string]> = [
  ['CR LF', '\r\n'],
  ['LF CR', '\n\r'],
  ['CR', '\r'],
  ['LF', '\n']
];

class Rig {
  public readonly ring = new SharedCircularBuffer(1 << 16);
  public readonly messages: number[][] = [];
  public readonly types: SharedMessageType[] = [];
  public readonly core: ExtractionCore;
  private readonly pool = new SharedMessagePool();
  private clock = 1000;

  constructor() {
    this.core = new ExtractionCore(
      this.ring,
      this.pool,
      (id) => {
        const slot = this.pool.get(id);
        this.types.push(slot.readType() as SharedMessageType);
        this.messages.push(Array.from(slot.readData()));
        this.pool.release(id);
      },
      { now: () => this.clock }
    );
  }

  /** One USB read, with the extractor given a chance to run before the next. */
  public read(chunk: number[]): void {
    expect(this.ring.appendAtTail(Uint8Array.from(chunk))).toBe(true);
    this.core.pump();
    this.core.pump();
  }

  /** The line goes quiet for longer than the extractor's idle limit. */
  public idle(): void {
    this.clock += 100;
    this.core.pump();
    this.core.pump();
  }

  /** Take every large pool slot, as a busy main thread would. */
  public fillLargePool(): number[] {
    const ids: number[] = [];
    for (let slot = this.pool.acquire(456); slot; slot = this.pool.acquire(456)) ids.push(slot.poolId);
    return ids;
  }

  public releaseSlot(id: number): void {
    this.pool.release(id);
  }

  public get savedCount(): number {
    return (this.ring as any).savedPositions.length;
  }
}

function extract(chunks: number[][]): Rig {
  const rig = new Rig();
  for (const chunk of chunks) rig.read(chunk);
  rig.idle();
  return rig;
}

/** Cut the message list at byte offset `at`, if that falls inside a message. */
function cutAt(messages: number[][], at: number): number[][] {
  const out: number[][] = [];
  let start = 0;
  for (const m of messages) {
    const cut = at - start;
    if (cut > 0 && cut < m.length) out.push(m.slice(0, cut), m.slice(cut));
    else out.push(m);
    start += m.length;
  }
  return out;
}

/** A debugger Phase-1 packet for cog 0, with non-zero checksums and no CR or LF. */
function phase1(): number[] {
  const packet = new Array(456).fill(0x55);
  packet.fill(0, 0, 4);
  return packet;
}

// 0xDB is the full-block character in code page 437, so terminal programs draw bars with it.
// Nothing the P2 sends uses it as a packet marker.
test('lines starting with byte 0xDB are terminal text, whatever follows and however they arrive', () => {
  const lines = ['\xdb\r\n', '\xdb\xdb\r\n', '\xdbx\r\n', '\xdb\x05\x00abcde\r\n', 'after\r\n'].map(bytes);
  // Enough following text to fill any length the bytes after 0xDB could be read as
  const filler = new Array(1000).fill(bytes('0123456789\r\n'));
  const all = [...lines, ...filler];

  for (const chunks of [all, [all.flat()]]) {
    const rig = new Rig();
    for (const chunk of chunks) rig.read(chunk);
    for (let i = 0; i < 20; i++) rig.idle(); // each pass releases a limited batch
    expect(rig.messages).toEqual(all);
    expect(new Set(rig.types)).toEqual(new Set([SharedMessageType.TERMINAL_OUTPUT]));
  }
});

test('a debugger packet that has to wait for a pool slot is still followed by its Phase-3', () => {
  const rig = new Rig();
  const slots = rig.fillLargePool();
  rig.core.signalDebuggerPhase3Size(0, 6);
  const banner = bytes('Cog0  INIT $0000_0000 $0000_0000 load\r\n');
  const phase3 = [...bytes('AB\r\nCD'), ...new Array(8).fill(0)]; // fixed part, then 8 empty smart-pin groups
  rig.read([...banner, ...phase1(), ...phase3]);
  expect(rig.messages).toEqual([banner]);

  slots.forEach((id) => rig.releaseSlot(id));
  rig.idle();
  expect(rig.messages[1]).toEqual(phase1());
  expect(rig.types[1]).toBe(SharedMessageType.DEBUGGER0_416BYTE);
  expect(new Set(rig.types.slice(2))).toEqual(new Set([SharedMessageType.DEBUGGER0_PHASE3]));
  expect(rig.messages.slice(2).flat()).toEqual(phase3);
});

describe('a message split across two USB reads loses nothing', () => {
  // Each case gives the messages expected when it all arrives in one read.
  const shapes: Array<[string, (eol: string) => string[], number]> = [
    [
      'line starting with an ANSI colour code',
      (e) => [`Ready${e}\x1b[31mERROR\x1b[0m${e}`, `next${e}`],
      29
    ],
    ['line starting with a UTF-8 character', (e) => [`Temp${e}\xc2\xb0C 21.5${e}`, `next${e}`], 22],
    [
      'backtick command with line-end bytes in its data',
      (e) => [`\`w spritedef \x80${e}\x90\x91 tail${e}`, `Cog0 next${e}`],
      36
    ]
  ];

  describe.each(shapes)('%s', (_shape, build, crlfLength) => {
    test('is the size the case describes', () => {
      expect(bytes(build('\r\n').join('')).length).toBe(crlfLength);
    });

    test.each(EOLS)('%s, split at every position', (_eolName, eol) => {
      const input = bytes(build(eol).join(''));
      const whole = extract([input]);
      expect(whole.messages).toEqual(build(eol).map(bytes));
      expect(whole.savedCount).toBe(0);

      for (let at = 1; at < input.length; at++) {
        const rig = extract([input.slice(0, at), input.slice(at)]);
        // A two-byte line end that is the last thing received ends the message at once.
        const endsInPair = eol.length === 2 && at >= 2 && input[at - 2] === bytes(eol)[0] && input[at - 1] === bytes(eol)[1];
        const expected = endsInPair ? cutAt(whole.messages, at) : whole.messages;
        expect({ at, messages: rig.messages }).toEqual({ at, messages: expected });
        expect(rig.messages.flat()).toEqual(input);
        expect(rig.ring.getUsedSpace()).toBe(0);
        expect(rig.savedCount).toBe(0);
      }
    });

    test.each(EOLS)('%s, one byte per read', (_eolName, eol) => {
      const input = bytes(build(eol).join(''));
      const rig = extract(input.map((b) => [b]));
      expect(rig.messages.flat()).toEqual(input);
      expect(rig.savedCount).toBe(0);
    });
  });
});

describe('no saved position is left behind after 1000 messages', () => {
  const COUNT = 1000;

  const kinds: Array<[string, number[], SharedMessageType]> = [
    ...EOLS.map(([name, eol]): [string, number[], SharedMessageType] => [
      `text ending in ${name}`,
      bytes(`hello${eol}`),
      SharedMessageType.TERMINAL_OUTPUT
    ]),
    ['end-session line', bytes('Cog0  \x1b\r\n'), SharedMessageType.COG0_MESSAGE]
  ];

  test.each(kinds)('%s', (_name, message, type) => {
    const rig = extract(new Array(COUNT).fill(message));
    expect(rig.messages).toEqual(new Array(COUNT).fill(message));
    expect(rig.types).toEqual(new Array(COUNT).fill(type));
    expect(rig.savedCount).toBe(0);
  });

  test('debugger packet', () => {
    const rig = new Rig();
    const packet = phase1();
    const noSmartPins = new Array(8).fill(0);
    for (let i = 0; i < COUNT; i++) {
      rig.core.signalDebuggerPhase3Size(0, 0);
      rig.read([...packet, ...noSmartPins]);
    }
    const packets = rig.messages.filter((_m, i) => rig.types[i] === SharedMessageType.DEBUGGER0_416BYTE);
    const rest = rig.messages.filter((_m, i) => rig.types[i] === SharedMessageType.DEBUGGER0_PHASE3);
    expect(packets).toEqual(new Array(COUNT).fill(packet));
    expect(rest.flat()).toEqual(new Array(COUNT * noSmartPins.length).fill(0));
    expect(packets.length + rest.length).toBe(rig.messages.length);
    expect(rig.savedCount).toBe(0);
  });
});

describe('an incomplete message leaves the read position at its first byte', () => {
  const kinds: Array<[string, number[]]> = [
    ...EOLS.map(([name, eol]): [string, number[]] => [`text ending in ${name}`, bytes(`hello${eol}`)]),
    ['text with a line end inside it', bytes('Ready\r\n\x1b[31mERROR\r\n')],
    ['text with a reversed line end inside it', bytes('Ready\n\r\x1b[31mERROR\n\r')],
    ['backtick command with a line end inside it', bytes('`w \x80\r\n\x90 tail\r\n')],
    ['end-session line', bytes('Cog0  \x1b\r\n')],
    ['debugger packet', phase1()]
  ];

  test.each(kinds)('%s, at every length', (_name, message) => {
    const before = bytes('before\r\n');
    for (let length = 1; length < message.length; length++) {
      const rig = new Rig();
      rig.read(before);
      const start = rig.ring.getHeadPosition();
      expect(start).toBe(before.length);
      const part = message.slice(0, length);
      rig.read(part);
      if (rig.messages.length > 1) {
        // Only text whose last two bytes are a complete line end may be released here.
        const pair = part.slice(-2);
        expect([[0x0d, 0x0a], [0x0a, 0x0d]]).toContainEqual(pair);
        expect(rig.messages[1]).toEqual(part);
      } else {
        expect({ length, head: rig.ring.getHeadPosition() }).toEqual({ length, head: start });
        expect(rig.ring.getUsedSpace()).toBe(length);
      }
      expect(rig.savedCount).toBe(0);
    }
  });
});
