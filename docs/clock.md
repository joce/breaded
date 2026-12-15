# Follow a carry through midnight

Open **Wire board → Example boards → 24-hour clock**. The example replaces
the workbench. Export a backup first if you want to keep the current draft.
You can also import [the same six boards](../examples/clock-board.breaded.json)
from Files.

The three columns show hours, minutes and seconds from left to right. The
clock starts paused at **23:59:55**. Predict which digits change over the
next five pulses, then press **+1 s** five times. The enlarged face reads
the actual displays from left to right. **Counters** shows the values in
the three chips. A broken segment can make those two readings disagree.

## Run, pause and set

- Type a 24-hour time such as `08:59:59` and choose **Set time**. One step
  should bring the clock to 09:00:00. Setting loads all three counts and
  clears their carry outputs.
- Choose **Run** at 1×, 60× or 3600×. At 60× a second of elapsed time
  advances the clock one minute. Pausing and changing speed preserve the
  fraction of a second already elapsed. A slow refresh can skip visible
  numbers. It still counts the edges between refreshes.
- **Pause** before making measurements. Opening Files or the analyzer,
  editing the board or making a schematic copy stops playback at the last
  displayed snapshot. Undo treats each continuous run as one change.
- Reload or import a backup. The clock opens paused at the saved whole
  second. The count and carry of each chip travel with the board and
  its schematic copy. Playback speed and fractional seconds are temporary.

## Where does the next minute come from?

Each lower board contains one paired counter and two [BCD decoders](count.md).
Each upper board carries two common-cathode displays with a 330 Ω resistor
for every connected bar. V1 supplies 5 V. V2 is an ideal 0–5 V square wave
that rises once per second. Both sources share ground.

Follow the yellow jumper from V2 to pin 1 on **Seconds**. Each rising edge
adds one. After 59, the counter returns to 00 and raises pin 4, called
**CARRY**. That rising edge reaches **Minutes** on its pin 1. Minutes works
the same way. **Hours** returns to 00 after 23. Each carry stays high until
the next rising edge at that counter's input. The hour carry can therefore
stay high for an entire hour.

The two counters are Breaded teaching packages inspired by
[Ben Eater’s digital clock](https://eater.net/clock). This design uses
a simulated pulse source and directly loadable registers. The packages
have the same 14-pin layout.

| Pin | Signal | Function |
| --- | --- | --- |
| 1 | CLK | Advance on a low-to-high transition. |
| 2 | RESET | High immediately clears both digits and carry. Ground for counting. |
| 3 | EN | High allows counting. Low holds the digits. |
| 4 | CARRY | Rises on 59 → 00 for COUNT60 or 23 → 00 for COUNT24. |
| 5, 6, 8, 9 | Q0–Q3 | Units bits worth 1, 2, 4 and 8. |
| 10–13 | T0–T3 | Tens bits in the same order. |
| 7, 14 | GND, VCC | Ground and steady 5 V. |

## Trace a missed carry

1. Pause and set `12:34:59`. In **Inspect item**, choose **SecondCarry**,
   the wire from S2.a15 to M2.a12. Delete it.
2. Step one second. The seconds return to 00. Why is the result 12:34:00?
   Find the floating clock input in the diagnostics. The seconds stage
   produced the carry, but the minutes stage received no edge.
3. Undo twice to restore the step and the wire. Step again. Expect 12:35:00.
4. Set `23:59:59`, open the logic analyzer and inspect **Seconds · Clock
   and carry** and **Minutes · Clock and carry**. Follow the first rollover.
   After the source rises, seconds carry rises 10 ns later, minutes carry
   after 20 ns and hours carry after 30 ns. The last decoder settles at 40 ns.
   The analyzer runs a separate trace from the snapshot. Close it and the
   saved clock still reads 23:59:59.

## Replay from the command line

After `npm run build`, run these commands in PowerShell.

```powershell
$clock = Get-Content -Raw examples/clock-board.breaded.json
$midnight = $clock | node dist/cli.js --clock 5 - | ConvertFrom-Json
$midnight.time
$midnight.carries
$midnight.board | ConvertTo-Json -Depth 30 | node dist/cli.js --clock 60 -
$clock | node dist/cli.js --clock 1 08:59:59 -
$clock | node dist/cli.js --logic 5000000040 -
```

`--clock` accepts 0 to 1,000,000,000 whole seconds and an optional
`HH:MM:SS` to load first. It returns the register time, counts, carry
levels, wiring warnings, measured display segments, diagnostics and a
reloadable board. On a POSIX shell, use
`node dist/cli.js --clock 5 - < examples/clock-board.breaded.json`.

Acceleration follows the three connected counter stages, counting complete
turns to obtain the next stage's input edges. It requires one steady supply,
one 1 Hz source, direct carry links and static enable and reset levels.
An open clock wire freezes the affected stage and produces a warning.
The accelerated controls model the counters and their display loads.
Additional sequential circuits do not retain their internal state between
snapshots. Use `--logic` for arbitrary timing, propagation between pins and
the intermediate values that briefly appear during a rollover.
