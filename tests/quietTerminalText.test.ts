/** @format */

/**
 * Plain terminal text whose line has not ended (a prompt) is released once the chip goes quiet.
 * Anything that is, or could still become, a cog line, a display command or a debugger packet
 * waits for the rest of itself.
 */

import { SharedCircularBuffer } from '../src/classes/shared/sharedCircularBuffer';
import { SharedMessagePool, SharedMessageType } from '../src/classes/shared/sharedMessagePool';
import { ExtractionCore } from '../src/classes/shared/extractionCore';

const TERMINAL = SharedMessageType.TERMINAL_OUTPUT;
const COG0 = SharedMessageType.COG0_MESSAGE;
const QUIET = 60;
const LONG_QUIET = 600;

type Message = [SharedMessageType, string];

function setUp() {
  const ring = new SharedCircularBuffer(1 << 18);
  const pool = new SharedMessagePool();
  const out: Message[] = [];
  let sent = '';
  let clock = 1000;
  const core = new ExtractionCore(
    ring,
    pool,
    (id) => {
      const slot = pool.get(id);
      out.push([slot.readType() as SharedMessageType, Buffer.from(slot.readData()).toString('latin1')]);
      pool.release(id);
    },
    { now: () => clock }
  );
  return {
    out,
    core,
    send(text: string): void {
      sent += text;
      ring.appendAtTail(Uint8Array.from(Buffer.from(text, 'latin1')));
      core.pump();
    },
    wait(ms: number): void {
      clock += ms;
      core.pump();
    },
    /** Every byte sent has come out, once and in order. */
    expectAllOut(): void {
      expect(out.map(([, text]) => text).join('')).toBe(sent);
      expect(ring.hasData()).toBe(false);
    }
  };
}

test('a prompt is released once, after a short quiet time, and the rest of its line after it', () => {
  const t = setUp();
  t.send('Enter a number: ');
  t.wait(40);
  expect(t.out).toEqual([]);
  t.wait(20);
  t.wait(LONG_QUIET);
  expect(t.out).toEqual([[TERMINAL, 'Enter a number: ']]);
  t.send('42\r\nnext\r\n');
  t.wait(QUIET);
  expect(t.out).toEqual([
    [TERMINAL, 'Enter a number: '],
    [TERMINAL, '42\r\n'],
    [TERMINAL, 'next\r\n']
  ]);
  t.expectAllOut();
});

test('text that keeps arriving is not cut', () => {
  const t = setUp();
  for (const letter of 'a slow line') {
    t.send(letter);
    t.wait(30);
  }
  expect(t.out).toEqual([]);
  t.send('\r\n');
  t.wait(QUIET);
  expect(t.out).toEqual([[TERMINAL, 'a slow line\r\n']]);
});

test.each([
  ['a cog line', ['Cog0  hal', 'f\r\n'], COG0],
  ['a cog line cut inside its prefix', ['Cog', '0  half\r\n'], COG0],
  ['a cog line cut before its second space', ['Cog0 ', ' half\r\n'], COG0],
  ['a display command', ['`term MyTerm si', 'ze 40 20\r\n'], SharedMessageType.BACKTICK_TERM],
  ['a display command cut after its backtick', ['`', 'term MyTerm\r\n'], SharedMessageType.BACKTICK_TERM]
])('%s with a long pause in it is delivered whole', (_name, [first, rest], type) => {
  const t = setUp();
  t.send(first);
  t.wait(LONG_QUIET);
  expect(t.out).toEqual([]);
  t.send(rest);
  t.wait(QUIET);
  expect(t.out).toEqual([[type, first + rest]]);
  t.expectAllOut();
});

test.each([1, 3, 4, 200])('a debugger packet with a pause after %i bytes is delivered whole', (cut) => {
  const t = setUp();
  const packet = '\x01\0\0\0' + 'z'.repeat(452);
  t.send('Cog1  INIT $0000_0000 $0000_0000 load\r\n' + packet.slice(0, cut));
  t.wait(LONG_QUIET);
  t.send(packet.slice(cut));
  t.wait(QUIET);
  expect(t.out.slice(1)).toEqual([[SharedMessageType.DEBUGGER1_416BYTE, packet]]);
  t.expectAllOut();
});

