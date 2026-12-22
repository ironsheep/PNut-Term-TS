/** @format */

/**
 * The Propeller 1 wire format (src/utils/p1Loader.ts), read back by a simulated boot ROM that
 * shares no code with it (tests/fixtures/p1BootRom.ts).
 */

import * as fs from 'fs';
import * as path from 'path';

import {
  P1_LOAD_BAUD,
  P1_POLL,
  P1_PROGRAM_EEPROM_AND_RUN,
  P1_RUN_FROM_RAM,
  P1_VERSION,
  p1ConnectReply,
  p1ConnectString,
  p1EncodeLong,
  p1EncodeLongs,
  p1ReplyBit
} from '../src/utils/p1Loader';
import { P1BootRom, RomOptions } from './fixtures/p1BootRom';

const PAYLOAD = fs.readFileSync(path.join(__dirname, 'fixtures', 'p1', 'blink.binary'));
const POLL = Buffer.from([P1_POLL]);

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

type Bits = Array<0 | 1 | null>;

const talk = (rom: P1BootRom, bytes: Uint8Array): Buffer => rom.receive(bytes, P1_LOAD_BAUD);
const bitsOf = (reply: Uint8Array): Bits => Array.from(reply, p1ReplyBit);
const poll = (rom: P1BootRom): Bits => bitsOf(talk(rom, POLL));

function reset(rom: P1BootRom, wait = 90): void {
  rom.setReset(true);
  jest.advanceTimersByTime(25);
  rom.setReset(false);
  jest.advanceTimersByTime(wait);
}

function connect(options: RomOptions = {}): { rom: P1BootRom; reply: Bits } {
  const rom = new P1BootRom(options);
  reset(rom);
  return { rom, reply: bitsOf(talk(rom, p1ConnectString())) };
}

/** Send a command and an image to a connected ROM. */
function send(rom: P1BootRom, command: number, image: Uint8Array): void {
  const message = [p1EncodeLong(command), p1EncodeLong(image.length / 4), p1EncodeLongs(image)];
  expect(talk(rom, Buffer.concat(message))).toHaveLength(0);
}

describe('the encoding', () => {
  test('known values, worked out by hand from the Pascal', () => {
    expect(p1EncodeLong(0)).toEqual(Buffer.from('92929292929292929292f2', 'hex'));
    expect(p1EncodeLong(0xffffffff)).toEqual(Buffer.from('dbdbdbdbdbdbdbdbdbdbfb', 'hex'));
    expect(p1EncodeLong(1)).toEqual(Buffer.from('93929292929292929292f2', 'hex'));
    expect(p1EncodeLong(0x80000000)).toEqual(Buffer.from('92929292929292929292fa', 'hex'));
  });

  test('200000 longs are read back exactly', () => {
    const perImage = 8000;
    let seed = 0x12345678;
    for (let image = 0; image < 25; image++) {
      const longs = new Uint32Array(perImage);
      for (let index = 0; index < perImage; index++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        longs[index] = (seed ^ (seed >>> 15)) >>> 0;
      }
      if (image === 0) longs.set([0, 0xffffffff, 1, 0x80000000, 0x7fffffff, 0xaaaaaaaa, 0x55555555]);
      const { rom } = connect();
      send(rom, P1_RUN_FROM_RAM, new Uint8Array(longs.buffer));
      expect(rom.longs).toHaveLength(perImage);
      expect(rom.longs.findIndex((value, index) => value !== longs[index])).toBe(-1);
    }
  });

  test('a view into a larger buffer, and a plain Uint8Array, encode their own bytes', () => {
    const file = Buffer.concat([Buffer.from([1, 2, 3]), PAYLOAD, Buffer.alloc(9, 7)]);
    const view = file.subarray(3, 3 + PAYLOAD.length);
    expect(p1EncodeLongs(view)).toEqual(p1EncodeLongs(PAYLOAD));
    expect(p1EncodeLongs(Uint8Array.from(PAYLOAD))).toEqual(p1EncodeLongs(PAYLOAD));
  });

  test('only $FE and $FF are replies', () => {
    const replies = Array.from({ length: 256 }, (_, byte) => p1ReplyBit(byte));
    expect(replies.slice(0, 0xfe).every((bit) => bit === null)).toBe(true);
    expect(replies.slice(0xfe)).toEqual([0, 1]);
  });
});

