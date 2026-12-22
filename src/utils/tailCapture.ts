/** @format */

// src/utils/tailCapture.ts

/** The line counts as quiet once nothing has arrived for this long. */
export const TAIL_QUIET_MS = 50;
/** The longest wait for a quiet line, for a chip that never stops sending. */
export const TAIL_CAP_MS = 500;
/** The longest a shutdown keeps capturing: the wait for a quiet line and the extraction after it. */
export const TAIL_TOTAL_MS = 1000;

export type TailOutcome = 'quiet' | 'still-sending' | 'cut-short';

/**
 * Wait, while the caller goes on receiving, until the line is quiet. Output still in flight when a
 * shutdown begins (in the USB adapter, the OS buffer, the next read) is captured this way instead
 * of being flushed away by the port close.
 *
 * @param lastDataAt when data last arrived, as Date.now() gave it
 * @param isCutShort true once the caller wants the wait to end at once
 * @param capMs the longest to wait
 */
export async function waitForQuietLine(
  lastDataAt: () => number,
  isCutShort: () => boolean = () => false,
  capMs: number = TAIL_CAP_MS
): Promise<TailOutcome> {
  const started = Date.now();
  for (;;) {
    if (isCutShort()) return 'cut-short';
    const now = Date.now();
    if (now - Math.max(lastDataAt(), started) >= TAIL_QUIET_MS) return 'quiet';
    if (now - started >= capMs)return 'still-sending';
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
