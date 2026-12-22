# DTR/RTS Control Line Documentation

## Critical Understanding

DTR and RTS are **functionally equivalent** reset/sync control lines in the P2 ecosystem. They are **mutually exclusive** - each device uses one OR the other, never both simultaneously.

## Device Types and Their Control Lines

| Device Type | Control Line | Notes |
|------------|--------------|-------|
| Parallax Prop Plug (vendor) | **DTR** | Official standard, always DTR |
| FTDI USB-to-serial (non-vendor) | **DTR** | Usually DTR, but configurable |
| Chinese FTDI clones | **RTS** | Often require RTS instead of DTR |

## Why Both Exist

- **DTR** is the Parallax standard for official Prop Plugs
- **RTS** support exists because many clone devices wire RTS for reset instead
- Users may have either type of device, so we must support both

## Current Implementation

### Parser Synchronization
Both DTR and RTS resets should:
1. Clear the debug log
2. Synchronize the debugger message parser
3. Log which control line was used
4. Create visual separation in debug output

### UI Simplification Strategy

**Problem**: Showing both DTR and RTS controls is confusing when only one works

**Solution**: Adaptive UI that shows only the active control

```
Default State:
  [x] DTR  (Parallax standard)

After RTS configuration:
  [x] RTS  (Device requires RTS)
```

## Two kinds of reset — observe vs download (how to think about this)

There are **two distinct reasons** the app toggles the reset line, serving two different
goals. Keeping them separate is essential to reasoning about the feature.

### 1. Reset on Connect — an OBSERVE-mode feature

Governed by the **Reset P2 on App Startup** preference (`runEnvironment.resetOnConnection`,
default on). It fires in `usb.serial.ts` `handleSerialOpen()` when the port opens.

**Its purpose is a known origin (t=0), not the reboot itself.** When you attach to a P2
that is already running a flash image, resetting it restarts the program from the
beginning so the captured `debug()` stream has a *reference frame*: you can map output to
program flow because you know it started from reset. Attach *without* resetting and you
join mid-stream — fragments with no anchor, unable to tell init from steady-state from the
tail of something.

This is the same principle as the log's **golden sync points**: a P2 reset / system-init
rotates the debug log, because the session boundary *is* the t=0 anchor. Reset-on-Connect
and new-log-on-reset are two expressions of one idea — pin a known start so the capture is
interpretable.

### 2. Download reset — the download OWNS its own stabilization

When the user asks to download (`-r`/`-f`), the current program's output is irrelevant —
it is about to be replaced. The download does **not** rely on Reset on Connect. Its
handshake (`requestPropellerVersionForDownload`) resets the P2 into its serial loader
*unconditionally*, regardless of the preference — "stabilize the processor, then download."

The fresh load establishes an even **cleaner** t=0 than rebooting stale code would: output
is captured from the start of the *newly downloaded* program. The download-start log
rotation (`=== Session ended - Download Started ===`) marks that anchor. So the
observability goal — an interpretable capture from a known origin — is preserved; the
download just reaches it a better way.

### Why download mode must SKIP Reset on Connect (necessary, but not the whole fix)

Because the download owns its reset, the connect-time reset before a download is **pure
redundancy** — it resets a P2 we are about to reset and overwrite anyway. Skip it on every
platform: it is an observe-mode feature with no role in a download.

### The Windows root cause: a DTR reset invalidates the COM handle

**Confirmed on hardware, v0.10.2, 2026-07-20.** On Windows, toggling DTR to reset the P2
causes the USB serial device to **re-enumerate**, and Windows invalidates the open COM
handle ~200 ms later. The next write fails with the textbook node-serialport symptom:

```
[P2-HANDSHAKE] result: device='' error='Writing to COM port (GetOverlappedResult): Invalid handle'
```

This affects **every** reset on Windows, not just the connect-time one. Two hardware runs
proved it:
- Reset-on-Connect **on**: the connect reset dropped the handle before the download's
  handshake even ran (`setDtr` → "Port is not open"). Prop_Chk never sent.
- Reset-on-Connect **off**: the download's *own* mandatory reset ran, sent Prop_Chk, then
  the handle died ~235 ms later (`GetOverlappedResult: Invalid handle`). Same wall, clearer
  error.

So skipping the connect reset is **necessary but insufficient** — it removes the first,
redundant failure, but the download cannot skip its *own* reset, and that one hits the same
Windows re-enumeration.

> An earlier draft of this section claimed the download's reset→Prop_Chk was "tight enough
> to beat the re-enumeration." **The reset-off hardware run disproved that** — the download's
> own reset drops the handle just the same. Corrected here so the wrong timing model isn't
> re-derived.

### The fix: QUIESCE READS around the reset pulse (the PNut method — NOT a reopen)

The reference implementation is authoritative here. PNut's `SerialUnit.pas ResetHardware`:

