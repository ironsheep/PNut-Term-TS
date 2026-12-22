/** @format */

/**
 * What the Propeller 1 boot ROM reads and writes on the serial line.
 *
 * Pascal: /pascal-source/p1serialstuff/SerialUnit.pas (HardwareFound, TLong, RBit, IterateLFSR).
 *
 * The ROM has no UART. It measures low pulses against the first two it sees: one bit time is a 1,
 * two are a 0. Each byte sent is chosen for the pulses it makes, start bit included. The ROM
 * cannot send unasked either: each $F9 sent gives it the timing to answer one bit, which arrives
 * as $FE or $FF.
 */

/** The rate for the whole load. */
export const P1_LOAD_BAUD = 115200;

/** Two calibration pulses, 1 then 0. Also asks the ROM for one bit. */
export const P1_POLL = 0xf9;

/** The chip version the ROM must report. */
export const P1_VERSION = 1;

export const P1_CONNECT_BITS = 250;
export const P1_VERSION_BITS = 8;

export const P1_RUN_FROM_RAM = 1;
export const P1_PROGRAM_EEPROM_AND_RUN = 3;

/** The pseudo-random sequence that both sides prove they know. */
function lfsrBits(count: number): number[] {
  let state = 0x50; // 'P'
  return Array.from({ length: count }, () => {
    const bit = state & 1;
    state = ((state << 1) & 0xfe) | (((state >> 7) ^ (state >> 5) ^ (state >> 4) ^ (state >> 1)) & 1);
    return bit;
  });
}

/**
 * The first thing sent after a reset: calibration, our half of the sequence, and a poll for each
 * bit of the ROM's half and of its version.
 */
export function p1ConnectString(): Buffer {
  return Buffer.from([
    P1_POLL,
    ...lfsrBits(P1_CONNECT_BITS).map((bit) => 0xfe | bit),
    ...new Array(P1_CONNECT_BITS + P1_VERSION_BITS).fill(P1_POLL)
  ]);
}

/** The bits the ROM must answer: the sequence carried on from where our half ended. */
export function p1ConnectReply(): number[] {
  return lfsrBits(2 * P1_CONNECT_BITS).slice(P1_CONNECT_BITS);
}

/** One 32-bit value, low bit first, as 11 bytes: three bits in each, two in the last. */
export function p1EncodeLong(value: number): Buffer {
  const out = Buffer.alloc(11);
  let rest = value >>> 0;
  for (let index = 0; index < 11; index++) {
    const lastByte = index === 10 ? 0x60 : 0;
    out[index] = 0x92 | lastByte | (rest & 1) | ((rest & 2) << 2) | ((rest & 4) << 4);
    rest >>>= 3;
  }
  return out;
}

/** A run of program bytes, which must be a whole number of longs. */
export function p1EncodeLongs(bytes: Uint8Array): Buffer {
  // The bytes may have crossed a process boundary, which leaves a plain Uint8Array.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const longs: Buffer[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += 4) {
    longs.push(p1EncodeLong(view.getUint32(offset, true)));
  }
  return Buffer.concat(longs);
}

/** The bit in a reply byte, or null if the ROM did not send it. */
export function p1ReplyBit(byte: number): 0 | 1 | null {
  if (byte === 0xfe) return 0;
  if (byte === 0xff) return 1;
  return null;
}
