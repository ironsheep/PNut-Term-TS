# PNut-Term-TS Quick Start Guide
*Version 1.2.0*

## First Session (2 Minutes)

### Connect and Launch
1. Connect your P2 board via USB (a Propeller 1 works too, for download and terminal)
2. Launch terminal:
   ```bash
   pnut-term-ts
   ```
3. Terminal auto-connects if single USB device detected
   - Multiple devices? Use `-p P9cektn7` (partial serial number)
   - List available ports: `pnut-term-ts -n`
   - First-time device? Automatically discovered and remembered

### Verify Connection
The toolbar has one reset button, named for the line your adapter uses:
- **DTR** = Parallax Prop Plug and most adapters (default)
- **RTS** = Some USB adapters
- Click it to assert reset, and again to release it and restart the chip
- Wrong control line? Change it in Edit → Preferences → PropPlug Management

[SCREENSHOT: Main window with the reset button]

### Debug Windows Open Automatically
Run your P2 program with DEBUG commands. Windows appear as needed - no menu interaction required.
Debug windows need a P2. A Propeller 1 program prints to the terminal.

**Naming them**: a display's name must not be a word the display language already uses —
`trace`, `set`, `line`, `title`, `plot`, `red`… are all taken (case doesn't matter). Start
with a letter or `_`, use letters/digits/`_`, keep it under 31 characters, and don't reuse
the name of an open display. If a name is unusable the app says so and stops, instead of
leaving you with a window that never appears. Full rules: `DOCs/USER-GUIDE.md`.

---

## Essential Keyboard Shortcuts

| Action | Shortcut | Description |
|--------|----------|-------------|
| **Record** | `Ctrl+R` | Start a session recording |
| **Playback** | `Ctrl+P` | Open and play recording |
| **Settings** | `Ctrl+,` | Open preferences dialog |
| **Help** | `F1` | Open documentation |
| **Find** | `Ctrl+F` | Search in terminal |

Clear the terminal from **Edit → Clear Terminal** (no shortcut).

---

## Key Features

### Recording Sessions
**Start Recording**: Press `Ctrl+R` or click ⏺ button
- Records all debug data to `.p2rec` file
- Default location: `./recordings/sessions/`
- Auto-named with timestamp

**Stop Recording**: Click ⏹ or use File → Stop Recording
- File saved automatically

**Playback**: Press `Ctrl+P` or click ▶
- Select `.p2rec` file
- Use playback controls: speed, pause, seek

[SCREENSHOT: Recording controls in toolbar]

### Debug Logger
**Show/hide**: Window → Show Log / Hide Log

- The window is a *viewer* — **closing it does not stop logging**. The log file keeps
  receiving every line, and reopening attaches to the same file and repaints recent history.
- Under a very fast stream the window may say `⋯ N line(s) not shown ⋯`. That is the display
  skipping ahead to stay responsive; the log file still has every line.

### Performance Monitor
**Open**: Window → Performance Monitor

**Key Metrics**:
- **Throughput graph**: Data rate over time
- **Buffer usage**: Should stay below 80%
- **Queue depth**: Messages waiting for processing
- **Status**: ✓ = healthy, ⚠ = warning, ✗ = error

[SCREENSHOT: Performance Monitor window]

### Preferences
**Open**: Edit → Preferences or `Ctrl+,`

**Quick Settings**:
- **Serial Baud Rate**: Serial Port → Serial Baud Rate (`debug()` output and terminal)
- **Download Baud Rate**: Serial Port → Download Baud Rate (loading a program only)
- **Color Theme**: Terminal → Color Theme
- **PropPlug Management**: Manage devices and control lines
- **Auto-save Logs**: Logging → Auto-Save Debug Output

**Settings Hierarchy**:
1. Project settings (if present): `./.pnut-term-ts-settings.json`
2. User settings: Platform-specific location
3. Application defaults

### Managing Multiple PropPlugs

**Quick Switch Devices:**
- File → Select PropPlug → Choose device
- Devices show friendly name (if set) or serial number
- Selected device becomes your new default automatically

**Set Device Names:**
1. Edit → Preferences → PropPlug Management tab
2. Select device from list
3. Enter friendly name (e.g., "Workbench Plug")
4. Click **Save Changes**

**Project-Specific Device:**
1. Edit → Preferences → Project Settings tab
2. Check the box beside "PropPlug Device"
3. Select device from dropdown
4. Project will always use this device

---

## Common Tasks

### Monitor Running P2
1. Disable "Reset P2 on App Startup" in Preferences
2. Connect to see existing debug output
3. P2 continues running undisturbed

### Development Mode
1. Enable "Reset P2 on App Startup" in Preferences
2. Each connection resets P2 to clean state
3. Download fresh code after reset

### Capture Intermittent Issue
1. Start recording (`Ctrl+R`)
2. Run test until issue occurs
3. Stop recording (⏹ button)
4. Share `.p2rec` file for analysis

### Analyze High-Speed Data
1. Open Performance Monitor first
2. Watch buffer usage and queue depth
3. Reduce the serial baud rate if buffers overflow
4. Close unused windows to reduce load

---

## Troubleshooting

### Connection Issues

**P2 Not Detected**
- Check USB cable and power
- Install FTDI drivers if needed
- Try different USB port
- List ports: `pnut-term-ts -n`

**Wrong Control Line**
- Parallax Prop Plug uses DTR (default)
- Some adapters use RTS
- Every reset uses the saved line, including the one that starts a download
- Change per-device in Preferences → PropPlug Management
- Select your device, choose DTR or RTS, click **Save Changes**

### Performance Issues

**Data Loss/Overflow**
- Open Performance Monitor
- Check buffer usage (>80% is problem)
- Reduce the Serial Baud Rate in Preferences
- Close unnecessary debug windows

**Slow Response**
- Check queue depth in Performance Monitor
- Reduce data rate from P2
- Close other applications

### Window Issues

**Debug Windows Won't Open**
- Windows only open from P2 DEBUG commands
- Check DEBUG command syntax in P2 code
- Verify P2 program is running

**Closed the Debug Logger and want it back**
- Window → Show Log. Logging never stopped; the file has everything from while it was closed.

**Recording Won't Start**
- Check disk space
- Verify write permissions in `./recordings/`
- Close previous recording first

---

## Command-Line Options

### Basic Usage
```bash
pnut-term-ts [options]
```

### Common Options
- `-p <device>` - Specify serial port
- `-b <baud>` / `--baud` - Serial baud: `debug()` output and terminal (default: read from the P2 binary, 115200 for a P1 program, else 2000000)
- `--downloadbaud <baud>` - Download baud: loading a program into a P2 only (9600-2000000, default 2000000; with `--headless`, the `-b` rate if given)
- `-n` - List available serial ports
- `-r <file>` - Download to RAM. With no extension, uses the first of `.bin`, `.binary` and `.eeprom` that exists
- `-f <file>` - Download to flash (P2) or EEPROM (P1)
- `--headless` - Run without GUI (ideal for Claude Code and AI agents)
- `--timeout <sec>` - Auto-exit after duration (headless only)
- `--end-marker [phrase]` - Auto-exit on phrase (default: END_SESSION or DEBUG_END_SESSION)
- `--help` - Show all options

### Examples
```bash
# List available devices
pnut-term-ts -n

# Connect to specific device (by serial number)
pnut-term-ts -p P9cektn7

# Connect using partial serial match
pnut-term-ts -p P9c

# Download to RAM
pnut-term-ts -r program.bin

# Propeller 1 program, to EEPROM (recognised by its content)
pnut-term-ts -f blink.binary

# Custom serial baud (attaching to an already-running P2)
pnut-term-ts -b 115200 -p P9cektn7

# Slow USB adapter: load at a rate it can hold
pnut-term-ts -r program.bin --downloadbaud 115200

# Headless mode - perfect for Claude Code and AI agent regression testing
pnut-term-ts --headless -p P9cektn7 -r test.bin --end-marker --timeout 60
```

---

## Next Steps

- **Full Documentation**: See [USER-GUIDE](USER-GUIDE.md) for comprehensive reference
- **Report Issues**: https://github.com/ironsheep/PNut-Term-TS/issues
- **Community Support**: Parallax Forums P2 section

---

*© 2024-2025 Iron Sheep Productions LLC*
*Licensed under MIT License*
