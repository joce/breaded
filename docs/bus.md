# Follow a byte across three boards

Open **Wire board → Example boards → 8-bit register and bus** or import
[the board file](../examples/bus-board.breaded.json). The two upper boards
store four bits each. Each register feeds its value to an adder. The two
adders together calculate the next byte, which goes back to the registers'
data inputs. The chip on the lower board controls when that byte appears
on a second set of wires.

## Predict the next edge

Open the logic analyzer. Choose **Bus.B** under Signals, leave the trigger
at **Low.7 · CLK** and select **↑ Rising**. Press **Next trigger** twice.
The cursor is now at 200 ns. Which value reaches B first?

| Cursor | Bus.A | Bus.B | What changed |
| --- | --- | --- | --- |
| 100 ns | 0x00 | ZZZZZZZZ | The registers sample 1 on the first rising edge. |
| 118 ns | 0x01 | ZZZZZZZZ | Both register outputs have settled. |
| 200 ns | 0x01 | ZZZZZZZZ | The registers sample 2 and the transceiver starts enabling. |
| 208 ns | 0x01 | 0x01 | The transceiver finishes enabling while the old data is still present. |
| 218 ns | 0x02 | 0x01 | The register outputs change. |
| 226 ns | 0x02 | 0x02 | The new data reaches B. |
| 408 ns | 0x03 | ZZZZZZZZ | The transceiver releases B. |

**Next edge** follows only the plotted pins. Starting at 200 ns with
**Bus.B** selected, the next two edges land at 208 and 226 ns. Switch
the trigger to **Bus.19 · /OE** and **↓ Falling**. **Previous trigger**
returns to the instant the transceiver started enabling.

**Drive** shows the chip's own contribution. A high-impedance output
(marked **Z**) leaves the line free for another chip. Bus.A reads the
registers even though its own drivers all show Z. If two active drivers
disagree, the analyzer shows **X** and identifies the conflicting pins.
Hex values appear only when every bit has a known binary level.

## Find the carry

Increase the time span to 10,000 ns. Select **AddLow · Carry** and
trigger on **AddLow.9 · C4** rising. At 1,534 ns the low register holds
15 and adding one produces a carry. This goes to **AddHigh.7**. The high
sum changes another 16 ns later. The next clock edge loads the byte 0x10.

Close the analyzer. Select **Hold** on the lower board and close the
switch. Open a new trace. The clock keeps running while both registers
hold their initial zero. With Hold open, R1 pulls G1 low and allows
loading. Each trace starts from the saved circuit's initial state.

## Pin reference

The pin numbers follow the top view of the DIP packages. Signals ending
in 1 (or beginning with 1 on the register) are the least significant bits.
The same devices are available in both editors under **More ICs**.

| Device | Pins | Function |
| --- | --- | --- |
| [74LS173A](https://www.ti.com/lit/ds/symlink/sn74ls173a.pdf) | 16, 8 | 5 V and ground. |
| | 14, 13, 12, 11 | 1D through 4D, sampled on a rising edge at CLK (7) when G1 (9) and G2 (10) are low. Otherwise hold. |
| | 3, 4, 5, 6 | 1Q through 4Q. M (1) or N (2) high releases all four pins. Internal storage still works. |
| | 15 | CLR high clears stored bits without waiting for a clock. |
| [74LS245](https://www.ti.com/lit/ds/symlink/sn74ls245.pdf) | 20, 10 | 5 V and ground. |
| | 2–9, 18–11 | A1 through A8 and B1 through B8. |
| | 1, 19 | DIR high copies A to B, low copies B to A. /OE high disconnects both sides. Disable before reversing direction. |
| [74LS283](https://www.physics.wisc.edu/courses/home/spring2021/623/ds/74LS283.pdf) | 16, 8 | 5 V and ground. |
| | 5, 3, 14, 12 | A1 through A4. |
| | 6, 2, 15, 11 | B1 through B4. |
| | 4, 1, 13, 10 | S1 through S4, the low four bits of A + B + C0. |
| | 7, 9 | Carry in C0 and carry out C4. |

Breaded uses fixed teaching delays of 18 ns for registers, 8 ns for
transceivers and 16 ns for adders. It initializes registers to zero,
treats the first definite clock level as a baseline and samples simultaneous
events together. It omits setup and hold requirements, metastability,
electrical bus capacitance and individual output current ratings.
Use a direct wire between logic pins. The meter uses the shared
[logic voltage model](logic.md).

## Export and replay

**Export trace** downloads JSON for the full time span, including any manual
pulses. The command line can capture a board or schematic with the same
labels, pin groups, resolved values, individual tri-state drives, binary and
hex readings, trigger times and diagnostics.

```powershell
$board = Get-Content -Raw examples/bus-board.breaded.json
$trace = $board | node dist/cli.js --capture 1000 Low.7 rising - | ConvertFrom-Json
$trace.trigger.times
($trace.frames | Where-Object time -eq 226).words.'Bus.B'
```

On a POSIX shell, use
`node dist/cli.js --capture 1000 Low.7 rising - < examples/bus-board.breaded.json`.
Choose a duration in whole nanoseconds, a numbered pin and `rising`,
`falling` or `change`. Only transitions between definite low and high levels
count as rising or falling. Use `change` to include entering or leaving X
or Z. The initial sample never triggers.
