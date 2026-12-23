# Bench playbook: Propeller 1 download (v1.2.0)

**Build:** v1.2.0, published as a pre-release. `--version` says 1.2.0.
**Computers:** macOS, Windows, Raspberry Pi. Each exercise is run on all three unless it says otherwise.
**Hardware:** one Propeller 1 board with a 5 MHz crystal and one Propeller 2 board, each with its USB
serial adapter. There is no RTS-only adapter.
**Time:** the commands themselves run for about 10 minutes per computer. Swapping boards and reading
logs comes on top, and has not been measured.

| Fill in | Value |
|---|---|
| P1 board and adapter | *(a Parallax board or one of Stephen's own designs; write down which, and its crystal)* |
| P2 board and adapter | |
| RTS-only adapter | none (Stephen, 2026-12-22) |
| Commit or version tested | |

Every exercise here needs hardware. What the container can check was run before this visit; see
*Already checked*.

---

## Before you start

1. Copy the folder `tests/fixtures/p1/` to each computer and open a terminal in it. Logs go to `logs/`
   inside it.
2. Run `pnut-term-ts -n` with each board attached, and put its serial number in a variable:

   | macOS, Raspberry Pi | Windows (PowerShell) |
   |---|---|
   | `P1=<serial number>` and `P2=<serial number>` | `$P1="<serial number>"` and `$P2="<serial number>"` |

3. **The exit code** is `echo $?` on macOS and the Pi, `$LASTEXITCODE` in PowerShell. Read it straight
   after the command.
4. **The newest log** is `ls -t logs/*.log | head -1` on macOS and the Pi,
   `gci logs\*.log | sort LastWriteTime | select -Last 1` in PowerShell.
5. **To count lines** that hold some text:

   | macOS, Raspberry Pi | Windows (PowerShell) |
   |---|---|
   | `grep -cE 'count [0-9]{3}' <log>` | `(Select-String 'count \d{3}' <log>).Count` |

**Any exit code 70, in any exercise, is a crash in the app: keep the log.** When something fails, write
down what you see, keep the log, and go on. Several failures often have one cause, so fix nothing until
the visit is over. If exercise 1 fails, stop on that computer: the later P1 exercises depend on it.

---

## P1 attached

### 1. A program loads into RAM, and its first line is logged

*Plan §8 step 1; §3, §4.*

```
pnut-term-ts --headless -p $P1 -r count.binary --end-marker --diag-serial
```

- **Expected:** `Downloading [count.binary] to Propeller 1 RAM`, then `Download successful`. Exit code 0.
  The log has all 100 lines, `count 001` to `count 100`, then `END_SESSION`.
- **A failure means:**
  - `no Propeller 1 answered`: the reset or its timing. Keep the `--diag-serial` output.
  - Garbled lines: the program's own output or its clock. Check the board's crystal is 5 MHz.
  - `count 001` missing but later lines there: the hand-over from the loader to the terminal lost bytes.
- **Evidence:** `logs/headless_*.log`

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

### 2. A program is written to EEPROM, and runs after a power-cycle

*Plan §8 step 2.* This is early on purpose. The app asks the chip for its result every 110 ms, where the
Pascal asks every 25 ms, and only a real chip can show whether that matters.

```
pnut-term-ts --headless -p $P1 -f count.binary --end-marker
```

Turn the board's power off and on. Then listen, without a download:

```
pnut-term-ts --headless -p $P1 -b 115200 --timeout 15
```

- **Expected:** the first command says `to Propeller 1 EEPROM` and exits 0 with all 100 lines. The second
  exits 124 (its timeout), and its log has `still running` lines, once a second. It may have the count
  lines too, because connecting resets the chip.
- **A failure means:**
  - `EEPROM programming error` or `EEPROM verify error`: the EEPROM, or our reading of the chip's answer.
    Load the same file with another tool, such as `proploader`, to tell which.
  - The second log is empty: nothing was stored, or the wrong rate was used.
- **Evidence:** both `logs/headless_*.log`

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

### 3. No extension, and the wrong chip

*Plan §8 step 3; §1, §2.*

**3a. No extension.** `pnut-term-ts --headless -p $P1 -r count --end-marker`

- **Expected:** `Downloading [count.binary] to Propeller 1 RAM`. Exit code 0.
- **A failure means:** the file search or the chip recognition is wrong.

**3b. A P2 program with the P1 attached.** `pnut-term-ts --headless -p $P1 -r p2burst.bin --end-marker`

- **Expected:** `No Propeller v2 device found`. Exit code 3.
- **A failure means:** a hang, or a claim of success, where the user should be told.

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

### 4. An image that nearly fills 32 KB

*Plan §8 step 4.*

```
pnut-term-ts --headless -p $P1 -r big32k.binary --end-marker
pnut-term-ts --headless -p $P1 -f big32k.binary --end-marker
```

- **Expected:** each takes about 8 seconds to send, and `-f` longer. Exit code 0. Each log has
  `big image started` and `big image complete`.
- **A failure means:**
  - `RAM checksum error`, or `stopped answering`: bytes were lost or delayed in a long send.
  - `big image complete` missing: the far end of the image did not arrive.
- **Evidence:** both `logs/headless_*.log`

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

### 5. Ten loads in a row

*Plan §8 step 5.* Each attempt to connect makes one `[RESET] complete` line, so this counts attempts.

macOS, Raspberry Pi:

```bash
for i in $(seq 10); do
  pnut-term-ts --headless -p $P1 -r count.binary --end-marker --diag-serial > run$i.txt 2>&1
  echo "run $i: exit $?, attempts $(grep -c 'RESET. complete' run$i.txt)"
done
```

Windows (PowerShell):

```powershell
1..10 | % {
  pnut-term-ts --headless -p $P1 -r count.binary --end-marker --diag-serial *> "run$_.txt"
  "run $_: exit $LASTEXITCODE, attempts $((Select-String 'RESET. complete' "run$_.txt").Count)"
}
```

- **Expected:** ten times `exit 0, attempts 1`.
- **A failure means:**
  - `attempts 2` or `3` with exit 0: the load works, but the wait after reset is not right for this
    board or adapter. **Do not change the 90 ms wait yet.** Keep the `run*.txt` files, which hold the
    `--diag-serial` detail, and try `proploader` on the same board, which separates a board fault from ours.
  - Exit 3: three attempts were not enough.
- **Evidence:** `run1.txt` to `run10.txt`

Attempts, runs 1 to 10. macOS: ____________  Windows: ____________  Pi: ____________

### 6. The fault paths

*Plan §8 step 8; punch list, "Bench-verify the fault paths of downloads and runs".* macOS at least; the
others if time allows. A download long enough to interrupt needs `big32k.binary`.

**6a. `--timeout` expires during the download.**
`pnut-term-ts --headless -p $P1 -r big32k.binary --timeout 3`

- **Expected:** exit **124**, not a crash and not exit 1.

**6b. Ctrl-C mid-download.** `pnut-term-ts --headless -p $P1 -r big32k.binary --end-marker`, then press
Ctrl-C after about 3 seconds.

- **Expected:** exit **0**.

**6c. A port that does not exist.** `pnut-term-ts --headless -p /dev/nonexistent --timeout 600` (on
Windows, `-p COM99`)

- **Expected:** an IMMEDIATE exit **1** that names the port failure, not a ten-minute wait. The message is
  `Device "/dev/nonexistent" not found`.

**6d. Unplug mid-run.** The program must keep running, so the end marker is one it never prints:

`pnut-term-ts --headless -p $P1 -r count.binary --end-marker NEVER_PRINTED`

Wait until it has loaded, then a few seconds more, and unplug the USB adapter.

- **Expected:** exit **1**, a loud `SERIAL PORT FAILED MID-RUN` line, and
  `THIS LOG IS INCOMPLETE` at the end of the log. Not a hang. If nothing has happened after 30 seconds,
  that is the failure: press Ctrl-C and write it down.

macOS 6a ☐ 6b ☐ 6c ☐ 6d ☐  Windows 6a ☐ 6b ☐ 6c ☐ 6d ☐  Pi 6a ☐ 6b ☐ 6c ☐ 6d ☐ (tick = pass)

### 7. The app logs the whole end of a run, from a P1

*Plan §8 step 9; §9.* The window opens and closes by itself.

```
pnut-term-ts -p $P1 -r burst.binary --exit-on-end-session
```

- **Expected:** exit code 0. In `logs/debug_*.log`: 100 `result` lines, `END_SESSION`, 100
  `after marker` lines, and `burst complete`. Count them:

  | macOS, Raspberry Pi | Windows (PowerShell) |
  |---|---|
  | `grep -cE 'result [0-9]{3} pass' <log>` → 100 | `(Select-String 'result \d{3} pass' <log>).Count` → 100 |
  | `grep -cE 'after marker [0-9]{3}' <log>` → 100 | `(Select-String 'after marker \d{3}' <log>).Count` → 100 |

- **A failure means:**
  - Fewer lines, and no note in the log: the end of the run was lost without a word. This is the
    fault the exercise exists for.
  - A log line saying `output may be missing`: the app stopped listening too soon, and said so. Still a
    failure here, because this program is done in 0.3 seconds.
- **Evidence:** `logs/debug_*.log`

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

### 7a. A prompt is shown before its line ends

*Stephen's decision, 2026-12-22.* Watch the terminal: the program takes 10 seconds.

```
pnut-term-ts -p $P1 -r prompt.binary --exit-on-end-session
```

- **Expected:** `Enter a number: ` appears at once and waits for 5 seconds. Then `42` appears on the same
  line. After 5 more seconds the app closes by itself, with exit code 0. The log has `Enter a number: 42` on
  one line, and `END_SESSION`.
- **A failure means:**
  - The prompt appears only together with `42`: text without a line ending is still held back.
  - `42` is on a line of its own, in the terminal, the log window or the log file.
  - The app stays open: the end marker was not seen, because its line has no ending.
- **Evidence:** `logs/debug_*.log`

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

---

## P1 and P2 both attached

Leave both on their adapters from here on. The app then needs `-p` to know which one is meant.

### 8. A P2 download after a P1 download, in one GUI session

*Plan §8 step 7; §4, §5.*

1. `pnut-term-ts -p $P1`
2. Choose **RAM**, then **Download**, and pick `count.binary`. The count lines appear.
3. **File → Select PropPlug**, and choose the P2's adapter.
4. **Download**, and pick `p2burst.bin`.

- **Expected:** the P2 program loads and its output is readable in the debug log: `result 1 pass` to
  `result 100 pass`, and it ends with `burst complete`. The app stays open. The **Baud** field shows
  115200 after step 2, and 2000000 after step 4.
- **A failure means:**
  - The P2 download fails or its output is garbage: the P1's rate was kept.
  - The download goes to the P1: the device switch did not reach the loader.
- **Evidence:** both `logs/debug_*.log`

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

---

## P2 attached

### 9. A P1 program with the P2 attached

*Plan §8 step 3.*

```
pnut-term-ts --headless -p $P2 -r count.binary --end-marker
```

- **Expected:** `count.binary is a Propeller 1 image; ` followed by the reason and the port. Exit code 3.
  The reason is `no Propeller 1 answered`, or `something answered, but not as a Propeller 1 does`.
- **A failure means:** a hang, or a claim of success.

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

### 10. The app logs the whole end of a run, from a P2

*Plan §8 step 9; §9.*

```
pnut-term-ts -p $P2 -r p2burst.bin --exit-on-end-session
```

- **Expected:** exit code 0. In `logs/debug_*.log`: 100 `result` lines, `END_SESSION`, 1,000
  `after marker` lines (the last is `after marker 1_000`), and `burst complete`. Count `pass` for the
  results and `after marker` for the rest.
- **A failure means:** as in exercise 7.
- **Evidence:** `logs/debug_*.log`

macOS ☐ pass ☐ fail  Windows ☐ pass ☐ fail  Pi ☐ pass ☐ fail

### 11. Small checks in the real app

*Found while the code and documents were checked; no container test runs the real Electron.*

| Do | Expected | macOS | Windows | Pi |
|---|---|---|---|---|
| Start the app, press **F1**, leave Help open, then **Quit** | The app is gone within a few seconds. The log's last lines are whole | ☐ | ☐ | ☐ |
| Press **Ctrl+R** (Cmd+R) twice, then stop with **⏹ Stop** | The app stays open; one recording is saved | ☐ | ☐ | ☐ |
| macOS app menu, **Check for Updates...** | It names the latest release or says you have it, not "Could not check" | ☐ | n/a | n/a |

---

## An RTS adapter

### 12. The saved control line reaches a download

*Plan §8 step 6; §5.* There is no RTS-only adapter, so a load through RTS stays **unverified on hardware** and
open on the punch list. A Prop Plug still shows that the saved setting is used: it resets with DTR, so with
RTS saved a download must fail. One computer is enough.

1. In **Preferences → PropPlug Management**, set the P1's Prop Plug to **RTS**, save, and quit.
2. `pnut-term-ts --headless -p $P1 -r count.binary --end-marker`
3. Set the plug back to **DTR**, save, and quit. Run the command again.

- **Expected:** step 2 fails with `no Propeller 1 answered`, exit code 3. Step 3 loads, exit code 0.
- **A failure means:** step 2 loads: the saved line did not reach the download. This needs an adapter that
  resets with DTR only; if yours connects both lines, skip the exercise.

☐ pass ☐ fail on: ____________

---

## Afterwards

Send back the `logs/` folder and the `run*.txt` files from each computer, with this page filled in. They go in
`test-results/external-results/`.

A failure of anything above is release work: it is fixed before v1.2.0, and the exercise is run again.

## Already checked, in the container

The full test set, a clean build, and the two static checks passed before this visit, on the commit that adds this
page. Every P1 program here was loaded into a simulated boot ROM and compiled from the source beside it. The
`pnut-term-ts` commands on this page were run until the app looked for the device. The PowerShell commands were not
run. Real timing, real adapters and the real Electron window are what the visit adds.