```pascal
SerialThreadStop;                       // stop the read thread FIRST
SETDTR / Sleep(1) / CLRDTR              // pulse DTR via EscapeCommFunction
Sleep(15);                              // let the ROM loader come up
SerialThreadStart;                      // resume reading
```

Two things this settled:

1. **The DTR toggle mechanism is not the problem.** node-serialport's `.set({dtr})`
   (`serialport_win.cpp` `SetBaton::Execute`) uses **`EscapeCommFunction(SETDTR/CLRDTR)`** —
   identical to PNut, and it does NOT call `SetCommState`. So we pulse DTR the same way. No
   reopen is needed, and PNut proves it: same handle throughout, never reopened.

2. **The difference is that PNut stops reading around the pulse; we don't.** Our worker keeps
   a continuous overlapped read live on the port. When the P2 reset blips the USB device,
   that in-flight overlapped I/O is what invalidates the handle — exactly the shape of
   `GetOverlappedResult: Invalid handle` (an *overlapped* result failing). PNut has no I/O in
   flight during the pulse, so its handle survives.

So the fix is **not** reopen-after-reset — an earlier draft of this doc said reopen, which was
wrong. The fix is to quiesce reads around every reset pulse: `pauseReads()` → toggle → ~15 ms
for the loader → `resumeReads()`. Implemented in `usb.serial.ts`:
- `resetWhileReadIdle(pulse, settleMs)` quiets the port, runs the pulse, waits, and brings the
  reader back. The P2 download (`requestPropellerVersionForDownload()`) and the Propeller 1
  load both use it, each with its own pulse and wait.
- `toggleDTR()` / `toggleRTS()` — the observe-mode connect reset (`handleSerialOpen`). These only
  pause the reader, on every platform.

The toolbar and signal resets (`mainWindow.ts`) pulse the line with reads live.

How `resetWhileReadIdle()` quiets the port depends on the platform. Windows pauses its reader and
keeps the same handle. On macOS and Linux, pausing the stream does not stop the read already
under way, so the port is reopened with no reader attached.

### The Propeller 1's reset

The P1 boot ROM listens for a host only for a short time after reset, so the timing is fixed:

1. Release the line, wait 5 ms (opening a port may have asserted it), and assert it for 25 ms.
2. Release it, and bring the reader back 5 ms later.
3. Send the connect sequence 90 ms after the release, at 115200. Anything received before that
   is discarded.

Up to three resets are tried. The 25 ms and 90 ms come from the Pascal (`SerialUnit.pas`,
`ResetHardware`); the two 5 ms waits are PNut-Term-TS's own. None has yet been measured on a
board.

> Status (2026-07-20): root cause CONFIRMED on hardware; fix follows the PNut reference.
> - Reads are quiesced around the connect and download resets, so both observe mode and
>   download survive the P2-reset USB blip on Windows. — implemented
> - Download mode still SKIPPING the redundant connect reset is worthwhile cleanup (don't
>   reset twice) but is no longer a correctness requirement now that resets are quiesced —
>   deferred as an optimization.
>
> **Needs on-bench verification:** node-serialport has no literal `SerialThreadStop`;
> `pauseReads()` uses the stream's `pause()` to stop the poller plus a short settle for any
> already-issued overlapped read. Whether `pause()` reliably halts the native read on Windows
> is the one thing that can't be verified off-hardware — the next Windows download run
> confirms it (look for the handshake completing without "Invalid handle").

## Configuration Hierarchy

The first of these that applies decides the line, for every reset: on connection, from the
toolbar, by signal, and at the start of a P2 or P1 download.

1. **`--rts`**: RTS, for this session only. Nothing saved for a known device changes.
2. **PropPlug Management's list** (`knownPropPlugs`, in the user settings): the line saved for the
   device.
3. **The per-folder store** (`deviceSettings[deviceId].controlLine`): only for a device that is
   not on the list.
4. **DTR**, the Parallax standard.

## Code Locations

- **The line a reset uses**: `usb.serial.ts` - the `resetLine` accessor. It is set when the port is
  created, and by `setResetLine()` each time the user changes it
- **Toolbar resets**: `mainWindow.ts` - `toggleDTR()`, `toggleRTS()`. The toolbar shows only the
  line in use
- **Parser Sync**: `dtrResetManager.ts` - `onDTRReset()` and `onRTSReset()`
- **UI Controls**: HTML generation in `mainWindow.ts`
- **Settings**: `preferencesDialog.ts`, PropPlug Management tab

## Log Message Examples

```
[DTR RESET] DTR releasing - reset pulse now
[RTS RESET] RTS releasing - reset pulse now
```

## Testing Scenarios

1. **Parallax Prop Plug**: Should use DTR, work immediately
2. **FTDI Device**: Try DTR first, allow RTS switch if needed
3. **Clone Device**: May need RTS, settings should persist
4. **Device Switching**: UI should adapt when switching between DTR/RTS devices