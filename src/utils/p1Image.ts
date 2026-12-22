/** @format */

/**
 * Recognises a Propeller 1 image by its content.
 *
 * `.bin` and `.binary` are used for both chips, so the extension cannot decide.
 *
 * LAYOUT (Pascal: /pascal-source/p1serialstuff/EditorUnit.pas, ComposeRAM)
 *
 *   $6 pbase   start of the program, always $0010
 *   $8 vbase   end of the program, start of variables
 *   $A dbase   start of the stack, after variables and the 8-byte initial call frame
 *   $C pcurr   first instruction
 *   $E dcurr   initial stack pointer
 *
 * Only the first vbase bytes are sent, as the Pascal does; the boot ROM supplies the rest. The
 * call frame's bytes add up to $EC, and program plus frame add up to 0 mod 256.
 */

import * as fs from 'fs';

const HEADER_SIZE = 16;
const PROGRAM_START = 0x0010;
const HUB_RAM_SIZE = 0x8000;
const CALL_FRAME_SUM = 0xec;

export type P1Target = 'RAM' | 'EEPROM';

export type P1Image =
  | { usable: true; payload: Buffer } // the bytes to send, a whole number of longs
  | { usable: false; reason: string }; // completes "<file> cannot be loaded: ..."

/**
 * Read a file's content as a P1 image.
 * @returns null if it is not a P1 image, which leaves it to the P2 path.
 */
export function parseP1Image(file: Buffer, target: P1Target): P1Image | null {
  if (file.length < HEADER_SIZE) return null;

  const pbase = file.readUInt16LE(0x6);
  const vbase = file.readUInt16LE(0x8);
  const dbase = file.readUInt16LE(0xa);
  const pcurr = file.readUInt16LE(0xc);
  const dcurr = file.readUInt16LE(0xe);

  // Every one of these must hold: a P2 image taken for a faulty P1 image would be refused.
  const isP1 = pbase === PROGRAM_START && pbase < pcurr && pcurr < vbase && vbase < dbase && dbase <= dcurr;
  if (!isP1) return null;

  if (dbase > HUB_RAM_SIZE) {
    return unusable(`it needs at least ${dbase} bytes of memory, and a Propeller 1 has ${HUB_RAM_SIZE}`);
  }
  if (vbase % 4 !== 0) {
    return unusable(`its program length, ${vbase} bytes, is not a multiple of 4`);
  }
  if (file.length < vbase) {
    return unusable(`it is cut short: ${file.length} of ${vbase} program bytes are present`);
  }

  const payload = file.subarray(0, vbase);
  const sum = payload.reduce((total, byte) => total + byte, CALL_FRAME_SUM);
  if (sum % 256 !== 0) {
    return unusable('its checksum is wrong, so the file is damaged');
  }

  if (target === 'EEPROM' && file.subarray(HUB_RAM_SIZE).some((byte) => byte !== 0)) {
    return unusable(
      `it holds data past the first ${HUB_RAM_SIZE} bytes, which the Propeller 1 loader cannot write to EEPROM ` +
        `(the program alone can still be loaded into RAM)`
    );
  }

  return { usable: true, payload };
}

function unusable(reason: string): P1Image {
  return { usable: false, reason };
}

/**
 * Read a file on disk as a P1 image.
 * @returns null if it is not a P1 image or cannot be read; the download reports an unreadable file.
 */
export function readP1ImageFromFile(filePath: string, target: P1Target): P1Image | null {
  try {
    // Reading a pipe would wait for its writer, and take the bytes from the download.
    if (!fs.statSync(filePath).isFile()) return null;
    return parseP1Image(fs.readFileSync(filePath), target);
  } catch {
    return null;
  }
}
