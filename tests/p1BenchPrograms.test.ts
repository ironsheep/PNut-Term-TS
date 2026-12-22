/** @format */

/**
 * The bench programs in tests/fixtures/p1: they need a real chip to run, so what can be checked
 * without one is checked here. build.sh compiles them and records the checksums.
 */

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import { P1Target, parseP1Image } from '../src/utils/p1Image';
import {
  P1_LOAD_BAUD,
  P1_POLL,
  P1_PROGRAM_EEPROM_AND_RUN,
  P1_RUN_FROM_RAM,
  p1ConnectString,
  p1EncodeLong,
  p1EncodeLongs,
  p1ReplyBit
} from '../src/utils/p1Loader';
import { parseDebugHeader } from '../src/utils/p2DebugHeader';
import { P1BootRom } from './fixtures/p1BootRom';

const FIXTURES = path.join(__dirname, 'fixtures', 'p1');
const read = (name: string): Buffer => fs.readFileSync(path.join(FIXTURES, name));
const source = (name: string): string => read(name).toString('latin1');

const P1_PROGRAMS = ['count', 'big32k', 'burst', 'prompt'];
const SOURCES = ['serial_out.spin', 'count.spin', 'big32k.spin', 'burst.spin', 'prompt.spin', 'p2burst.spin2'];
const IMAGES = ['count.binary', 'big32k.binary', 'burst.binary', 'prompt.binary', 'p2burst.bin'];

/** The value a source gives a constant, underscores allowed. */
function constant(name: string, text: string): number {
  const found = new RegExp(`^\\s*${name}\\s*=\\s*([\\d_]+)`, 'm').exec(text);
  if (!found) throw new Error(`${name} is not set`);
  return Number(found[1].replace(/_/g, ''));
}

/** Files that are not what build.sh last compiled or wrote. */
function outOfDate(record: string, contentOf: (name: string) => Buffer): string[] {
  return record
    .trim()
    .split('\n')
    .map((line) => line.split(/\s+/))
    .filter(([sum, name]) => createHash('sha256').update(contentOf(name)).digest('hex') !== sum)
    .map(([, name]) => name);
}

describe('images and sources', () => {
  const record = source('SHA256SUMS');

  test('every image was built from the sources beside it (if not, run build.sh)', () => {
    const recorded = record.trim().split('\n').map((line) => line.split(/\s+/)[1]);
    expect(recorded).toEqual([...SOURCES, ...IMAGES]);
    expect(outOfDate(record, read)).toEqual([]);
  });

  test.each([...SOURCES, ...IMAGES])('a change to %s alone is noticed', (changed) => {
    const contentOf = (name: string): Buffer =>
      name === changed ? Buffer.concat([read(name), Buffer.from(' ')]) : read(name);
    expect(outOfDate(record, contentOf)).toEqual([changed]);
  });
});

describe('clock and baud', () => {
  test.each(P1_PROGRAMS)('%s runs at 80 MHz from a 5 MHz crystal, and sends at 115200', (name) => {
    const text = source(`${name}.spin`);
    expect(text).toMatch(/^\s*_clkmode\s*=\s*xtal1 \+ pll16x$/m);
    expect(constant('_xinfreq', text)).toBe(5_000_000);
    expect(constant('BAUD', source('serial_out.spin'))).toBe(115200);

    const image = read(`${name}.binary`);
    expect(image.readUInt32LE(0)).toBe(80_000_000);
    expect(image[4]).toBe(0x6f); // xtal1 + pll16x
    // The baud as Spin bytecode: push a 3-byte constant
    expect(image.includes(Buffer.from([0x3a, 0x01, 0xc2, 0x00]))).toBe(true);
  });

  test('p2burst runs at 200 MHz and sends DEBUG output at 2000000', () => {
    const text = source('p2burst.spin2');
    expect(constant('_clkfreq', text)).toBe(200_000_000);
    expect(constant('DEBUG_BAUD', text)).toBe(2_000_000);

    const image = read('p2burst.bin');
    expect(image.readUInt32LE(0xd4)).toBe(200_000_000);
    expect(parseDebugHeader(image)).toEqual({ baud: 2_000_000, txPin: 62, rxPin: 63, timestamp: false });
  });
});

describe('what each program prints', () => {
  test.each([
    ['count.binary', ['count \0', '\r\n\0', 'END_SESSION\r\n\0', 'still running\r\n\0']],
    // Data is stored ahead of code, and strings in the code with it
    ['big32k.binary', ['big image complete\r\nEND_SESSION\r\n\0', 'big image started\r\n\0']],
    ['burst.binary', ['result \0', ' pass\r\n\0', 'END_SESSION\r\n\0', 'after marker \0', 'burst complete\r\n\0']],
    ['prompt.binary', ['prompt started\r\n\0', 'Enter a number: \0', '42\r\n\0', 'END_SESSION\0']],
    ['p2burst.bin', ['result ', ' pass', 'END_SESSION', 'after marker ', 'burst complete']]
  ])('%s holds its text, in stored order',(name, texts) => {
    const image = read(name).toString('latin1');
    let from = 0;
    for (const text of texts) {
      const at = image.indexOf(text, from);
      expect([text, at >= from]).toEqual([text, true]);
      from = at + text.length;
    }
  });

  test('big32k comes within 1 KB of 32 KB, and its last line is stored at the far end', () => {
    const image = read('big32k.binary');
    expect(image.length).toBeGreaterThan(31 * 1024);
    expect(image.length).toBeLessThanOrEqual(32 * 1024);
    expect(image.indexOf('big image complete')).toBeGreaterThan(31 * 1024);
  });
});

describe('loading into the boot ROM', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test.each(P1_PROGRAMS.flatMap((name) => [[name, 'RAM'] as const, [name, 'EEPROM'] as const]))(
    '%s, to %s',
    (name, target: P1Target) => {
      const file = read(`${name}.binary`);
      const image = parseP1Image(file, target);
      expect(image).toEqual({ usable: true, payload: file });

      const rom = new P1BootRom();
      const send = (bytes: Uint8Array): Buffer => rom.receive(bytes, P1_LOAD_BAUD);
      rom.setReset(true);
      jest.advanceTimersByTime(25);
      rom.setReset(false);
      jest.advanceTimersByTime(90);
      expect(send(p1ConnectString())).toHaveLength(258);
      send(p1EncodeLong(target === 'RAM' ? P1_RUN_FROM_RAM : P1_PROGRAM_EEPROM_AND_RUN));
      send(p1EncodeLong(file.length / 4));
      send(p1EncodeLongs(file));

      const verdicts = target === 'RAM' ? [0] : [0, 0, 0]; // memory, then written, then verified
      expect(verdicts.map(() => p1ReplyBit(send(Buffer.from([P1_POLL]))[0]))).toEqual(verdicts);
      expect(rom.started).toBe(true);
      expect(rom.ram.subarray(0, file.length)).toEqual(file);
      if (target === 'EEPROM') expect(rom.eeprom).toEqual(rom.ram);
      else expect(rom.eeprom).toBeNull();
    }
  );
});
