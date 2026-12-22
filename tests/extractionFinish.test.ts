/** @format */

/**
 * ExtractionCore.finish(): no more data is coming, so everything still in the ring is released,
 * a last line with no ending included.
 */

import { SharedCircularBuffer } from '../src/classes/shared/sharedCircularBuffer';
import { SharedMessagePool, SharedMessageType } from '../src/classes/shared/sharedMessagePool';
import { ExtractionCore } from '../src/classes/shared/extractionCore';
import { WorkerExtractor } from '../src/classes/shared/workerExtractor';

const TERMINAL = SharedMessageType.TERMINAL_OUTPUT;
const COG0 = SharedMessageType.COG0_MESSAGE;

function setUp() {
  const ring = new SharedCircularBuffer(1 << 18);
  const pool = new SharedMessagePool();
  const out: [SharedMessageType, string][] = [];
  const ids: number[] = [];
  let clock = 1000;
  const core = new ExtractionCore(ring, pool, (id) => ids.push(id), { now: () => clock });
  const send = (data: string | Uint8Array): void => {
    ring.appendAtTail(typeof data === 'string' ? Uint8Array.from(Buffer.from(data, 'latin1')) : data);
    core.pump();
  };
  /** Read and release what has been extracted, as the main thread does. */
  const read = (): [SharedMessageType, string][] => {
    for (const id of ids.splice(0)) {
      const slot = pool.get(id);
      out.push([slot.readType() as SharedMessageType, Buffer.from(slot.readData()).toString('latin1')]);
      pool.release(id);
    }
    return out;
  };
  const finish = (): number => {
    for (let calls = 1; calls < 1000; calls++) {
      if (core.finish()) return calls;
      read();
    }
    throw new Error('finish() never returned true');
  };
  return { ring, pool, core,send, read, finish, idle: () => (clock += 100) };
}

test('a last line with no ending is released, after the complete ones', () => {
  const t = setUp();
  t.send('Cog0  one\r\ntwo\r\nprompt: ');
  t.idle();
  t.finish();
  expect(t.read()).toEqual([
    [COG0, 'Cog0  one\r\n'],
    [TERMINAL, 'two\r\n'],
    [TERMINAL, 'prompt: ']
  ]);
  expect(t.ring.hasData()).toBe(false);
});

test('an unfinished cog line stays a cog line', () => {
  const t = setUp();
  t.send('Cog0  hal');
  t.idle();
  t.finish();
  expect(t.read()).toEqual([[COG0, 'Cog0  hal']]);
});

test('it is not finished while data may still be arriving', () => {
  const t = setUp();
  t.send('part');
  expect(t.core.finish()).toBe(false);
  expect(t.read()).toEqual([]);
});

test('an unfinished display command is text, so no window acts on half of it', () => {
  const t = setUp();
  t.send('`plot save');
  t.idle();
  t.finish();
  expect(t.read()).toEqual([[TERMINAL, '`plot save']]);
});

test('unfinished binary is released as text, never as a debugger packet', () => {
  const t = setUp();
  t.send(Uint8Array.from([1, 0, 0, 0, 0x55, 0x66]));
  t.idle();
  t.finish();
  expect(t.read()).toEqual([[TERMINAL, '\x01\0\0\0\x55\x66']]);
});

test('a debugger packet cut off part way is dropped', () => {
  const t = setUp();
  const packet = new Uint8Array(456).fill(0x11);
  packet.set([0, 0, 0, 0]);
  t.send(packet); // opens a debug session, whose next part never comes whole
  t.send(Uint8Array.from([1, 2, 3]));
  t.idle();
  t.finish();
  expect(t.read().map(([type, data]) => [type, data.length])).toEqual([[SharedMessageType.DEBUGGER0_416BYTE, 456]]);
});

test('the drain waits for data the ring had no room for', async () => {
  const extractor = new WorkerExtractor();
  try {
    await new Promise<void>((resolve) => extractor.once('workerReady', () => resolve()));
    const pool = extractor.getMessagePool();
    const got: Buffer[] = [];
    extractor.on('messageExtracted', (id: number) => {
      got.push(Buffer.from(pool.get(id).readData()));
      pool.release(id);
    });
    const line = (i: number): string => `${i} `.padEnd(998, 'x') + '\r\n';
    const sent = Buffer.from(Array.from({ length: 900 }, (_, i) => line(i)).join(''));
    for (let at = 0; at < sent.length; at += 4096) extractor.receiveData(sent.subarray(at, at + 4096));
    expect(extractor.getBackpressureDebug().pendingRingChunks).toBeGreaterThan(0);
    // While they cannot move on, the drain is not done, though the worker has emptied the ring.
    const flush = jest.spyOn(extractor as any, 'flushPendingRing').mockImplementation(() => undefined);
    expect(await extractor.drain(500)).toBe(false);
    flush.mockRestore();
    expect(await extractor.drain(10000)).toBe(true);
    expect(Buffer.concat(got).equals(sent)).toBe(true);
  } finally {
    await extractor.shutdown();
  }
}, 20000);

test('100,000 bytes with no line ending come out whole and in order, through a nearly full pool', () => {
  const t = setUp();
  const held: number[] = [];
  for (let slot = t.pool.acquire(4096); slot; slot = t.pool.acquire(4096)) held.push(slot.poolId);
  held.slice(0, 3).forEach((id) => t.pool.release(id));
  const sent = Buffer.from(Array.from({ length: 100_000 }, (_, i) => 0x21 + (i % 90)));
  t.send(sent);
  t.idle();
  expect(t.finish()).toBeGreaterThan(1); // the pool filled, and it went on once there was room
  const got = t.read();
  expect(Buffer.from(got.map(([, data]) => data).join(''), 'latin1').equals(sent)).toBe(true);
  expect(got.every(([type]) => type === TERMINAL)).toBe(true);
});
