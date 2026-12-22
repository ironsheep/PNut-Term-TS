# PNut-Term-TS Application Help

PNut-Term-TS is a cross-platform debug terminal for the Parallax Propeller 2 (P2).
It receives the `debug()` output a P2 program emits over a USB serial adapter
(PropPlug or FTDI) and renders it through a set of specialized debug windows, with
support for downloading programs, recording and replaying sessions, and headless
automation. It also downloads to a Propeller 1 (P1) and serves as its terminal. The debug
windows and the single-step debugger need a P2. See
[Propeller 1 programs](#propeller-1-programs).

This Help is self-contained. Full manuals — including the Single-Step Debugger manual —
are published at the project site: <https://github.com/ironsheep/PNut-Term-TS>

> Shortcuts below are shown in their Windows/Linux form. On macOS, use `Cmd` wherever
> `Ctrl` is listed.

---

## Quick start

1. Plug the PropPlug into USB and connect it to the P2.
2. Run `pnut-term-ts -n` to confirm the device is detected.
3. Launch PNut-Term-TS. With exactly one device connected it auto-detects; otherwise
   pass `-p <device>` or pick one from **File → Select PropPlug**.
4. Download and run a program with `pnut-term-ts -r yourprogram.bin`.
5. Debug windows open automatically as the P2 sends `debug()` output.

Whether the P2 is reset when you connect is governed by the **Reset P2 on App Startup**
preference (default: on). Resetting on connect restarts the program from the beginning, so
the output you capture starts at a known point and you can tell where you are in the run —
attach without resetting and you join mid-stream with no reference point. (Downloading a
program resets the P2 as part of the download either way, regardless of this setting.)

---

## What the app does

PNut-Term-TS is the real-time interface between your computer and a running P2. It:

- receives the P2's serial `debug()` stream and classifies it,
- routes each message to the right debug window automatically,
- visualizes data through specialized windows (terminal, logic, scope, FFT, and more),
- logs all traffic to timestamped files for later analysis,
- downloads compiled binaries to P2 RAM or flash and resets the P2 to run them,
- downloads P1 programs to RAM or EEPROM and shows what they print,
- captures full-rate streams (default serial baud **2 Mbps**) without data loss via an
  off-main-thread serial reader.

This is the TypeScript reimplementation of the original Pascal PNut Terminal,
targeting full functional parity with cross-platform support for Windows, macOS, and
Linux (x64 and arm64).

---

## Debug windows

Debug windows are created **automatically** by the P2 program's `debug()` display
directives — there is no menu command to open one. The directive syntax for each
window type is part of the Parallax P2 `debug()` specification and is documented in the
official Propeller 2 DEBUG documentation; this Help does not reproduce it.

| Window | Shows |
|--------|-------|
| **TERM** | Text terminal — status text and text UIs (PST or ANSI) |
| **BITMAP** | Pixel/image display (LUT, RGB, LUMA, HSV color modes) |
| **PLOT** | General X/Y plotting, shapes, and sprites |
| **SCOPE** | Oscilloscope-style waveform display |
| **SCOPE_XY** | X-vs-Y (Lissajous / vector) display |
| **LOGIC** | Logic-analyzer timing display |
| **FFT** | Frequency spectrum |
| **SPECTRO** | Spectrogram / waterfall |
| **MIDI** | MIDI keyboard / message display |
| **COG logger** | Per-COG `debug()` message log (COG 0–7) |
| **Debug Logger** | Timestamped log of all serial traffic (see below) |
| **Debugger** | Interactive single-step PASM2 debugger (one per COG) |

### Naming a display

You choose a display's name in the `debug()` directive that creates it — `` `PLOT MyPlot … ``
— and every later update addresses that window **by that name**. Because the name is the
only address, it may not be a word the display language already uses.

A name must:

- **start with a letter or `_`**, then use only letters, digits and `_`;
- **not be a display type or a directive keyword** — `TRACE`, `SET`, `LINE`, `TITLE`,
  `WINDOW`, `CLOSE`, `PLOT`, `RED`, `GRAY`… (case does not matter: `trace` and `TRACE` are
  the same name);
- **not already be in use** by an open display. Closing a display frees its name for reuse.

Names longer than **30 characters are shortened to 30**, so two names that differ only
after the 30th character become the same name.

Words that are *not* part of the display language are fine even if they look reserved —
`spin2` is a perfectly good display name, and so are `traces`, `my_trace` and `plotter`.

> If a name breaks these rules the application says so and stops the run, rather than
> leaving you with a window that never appears. (PNut silently ignores the display
> instead — the same program produces no window and no message.)

### Shared window behavior

- **Automatic placement** — a window with no `POS` directive is laid out for you;
  windows with an explicit `POS` honor it.
- **Position readout while dragging** — drag a display window and its title bar shows
  the live `x, y` position, so you can pick coordinates for a `POS` directive. (The COG
  logger, Debug Logger, and debugger windows don't show this.)
- **SAVE** — `debug()` `SAVE` / `SAVE WINDOW` directives write a window's image to a
  `.bmp` file in the screenshot directory (`./screenshots/`, created on first save). The
  `.bmp` extension is applied regardless of the filename your program supplies. `SAVE`
  captures the canvas; `SAVE WINDOW` captures the on-screen window including its chrome.
- **Input forwarding** — a window forwards mouse and keyboard input back to the running
  P2 program when the program requested it (`PC_MOUSE` / `PC_KEY`).

---

## Menus

The menu bar inside the window is the application's menu on **every** platform. On macOS
the system menu bar additionally carries the standard macOS items (About, Preferences…,
Hide, Quit, clipboard, Minimize/Close/Zoom) — everything else is in the in-window menu
bar. Accelerators follow the platform.

### File

| Item | Shortcut | Description |
|------|----------|-------------|
| New Recording | | Begin a new recording session |
| Open Recording… | | Load a `.p2rec` recording for playback |
| Save Recording As… | | Save the current recording |
| Select PropPlug ▸ | | Choose among known devices; the chosen device becomes your default |
| Start Recording | `Ctrl+R` | Begin recording the debug stream |
| Stop Recording | | End the current recording |
| Playback Recording | `Ctrl+P` | Replay the selected recording with original timing |
| Exit | `Ctrl+Q` | Quit the application |

### Edit

| Item | Shortcut | Description |
|------|----------|-------------|
| Cut / Copy / Paste | `Ctrl+X` / `Ctrl+C` / `Ctrl+V` | Standard clipboard actions |
| Find… | `Ctrl+F` | Search the terminal output |
| Clear Terminal | | Clear the main terminal display (does not affect the Debug Logger) |
| Preferences… | `Ctrl+,` | Open the settings dialog |

### Window

| Item | Description |
|------|-------------|
| Show Log / Hide Log | Open or close the Debug Logger window. The entry names whichever action is available. **Closing it does not stop logging** — the log file keeps receiving every line |
| Performance Monitor | Open the performance metrics window |
| Show All Windows | Reveal all debug windows |
| Hide All Windows | Hide all debug windows (they stay open and keep receiving data) |

### Help

| Item | Shortcut | Description |
|------|----------|-------------|
| Documentation | `F1` | Open this Help |
| About PNut-Term-TS | | Version, build, platform, and runtime details |

> On macOS, **Preferences…** is under the application menu (`Cmd+,`), along with the
> standard **Quit** and **Hide** items.

---

## Settings & preferences

Open with **Edit → Preferences…** (`Ctrl+,`, or `Cmd+,` on macOS).

### Settings hierarchy

Settings resolve in priority order — the first that supplies a value wins:

1. **Project settings** — overrides scoped to the current project directory.
2. **User settings** — your per-machine defaults.
3. **Application defaults** — the built-in baseline.

The dialog has three tabs: **User Settings**, **Project Settings**, and **PropPlug
Management**. Project Settings mirrors the User Settings controls, each behind an
**override** checkbox — only checked items override your user defaults for the current
project (delta-save); unchecked items inherit and display the global value.

### Terminal

| Setting | Options | Default |
|---------|---------|---------|
| Terminal Mode | PST, ANSI | PST |
| Color Theme | Green on Black, White on Black, Amber on Black | Green on Black |
| Font Size | 10–24 | 14 |
| Font Family | Default, Parallax, IBM 3270, IBM 3270 Green, IBM 3270 Amber | Default |
| Show COG Prefixes | on / off | on |
| Local Echo | on / off | off |

### Serial Port

| Setting | Options | Default |
|---------|---------|---------|
| Default PropPlug | Auto-detect (any available), or a named device | Auto-detect |
| Serial Baud Rate | 115200, 230400, 460800, 921600, 1000000, 2000000 | 2000000 |
| Download Baud Rate | 115200, 230400, 460800, 921600, 1000000, 2000000 | 2000000 |
| Reset P2 on App Startup | on / off | on |

**Serial Baud Rate** carries `debug()` output and terminal traffic — one rate, because it
is one connection. When you download a program, the rate compiled into that binary
(`DEBUG_BAUD`) is read from the image and used instead, so you rarely set this yourself.

**Download Baud Rate** is used only while loading a program into the P2. Lower it if
downloads never complete — some USB serial adapters cannot hold 2 Mbps. The P2's loader
adapts to whatever rate it receives, so this costs loading time and nothing else. Neither
rate setting applies to a [Propeller 1 program](#propeller-1-programs).

> The DTR/RTS control line is **not** set here — it is configured per device in the
> PropPlug Management tab.

### Logging

| Setting | Options | Default |
|---------|---------|---------|
| Log Directory | path | `./logs/` |
| Auto-Save Debug Output | on / off | on |
| Enable USB Traffic Logging | on / off | off |

A P2 reset always starts a new log file — that boundary is what makes a log readable as
one run, so it isn't optional. Logs are not size-capped. USB traffic logs are written to
the Log Directory above, alongside the debug logs.

### Recordings

| Setting | Default |
|---------|---------|
| Recordings Directory | `./recordings/` |

### Debug Logger

| Setting | Range | Default |
|---------|-------|---------|
| History Lines | 100–10000 | 1000 |

### Settings file locations

- **User (global):** `%APPDATA%\PNut-Term-TS\settings.json` (Windows) or
  `~/.pnut-term-ts-settings.json` (macOS/Linux). It also holds the PropPlug list.
- **Project (local):** `./.pnut-term-ts-settings.json` in the project directory —
  created only when you enable project-specific overrides.
- **Device settings:** `./pnut-term-settings.json` (note: no leading dot) — the reset line for
  a device that is not on the PropPlug list.

The user file is written when you save a setting, and when the app first sees a new device.
The other two appear only when that kind of setting is saved. A settings file whose contents
match the defaults is deleted rather than left empty.

---

## PropPlug / device management

PNut-Term-TS remembers each Parallax PropPlug (VID `0403` / PID `6015`) it sees and lets
you name it and set its reset control line — pass `-m/--match-vendor-only` to accept any
FTDI device instead. Open **Preferences → PropPlug Management** to manage the
known-devices list: set a **Friendly Name**, choose the **Control Line** (DTR or RTS),
view VID/PID, and save or delete a device. New devices are added automatically on USB
enumeration with the Parallax default control line (DTR).

This tab manages device *properties*. Choose *which* device to use from the User or
Project Settings tabs, from **File → Select PropPlug**, or with the `-p` flag.

### Control line (DTR vs RTS)

P2 reset is asserted over DTR or RTS:

- Parallax PropPlugs and most FTDI adapters → **DTR**.
- Some clones/adapters → **RTS**.

The control line is stored per device, and every reset uses it, including the one that starts
a download. The `--rts` command-line flag overrides it for the session. Note that a device
seen for the **first** time while `--rts` is active is *recorded* as an RTS device.

### Device selection priority

1. Command-line `-p <device>` (exact, or case-insensitive partial match on path/serial).
   If the name matches no attached device this is a hard stop — it does not fall through
   to auto-detect.
2. Project device override (if enabled).
3. User default.
4. Auto-detect (exactly one device connected). The first time this happens the device is
   saved as your user default, so later runs resolve at step 3.
5. Otherwise selection is required.

---

## Recording & playback

A recording captures an entire debug session for later replay — useful for regression
testing, sharing reproductions, and offline study.

- **Format:** `.p2rec` (binary, with timing metadata), auto-named with the time and the
  session name. Files go in a `sessions` folder inside the Recordings Directory (default
  `./recordings/`).
- **Record:** **File → Start Recording** (`Ctrl+R`); stop with **File → Stop Recording** or
  the toolbar's **⏹ Stop**.
- **Play:** **File → Open Recording…** or `Ctrl+P`. Either one opens the file chooser and
  starts playback. Playback reproduces the captured stream — including timing — driving the
  debug windows as the live session did.

---

## Performance monitoring

Open with **Window → Performance Monitor** to watch the health of the serial → window
data path: throughput history, buffer usage with high-water mark and overflow count,
per-window queue depth, and message/error counts. It also shows overall status, whether
recording is active, and an auto-refresh toggle. If buffer usage climbs toward full at
high baud, reduce the data rate or close windows you don't need.

---

## The main window

The main window hosts a menu bar, a text-entry field, a toolbar, the terminal/log
display, and a status bar.

**Toolbar (left to right):**
- **Reset control line** — a button showing the active reset line (**DTR** or **RTS**)
  with a checkbox; click to assert a reset on the P2. (The line is set per device in
  PropPlug Management.)
- **RAM** / **FLASH** — choose where **Download** writes: the P2's RAM or its flash. The
  adjacent LED is green for the chosen target. For a Propeller 1 program, **FLASH** means the
  board's EEPROM.
- **📥 Download** — choose a binary file, download it to that target, and run it.
- **⏺ Record** / **▶ Play** — start/stop a recording and play one back; a status label
  ("Ready", "Recording…") sits alongside.

A **text-entry field** below the toolbar sends a line of text to the running P2 when you
press **Enter**. During playback a transport strip appears with play/pause/stop, an
elapsed/total time readout, a scrubber, and a speed selector (0.5×, 1×, 2×).

**Connection indicator** (status bar): green when connected, amber when disconnected,
grey until the first connection attempt.

**Other status fields:** active COGs and the logging indicator (lit while the Debug
Logger is writing a log file — *not* while recording) on the left; the **Echo** checkbox,
TX/RX activity indicators, the connected **Port**, and the active **Baud** on the right.
When **Echo** is checked, characters echoed back by the P2 are suppressed so your typed
input isn't shown twice. The active DTR/RTS control line is shown on the *toolbar*
button, not in the status bar.

> In `--ide` mode the layout is different: no menu bar and no toolbar — only the
> text-entry field, terminal, and status bar.

**Terminal display area:** shows your program's terminal output — text classified as
terminal output, `print()` text, and COG lines that don't match the COG-window pattern.
Backtick window commands do **not** appear here; they route to their windows.

---

## Debug Logger

The Debug Logger is the central log of all serial traffic, with timestamps.

- The view **follows live data**; scroll up to pause and review history, then click
  **↓ Follow Live Data** to resume.
- Transmitted bytes are marked `[TX]`, with control characters shown as `<cr>`, `<lf>`
  (this rendering applies to transmitted data only).
- A P2 reset produces a session marker (golden sync point) that separates sessions,
  clears the log view, and rotates the log file.
- System messages, errors, warnings, binary/hex fallbacks, and debugger output are
  color-coded; ordinary traffic uses the theme foreground color.
- **Show All 8 COGs** opens the full set of COG windows; **Export Active COG Logs** writes
  the current COG logs out to files.
- The status bar shows the active log filename, line count, file size, and whether the
  view is live or paused.

History length is set by **History Lines** in Preferences (default 1000).

### Closing and reopening the window

Closing the Debug Logger window closes **the window, not the log**.

- The log file stays open and keeps receiving every line while the window is closed. It
  records when the window was closed and when it was reopened, so the gap is explained
  rather than mysterious.
- Reopen it with **Window > Show Log**. It attaches to the **same log file** — it does not
  start a new one — and repaints the recent history so the window isn't blank.
- The log ends when the session ends (a P2 reset rotates it; quitting closes it), not when
  you close the window.

The same is true of a COG window: closing it stops that window, and that COG's log file
keeps recording.

### When output arrives faster than it can be drawn

During a very fast stream the window may show a line such as:

```
⋯ 4,500 line(s) not shown — display fell behind; the log file has every line ⋯
```

This is the display deliberately skipping ahead to stay current and responsive, and it
only happens while drawing is behind. **Nothing is missing from the log file** — it is
written separately and always receives every line. At normal output rates you will never
see this message.

---

## COG windows

A COG window logs the `debug()` messages from one COG (0–7).

- **Message format:** `Cog<N>  <message>` — note the **two spaces** after the COG name.
- Each window starts **Dormant** and switches to the **Active** theme on its COG's first
  message. The status bar shows that state, the connection status, and a per-COG message
  count, and an **Export COG N Log** button writes that COG's log to a file.
- **P2 system init** (`Cog0 INIT … load`) is a golden sync point: it marks a new
  session, clears debug windows, and rotates the log.
- COG windows are optional — COG messages that arrive with no window open are logged to
  the Debug Logger and otherwise dropped silently.

---

## Backtick window: creation vs. update

`debug()` window traffic uses backtick commands. The first word decides whether a
command **creates** a window or **updates** one.

**Create** — first word is a window-type keyword:

```
`logic  scope  scope_xy  fft  spectro  plot  term  bitmap  midi
```

Example — create a 16-channel logic window named `SIGNAL_BUS`:

```
`logic SIGNAL_BUS 16 1000
```

**Update** — first word is an existing window's name (anything not a type keyword):

```
`SIGNAL_BUS $FFFF      updates the window named SIGNAL_BUS
`my_scope 123 456      updates the window named my_scope
```

Window names match **case-insensitively** — `MYSCOPE`, `myscope`, and `MyScope` all reach
the same window. An update naming a window that was never created is reported as an error
in the terminal — check the Debug Logger to see the raw command.

> **Avoid naming a window `COG0` or `COG-0`, or anything containing that text.** Backtick
> commands containing those strings are dropped before name lookup, silently — you get no
> error, just nothing.

---

## Keyboard shortcuts

Windows/Linux shown; use `Cmd` instead of `Ctrl` on macOS.

| Shortcut | Action |
|----------|--------|
| `Ctrl+R` | Start Recording |
| `Ctrl+P` | Playback Recording |
| `Ctrl+F` | Find in terminal |
| `Ctrl+,` | Preferences (`Cmd+,` on macOS) |
| `Ctrl+Q` | Exit (`Cmd+Q` on macOS) |
| `F1` | Documentation |

Cut / Copy / Paste use your platform's standard keys (`Ctrl+X`/`C`/`V`, or `Cmd` on
macOS) in any text field.

> Inside a debug window, mouse and keyboard input may be forwarded to the running P2
> program when that program requested it (`PC_MOUSE` / `PC_KEY`).

---

## Command-line usage

```bash
pnut-term-ts [options]
```

| Option | Long form | Description |
|--------|-----------|-------------|
| `-r` | `--ram` | Download the file to RAM and run. Without an extension, the first of `.bin`, `.binary` and `.eeprom` that exists is used |
| `-f` | `--flash` | Download the file to flash (P2) or EEPROM (P1) and run |
| `-p` | `--plug` | Use the PropPlug at `<device>` (path/serial; partial match OK) |
| `-b` | `--baud` | Set the **serial baud** — `debug()` output and terminal traffic (300–20000000; normally taken from the downloaded P2 binary, 115200 for a P1 program, else 2000000) |
| | `--downloadbaud` | Set the **download baud** — used only while loading a program into a P2 (9600–2000000, default 2000000) |
| `-n` | `--dvcnodes` | List detected USB serial devices and exit |
| `-u` | `--log-usb-trfc` | Write a timestamped USB-traffic log |
| | `--usb-counts-only` | With `-u`, log only receive times and byte counts |
| | `--diag-serial` | Log the steps of each reset and download, for troubleshooting |
| `-m` | `--match-vendor-only` | Match any FTDI device, not just Parallax PropPlugs |
| `-d` | `--debug` | Verbose debug output |
| `-v` | `--verbose` | Verbose progress output |
| `-q` | `--quiet` | Suppress the sign-on banner |
| | `--ide` | IDE-integration mode (minimal UI) |
| | `--rts` | Use RTS instead of DTR for reset (works standalone and with `--ide`; overrides the per-device setting) |
| | `--console-mode` | Pause ~2 s before closing so console output stays readable |
| | `--headless` | Run with no GUI (file logging only) |
| | `--timeout <s>` | Exit after N seconds (headless only) |
| | `--end-marker [phrase]` | Exit when `phrase` appears; default matches `END_SESSION` / `DEBUG_END_SESSION` |
| | `--exit-on-end-session` | GUI batch: exit on the end-session marker, draining saves/logs first |
| `-V` | `--version` | Print the version |
| `-h` | `--help` | Show help |

```bash
pnut-term-ts                                      # GUI, auto-detect a single device
pnut-term-ts -r myprogram.bin                     # download to RAM and run
pnut-term-ts --ide -p P9cektn7                    # IDE mode for the VS Code Spin2 extension
pnut-term-ts -n                                   # list connected devices
pnut-term-ts --headless -r test.bin --end-marker  # headless, exit on end-session marker
```

`debug(DEBUG_END_SESSION)` always ends the session and closes the application, in every
mode and with no option; the log shows it as `Cog0  <END_SESSION>`. The options above add a
*text* marker on top of that, found in `debug()` messages and in plain text the program
prints. With `--exit-on-end-session`, end the marker's line with a carriage return or line
feed: the app acts on complete lines.

A headless log holds every byte the P2 sent until the port closed, exactly as received,
including the marker line and output that was still arriving when the run ended. A last
line with no line ending is logged, followed by a `[SYSTEM]` line that says so.

A run that ends itself in the GUI also logs its last output. The app goes on receiving until
the line has been quiet for 50 ms, for half a second at most, and the log says so if output
may be missing.

With `--headless`, neither rate preference is used. Without `--downloadbaud`, a P2 loads at the
`--baud` rate, or at 2000000 if you gave none or gave one outside 9600–2000000.

`-r` and `-f` are mutually exclusive; `--timeout` requires `--headless`; `--end-marker`
requires `--headless` or `--exit-on-end-session`. A bad command line stops before anything
runs and exits with code `2`; option-value and flag-combination problems are all reported
at once, while an unrecognized option is reported on its own.

### Propeller 1 programs

Download a P1 program as you would a P2 one: `-r` writes RAM and `-f` writes the board's
EEPROM. In the app, choose **RAM** or **FLASH** (the EEPROM), then **Download**. The app reads
which chip a file is for from its content, never from its name; `.bin`, `.binary` and
`.eeprom` files all work.

- The terminal, logs, `--headless`, `--timeout` and text end markers work. The debug windows,
  COG windows and single-step debugger need a P2.
- A P1 always loads at 115200, and the app then listens at 115200. If your program prints at
  another rate, pass it with `--baud`; the first characters can be garbled. `--downloadbaud`
  and the **Serial Baud Rate** preference do not apply. To listen to a P1 that is already
  running, without a download, pass `-b 115200`.
- A full 32 KB image takes about 8 seconds to send, and longer to EEPROM.
- The app shows text when its line ends, so a prompt with no line ending is not shown.
- A damaged or unsuitable image is refused with its reason. On the command line that is exit
  code `2`.

### Exit codes

Scripts and CI can rely on these:

| Code | Meaning |
|------|---------|
| `0` | Normal exit — the captured log is complete |
| `1` | Port error — enumeration failed, the requested device was not found, or the device stopped responding during the run |
| `2` | Usage error — bad command line; nothing was run |
| `3` | Download failed |
| `4` | Fatal DEBUG display error in the P2 program — a display name that is unusable or duplicated, which leaves its updates unroutable. See [Naming a display](#naming-a-display) |
| `70` | Internal error — PNut-Term-TS itself failed (the error is printed); the run's outcome is unknown. Please report it |
| `124` | Timed out (`--timeout`) |
| `125` | The log may be incomplete — the shutdown flush ran long, or output was lost while writing |

---

## Troubleshooting

**No data appears**
- Confirm the connection indicator is green and the correct port is selected.
- Match the serial baud to your program (`--baud`, or the Serial Baud Rate preference).
- Confirm the P2 is powered, running, and emitting `debug()` output; try a DTR/RTS reset.

**Garbled text** — usually a baud mismatch. Common rates: 115200, 921600, 2000000. If you
passed `--baud`, try dropping it: when you download, the binary's own rate is read
automatically and is almost always right.

**Downloads fail or never finish** — the adapter may not sustain the default 2 Mbps
download rate, so the P2 never locks on to the data. Lower it with `--downloadbaud 115200`
or the Download Baud Rate preference.

**A download reports the image as corrupted or unverified** — when a download completes, the
P2 sends back a one-byte verdict on what it actually received, and that verdict is now
checked. `checksum verification FAILED (! received) - download corrupted` means the P2 got
the image but it did not match what was sent. `checksum verification did not complete
(no . or ! received) - download unverified` means no verdict arrived at all. Lowering the
download baud does not address either one directly, though a marginal adapter or cable can
produce both — retry once, and suspect the cable, the adapter or the connection if it
repeats. Before v1.0.6 these cases were reported as a successful download, so a setup that
appeared to work may start reporting a failure that was always happening.

**A rate above 2000000 warns** that the behavior is unmeasured. It is a notice, not a
refusal — sustained streaming is verified to 2 Mbps, and above that the stream may arrive
intact or may drop data. Reports of what you observe are welcome.

**A Propeller 1 download fails** — `no Propeller 1 answered` means the chip did not reply after
three resets: check power, the cable and the control line, and that the board is a P1.
`RAM checksum error` points at the cable or adapter; `EEPROM programming error` and
`EEPROM verify error` point at the board's EEPROM.

**The chip doesn't reset / the program doesn't start** — the control line may be wrong for your
adapter. Set DTR or RTS for the device in **Preferences → PropPlug Management**, or pass
`--rts` for the session. PropPlugs use DTR; some clones use RTS.

**Messages in the wrong window** — backtick updates must match the window name exactly;
COG lines need the `Cog<N>  ` format (two spaces). Check the Debug Logger for the raw
stream.

**A window never opens, or the app stops with a display-name error** — the name in the
creating `debug()` directive is not usable. See [Naming a display](#naming-a-display): the
usual cause is a name that is also a directive keyword, such as `trace`.

**A window is blank** — confirm the P2 is sending to that window; open the Performance
Monitor and lower the data rate if buffer usage is high.

**Performance** — watch the Performance Monitor; if buffers fill at high baud, reduce
baud or close unneeded windows. Under a very heavy stream the Debug Logger window is the
most expensive window to draw, so **Window > Hide Log** is the cheapest thing to try
first — logging continues while it is closed, and **Window > Show Log** brings it back.

**Platform notes** — Windows: ensure no other app holds the COM port. macOS: grant
serial access if prompted; devices appear as `/dev/tty.usbserial-*`. Linux: add your
user to the `dialout` group (`sudo usermod -a -G dialout $USER`, then re-login).

---

## Getting help

- **GitHub repository / issues:** https://github.com/ironsheep/PNut-Term-TS
- **Propeller 2 documentation:** https://propeller.parallax.com/p2.html
- **P2 `debug()` directive reference:** the official Parallax P2 DEBUG documentation
- **Single-step debugger manual:** published at the project site (link above)
- **Parallax Forums:** the P2 section

Check **Help → About** for the version, build, platform, and runtime details.

Log files are written to your configured Log Directory (default `./logs/`, relative to
the folder you launched from):

| File | Written by |
|------|-----------|
| `debug_YYMMDD-HHMMSS.log` | the GUI Debug Logger |
| `headless_YYMMDD-HHMMSS.log` | `--headless` runs |
| `usb-traffic_YYMMDD-HHMMSS.log` | `-u` / `--log-usb-trfc` |

Each log records the exact app version on its first line, so a captured log always
states which build produced it. Attach the relevant log when reporting an issue.

---

*Version 1.1.4 — © 2024–2026 Iron Sheep Productions LLC, MIT License*