describe('connecting', () => {
  test('the ROM accepts our sequence and answers the bits we expect, then its version', () => {
    const { reply } = connect();
    expect(p1ConnectString()).toHaveLength(1 + 250 + 258);
    expect(reply).toHaveLength(258);
    expect(reply.slice(0, 250)).toEqual(p1ConnectReply());
    expect(reply.slice(250)).toEqual([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(P1_VERSION).toBe(1);
  });

  test('the sequence repeats after 255 bits, and no sooner', () => {
    const sent = Array.from(p1ConnectString().subarray(1, 251), (byte) => byte & 1);
    const bits = [...sent, ...p1ConnectReply()];
    const repeatsAfter = (n: number): boolean => bits.slice(n).every((bit, index) => bit === bits[index]);
    expect(Array.from({ length: 255 }, (_, n) => n + 1).filter(repeatsAfter)).toEqual([255]);
  });

  test('one wrong bit anywhere in our sequence, and the ROM does not answer', () => {
    for (let index = 0; index < 251; index++) {
      const bytes = p1ConnectString();
      bytes[index] ^= 0x01;
      const rom = new P1BootRom();
      reset(rom);
      expect(talk(rom, bytes)).toHaveLength(0);
    }
  });
});

describe('a whole load', () => {
  test('into RAM', () => {
    const { rom } = connect({ programOutput: Buffer.from('hi') });
    send(rom, P1_RUN_FROM_RAM, PAYLOAD);
    expect(rom.started).toBe(false);
    expect(talk(rom, POLL)).toEqual(Buffer.from([0xfe, 0x68, 0x69]));
    rom.setReset(false); // already released: nothing happens
    expect(rom.started).toBe(true);
    expect(rom.command).toBe(1);
    expect(rom.ram.subarray(0, PAYLOAD.length)).toEqual(PAYLOAD);
    expect(rom.eeprom).toBeNull();
  });

  test('into EEPROM, which then holds what the compiler writes in its EEPROM file', () => {
    const { rom } = connect();
    send(rom, P1_PROGRAM_EEPROM_AND_RUN, PAYLOAD);
    for (let verdict = 0; verdict < 3; verdict++) {
      expect(rom.started).toBe(false);
      expect(poll(rom)).toEqual([0]);
    }
    expect(rom.started).toBe(true);
    expect(rom.eeprom).toEqual(fs.readFileSync(path.join(__dirname, 'fixtures', 'p1', 'blink-32k.eeprom')));
  });

  test('any one bit of the image changed on the way is refused', () => {
    for (let bit = 0; bit < PAYLOAD.length * 8; bit++) {
      const image = Buffer.from(PAYLOAD);
      image[bit >> 3] ^= 1 << (bit & 7);
      const { rom } = connect();
      send(rom, P1_RUN_FROM_RAM, image);
      expect([bit, poll(rom), rom.started]).toEqual([bit, [1], false]);
    }
  });
});

describe('the simulated ROM can fail', () => {
  test('when nothing has reset it', () => {
    const rom = new P1BootRom();
    expect(talk(rom, p1ConnectString())).toHaveLength(0);
    expect(rom.strayBytes).toHaveLength(509);
  });

  test.each([
    [0, 0, 0],
    [59, 0, 0],
    [60, 258, 0],
    [150, 258, 0],
    [151, 0, 509]
  ])('when the host first sends %i ms after the release: %i replies', (wait, replies, stray) => {
    const rom = new P1BootRom();
    reset(rom, wait);
    expect(talk(rom, p1ConnectString())).toHaveLength(replies);
    expect(rom.strayBytes).toHaveLength(stray);
  });

  test('while it is held in reset', () => {
    const rom = new P1BootRom();
    reset(rom);
    rom.setReset(true);
    expect(talk(rom, p1ConnectString())).toHaveLength(0);
    expect(rom.strayBytes).toHaveLength(0);
  });

  test('at another rate, from the start or part-way', () => {
    const rom = new P1BootRom();
    reset(rom);
    expect(rom.receive(p1ConnectString(), 2000000)).toHaveLength(0);

    const { rom: connected } = connect();
    send(connected, P1_RUN_FROM_RAM, PAYLOAD);
    expect(connected.receive(POLL, 57600)).toHaveLength(0);
    expect(poll(connected)).toEqual([]);
  });

  test.each([
    [250, [0]],
    [251, []]
  ])('when the host pauses for %i ms', (pause, reply) => {
    const { rom } = connect();
    send(rom, P1_RUN_FROM_RAM, PAYLOAD);
    jest.advanceTimersByTime(pause);
    expect(poll(rom)).toEqual(reply);
  });

  test.each([
    [0, 0],
    [8192, 1],
    [8193, 0]
  ])('when told to expect %i longs: it takes %i of the one sent', (count, taken) => {
    const { rom } = connect();
    talk(rom, Buffer.concat([p1EncodeLong(P1_RUN_FROM_RAM), p1EncodeLong(count), p1EncodeLong(0)]));
    expect(rom.longs).toHaveLength(taken);
  });

  test.each([0, 249])('with connect bit %i wrong', (wrongReplyBit) => {
    const { reply } = connect({ failAt: 'connect', wrongReplyBit });
    const wrong = p1ConnectReply().flatMap((bit, index) => (bit === reply[index] ? [] : [index]));
    expect(wrong).toEqual([wrongReplyBit]);
  });

  test('with another version, or none', () => {
    expect(connect({ failAt: 'version' }).reply.slice(250)).toEqual([0, 1, 0, 0, 0, 0, 0, 0]);
    expect(connect({ silentAt: 'version' }).reply).toHaveLength(250);
    expect(connect({ silentAt: 'connect' }).reply).toHaveLength(0);
  });

  test.each(['connect', 'version'] as const)('and takes no image after a silent %s stage', (stage) => {
    const { rom } = connect({ silentAt: stage });
    send(rom, P1_RUN_FROM_RAM, PAYLOAD);
    expect(poll(rom)).toEqual([]);
    expect(rom.longs).toEqual([]);
  });

  test.each([
    ['ram', 0],
    ['program', 1],
    ['verify', 2]
  ] as const)('with the %s verdict failed, or never given', (stage, before) => {
    for (const fails of [true, false]) {
      const { rom } = connect(fails ? { failAt: stage } : { silentAt: stage });
      send(rom, P1_PROGRAM_EEPROM_AND_RUN, PAYLOAD);
      const replies = Array.from({ length: 5 }, () => poll(rom)).flat();
      expect(replies).toEqual([...new Array(before).fill(0), ...(fails ? [1] : [])]);
      expect(rom.started).toBe(false);
    }
  });

  test('by taking its time, and a poll after the start reaches the program', () => {
    const { rom } = connect({ verdictMs: { ram: 100 } });
    send(rom, P1_RUN_FROM_RAM, PAYLOAD);
    jest.advanceTimersByTime(99);
    expect(poll(rom)).toEqual([]);
    jest.advanceTimersByTime(1);
    expect(poll(rom)).toEqual([0]);
    poll(rom);
    expect(rom.strayBytes).toEqual([P1_POLL]);
  });

  test('by staying silent after the first resets', () => {
    const rom = new P1BootRom({ deafResets: 2 });
    const answered = [1, 2, 3].map(() => {
      reset(rom);
      return talk(rom, p1ConnectString()).length;
    });
    expect(answered).toEqual([0, 0, 258]);
  });
});
