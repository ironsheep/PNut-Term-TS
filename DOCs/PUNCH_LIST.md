# Release Punch List

Tracking items that need attention before or shortly after release.

Last swept: **2026-12-21** (SSDB disassembly-parity sprint closeout: the operand-text item and
the headless end-marker item moved to `DOCs/plans/archive/PUNCH-LIST-2026-12-21-archive.md`).
Previous sweeps: 2026-11-24, `DOCs/plans/archive/PUNCH-LIST-2026-11-24-archive.md`;
2026-07-27, `DOCs/plans/archive/PUNCH-LIST-2026-07-27-archive.md`.

**v1.1.4 is the current release.** The `🚦 GATES 1.0.0` program is complete — G1–G7 all closed — and the
roster, with each gate's closure record, is preserved in that archive. Nothing on this list
gates a release any longer; everything here is post-1.0 work.

---

## Open Items

### P2 - Should Fix

- [ ] **BITMAP sparse rendering model deviation — CONFIRMED real parity gap (audit 2026-06-14); small fix.**
  - `debugBitmapWin.ts:1435` `if (this.state.sparseMode && value === this.state.backgroundColor) { step; continue; }` SKIPS any pixel whose value equals the sparse colour. Pascal draws a bordered dot for *every* sparse pixel (`SmoothShape`, DebugDisplayUnit.pas:2472-2479) → we under-draw. Narrow edge case (only pixels exactly equal to the sparse colour). Fix = remove/relax that skip so those pixels also get the two-layer bordered-dot render.
  - Not exercised by fig-06 (no sparse). **Demo written:** `REF-NO-COMMIT/WIndow ISSUES/fig-12-bitmap-sparse/` (DRAFT, needs compile-check).

- [ ] **LOGIC RANGE bus-waveform rendering — CONFIRMED real parity gap (audit 2026-06-14); needs NEW drawing code.**
  - Parse parity complete (`isRange`/`busWidth` tagged), but the renderer has NO bus path: `drawChannelFromSamples` only draws a 1-bit high/low trace (`invSample = 1 - samples[i]`), so a RANGE bus shows as N stacked 1-bit lines instead of one multi-bit value (bus-band) waveform. Fix = a new bus-waveform draw branch (logic-analyzer bus band with value crossings).
  - Not exercised by fig-06 (single-bit channels only). **Demo written:** `REF-NO-COMMIT/WIndow ISSUES/fig-11-logic-range/` (DRAFT, needs compile-check).

### P2 - Floating promises in the Electron main process (raised 2026-08-24, v1.0.4 exit-code fix)

- [ ] **115 unhandled promise statements remain in the Electron main process** —
  `mainWindow.ts` (47), the nine debug windows, `debugWindowBase.ts`, `electron-main.ts`.
  Run `npm run check:promises:all` for the list. These are the SAME construct that caused
  the v1.0.4 defect (an async call nobody awaits or catches), but a different blast radius:
  `electron-main.ts` installs its own `unhandledRejection` handler, so a rejection there
  does not rewrite the exit status. That is why the gate
  (`scripts/check-floating-promises.js`) is HARD over the CLI/headless/worker set and
  ADVISORY here — converting 115 render-path call sites is real work with real regression
  risk and does not belong in a patch release. Bring the advisory number down deliberately,
  a window at a time, each with hardware verification. `// floating-promise-ok: <reason>`
  marks a site that is genuinely fire-and-forget.

### P2 - The Electron main process's crash handlers mask failures as SUCCESS (raised 2026-08-24)

- [~] **FIXED in v1.1.0 (2026-09-29), not yet validated on hardware.** Stephen chose option
  (a): a new exit code 70 `InternalError` (`src/utils/exitCodes.ts:56`). Both handlers now
  exit with it, headed and headless (`src/electron-main.ts:289`, `:297-309`). No bench run has
  deliberately provoked a crash, so it stays `[~]`; the fault-path bench checks (exit 70 = an
  internal crash) are the validation. Original finding: **`electron-main.ts:294-301` answers
  both `uncaughtException` and `unhandledRejection` with `app.quit()`** — which runs the normal shutdown and exits with `shutdownExitCode`,
  i.e. **0**. So a genuine crash in the headed process reports success to the shell. This is
  the exact mirror image of the v1.0.4 defect (which reported failure after success), and it
  is in the same contract: `src/utils/exitCodes.ts` promises a launching script can branch
  on `$?` identically headed or headless. NOT fixed in v1.0.4 on purpose: the right answer
  needs a decision from Stephen, because the exit-code map has no "internal error" code and
  adding one is a contract change. Options: (a) add a code (e.g. 70, the BSD `EX_SOFTWARE`
  convention) and report crashes with it; (b) reuse `PortError`, which is honest about
  "something failed" but misleading about what; (c) adopt the CLI's asymmetric rule —
  loud report, and keep an already-decided status, fail only if nothing was decided yet.
  My lean is (c) plus (a). Needs hardware verification of headed shutdown either way.