test('a program that uses debug() can show a prompt too, and a cog line may follow it', () => {
  const t = setUp();
  t.send('Cog0  INIT $0000_0000 $0000_0000 load\r\nReady? ');
  t.wait(QUIET);
  t.send('Cog0  value = 1\r\n');
  t.wait(QUIET);
  expect(t.out.slice(1)).toEqual([
    [TERMINAL, 'Ready? '],
    [COG0, 'Cog0  value = 1\r\n']
  ]);
  t.expectAllOut();
});

test.each(['C', 'Co', '\x07', '\0'])('%j alone could begin something else, so it waits longer', (text) => {
  const t = setUp();
  t.send(text);
  t.wait(QUIET);
  expect(t.out).toEqual([]);
  t.wait(LONG_QUIET);
  expect(t.out).toEqual([[TERMINAL, text]]);
});

test.each([
  ['a cursor position', 'at \x02\x05', '\x07here'],
  ['a cursor column', 'at \x0e', '\x07here'],
  ['a UTF-8 character', '21 \xc2', '\xb0C ']
])('%s is not cut in two', (_name, first, rest) => {
  const t = setUp();
  t.send(first);
  t.wait(QUIET);
  expect(t.out).toEqual([[TERMINAL, first.slice(0, 3)]]);
  t.send(rest);
  t.wait(QUIET);
  expect(t.out).toEqual([
    [TERMINAL, first.slice(0, 3)],
    [TERMINAL, first.slice(3) + rest]
  ]);
  t.expectAllOut();
});

test('a block character at the end of a progress bar is shown, though UTF-8 could continue it', () => {
  const t = setUp();
  t.send('50% \xdb');
  t.wait(QUIET);
  t.wait(LONG_QUIET);
  t.expectAllOut();
});

test('spaces after a cog line stay with what follows them', () => {
  const t = setUp();
  t.send('Cog0  one\r\n  ');
  t.wait(LONG_QUIET);
  expect(t.out).toEqual([[COG0, 'Cog0  one\r\n']]);
  t.send('two\r\n');
  t.wait(QUIET);
  expect(t.out[1]).toEqual([TERMINAL, '  two\r\n']);
});

test.each(['`OK`\r\n', '`\r\n', '`term x\r\n'])('%j continuing a line already released is text, not a display command', (rest) => {
  const t = setUp();
  t.send('Status: ');
  t.wait(QUIET);
  t.send(rest);
  t.send('`term MyTerm\r\n');
  t.wait(QUIET);
  expect(t.out).toEqual([
    [TERMINAL, 'Status: '],
    [TERMINAL, rest],
    [SharedMessageType.BACKTICK_TERM, '`term MyTerm\r\n']
  ]);
});

test('an echoed backtick is shown', () => {
  const t = setUp();
  t.send('> ');
  t.wait(QUIET);
  t.send('`');
  t.wait(QUIET);
  expect(t.out).toEqual([
    [TERMINAL, '> '],
    [TERMINAL, '`']
  ]);
});

test.each(['resetDebuggerFraming', 'onClear'] as const)('after %s a backtick begins a display command again', (reset) => {
  const t = setUp();
  t.send('Status: ');
  t.wait(QUIET);
  t.core[reset]();
  t.send('`term MyTerm\r\n');
  t.wait(QUIET);
  expect(t.out[1]).toEqual([SharedMessageType.BACKTICK_TERM, '`term MyTerm\r\n']);
});

test('data that comes in after the quiet time was measured is not taken for quiet', () => {
  const ring = new SharedCircularBuffer(1 << 12);
  const pool = new SharedMessagePool();
  const out: SharedMessageType[] = [];
  let clock = 1000;
  const core = new ExtractionCore(ring, pool, (id) => out.push(pool.get(id).readType() as SharedMessageType), {
    now: () => clock
  });
  core.pump();
  clock += 5000;
  const hasData = ring.hasData.bind(ring);
  // The serial side writes just after pump() has looked for new data
  jest.spyOn(ring, 'hasData').mockImplementationOnce(() => {
    ring.appendAtTail(Uint8Array.from(Buffer.from('C')));
    return hasData();
  });
  core.pump();
  ring.appendAtTail(Uint8Array.from(Buffer.from('og0  value\r\n')));
  core.pump();
  clock += QUIET;
  core.pump();
  expect(out).toEqual([COG0]);
});

test('20,000 bytes with no line ending come out whole', () => {
  const t = setUp();
  t.send(Array.from({ length: 20000 }, (_, i) => String.fromCharCode(0x61 + (i % 26))).join(''));
  t.wait(QUIET);
  t.expectAllOut();
});
