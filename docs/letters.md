# Light a letter one bar at a time

Open **Wire board → Example boards → Spell TRY with segments** or load
[the project](../examples/letters-board.breaded.json). Each display has a
different number of bars. The live strip magnifies what is actually lit.
Select **R** and choose pin 17 in **Find a segment**. The small preview
isolates the lower-right diagonal while the circuit continues to show R.

Select the resistor **Rn**. It feeds that diagonal. Predict the letter
you would see without it, then delete the resistor. The R becomes P.
The meter drops by about 9.09 mA because the simulated LED drops 2 V
and its 330 Ω resistor takes the remaining 3 V. Undo restores the letter.
Make a schematic copy to follow the same connections in the other view.

## Pin map

Breaded uses its own teaching carriers. The two polarity options use
the same contact numbers. Choose **More ICs** in either editor. With
**CC** (common cathode), ground either COM contact and drive the desired
bars high. With **CA** (common anode), connect either COM to 5 V and
drive the desired bars low. Each bar and decimal point needs a separate
series resistor. Try 330 Ω at 5 V. Leave unused bars and NC open.

| Pin | SEG9 | SEG14 | SEG16 |
| ---: | --- | --- | --- |
| 1 | e lower left | e lower left | e lower left |
| 2 | d bottom | d bottom | d bottom left |
| 3 | COM | COM | COM |
| 4 | c lower right | c lower right | c lower right |
| 5 | DP | DP | DP |
| 6 | b upper right | b upper right | b upper right |
| 7 | a top | a top | a top left |
| 8 | COM | COM | COM |
| 9 | f upper left | f upper left | f upper left |
| 10 | g middle | g middle left | g middle left |
| 11 | h upper center | h upper center | h upper center |
| 12 | i lower center | i lower center | i lower center |
| 13 | — | j middle right | j middle right |
| 14 | — | k upper left diagonal | k upper left diagonal |
| 15 | — | l upper right diagonal | l upper right diagonal |
| 16 | — | m lower left diagonal | m lower left diagonal |
| 17 | — | n lower right diagonal | n lower right diagonal |
| 18 | — | NC | o top right |
| 19 | — | — | q bottom right |
| 20 | — | — | NC |

The two COM pins are joined inside the package. Numbering starts at the
dot and runs counterclockwise. Nine-segment layouts vary. This one uses
the [two vertical center strokes](https://github.com/gavinlyonsrepo/FourteenSegDisplay).
Both halves of a split bar must be powered to draw a full stroke.

## Trace the pattern

After building, run this in PowerShell.

```powershell
Get-Content -Raw examples/letters-board.breaded.json | node dist/cli.js --logic 20 -
```

Inspect `frames` → `displays`. Each entry reports its size and sorted
list of lit bars. T uses `ahi`, R uses `abefgjn` and Y uses `ikl`.
A lowercase `p` represents the decimal point. Only complete decimal
patterns have a numeric `digit`. Any combination of bars can be drawn.
To inspect a changing signal, open the logic analyzer and choose one
of the segment groups. Its pin readings reflect the drive signals on
the far side of the resistors.