### P2 - Bench-verify the fault paths of downloads and runs (moved from task «#101», 2026-11-24)

- [ ] **The four failure exit codes have never been measured on hardware.** Stephen,
  2026-11-24: the routine version checks did not force these, and normal use never
  triggers them. The clean-run half is already closed by everyday use: a clean end-marker
  run exits 0 without the `*** THIS LOG IS INCOMPLETE ***` stamp, and the GUI still opens a
  port, downloads and does DTR/RTS resets (Stephen's v1.1.0 pass, macOS + Pi, 2026-09-29).
  Run on the current release, macOS at least, Pi if time allows:
  1. `--headless -r prog.bin --timeout N`, with N short enough to expire DURING the
     download: expect exit **124**, not a crash and not exit 1.
  2. Ctrl-C mid-download: expect exit **0**.
  3. `--headless -p /dev/nonexistent --timeout 600`: expect an IMMEDIATE exit **1** that
     names the port-open failure, not a ten-minute wait.
  4. Unplug the Prop Plug mid-run with `--end-marker` and no `--timeout`: expect exit **1**,
     a loud `SERIAL PORT FAILED MID-RUN` line and the incomplete-log stamp, not a hang.
  - Any exit **70** means an internal crash: capture the log. A pass here also validates
    the `[~]` crash-handler item below.
  - Mechanisms: memory `teardown-race-deref-class.md`, `linux-bench-is-slow-pi.md`.

### P2 - Does the GUI log lose the end of a run the way headless did? (raised 2026-12-03)

- [ ] **Unaudited: the windowed app's log may drop the last bytes of a run that ends on an
  end marker.** v1.1.4 fixed seven ways the `--headless` log lost bytes (commit `100dcf4`):
  1. The chunk that carried the end marker was never written.
  2. Bytes were dropped once the shutdown began.
  3. The port close discarded the OS receive buffer.
  4. Each chunk was decoded as UTF-8 separately, so invalid or split bytes became U+FFFD.
  5. A close before the log file opened lost what was buffered.
  6. `DEBUG_END_SESSION` dropped the rest of its chunk.
  7. A last line with no line ending was not called out.

  Only the headless path (`headlessController.ts`, `headlessFileLogger.ts`) was traced. The
  windowed path is separate code: `loggerWin.ts` (log file) and `mainWindow.ts` (shutdown,
  serial close, `--exit-on-end-session`), with the serial read in the worker. It may repeat
  any of the seven. Most likely: whether the marker's own chunk and the bytes in flight at
  shutdown reach the log before `UsbSerial.setShuttingDown(true)` and the RX flush in
  `close()`.
  - Trace each of the seven against the windowed path. Write a test that fails on any loss
    found (one chunk holding real output plus the marker; data arriving after the
    shutdown starts), then fix it.
  - Hardware check: a GUI run with `--exit-on-end-session`, where the program prints its
    results and the marker in one burst. Every result line should be in the log file.
  - Related, not a loss: with `--downloadbaud`, the P2's first output after a download can
    arrive before the port is switched back to the debug baud, so it is garbled. Applies
    to headless and windowed runs alike.
  - Context: the 2026-12-03 headless report and fix are in `CHANGELOG.md` under v1.1.4 and
    in `tests/headlessTailCapture.test.ts`.

### P2 - The saved RTS line is unverified on hardware (raised 2026-12-22)

- [ ] **No download has been run on an adapter that resets with RTS.** v1.2.0 makes a download and the
  startup reset use the line saved in PropPlug Management. Tests cover it, but Stephen has no RTS-only
  adapter. To close it, on such an adapter saved as **RTS** and without `--rts`: a P1 and a P2 download
  must both load, with exit code 0. A user with one could run it.

### P2 - Very long messages stop the GUI's extractor (raised 2026-12-22)

Stephen, 2026-12-22: stays here, not in v1.2.0, because it is uncommon.


- [ ] **A message over 8184 bytes ends the extraction worker; the GUI then shows nothing more.**
  `scanTextMessage` (`src/classes/shared/extractionCore.ts`) accepts text up to 65536 bytes, but the
  largest `SharedMessagePool` slot holds 8184, so `writeData` throws inside the worker's loop. Nothing
  restarts the worker or tells the user: `WorkerExtractor` emits `workerError` and logs only when its
  console diagnostics are on. Reproduced: one 9000-byte line. A large `SPRITEDEF` or a binary dump
  can be that long. Headless runs do not use this code.
- [ ] **65536 bytes with no line end and no pause block the extractor while they keep coming.** The scan
  gives up, goes back to the first byte and repeats on every tick. Plain text is released at the first
  50 ms pause; a display command or cog line that long is held for good. Reproduced with 70000 bytes.
- Fix shape for both: a third size class in the pool for messages up to the text limit, and release a
  run that reaches the limit instead of giving up. The slot length field is 16 bits, so the limit
  becomes 65535. `tests/serialMessageProcessorIntegration.test.ts` ("should handle buffer overflow and
  recover") sends 16384 bytes with no line end and accepts any result; make it exact.

### P3 - Message framing at a read boundary (raised 2026-12-22)

No bytes are lost in either case.

- [ ] **A backtick command is cut in two when a USB read ends just after a CR LF or LF CR inside its
  data.** That pair at the end of the data ends the message at once, without the 50 ms wait a lone CR
  or LF gets. Waiting would delay every reply-driven command by up to 50 ms, so it needs a rule that
  does not.
- [ ] **A debugger Phase-1 packet that arrives with no `CogN  INIT` banner before it is cut at the
  first line-end byte in it**, because debugger framing is armed by the banner. The P2 normally sends
  the banner first; attaching to a program already running would not see one.

- [ ] **Plain text sent straight after a backtick command is joined to it** when its line starts with
  anything but a backtick, `C`, `0xDB` or `0x01`-`0x10` (`looksLikeMessageStart`; the strict rule
  protects `SPRITEDEF` data). The text is handled as part of the command, so an end marker such as
  `END_SESSION` there does not end a GUI run. `debug("END_SESSION")` is not affected: its line starts
  with `Cog`. Found by reading.

### P3 - An earlier program's end marker can end a new run (raised 2026-12-22)

- [ ] **A run that downloads can end, with exit code 0, before its program is loaded.** If the board is
  still running a program that keeps printing the marker or sending `DEBUG_END_SESSION`, one that
  arrives between the port opening and the download's reset (about 50 ms) ends the run. GUI and
  headless alike. Found by reading; not reproduced. Likely fix: with `-r` or `-f`, honour no end of
  session until the download has reset the chip.

### P3 - A discard that overlaps a second download can leave the port with no reader (raised 2026-12-22)

- [ ] **macOS and Linux: nothing more is received until the port is reopened.** `clearGarbageBytes()`
  (`src/utils/usb.serial.ts`) saves the port's `data` handlers and puts them back 25 ms later. If it
  starts in the 15 to 30 ms after a download reset has reopened the port with no reader, it saves an
  empty list, then removes the reader the reset attached meanwhile. It needs the discard after one
  GUI download to overlap the reset of the next. Found by reading; not reproduced. Likely fix: have
  the one receive handler do the discarding, so no handler is ever swapped.

### P3 - A damaged user settings file loses the known-device list (raised 2026-12-22)

- [ ] **The user settings file is written in place, and a file that cannot be parsed is read as
  empty.** If a write is cut short, the next save replaces the file without the device list (names
  and reset lines) or any other setting. Shape: write a temporary file and rename it over the old
  one, and refuse to overwrite a file that exists but does not parse. `src/utils/context.ts`:
  `saveUserGlobalSettings`, `addOrUpdateKnownPropPlug`, `deleteKnownPropPlug`.
- [ ] **Applying the Preferences dialog drops a setting it does not show when that setting sits inside
  a group it does show**, such as `logging.maxLogSize`. Whole groups it does not show are kept.
  Shape: keep the missing keys at every level in `saveUserGlobalSettings`, not only the top one.
- [ ] **A device switch completed while a download is changing the baud rate would split that download
  between two ports.** `executeDownload` (`src/classes/mainWindow.ts`) holds the port but reads
  `this.downloader` after the wait. It needs a close and reopen within a few milliseconds. Shape:
  hold the downloader next to the port.

### P3 - Doc instruments use a PID-named temp file (raised 2026-08-23)

- [ ] **`check_doc_claims.sh` writes `/tmp/.doc_orphans.$$` and does not clean it up on
  failure.** `$$` is the invoking shell's PID and PIDs are reused, so a stale file from a
  crashed run can be read by a later one. During the release-gate work this block was twice
  observed reporting 0 findings when the instrument independently reported 15 — not
  reproduced since — 10/10 consecutive runs report correctly — and this is the leading
  suspect. Both zero readings happened in a run that immediately followed a doc write in
  the same shell command, so a partially-settled view of the tree is the other candidate. Fix = `mktemp` plus an EXIT trap, the
  way the same script already handles `SRC_STRINGS`. Low impact (the counts are advisory and
  cannot fail a release) but it is a silent-wrong-number path, which is the one shape these
  instruments must never have. `scripts/check-release-consistency.sh` currently guards the
  symptom by asserting the output shape before trusting a count.

### P3 - Measure the real throughput ceiling per platform (raised 2026-08-22, baud-naming sprint)

**Not release-gating. v1.0.2 ships without this** — Stephen's call, 2026-08-22. The product is
correct as it stands; this closes a *knowledge* gap, not a defect.

- [ ] **Build the throughput rig and set `MAX_VALIDATED_BAUD` from measured data.**

  **What we know today.** The only hardware-measured sustained figure is **2 Mbaud** (v0.11.7:
  161,252 sequence-numbered lines, zero gaps, 0.6-1.9% of a core). `MAX_VALIDATED_BAUD` in
  `src/utils/p2DebugHeader.ts` is set from exactly that run, and `--baud` above it warns that
  behavior is UNMEASURED — deliberately NOT that data will drop, because nobody has run the
  experiment in either direction.

  **What is NOT evidence** (do not promote any of these into the constant):
  - `CRITICAL_FIXES_DETAILED_EXPLANATION.md:486` "Potential for 2.5-3 Mbps with minor tuning" —
    the closing line of a CPU-budget arithmetic block, a projection.
  - `usb-performance-investigation/README.md:117` "3-5 Mbps capability" — the predicted *result*
    of Phase 2 work, and :127 "5-10 Mbps" is labelled theoretical in the doc itself.
  - `IMPLEMENTATION_NOTES.md:5505` "Max sustained rate: 16 Mbps" — **wrong**, sits two lines from
    "CPU: ~5% at 2 Mbps" and is contradicted by the investigation's own "~2 Mbps". Correct it.

  **Why it needs its own rig, not the DEBUG path.** We control both ends, so we can measure
  instead of infer: a purpose-built P2 generator + host harness with structured packets removes
  every debug-ROM constraint and yields exact loss rather than an inference from a gap in a log.

  **Design agreed 2026-08-22** (build to this; do not re-derive):
  - **TWO numbers, and the gap between them is the actionable part.** (1) *Transport ceiling* — a
    minimal Node reader over the same `serialport` stack that only counts bytes, i.e. what the
    platform can do with our pipeline absent. (2) *App ceiling* — the same stream through
    PNut-Term-TS end to end. Close together = platform-bound, optimizing us is wasted; far apart
    = our code, and worth work. Today we cannot tell those apart, which is how both "16 Mbps" and
    "~2 Mbps" ended up in the docs.
  - **Frame**: fixed 256 bytes — magic(4) | seq(4) | rateId(2) | payload(242, PRNG seeded from
    seq) | CRC32(4). The seeded payload is load-bearing: without it a torn read that substitutes
    bytes is indistinguishable from a clean one. CRC + derivable payload separates DROPPED,
    CORRUPTED and REORDERED — three failure modes with three different fixes.
  - **Sweep**: P2-driven, one-way, no bidirectional timing to get wrong. Idle at 115200 (safe on
    every platform per our own open-at-115200-first workarounds), announce `RATE <n> BEGIN` in
    ASCII at the base rate, idle ~100 ms as a clean seam, switch the TX smart pin, stream N
    frames, drop back and report `RATE <n> SENT <count>`. The host compares its intact count
    against the P2's SENT count, so we never trust the host's idea of what *should* have arrived.
  - **Bisect, don't ladder** — coarse walk up until loss goes non-zero, then bisect. Bench time on
    three machines is the scarce resource.
  - **Two axes beyond rate, and these are the ones that will surprise us**: (a) RENDER LOAD — the
    [#30] finding was that loss appeared under render pressure, not on a quiet line, so every rate
    needs a quiet pass and a loaded pass and the delta is the result; (b) CONSUMER SHAPE — headless
    (pure pipe) and GUI-with-windows-open are different ceilings, and **the GUI number is the one
    that belongs in `MAX_VALIDATED_BAUD`**, because that is what a user runs.
  - **Duration**: long enough to be *sustained*. Cautionary precedent in
    `DOCs/pascal-REF/Throughput-Test-Programs/stress01_stream.spin2` — its first version streamed
    200,000 lines and left the app chewing a ~4 minute backlog, which measures the backlog, not
    the rate.

  **Platforms**: macOS, Linux, Windows x64 AND Windows ARM64 — the last two separately, since
  macOS and Windows ARM64 are the ones that cannot open above 230400 directly
  (`usb.serial.ts:146` opens at 115200 first) and Windows needed a wholly different transport.
  A single hard cap would be wrong on at least one of them; that is why the current behavior
  warns rather than refuses.

  **Container work vs bench work**: both halves of the rig (the `.spin2` generator compiled with
  `pnut-ts -d`, the Node harness, the analysis script) can be built in the container. Only the
  running needs hardware. Run it as its own session — do NOT bolt it onto the SSDB
  re-certification session, which is already loaded.

  **Done means**: one table per platform (rate → sent → intact → loss % → corrupted-vs-dropped,
  quiet and loaded); `MAX_VALIDATED_BAUD` reset from the measured GUI number with the run cited in
  its comment; the warning text revisited if the data shows a real cliff; and the three stale
  figures above corrected in the docs.

### P3 - Stale-constant debris from the Phase-1 456-byte resize (found 2026-07-27, debugger-arc closeout)

Carried over from `DOCs/plans/archive/CLOSEOUT-2026-07-27-DEBUGGER-ARC.md`. The comms-re-frame
§5 work proved Phase-1 is **456 bytes / 124 hub words** and that **no 416/104 variant exists**;
these are the sites the resize did not sweep. None affects shipped behavior — they mislead the
next reader, which is why they are filed rather than forgotten.

- [ ] **`ENABLE_DEBUGGER_WINDOWS` is a dead feature flag — delete it and both dead branches.**
  Hardcoded `true` since v0.9.26 (`src/utils/context.ts:5`), so neither consumer can ever fire:
  `windowRouter.ts:419` (`!ENABLE_DEBUGGER_WINDOWS && data.length === 416` — dead twice over,
  since the length is never 416 either) and `mainWindow.ts:354`. Per the standing "remove
  controls that don't earn their keep" rule, delete rather than repair.
- [ ] **The Debug Logger's debugger-packet formatter still keys on 416.** `loggerWin.ts:2042`
  (`data.length === 416 ? 40 : data.length`) and `:2089` truncate a debugger packet to its
  40-byte status block — but Phase-1 is 456, so the truncation never triggers and the packet
  would hex-dump in full. Largely unreachable since the §2 wiretap guard
  (`windowRouter.ts:384`), which is why nobody has seen it. Fix the constant and add the test
  that would have caught it.
- [ ] **`DEBUGGER*_416BYTE` enum names are misnomers** (`sharedMessagePool.ts:58-65` plus ~10
  call sites). The values are correct; only the names lie. Cosmetic and repo-wide — do as a
  dedicated mechanical rename, never folded into behavioral work.

### P2 - Single-Step Debugger (ssdbgr) — pre-test audit findings (2026-06-16)

Audited `debugDebuggerWin.ts` message path while sweeping the v0.9.67/.68 serialization fixes across all windows. **VERDICT: the message path is SOUND** — it uses base `updateContent` (single-flight serialization applies) + base `onWindowReady` (the v0.9.68 drain-vs-live fix applies), and its own renderer-readiness buffering is correct (`forwardPhase1/3ToRenderer` push to `pendingPhase1`/`pendingPhase3` when `!rendererReady`, drained in order on renderer `'ready'` at :385-388). No premature-ready packet loss; not vulnerable to either problem we fixed. Items below are cleanup/watch, not blockers.

- [ ] **Remove vestigial dead code (clarity, low-risk).** `deferredMessages` (`debugDebuggerWin.ts:66`) is **write-only**: pushed at :629, reset at :605, **never read**. Its defer branch in `processMessageImmediate` (:625-635) is effectively dead — `componentsReady` is set `true` in the constructor (:96) and only flips `false` in `closeDebugWindow` (:606), so the branch fires only for a message racing window-close (a harmless drop). Also delete the two confirmed-uncalled deprecated methods: `queueInitialMessage` (:150) and `processQueuedMessages` (:159, a no-op). Removing these makes the real readiness logic (`componentsReady` / `rendererReady` buffering) the only thing visible. Risk: touches the debugger file — do before/after the test by preference, not mid-test.
- [ ] **WATCH during testing (protocol note, not a known bug).** `awaitingPhase3` is the one piece of cross-SOURCE shared state — mutated by BOTH the serial-packet path (`processMessageImmediate → handleBinaryMessage`) AND the renderer-reply path (`handleRendererMessage`, :400 set / :413 clear). The Phase1→phase2-reply→Phase3 protocol is inherently sequential so they shouldn't interleave, but if stepping misbehaves under rapid input, this flag is the first place to look.

### P3 - Test hygiene (post-#24 follow-on)

The sequential runner is **176/176 green** (was 70 of 183 files when this section was written).
42 obsolete suites that imported removed modules were deleted. Four test files remain
**excluded with a documented reason** in `scripts/claude/check_test_coverage.sh` — the gate
enforces that every present file is either registered or excluded, so these cannot rot
silently. They are still not exercised in CI, which is what keeps them on this list:

- [ ] **`fftMultipleExecutions` / `fftRealHardwareComparison`** — require P2 capture files (`debug_*.log`, `fft_input_samples.txt`) absent from the repo. Options: commit synthetic equivalent data, or move to an `external-hardware/` gated suite.
- [ ] **`spritedefRealUSB`** — requires an absent USB capture log (`test-results/external-results/usb-traffic_*.log`); graceful-skips when missing.
- [ ] **`memoryLeakDetection`** — excluded (env-only: asserts on real GC / wall-clock heap
  growth). 11 tests green; 2 gated with `.skip` (`tests/memoryLeakDetection.test.ts:646,666`) due to jest-env timer pollution (the DebugLogicWindow stray-timer fix that likely un-gates these has since landed — re-check whether the `.skip`s can be removed).

### P3 - Documentation

- [ ] **`/DOCs/project-specific` is gitignored** — the §17 refreshes to `ARCHITECTURE.md`, `IMPLEMENTATION-STATUS.md`, and `TEST-STATUS.md` exist only in the local working copy and are NOT in the repo (only `TECHNICAL-DEBT.md` is tracked there). Decide whether these spec docs should be tracked; if so, un-ignore and commit them.

### P3 - Nice to Have / Future

- [ ] **GUI: "binary data 5 bytes" display** — User reported seeing raw binary instead of decoded debug text. Needs reproduction with logs to determine if routing/classification issue.

- [ ] **Shared `SmoothShape` rounded-shape utility (refactor opportunity)** — Pascal's `SmoothShape` (anti-aliased rounded rect/ellipse) is reimplemented ad-hoc via `Canvas2D roundRect + fill/stroke` in at least four places: `debugPlotWin.ts:2544`, `debugScopeXyWin.ts:1424`, `debugBitmapWin.ts:1472`, and (added by the SSDB Visual Parity sprint) `DebuggerRenderer.ts` `drawBox`. No shared helper exists. Opportunity to extract a single shared `smoothShape()` util (e.g. into `src/classes/shared/`) and refactor these windows onto it. Deferred from the SSDB Visual Parity sprint (kept local per final-release surgical posture); broad re-test surface → do as a dedicated refactor. (Raised by Stephen 2026-06-20.)

- [ ] **SSDB `contextmenu` keyboard/touch-trigger guard — conditional, only if we find a need.** The Test-4 macOS right-click fix routes the secondary click through the canvas `contextmenu` event (`DebuggerInteraction.ts` listener-install block) and dispatches it as a right-click at `e.clientX/clientY`. `contextmenu` can *also* be raised by the keyboard "menu/apps" key or a touch long-press, where the coords may be `(0,0)` (or the element origin) rather than a real pointer position — that would dispatch a spurious right-click against whatever panel sits at the top-left corner. **Not observed; extremely rare on a mouse-driven debug tool, so left unguarded by design.** If it ever manifests, fix = in the `contextmenu` handler, ignore events not originating from a real pointer (e.g. guard on a tracked last-pointer position, or skip when `clientX===0 && clientY===0` with no preceding `mousemove`). (Raised 2026-06-29 during the Test-4 cross-platform review.)
- [ ] **Verify SSDB interrupt event-bit offsets** — `DebuggerRenderer.renderInterrupts` extracts the INT1/2/3 *event* nibble at bits 8/12/16 of `message[1]`, but Pascal `DrawInt` (DebuggerUnit.pas:2275) reads it at `mBRKCZ >> (int<<2 + 4)` = bits 4/8/12 — a 4-bit difference. Status bits (0/2/4) match Pascal. May be a real decoding bug OR our `message[1]` packing differs from Pascal `mBRKCZ`. Doesn't manifest while interrupts are off (test06). Verify the message-word layout against Pascal and correct if our offsets are wrong. (Surfaced during sprint task #53, 2026-06-20.)

### P3 - Window placement: a global display-origin parameter (the `DEBUG_DISPLAY_LEFT`/`TOP` gap)

*Background — G6, closed: `POS` is effectively absolute in normal PNut use and term-ts
already matches; our non-overlapping auto-layout is an adjudicated intentional feature. Both
records are in the 2026-07-27 archive. One **standing doc rule** survives from that
adjudication and is not archived because it constrains all future writing:* **auto-layout is
a PNut-Term-TS feature and must never be published as DEBUG-language or chip behavior.**

- [ ] **FUTURE / MAY NEVER DO — a global display-origin command-line parameter (the only thing we could do about `DEBUG_DISPLAY_LEFT`/`TOP`).**
  - **P3 — speculative. Filed with constraints so it is judged on the right merits; act ONLY if a real need appears.**
  - **The gap it would address:** `DEBUG_DISPLAY_LEFT`/`TOP` are *host-side* compiler symbols (`p2com.asm:7155`)
    — never installed into the binary the way `DEBUG_BAUD` is. term-ts never compiles, so it is **structurally
    unable to see them.** A user who sets those CONs gets PNut's origin and cannot get ours to match. There is no
    live/automatic fix — the information simply never reaches us. Stephen: *"I suspect there's nothing we can do."*
  - **The only coherent shape** — and NOT a `--top`/`--left` pair. In Pascal this is a **single GLOBAL ORIGIN for
    all display windows** (it is both the default spawn point *and* the base that `POS` adds to), so the only
    meaningful parameter is one global `--display-origin <x> <y>` that shifts the whole constellation. A per-window
    top/left would be useless in a multi-window debug session — which is exactly Stephen's objection, and it
    correctly kills the naive design.
  - **Constraints on the record (Stephen, 2026-07-14):**
    - **Not a live facility** — a command-line parameter only; nothing dynamic.
    - **It fights where we want to go.** Our direction is *automatic* placement without `POS`; a user-supplied
      origin re-introduces the manual-placement model we are deliberately moving away from.
    - **Low value.** It only changes anything for windows that carry an explicit `POS` — every un-positioned
      window is auto-placed by us and would ignore the origin entirely.
  - **Decision: potential future addition. We may or may not ever act on it.** Do not implement speculatively.

### P3 - Logging surfaces — weaknesses found while defining the logging contract (2026-07-14)

**Context, so a future reader doesn't over-react to this list (as the first pass did):** these were found by
*reading* the code while drafting the user manual, **not** by anything that has actually bitten anyone. The
logging system has been **in production use by agents for 5-6 months and has been fully functional for
everything we have asked of it.** It is also **deliberately performance-designed** (off-thread extraction,
`setImmediate`-deferred hex formatting, buffered writes) and that performance is **not** to be risked.
Nothing here is a release blocker. Decision (Stephen, 2026-07-14): **document today's behaviour; fix nothing
now.** Each item below is annotated with its performance risk, because that is the axis that decides whether
it is ever worth doing.

- [ ] **USB traffic log: timestamps are *format* time, not *arrival* time.** `USBTrafficLogger.formatHexDump`
  (`usbTrafficLogger.ts:155`) accepts a `timestamp` parameter and then **ignores it**, calling
  `getFormattedDateTimeISO()` (current time) instead. Because formatting runs inside `setImmediate`, the
  recorded time is when the formatter drained, not when the bytes landed — and under load (the 2 Mbaud case
  this log exists to diagnose) the backlog grows and the stamps drift with it. The correct value is *already
  being passed in* at `workerExtractor.ts:244` and thrown away.
  - **Why it matters:** this is the one item that makes a *stated purpose* untrue rather than merely limited —
    if the manual presents this log as the instrument for auditing wire traffic, a reader will reasonably
    assume the times are when bytes arrived.
  - **Perf risk: NONE.** Use the parameter that is already being passed; the `setImmediate` deferral (which is
    the performance design) is untouched. Cheapest item on this list by a wide margin.
  - Note the contrast: both debug loggers already do this correctly — they stamp *synchronously on the receive
    path, before* deferring the write (`headlessFileLogger.ts:243`, `loggerWin.ts:1243`). The USB logger is the
    odd one out.

- [ ] **USB traffic log: `disable()` can silently truncate the tail.** It writes the footer, then immediately
  `logStream.end()` and `logStream = null`. Any packets still queued in `setImmediate` then hit the null guard
  (`usbTrafficLogger.ts:107,142`) and are **dropped without a word** — and the footer's `Packets Logged: N`
  undercounts to match, so the file looks self-consistent while being short. The end of a session is often the
  interesting part.
  - **Perf risk: LOW** (drain the pending queue before ending the stream; shutdown-path only, not the hot path).

- [ ] **USB traffic log is RX-only in headless mode.** GUI logs transmits (`mainWindow.ts:1466` →
  `logTxData`); `headlessController` owns a *separate* `USBTrafficLogger` and only ever calls `.log()` (RX,
  line 178) — `logTx` is never called in that path. So in headless, the binary download, the DTR reset, and
  everything else host→P2 is absent from the log.
  - **Status: a LIMITATION to document, not necessarily a defect.** For auditing what the P2 *sent*, RX is the
    whole story, which is likely why nobody has missed it.
  - **Perf risk: LOW.** Only revisit if someone actually needs to audit the host→P2 direction headlessly.

- [ ] **Headless debug log does not share the GUI's classification/translation semantics.**
  `headlessController.handleSerialData` does `data.toString('utf-8')` and hands the string straight to
  `headlessFileLogger.logMessage`. There is **no `classifyData`** and **no `formatPSTControlCodes`** in that
  path, and `writeToLog` strips the trailing terminator. Net effect vs the GUI log: no `<CR>`/`<LF>` tags, no
  visible control-code tags, no binary hex-dump, and high/multi-byte sequences are mangled by the UTF-8 decode
  (`usbTrafficLogger.ts:128` carries the warning about exactly this: *use latin1 for 1:1 byte mapping*).
  - **This is probably NOT a bug — the two logs are different products.** The GUI log is a terminal-ish view
    for a *human* who needs to see which control codes their program emitted; the headless log is a clean,
    line-oriented, timestamped transcript for a *machine* to grep, where the terminator is noise once lines
    are split, and where `debug()`'s ASCII output is 1:1 under UTF-8 anyway. **Five to six months of agent use
    supports the current design.**
  - **Consequence for the manual (this part is NOT optional):** the line-ending-translation guarantee is
    **GUI-only** today. Timestamping is universal (verified in both). The manual must state guarantees
    **per log surface** rather than as one blanket promise. *(Documentation requirement, not a code change.)*
  - **Perf risk: REAL if "fixed."** Running `classifyData` + `formatPSTControlCodes` over every headless chunk
    puts per-byte work back on the receive path — precisely the kind of cost the headless design avoids. **Do
    not do this without a demonstrated need**; the only genuine exposure is a headless run of a program that
    emits packed/binary display data, whose log would be mangled rather than hex-dumped.
