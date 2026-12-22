/** @format */

/**
 * Recognising Propeller 1 images (src/utils/p1Image.ts).
 *
 * The images in tests/fixtures/p1 were compiled by pnuts v0.5.1 from the .spin files beside them:
 * `pnuts blink.spin`, `pnuts -F [-M 65536] blink.spin`, `pnuts -F -M 65536 big33000.spin`.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { P1Target, parseP1Image, readP1ImageFromFile } from '../src/utils/p1Image';

const FIXTURES = path.join(__dirname, 'fixtures', 'p1');
const fixture = (name: string): Buffer => fs.readFileSync(path.join(FIXTURES, name));

const VBASE = 0x8;
const DBASE = 0xa;

/** blink.binary with one header word changed, and its checksum made right again. */
function withWord(offset: number, value: number, file = fixture('blink.binary')): Buffer {
  file.writeUInt16LE(value, offset);
  file[5] = 0;
  const end = file.readUInt16LE(VBASE);
  const sum = file.subarray(0, end).reduce((total, byte) => total + byte, 0xec);
  file[5] = (256 - (sum % 256)) % 256;
  return file;
}

function reason(file: Buffer, target: P1Target = 'RAM'): string {
  const image = parseP1Image(file, target);
  if (!image || image.usable) throw new Error(`expected an unusable P1 image, got ${JSON.stringify(image)}`);
  return image.reason;
}

describe('a P1 image', () => {
  test.each<P1Target>(['RAM', 'EEPROM'])('gives the same payload from each file format, for %s', (target) => {
    const binary = fixture('blink.binary');
    expect(binary).toHaveLength(48);
    expect(fixture('blink-32k.eeprom')).toHaveLength(32768);
    expect(fixture('blink-64k.eeprom')).toHaveLength(65536);
    for (const name of ['blink.binary', 'blink-32k.eeprom', 'blink-64k.eeprom']) {
      const image = parseP1Image(fixture(name), target);
      expect(image).toEqual({ usable: true, payload: binary });
    }
  });

  test('is recognised whatever the file is called', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'p1image-'));
    const file = path.join(dir, 'program.bin');
    try {
      fs.writeFileSync(file, fixture('blink.binary'));
      expect(readP1ImageFromFile(file, 'RAM')).toEqual({ usable: true, payload: fixture('blink.binary') });
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });

  test('may use all 32768 bytes of memory', () => {
    const file = withWord(DBASE, 0x8000);
    file.writeUInt16LE(0x8000, 0xe);
    expect(parseP1Image(withWord(DBASE, 0x8000, file), 'RAM')).toMatchObject({ usable: true });
  });
});

describe('an unusable P1 image says why', () => {
  test('one byte short', () => {
    expect(reason(fixture('blink.binary').subarray(0, 47))).toBe('it is cut short: 47 of 48 program bytes are present');
  });

  test('any one byte of the program changed', () => {
    for (let index = 0x10; index < 48; index++) {
      const file = fixture('blink.binary');
      file[index] ^= 0x01;
      expect(reason(file)).toBe('its checksum is wrong, so the file is damaged');
    }
  });

  test('a program length that is not a multiple of 4', () => {
    expect(reason(withWord(VBASE, 46))).toBe('its program length, 46 bytes, is not a multiple of 4');
  });

  test('too big for the memory', () => {
    const file = fixture('big33000.binary');
    expect(file).toHaveLength(33028);
    expect(reason(file)).toBe('it needs at least 33036 bytes of memory, and a Propeller 1 has 32768');

    const oneOver = fixture('blink.binary');
    oneOver.writeUInt16LE(0x8001, 0xe);
    expect(reason(withWord(DBASE, 0x8001, oneOver))).toContain('it needs at least 32769 bytes');
  });

  test('data past 32 KB, for EEPROM only', () => {
    for (const index of [0x8000, 0xffff]) {
      const file = fixture('blink-64k.eeprom');
      file[index] = 1;
      expect(reason(file, 'EEPROM')).toBe(
        'it holds data past the first 32768 bytes, which the Propeller 1 loader cannot write to EEPROM ' +
          '(the program alone can still be loaded into RAM)'
      );
      expect(parseP1Image(file, 'RAM')).toEqual({ usable: true, payload: fixture('blink.binary') });
    }
  });
});

describe('anything else is not a P1 image', () => {
  test.each([
    ['program start is not $0010', 0x6, 0x0014],
    ['first instruction at the program start', 0xc, 0x0010],
    ['first instruction at the program end', 0xc, 48],
    ['program end at the stack start', DBASE, 48],
    ['stack pointer below the stack start', 0xe, 87]
  ])('%s', (_name, offset, value) => {
    expect(parseP1Image(withWord(offset, value), 'RAM')).toBeNull();
  });

  test('a file too short to hold the header', () => {
    expect(parseP1Image(fixture('blink.binary').subarray(0, 15), 'RAM')).toBeNull();
    expect(parseP1Image(Buffer.alloc(0), 'RAM')).toBeNull();
  });

  test('a file that cannot be read', () => {
    expect(readP1ImageFromFile(path.join(FIXTURES, 'missing.binary'), 'RAM')).toBeNull();
  });

  test('every P2 binary in the repository', () => {
    const programs = path.join(__dirname, '..', 'DOCs', 'pascal-REF');
    const dirs = ['SingleStep-Debugger-Test-Programs', 'Throughput-Test-Programs'].map((d) => path.join(programs, d));
    const files = [...dirs, path.join(__dirname, 'fixtures', 'debugger')].flatMap((dir) =>
      fs.readdirSync(dir).filter((name) => name.endsWith('.bin')).map((name) => path.join(dir, name))
    );
    expect(files.length).toBeGreaterThanOrEqual(16);
    for (const file of files) {
      expect([file, readP1ImageFromFile(file, 'EEPROM')]).toEqual([file, null]);
    }
  });
});
