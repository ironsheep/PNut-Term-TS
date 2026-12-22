/** @format */

/**
 * Which file -r and -f load, and what the command line says about it.
 *
 * The CLI runs in this process, over a pretend USB device list and a stand-in for the headless
 * run, so nothing opens a port. cliExitCodes.test.ts covers the codes a shell sees.
 */

const headlessRuns: Array<{ file: string | undefined; toFlash: boolean }> = [];

jest.mock('../src/classes/headlessController', () => ({
  HeadlessController: class {
    constructor(_context: unknown, file: string | undefined, toFlash: boolean) {
      headlessRuns.push({ file, toFlash });
    }
    async run(): Promise<number> {
      return 0;
    }
  }
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { ExitCode } from '../src/utils/exitCodes';

const FIXTURES = path.join(__dirname, 'fixtures', 'p1');
const P2_BIN = path.join(
  __dirname,
  '..',
  'DOCs',
  'pascal-REF',
  'SingleStep-Debugger-Test-Programs',
  'test06_flags_skip.bin'
);
const P1: Record<string, string> = { '.bin': 'blink.binary', '.binary': 'blink.binary', '.eeprom': 'blink-32k.eeprom' };

let DebugTerminal: any;
let dir: string;
let enumerations = 0;

beforeAll(async () => {
  // Importing the CLI runs it once on this process's arguments and sets its exit code. Give it
  // a command line that stops at once, and put both back.
  const savedArgv = process.argv;
  process.argv = [savedArgv[0], 'pnut-term-ts', '-b', 'bad'];
  const spies = (['log', 'error'] as const).map((k) => jest.spyOn(console, k).mockImplementation(() => undefined));
  DebugTerminal = require('../src/pnut-term-ts').DebugTerminalInTypeScript;
  while (process.exitCode === undefined) await new Promise((resolve) => setTimeout(resolve, 5));
  process.exitCode = undefined;
  process.argv = savedArgv;
  spies.forEach((spy) => spy.mockRestore());
  jest.spyOn(DebugTerminal.prototype, 'loadUsbPortsFound').mockImplementation(async function (this: any) {
    enumerations++;
    this.deviceInfoList = [{ path: '/dev/ttyTEST0', serialNumber: 'TESTPLUG' }];
    this.context.runEnvironment.serialPortDevices = ['/dev/ttyTEST0,TESTPLUG'];
  });
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-file-'));
  headlessRuns.length = 0;
  enumerations = 0;
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true });
});

afterAll(() => {
  jest.restoreAllMocks();
});

const at = (name: string): string => path.join(dir, name);
const put = (name: string, from: string): void => fs.copyFileSync(path.resolve(FIXTURES, from), at(name));

async function run(...args: string[]): Promise<{ code: number; output: string }> {
  let output = '';
  const take = (...text: unknown[]): void => void (output += text.join(' ') + '\n');
  const spies = (['log', 'error', 'warn', 'info'] as const).map((k) => jest.spyOn(console, k).mockImplementation(take));
  const streams = [process.stdout, process.stderr].map((stream) =>
    jest.spyOn(stream, 'write').mockImplementation((text: any) => {
      output += String(text);
      return true;
    })
  );
  const savedArgv = process.argv;
  process.argv = [savedArgv[0], 'pnut-term-ts', '--headless', '-p', 'TESTPLUG', ...args];
  try {
    const code = await new DebugTerminal().run();
    return { code, output: output.replace(/\r/g, '') };
  } finally {
    process.argv = savedArgv;
    [...spies, ...streams].forEach((spy) => spy.mockRestore());
  }
}

describe.each([
  ['-r', false, 'RAM'],
  ['-f', true, 'EEPROM']
])('a name with no extension, %s', (flag, toFlash, memory) => {
  test.each([
    [['.bin'], '.bin'],
    [['.binary'], '.binary'],
    [['.eeprom'], '.eeprom'],
    [['.binary', '.eeprom'], '.binary'],
    [['.bin', '.eeprom'], '.bin'],
    [['.bin', '.binary', '.eeprom'], '.bin']
  ])('with %j present loads the %s file', async (present, chosen) => {
    for (const extension of present) put(`blink${extension}`, P1[extension]);
    const { code, output } = await run(flag, at('blink'));
    expect(code).toBe(ExitCode.OK);
    expect(headlessRuns).toEqual([{ file: at(`blink${chosen}`), toFlash }]);
    expect(output).toContain(`Downloading [${at(`blink${chosen}`)}] to Propeller 1 ${memory}\n`);
  });

  test('with none present names all three', async () => {
    const { code, output } = await run(flag, at('blink'));
    expect(code).toBe(ExitCode.UsageError);
    expect(output).toContain(`none of these exist: ${at('blink.bin')}, ${at('blink.binary')}, ${at('blink.eeprom')}\n`);
    expect(headlessRuns).toEqual([]);
    expect(enumerations).toBe(0);
  });
});

test('a folder does not hide the image beside it', async () => {
  fs.mkdirSync(at('blink.bin'));
  put('blink.binary', 'blink.binary');
  await run('-r', at('blink'));
  expect(headlessRuns).toEqual([{ file: at('blink.binary'), toFlash: false }]);
});

test('a name relative to the current folder is found', async () => {
  put('blink.binary', 'blink.binary');
  const relative = path.relative(process.cwd(), at('blink'));
  await run('-r', relative);
  expect(headlessRuns).toEqual([{ file: `${relative}.binary`, toFlash: false }]);
});

test('a typed extension is used as typed', async () => {
  put('blink.bin', 'blink.binary');
  put('blink.eeprom', 'blink-32k.eeprom');
  await run('-r', at('blink.eeprom'));
  expect(headlessRuns).toEqual([{ file: at('blink.eeprom'), toFlash: false }]);

  const { code, output } = await run('-r', at('blink.binary'));
  expect(code).toBe(ExitCode.UsageError);
  expect(output).toContain(`File not found for RAM download: ${at('blink.binary')}`);
  expect(output).not.toContain('.eeprom');
});

test.each([
  ['-r', 'RAM'],
  ['-f', 'FLASH']
])('a P2 program is announced as before, %s', async (flag, memory) => {
  put('prog.bin', P2_BIN);
  const { output } = await run(flag, at('prog'), '--downloadbaud', '115200');
  expect(output).toContain(`Downloading [${at('prog.bin')}] to ${memory}\n`);
  expect(output).not.toContain('Propeller 1');
  expect(output).not.toContain('--downloadbaud');
});

describe('an unusable P1 image', () => {
  test('is a usage error, before any USB work and beside the other errors', async () => {
    put('big.binary', 'big33000.binary');
    const { code, output } = await run('-r', at('big'), '-b', 'bad');
    expect(code).toBe(ExitCode.UsageError);
    expect(output).toContain(
      `${at('big.binary')} is a Propeller 1 image that cannot be loaded: it needs at least 33036 bytes of memory`
    );
    expect(output).toContain('Invalid --baud value');
    expect(output).not.toContain('Downloading');
    expect(headlessRuns).toEqual([]);
    expect(enumerations).toBe(0);
  });

  test('is refused for EEPROM alone when only its data past 32 KB is the problem', async () => {
    const image = fs.readFileSync(path.join(FIXTURES, 'blink-64k.eeprom'));
    image[0x9000] = 1;
    fs.writeFileSync(at('data.eeprom'), image);
    expect((await run('-f', at('data'))).code).toBe(ExitCode.UsageError);
    expect((await run('-r', at('data'))).code).toBe(ExitCode.OK);
  });
});

describe('--downloadbaud with a P1 image', () => {
  test('says it does not apply, and the load goes ahead', async () => {
    put('blink.binary', 'blink.binary');
    const { code, output } = await run('-r', at('blink'), '--downloadbaud', '921600');
    expect(code).toBe(ExitCode.OK);
    expect(output).toContain('--downloadbaud does not apply to a Propeller 1, which always loads at 115200');
    expect(headlessRuns).toHaveLength(1);
  });

  test('is not mentioned when it was not given, or when the run is refused', async () => {
    put('blink.binary', 'blink.binary');
    expect((await run('-r', at('blink'))).output).not.toContain('--downloadbaud');
    expect((await run('-r', at('blink'), '--downloadbaud', '921600', '-b', 'bad')).output).not.toContain('does not apply');
  });
});

test('--help names both chips for -f and the three extensions', async () => {
  const { output } = await run('--help');
  expect(output).toMatch(/--flash <fileSpec>\s+Download to FLASH \(P2\) or EEPROM \(P1\) and run/);
  expect(output).toContain('.bin, .binary, .eeprom');
});
