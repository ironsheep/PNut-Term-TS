# PNut-Term-TS User Guide

> ## 📤 HANDOFF SNAPSHOT — not the maintained copy
>
> The canonical document is **`DOCs/USER-GUIDE.md`**. Re-snapshotted **2026-12-22** at
> **v1.2.0**. New since v1.1.4: a *Propeller 1 programs* section and a troubleshooting entry
> for a failed Propeller 1 download; `-r` and `-f` find a file named without its extension;
> every reset uses the control line stored for the device; the end-marker phrase also works
> in plain text a program prints; neither rate preference is used with `--headless`. The
> earlier re-snapshots are described in this directory's `README.md`.
>
> Edit the canonical copy, then re-snapshot. Never edit both.

*Version 1.2.0*

PNut-Term-TS is a cross-platform debug terminal for the Parallax Propeller 2 (P2).
It interprets the `debug()` output a P2 program emits over a serial (PropPlug/FTDI)
connection and renders it through a set of specialized visualization windows, with
support for downloading programs, recording/replaying sessions, and fully headless
operation for automation. It also downloads to a Propeller 1 (P1) and serves as its
terminal; the debug windows and the single-step debugger need a P2 (see
[Propeller 1 programs](#propeller-1-programs)).

## Table of Contents

### Part 1 — Getting Started
1. [Introduction](#introduction)
2. [Operating Modes](#operating-modes)
3. [Quick Start](#quick-start)
4. [The Main Window](#the-main-window)

### Part 2 — Core Features
5. [Menu System](#menu-system)
6. [Settings & Preferences](#settings--preferences)
7. [PropPlug / Device Management](#propplug--device-management)
8. [Recording & Playback](#recording--playback)
9. [Performance Monitoring](#performance-monitoring)
10. [Debug Logger](#debug-logger)

### Part 3 — Debug Windows
11. [Debug Windows Overview](#debug-windows-overview)

### Part 4 — Reference
12. [Command-Line Reference](#command-line-reference)
13. [Keyboard Shortcuts](#keyboard-shortcuts)
14. [Troubleshooting](#troubleshooting)
15. [Tips & Best Practices](#tips--best-practices)
16. [Support & Resources](#support--resources)

---

## Introduction

PNut-Term-TS connects to a running Propeller 2 over a USB serial adapter (a Parallax
PropPlug or a generic FTDI device), optionally downloads a compiled program to the
P2's RAM or flash, then receives and visualizes the `debug()` stream the program
produces. Each kind of `debug()` display directive opens its own window
automatically.

### Key Features
- Specialized debug windows (TERM, BITMAP, PLOT, SCOPE, SCOPE_XY, LOGIC, FFT,
  SPECTRO, MIDI), plus the COG message logger and the single-step debugger.
- Real-time serial data streaming (default serial baud **2 Mbps**), with an
  off-main-thread serial reader for lossless capture.
- Download-to-RAM and download-to-flash with automatic P2 reset (DTR or RTS).
- Download to a Propeller 1's RAM or EEPROM, with terminal and logging.
- Binary session recording and playback (`.p2rec`).
- Live performance monitoring.
- Hierarchical settings: application defaults → user (per-machine) → project.
- Headless and IDE-integration modes for automation and editor workflows.
- Cross-platform: Windows, macOS, Linux (x64 + arm64).

---

## Operating Modes

How you launch PNut-Term-TS determines how it runs.

### 1. Interactive (GUI) Mode — default
Launch with no special flags to open the full graphical interface.

```bash
pnut-term-ts                 # auto-detect a single USB device, open the GUI
pnut-term-ts -p P9cektn7     # connect to a specific PropPlug
```

The main window opens, connects to the P2, and renders debug windows as the P2
sends `debug()` output. Whether the P2 is reset on connect is governed by the
**Reset P2 on App Startup** preference.

### 2. Command-Line Download Mode (GUI)
Provide a compiled binary to download and run immediately, then keep the GUI open.

```bash
pnut-term-ts -r myprogram.bin -p P9cektn7   # download to RAM and run
pnut-term-ts -f myprogram.bin -p P9cektn7   # download to FLASH and run
```

The program is downloaded, the P2 is reset into its loader at the right moment, and
debug capture begins. (Use only one of `-r`/`-f`.)

### 3. Headed Batch Mode (GUI with auto-exit)
Like download mode, but the whole application exits when the P2 signals completion —
useful for scripted capture runs that still need on-screen rendering and window
SAVEs.

```bash
pnut-term-ts -r gen.bin --exit-on-end-session -p P9cektn7
```

On the end-session marker the app **drains in-flight window SAVEs and logs** before
exiting, so queued output is never cut off. `--exit-on-end-session` adds the text marker;
`debug(DEBUG_END_SESSION)` ends the run in every mode, with or without it (see
[Ending a session from your program](#ending-a-session-from-your-program)).

The log keeps the end of the run: the marker's line, and whatever the program sends just
after it. The app goes on receiving until the line has been quiet for 50 ms, for half a
second at most. If the program is still sending then, the log says that output may be
missing.

### 4. IDE Integration Mode
A minimal UI intended to be driven by an editor (e.g. the VS Code Spin2 extension).

```bash
pnut-term-ts --ide -p P9cektn7            # IDE mode (DTR reset)
pnut-term-ts --ide --rts -p P9cektn7      # IDE mode, use RTS for reset
```

`--rts` selects the RTS control line for reset (some non-Parallax adapters need it)
and works in standalone mode as well as with `--ide`; it overrides the per-device setting.
A device first seen while `--rts` is active is *recorded* as an RTS device.

### 5. Headless Mode
No GUI at all — serial data is captured to a timestamped log file. Designed for CI
pipelines, containers, and AI coding assistants running hardware-in-the-loop tests.

```bash
pnut-term-ts --headless -r test.bin -p P9cektn7 --end-marker          # exit on marker
pnut-term-ts --headless -r test.bin -p P9cektn7 --timeout 60          # exit after 60s
```

Headless runs terminate on a signal (Ctrl+C / SIGTERM), a `--timeout`, an
`--end-marker`, or `debug(DEBUG_END_SESSION)`, which needs no option (see
[Command-Line Reference](#command-line-reference)).

The log holds every byte the P2 sent until the port closed, exactly as received. That
includes the line with the marker and anything that arrived with it or just after it.
When the run ends, the port stays open until the P2 has been quiet for 50 ms, so output
already in flight still reaches the log. If the P2 is still sending half a second after
the run ended, the log says where the capture stopped. If the P2's last line had no line
ending, it is still logged, and a `[SYSTEM]` line after it says so.

---

## Quick Start

For a condensed first-run walkthrough see **`DOCs/QUICK-START.md`**. In brief:

1. Plug in your PropPlug and connect it to the P2.
2. Run `pnut-term-ts -n` to confirm the device is detected.
3. Run `pnut-term-ts -r yourprogram.bin` to download and watch the debug output.

### Key concepts
- **Debug windows open automatically** from the P2's `debug()` directives — they are
  not opened from menus.
- **Connection/reset** is controlled by the **Reset P2 on App Startup** preference
  (default: on). Enabled = reset on connect (development); disabled = attach to a
  running program (monitoring).
- **Recording** captures a whole session to a `.p2rec` file for later replay.

---

## The Main Window

The main window hosts a menu bar, a text-entry field, a toolbar, the terminal/log
display, and a status bar.

**Toolbar (left to right):**
- **Reset control line** — a button showing the active reset line (**DTR** or **RTS**)
  with a checkbox; click to assert a reset on the P2. The line is configured per device
  in PropPlug Management.
- **RAM** / **FLASH** — choose where **Download** writes: the P2's RAM or its flash. The
  adjacent LED is green for the chosen target. For a Propeller 1 program, **FLASH** means
  the board's EEPROM.
- **📥 Download** — choose a binary file, download it to that target, and run it.
- **⏺ Record** / **▶ Play** — start/stop a recording and play one back, with a status
  label (e.g. "Ready", "Recording…") alongside.

A **text-entry field** below the toolbar sends a line of text to the running P2 when you
press **Enter**. During playback a transport strip appears with play/pause/stop, an
elapsed/total time readout, a scrubber, and a speed selector (0.5×, 1×, 2×).

**Status bar — left:**
- **Connection indicator** — green when connected to a P2, amber when disconnected.
- **Active COGs** — which COG cores are currently driving debug windows.
- **Logging indicator** — lit while the Debug Logger is writing a log file (recording state
  is shown by the toolbar's status label instead).

**Status bar — right:**
- **Echo** checkbox — when checked, suppresses characters echoed back by the P2 so typed
  input isn't shown twice.
- **TX/RX indicators** — flash during serial transmit/receive.
- **Port** — the connected device path.
- **Baud** — the active serial baud rate.
(The active DTR/RTS control line is shown on the *toolbar* button, not in the status bar.)

---

## Menu System

**The in-window menu bar is the application's menu on every platform** — File, Edit,
Window and Help, exactly as documented below, on Windows, Linux and macOS alike.

macOS *additionally* shows a native application menu in the system menu bar, carrying the
standard macOS items only: About, Preferences… (`Cmd+,`), Hide/Show All, Quit, the
clipboard commands, and Minimize/Close/Zoom/Bring All to Front. It is not a second copy
of the app's menus — anything not in that list is in the in-window menu bar.
Accelerators differ by platform (`Cmd` on macOS, `Ctrl` on Windows/Linux).

### File
| Item | Shortcut | Description |
|------|----------|-------------|
| New Recording | | Begin a new recording session |
| Open Recording… | | Load a `.p2rec` file for playback |
| Save Recording As… | | Save the current recording |
| Select PropPlug ▸ | | Choose among known devices (submenu) |
| Start Recording | Ctrl+R | Begin recording the debug stream |
| Stop Recording | | End the current recording |
| Playback Recording | Ctrl+P | Replay the selected recording |
| Exit | Ctrl+Q | Quit the application |

### Edit
| Item | Shortcut | Description |
|------|----------|-------------|
| Cut | Ctrl+X | Cut selected text |
| Copy | Ctrl+C | Copy selected text |
| Paste | Ctrl+V | Paste from clipboard |
| Find… | Ctrl+F | Open the find bar to search the terminal output |
| Clear Terminal | | Clear the terminal display |
| Preferences… | Ctrl+, | Open the settings dialog |

### Window
| Item | Description |
|------|-------------|
| Show Log / Hide Log | Open or close the Debug Logger window; the entry names whichever action is available. Closing the window does **not** stop logging — see [Debug Logger](#debug-logger) |
| Performance Monitor | Open the performance metrics window |
| Show All Windows | Reveal all debug windows |
| Hide All Windows | Hide all debug windows |

### Help
| Item | Shortcut | Description |
|------|----------|-------------|
| Documentation | F1 | Open the documentation |
| About PNut-Term-TS | | Version and license information |

> On macOS, **Preferences…** is under the application menu (**Cmd+,**), and
> standard **Quit/Hide** items appear there as well.

---

## Settings & Preferences

Open with **Edit → Preferences…** (`Ctrl+,`, or `Cmd+,` on macOS).

### Settings hierarchy
Settings resolve in priority order:
1. **Project settings** — overrides scoped to the current project directory.
2. **User settings** — your per-machine defaults.
3. **Application defaults** — built-in baseline.

The Preferences dialog has three tabs.

### User Settings tab
Your machine-wide defaults.

**Terminal**
| Setting | Options | Default |
|---------|---------|---------|
| Terminal Mode | PST, ANSI | PST |
| Color Theme | Green on Black, White on Black, Amber on Black | Green on Black |
| Font Size | 10–24 | 14 |
| Font Family | Default, Parallax, IBM 3270, IBM 3270 Green, IBM 3270 Amber | Default |
| Show COG Prefixes | on / off | on |
| Local Echo | on / off | off |

**Serial Port**
| Setting | Options | Default |
|---------|---------|---------|
| Default PropPlug | Auto-detect, or a named device | Auto-detect |
| Serial Baud Rate | 115200, 230400, 460800, 921600, 1000000, 2000000 | — |
| Download Baud Rate | 115200, 230400, 460800, 921600, 1000000, 2000000 | — |
| Reset P2 on App Startup | on / off | on |

**Logging**
| Setting | Options | Default |
|---------|---------|---------|
| Log Directory | path | `./logs/` |
| Auto-Save Debug Output | on / off | on |
| Enable USB Traffic Logging | on / off | off |

A P2 reset always starts a new log file (that boundary is what makes a log readable as a
single run). Logs are not size-capped. USB traffic logs go to the Log Directory above.

**Recordings**
| Setting | Default |
|---------|---------|
| Recordings Directory | `./recordings/` |

**Debug Logger**
| Setting | Range | Default |
|---------|-------|---------|
| History Lines | 100–10000 | 1000 |

> The DTR/RTS control line is **not** set here — it is configured per device in the
> PropPlug Management tab.

### Project Settings tab
The same controls as User Settings, each with an **override** checkbox. Only checked
items override your user defaults for the current project (delta-save); unchecked
items show and inherit the global value.

### PropPlug Management tab
See [PropPlug / Device Management](#propplug--device-management).

---

## PropPlug / Device Management

PNut-Term-TS remembers each USB serial device it sees and lets you name it and set
its reset control line.

### Device discovery
New devices are detected on USB enumeration and added to the known-devices list with
default settings (control line = DTR, the Parallax standard).

### Managing devices
Open **Preferences → PropPlug Management**. The known-devices table shows each
device's serial, friendly name, control line, and last-used time. Select a row to:
- set a **Friendly Name** (e.g. "Workbench Plug"),
- choose the **Control Line** (**DTR** or **RTS**),
- view the device **VID/PID**,
- **Save Changes** or **Delete Device**.

### Device selection priority
1. Command-line `-p <device>` (exact, or case-insensitive partial match on path or
   serial number).
2. Project setting (if a project device override is enabled).
3. User default (set in User Settings, or auto-set on first connect).
4. Auto-detect (exactly one device connected).
5. Otherwise, selection is required (or the run errors if none matches).

### Control line (DTR vs RTS)
P2 reset is asserted over DTR or RTS:
- Parallax PropPlugs and most FTDI adapters → **DTR**.
- Some clones/adapters → **RTS**.

The control line is stored per device, and every reset uses it: the reset on startup, the
toolbar button, and the reset that starts a download. The `--rts` command-line flag
overrides it for a session (primarily for `--ide`).

---

## Recording & Playback

The recording system captures an entire debug session for later replay and analysis —
useful for regression testing, sharing reproductions, and offline study.

### File format
- **Extension:** `.p2rec` (binary, with timing metadata). The Play dialog filters to
  `.p2rec`, so `.jsonl` recordings cannot be selected there.
- **Location:** a `sessions` folder inside your Recordings Directory (default
  `./recordings/`, configurable). The folder is created on your first recording.
- **Auto-named** with a timestamp and session name; use **Save Recording As…** to copy a
  finished recording anywhere you like.

### Recording
Start with **File → Start Recording** (`Ctrl+R`); stop with **File → Stop
Recording**. While recording, the toolbar status label reads "Recording...".

### Playback
Load a recording with **File → Open Recording…** or `Ctrl+P` — either one opens the file
chooser and starts playback. Playback reproduces the captured stream — including timing — driving the debug
windows exactly as the live session did.

---

## Performance Monitoring

Open with **Window → Performance Monitor**. It surfaces the health of the serial →
window data path:
- **Throughput** — recent data-rate history.
- **Buffer usage** — how full the receive/message buffers are.
- **Queue depth** — messages pending across windows, and per window (to spot a
  bottleneck window).
- **Message counts** — totals and current rate, plus any overflow/parse-error counts.

Use it to confirm the pipeline keeps up at high baud rates; if buffer usage climbs
toward full, reduce the data rate or close windows that aren't needed.

---

## Debug Logger

The Debug Logger is the central, timestamped record of all serial traffic. It is two
things that are easy to confuse, and worth keeping separate in your head:

- **the log file** — the durable record on disk, in the Log Directory;
- **the Debug Logger window** — a *viewer* onto that log.

### The window is a viewer, not the log

Closing the Debug Logger window closes the window only. **Logging continues.** The file
stays open, keeps receiving every line, and records when the window was closed and when
it was reopened, so a gap in your attention is never a gap in the record.

- **Window > Show Log** reopens it. It attaches to the **same** log file — it does not
  start a new one — and repaints the recent history so it isn't blank.
- **Window > Hide Log** closes it. The menu entry names whichever action applies.
- The log is ended by the *session*, not by the window: a P2 reset rotates it, and
  quitting closes it.

The same holds for a COG window — closing it stops that window; that COG's log keeps
recording.

### Reading it

- The view **follows live data**; scroll up to pause and review, then click
  **↓ Follow Live Data** to resume. It stays where you put it while you read.
- Transmitted bytes are marked `[TX]`, with control characters shown as `<cr>`, `<lf>`.
- A P2 reset writes a session marker, clears the view, and rotates the log file.
- System messages, errors, warnings, binary/hex fallbacks and debugger output are
  color-coded.
- **Show All 8 COGs** opens the full set of COG windows; **Export Active COG Logs**
  writes the current COG logs to files.
- The status bar shows the log filename, line count, file size, and live/paused state.

History length is set by **History Lines** in Preferences (default 1000).

### Under a very fast stream

If output arrives faster than the window can draw it, the window skips ahead to stay
current and says so:

```
⋯ 4,500 line(s) not shown — display fell behind; the log file has every line ⋯
```

Only the *drawing* is reduced, and only while it is behind — **the log file always
receives every line**. At normal rates you will never see this message. If you want the
application at its most responsive during a flood, **Hide Log** is the single most
effective thing to close, and it costs you nothing in the record.

---

## Debug Windows Overview

Debug windows are created **automatically** by the P2 program's `debug()` display
directives — there is no menu command to open one. The available window types are:

| Window | Purpose |
|--------|---------|
| **TERM** | Text terminal — status messages and text UIs |
| **BITMAP** | Pixel/image display (LUT, RGB, LUMA, HSV color modes) |
| **PLOT** | General X/Y plotting, shapes, and sprites |
| **SCOPE** | Oscilloscope-style waveform display |
| **SCOPE_XY** | X-vs-Y (Lissajous / vector) display |
| **LOGIC** | Logic-analyzer timing display |
| **FFT** | Frequency spectrum |
| **SPECTRO** | Spectrogram / waterfall |
| **MIDI** | MIDI keyboard / message display |
| **COG logger** | Per-COG debug message log |
| **Debugger** | Interactive single-step PASM2 debugger |

### Naming a display
A display's name is set in the `debug()` directive that creates it (`` `PLOT MyPlot … ``),
and every later update addresses the window **by that name**. The name is the only address
on the wire, so it may not collide with a word the display language already uses.

| Rule | Detail |
|------|--------|
| Character set | Start with a letter or `_`, then letters, digits and `_` only |
| Not a reserved word | No display type (`PLOT`, `TERM`, `SCOPE`, …) and no directive keyword (`TRACE`, `SET`, `LINE`, `TITLE`, `WINDOW`, `CLOSE`, `RED`, `GRAY`, …) |
| Case-insensitive | `trace`, `Trace` and `TRACE` are the same name; the window still displays your spelling |
| Unique among open displays | Closing a display frees its name for reuse |
| Length | Longer than 30 characters is shortened to 30 — two names differing only after the 30th character become the same name |

Only the display language's own words are reserved — **not** Spin2's. `spin2` is a legal
display name; so are `traces`, `my_trace` and `plotter`, which merely contain a reserved
word. The full list of reserved words, and the Pascal source it is derived from, is in
`DOCs/pascal-REF/DEBUG-DISPLAY-NAME-RULES.md`.

> **If a name breaks these rules, PNut-Term-TS reports it and stops the run** (exit code
> 4), rather than leaving you with a window that never appears. This is a deliberate
> difference from PNut, which discards the display statement silently — same program, no
> window, no message, nothing to search for.

### Shared window behaviors
- **Automatic placement** — a window with no `POS` directive is auto-laid-out on
  screen; windows with an explicit `POS` honor it.
- **Position readout while dragging** — drag a display window and its title bar shows
  the live `x, y` position, so you can pick coordinates for a `POS` directive. (The
  COG logger, debugger, and message-log windows don't show this.)
- **SAVE** — `debug()` `SAVE`/`SAVE WINDOW` directives write a window's image to a
  bitmap file.
- **Mouse/keyboard to the P2** — windows can forward pointer and key input back to
  the running program via the `PC_MOUSE` / `PC_KEY` mechanisms.

> **The directive syntax for each window type is part of the Parallax P2 `debug()`
> specification and is documented separately — this guide intentionally does not
> reproduce it.** See the official Propeller 2 DEBUG documentation for the full
> directive/parameter reference, and the published **Single-Step Debugger Manual** for the
> single-step debugger.

---

## Command-Line Reference

### Usage
```bash
pnut-term-ts [options]
```

### Options
| Option | Long form | Argument | Description |
|--------|-----------|----------|-------------|
| `-r` | `--ram` | file | Download the file to **RAM** and run. Without an extension, the first of `.bin`, `.binary` and `.eeprom` that exists is used |
| `-f` | `--flash` | file | Download the file to **FLASH** (P2) or **EEPROM** (P1) and run. Finds a file without an extension as `-r` does |
| `-p` | `--plug` | device | Use the PropPlug at `<device>` (path or serial; partial match OK). Auto-detects if exactly one device is present |
| `-b` | `--baud` | rate | Set the **serial baud** — DEBUG output and terminal traffic. Normally unnecessary when you download — see *Serial baud* below |
| | `--downloadbaud` | rate | Set the **download baud** — used only while loading a program into a P2. A P1 always loads at 115200 |
| `-n` | `--dvcnodes` | | List detected USB serial devices and exit |
| `-m` | `--match-vendor-only` | | Accept any FTDI device (VID 0x0403), not just PropPlugs, when connecting and with `-n` |
| `-d` | `--debug` | | Emit detailed diagnostic messages |
| `-v` | `--verbose` | | Emit verbose messages |
| `-q` | `--quiet` | | Suppress the banner and non-error text |
| `-u` | `--log-usb-trfc` | | Write a timestamped USB-traffic log |
| | `--usb-counts-only` | | With `-u`, log only receive times and byte counts, with no hex dump |
| | `--diag-serial` | | Log the steps of each reset and download, for troubleshooting the connection |
| | `--ide` | | IDE-integration mode (minimal UI) |
| | `--rts` | | Use RTS instead of DTR for reset (works standalone and with `--ide`; overrides the per-device setting) |
| | `--console-mode` | | Console output mode (adds a delay before close) |
| | `--headless` | | Run with no GUI (file logging only) |
| | `--timeout` | seconds | Exit after N seconds (**headless only**) |
| | `--end-marker` | [phrase] | Exit when `phrase` appears in output; with no value, matches `END_SESSION` or `DEBUG_END_SESSION` |
| | `--exit-on-end-session` | | GUI batch: exit the app on the end-session marker, draining saves/logs first |
| `-V` | `--version` | | Print the version |
| `-h` | `--help` | | Show help |

### Examples
```bash
pnut-term-ts -n                                  # list connected devices
pnut-term-ts -n -m                               # list all FTDI devices
pnut-term-ts -r prog.bin -p P9cektn7             # download to RAM and run (GUI)
pnut-term-ts -f prog.bin                         # download to FLASH and run
pnut-term-ts -r blink.binary                     # a Propeller 1 program, to RAM
pnut-term-ts -f blink.binary                     # a Propeller 1 program, to EEPROM
pnut-term-ts -p P9cektn7 -b 921600               # attach at 921600 serial baud
pnut-term-ts -r prog.bin --downloadbaud 115200   # slow adapter: load at 115200
pnut-term-ts -p P9cektn7 -u                      # enable USB-traffic logging
pnut-term-ts --ide --rts -p P9cektn7             # IDE mode, RTS reset
pnut-term-ts --headless -r test.bin --end-marker # headless, exit on marker
pnut-term-ts --headless -r test.bin --timeout 60 # headless, exit after 60s
pnut-term-ts -r gen.bin --exit-on-end-session    # GUI batch capture, auto-exit
```

### Ending a session from your program
There are two ways for a program to end the run.

**The `DEBUG_END_SESSION` constant (always on).** `debug(DEBUG_END_SESSION)` (Spin2 v52 or
later) sends the cog prefix and the end-of-session byte. PNut-Term-TS recognises it in every
mode, with no option needed, and shuts the whole application down: in-flight window SAVEs
and logs are written first, then every window closes and the app exits with code 0.
Headless runs exit the same way. The log shows the line as `Cog0  <END_SESSION>`.

**A text marker (needs an option).** With `--headless --end-marker`, or with
`--exit-on-end-session`, the run also ends when a marker phrase appears in the output. By
default the phrase is `END_SESSION` or `DEBUG_END_SESSION` (a case-sensitive substring
match), so `debug("DEBUG_END_SESSION")` works too. `--end-marker "PHRASE"` substitutes your
own phrase. Without one of those options, text is never treated as a marker.

The phrase works in `debug()` messages and in plain text the program prints, so a
Propeller 1 program can end a run too. A phrase inside a backtick display command does not
end a GUI run.

### Propeller 1 programs
PNut-Term-TS downloads Propeller 1 programs and then acts as their terminal, in the GUI and
with `--headless`. Use the same `-r` and `-f`, toolbar and options as for a P2:

```bash
pnut-term-ts -r blink.binary                      # to RAM, and run
pnut-term-ts -f blink.binary                      # to EEPROM, and run
pnut-term-ts --headless -r test.binary --end-marker   # headless, exit on marker
```

**Which chip a file is for is read from its content**, never from its name, because `.bin`
and `.binary` are used for both chips. A `.eeprom` file works too. The `Downloading` line
names the chip and memory chosen, for example
`Downloading [blink.binary] to Propeller 1 RAM`.

| | Propeller 1 | Propeller 2 |
|---|---|---|
| `-r` / `-f` write | RAM / EEPROM | RAM / flash |
| Download rate | always 115200; `--downloadbaud` does not apply | `--downloadbaud`, default 2000000 |
| Rate afterwards | 115200, or `--baud` | the binary's own rate, or `--baud` |
| Terminal, logs, `--timeout`, text markers | yes | yes |
| Debug windows, COG windows, single-step debugger | no | yes |

- **Print at 115200**, or pass the rate your program uses with `--baud`. The **Serial Baud
  Rate** preference is not used after a P1 download. With a rate other than 115200, the
  first characters your program prints can be garbled, because the port changes rate just
  after the program starts.
- **To listen to a P1 that is already running**, without a download, pass `-b 115200` (or its
  own rate). The app cannot tell which chip is attached, and otherwise listens at the
  preference's rate.
- **A full 32 KB image takes about 8 seconds to send.** Writing it to EEPROM adds to that.
- **A prompt with no line ending**, such as `Enter a number: `, appears as soon as the
  program pauses. What it prints next continues the same line.
- **A damaged or unsuitable image is refused with its reason**: cut short, wrong checksum,
  too big for the chip's 32 KB, or, with `-f`, holding data past the first 32 KB. On the
  command line that is exit code 2, before any device is touched.

If the file is for a Propeller 1 and none answers, the download fails with
`<file> is a Propeller 1 image; no Propeller 1 answered on <port>`. That is exit code 3 with
`--headless` or `--exit-on-end-session`; otherwise the app shows the message and stays open.

### Constraints
- `-r` and `-f` are mutually exclusive.
- `--timeout` requires `--headless`, and takes a positive whole number of seconds.
- `--end-marker` requires `--headless` or `--exit-on-end-session`, and its phrase cannot be empty.
- `--baud` takes a whole number of bits/sec from **300** to **20000000**.
- `--downloadbaud` takes a whole number of bits/sec from **9600** to **2000000** — the
  range the P2's boot loader can lock on to.

The command line is validated **before anything runs**. If any option is wrong,
every problem with it is reported at once and the tool exits with code 2 — no
device is touched, no download is attempted, and no window opens.

### Serial baud and download baud — two rates, set separately

PNut-Term-TS uses two serial rates, and they do different jobs:

- **Serial baud** — carries the `debug()` output your program prints *and* anything you
  type at the terminal. It is a single rate because it is a single serial connection.
- **Download baud** — used only for the moment a program is being loaded into the P2.

This section is about a P2. For a P1, which loads and runs at 115200, see
[Propeller 1 programs](#propeller-1-programs).

#### Serial baud

**When you download a program with `-r` or `-f`, you should not need to set this.**
PNut-Term-TS reads the rate out of the binary itself and listens at that rate. Your
compiler writes the value into the image, so the binary already knows what the P2 will
transmit at — including when your source sets its own rate:

```spin2
CON  DEBUG_BAUD = 921600     ' PNut-Term-TS picks this up automatically
```

If your source says nothing, everything in the P2 world defaults to **2,000,000**, and so
do we. Either way it just works, with no flag.

**When you are not downloading, `--baud` is the only way to set it.** Attaching to a P2
that is already running means there is no binary to take a rate from, and the same applies
when you use PNut-Term-TS as a plain serial terminal against something that isn't a P2.
Set the rate with `-b` / `--baud` or the **Serial Baud Rate** preference.

If you pass `--baud` and it *contradicts* the binary you are downloading, you get a
warning, because the P2 will transmit at its own compiled rate regardless and the output
would be unreadable:

```
WARNING: --baud 115200 disagrees with this binary's compiled DEBUG_BAUD (2000000).
The P2 will transmit at 2000000 — expect unreadable output. Drop --baud to use the binary's rate.
```

The full precedence is: **`--baud` flag → the binary's own rate → project settings →
global settings → 2,000,000.**

> `--debugbaud` was the previous name for this option and still works. `--baud` is the
> name to use — the rate was never only about `debug()` output.

#### Download baud

The P2's boot loader listens for whatever rate you send it, anywhere from **9600** to
**2000000**, so this is yours to choose. It defaults to **2000000**, which is as fast as
the loader goes and is what Parallax adapters handle comfortably.

**Lower it if downloads fail.** Some USB serial adapters cannot hold 2 Mbps; the P2 then
never locks on to the data and the download does not complete — you may see a checksum
verification report no response from the P2. Set
`--downloadbaud 115200` (or any rate in the range) or use the **Download Baud Rate**
preference. Loading takes longer and nothing else changes — the P2 adapts to whatever it
receives. A value outside 9600–2000000 is refused, with the range named, because outside
it the chip cannot hear the tool at all.

Lowering the download baud does not change the rate your `debug()` output arrives at.

**With `--headless`, neither rate preference is used.** Without `--downloadbaud`, the program
loads at the `--baud` rate, or at 2000000 if you gave none or gave one outside 9600–2000000.

#### Rates above 2 Mbps

Sustained streaming has been verified up to **2,000,000**. Ask for a higher serial baud
and the tool tells you that it is beyond what has been measured:

```
pnut-term-ts: WARNING- 3000000 is above the highest rate this app has been verified to
carry (2000000). Behavior above that rate is UNMEASURED — it may carry the stream fine,
or it may drop data. Please report what you observe.
```

This is a notice, not a refusal — nothing stops you, and the P2's own `debug()` transmitter
can run faster than 2 Mbps. It means the experiment has not been run: the stream may arrive
intact, or bytes may be dropped. If you run above 2 Mbps we would like to hear what you saw.

### Exit codes
The same codes are returned whether you run with the GUI or `--headless`, so a
launching script can branch on `$?` identically in both modes. One difference: when a download
fails, the GUI ends the run with code 3 only under `--exit-on-end-session`. Otherwise it shows
the error and stays open.

| Code | Meaning |
|------|---------|
| 0 | Clean exit — all SAVEs and logs flushed, and the captured log is complete |
| 1 | Port / device error (the command was valid; the hardware wasn't there, or it stopped responding mid-run) |
| 2 | Bad command line — nothing ran |
| 3 | Download failed |
| 4 | Fatal DEBUG display error in the P2 program — an unusable display name (see [Naming a display](#naming-a-display)) or a duplicated one |
| 70 | Internal error — PNut-Term-TS itself failed (the error is printed), so the run's outcome is unknown. Please report it |
| 124 | Headless `--timeout` expired |
| 125 | The log may be incomplete — the shutdown drain ran long, or output was lost while writing |

---

## Keyboard Shortcuts

These are the application-level shortcuts (shown on Windows/Linux; use `Cmd` instead
of `Ctrl` on macOS).

| Shortcut | Action |
|----------|--------|
| Ctrl+R | Start Recording |
| Ctrl+P | Playback Recording |
| Ctrl+Q | Exit |
| Ctrl+, | Preferences |
| Ctrl+F | Find in terminal |
| F1 | Documentation |

Cut / Copy / Paste use your platform's standard keys (`Ctrl+X`/`C`/`V`, or `Cmd` on
macOS) in any text field.

> Inside a debug window, mouse and keyboard input may be forwarded to the running P2
> program when that program requested it (`PC_MOUSE` / `PC_KEY`). Dragging a display
> window shows its position in the title bar.

---

## Troubleshooting

### P2 not detected
1. Check the USB cable and that the P2 is powered.
2. Run `pnut-term-ts -n` to see whether the device enumerates.
3. Install FTDI drivers if needed; try another USB port.
4. On Linux/macOS, verify serial-port permissions (see below).

### Garbled or missing text
- Usually a baud mismatch. **If you passed `--baud`, try dropping it** — when you download
  with `-r`/`-f` the binary's own rate is read automatically and is almost always right; an
  explicit `--baud` overrides it and can be wrong. Look for the
  `WARNING: --baud … disagrees with this binary's compiled DEBUG_BAUD` line.
- If you're attaching to an already-running P2 (no download), there is no binary to read
  from, so set the rate yourself with `--baud` or the **Serial Baud Rate** preference.
  Common rates: 115200, 921600, 2000000.

### Downloads fail or never finish
- Some USB serial adapters cannot sustain the default 2 Mbps download rate, so the P2
  never locks on to the data. Lower it with `--downloadbaud 115200` or the **Download
  Baud Rate** preference; the P2 adapts to whatever rate it receives, so this costs
  loading time and nothing else.

### A Propeller 1 download fails
- `no Propeller 1 answered` means the chip did not reply after three resets. Check power and
  the cable, and that the board is a Propeller 1. A wrong control line gives the same
  message; see the next entry.
- `RAM checksum error` or `the Propeller 1 stopped answering` points at the cable, the
  adapter or the power supply. Lowering `--downloadbaud` does nothing here.
- `EEPROM programming error` or `EEPROM verify error` points at the board's EEPROM. The same
  program may still run with `-r`.
- Garbled output from a program that did load means it prints at a rate other than 115200.
  Pass that rate with `--baud`.

### The chip doesn't reset / the program doesn't start
- The reset control line may be wrong for your adapter. Set **DTR** or **RTS** for the
  device in **Preferences → PropPlug Management**, or pass `--rts` for the session.
- Parallax PropPlugs use DTR; some clones use RTS.

### A window never opens, or the run stops with a display-name error
- The name in the creating `debug()` directive is not usable — see
  [Naming a display](#naming-a-display). The usual cause is a name that is also a
  directive keyword, such as `trace`.
- Names are case-insensitive for this check, so `Trace` fails for the same reason.
- Renaming the display in your P2 program and re-running is the whole fix.

### A window is blank or data is missing
- Confirm the P2 is actually sending `debug()` output and is running.
- Open the **Performance Monitor**; if buffer usage is high, lower the data rate.
- If a *reopened* Debug Logger window looks like it is missing earlier output, check the
  log file: the window repaints only the recent history, while the file holds the whole
  session.

### The application feels sluggish under a heavy stream
- Close the Debug Logger window (**Window > Hide Log**) — it is the most expensive window
  to draw, and closing it does not interrupt logging. **Window > Show Log** brings it back.
- Close debug windows you are not watching, or lower the data rate in the P2 program.
- A `⋯ N line(s) not shown ⋯` marker in the Debug Logger is the display keeping up on
  purpose, not an error, and not data loss — the log file has every line.

### Recording problems
- Check free disk space and write permission to the recordings directory.
- Stop any in-progress recording before starting a new one.

### Platform notes
- **Windows:** if port access is denied, check that no other app holds the COM port;
  confirm the COM number in Device Manager.
- **macOS:** grant serial access if prompted; devices appear as `/dev/tty.usbserial-*`.
- **Linux:** add your user to the `dialout` group
  (`sudo usermod -a -G dialout $USER`, then re-login); devices appear as
  `/dev/ttyUSB*`.

---

## Tips & Best Practices

- **Development vs monitoring:** keep **Reset P2 on App Startup** on for clean restarts
  during development; turn it off to attach to an already-running program.
- **Pick window positions:** drag a window and read its `x, y` from the title bar,
  then bake that into a `POS` directive in your Spin2 source.
- **High-speed runs:** watch the Performance Monitor; if buffers fill, reduce baud or
  close unneeded windows.
- **Reproducible captures:** record before reproducing an issue, and share the
  `.p2rec` file with your team.
- **Automation:** use `--headless` with `--end-marker`/`--timeout` for CI and
  AI-driven hardware-in-the-loop tests; use `--exit-on-end-session` when you still
  need on-screen rendering and window SAVEs.

---

## Support & Resources

- **GitHub issues:** https://github.com/ironsheep/PNut-Term-TS/issues
- **Propeller 2 documentation:** https://propeller.parallax.com/p2.html
- **P2 `debug()` directive reference:** the official Parallax P2 DEBUG documentation
- **Single-step debugger:** the published Single-Step Debugger Manual
- **Quick start:** `DOCs/QUICK-START.md`
- **Parallax Forums:** the P2 section

---

*© 2024–2026 Iron Sheep Productions LLC*
*Licensed under the MIT License*
