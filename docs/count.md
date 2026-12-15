# How does a pulse become a digit?

In **Wire board**, expand **Example boards** and choose **Count to nine**.
In **Draw circuit**, the same project is in **Example circuits**. Both
versions are editable. Undo restores the previous draft. You can also
open the [board file](../examples/count-board.breaded.json) or
[schematic](../examples/count.breaded.json) through **Files**.

## Trace a count

1. Open the logic analyzer. At exactly 0 ns the outputs are still unknown.
   Choose **Next digit**. The counter and decoder have each taken 10 ns
   to settle, and the display now shows **0**.
2. Choose **Manual** and **Send pulse**. When the clock rises, the counter
   adds one. Look at **U2 · Clock and BCD**. The output pins 6 through 9
   now read `0001`. The decoder turns on bars **b** and **c**. That is **1**.
3. Send eight more pulses. The bits now read `1001`, or nine. Another pulse
   returns the digit to zero. **U2 · Reset and carry** shows pin 4 high.
   A second counter could count these rollovers.
4. Clear the pulses, enable **Switch bounce** and send one pulse. The button
   makes five rising edges, including two during release. The cursor stops
   after release so you can see **5**. Enable **Debounce** to replay the
   same contact changes. Only **1** gets through.
5. Close the analyzer, select S1 and close the switch. It connects RESET
   to 5 V. The counter stays at zero through every pulse. Reopen S1 to
   let R10 pull RESET back down. Each new trace starts from power-up.

The meter and package drawings show the settled startup state. The
analyzer shows the digit at the cursor. Its **Next digit** control follows
visible changes, including a partial pattern. **Next edge** follows the
selected signal group. An oscillator edge and the resulting digit are
20 ns apart.

## Find the broken bar

Remove R9 from a copy and send eight clean pulses. The counter reads
`1000`, but the display looks like zero. Where should the middle bar
get its current? Follow U4.10 back toward U3.9. Undo the deletion to
complete that path. The simulator lights each wired LED independently.
A pattern that has no decimal interpretation is labeled **Partial**.

## Build your own

Use **More ICs** in either toolbar. BCD stands for binary-coded decimal.
One group of four bits encodes a single decimal digit. The counter and
decoders below are teaching components with Breaded pin assignments.

| Package | Pins | Purpose |
| --- | --- | --- |
| BCD10 | 1 CLK, 2 RESET, 3 EN | Count a low-to-high transition when enabled. High RESET clears immediately, including between ticks. |
| BCD10 | 9 Q0, 8 Q1, 7 Q2, 6 Q3 | Bits worth 1, 2, 4 and 8. |
| BCD10 | 4 CARRY, 5 GND, 10 VCC | Carry rises on rollover and clears at the next rising clock edge or reset. |
| BCD-CC or BCD-CA | 1–4 D0–D3 | Connect Q0–Q3 in order. Inputs 10–15 blank the digit. |
| BCD-CC or BCD-CA | 5–7 NC, 8 GND, 16 VCC | Leave NC open. Connect GND and steady 5 V. |
| BCD-CC or BCD-CA | 15 through 9 | Outputs a through g. Use a separate resistor on each wire. |

| Segment | a | b | c | d | e | f | g | Decimal point |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| U4 pin | 7 | 6 | 4 | 2 | 1 | 9 | 10 | 5 |
| U3 pin | 15 | 14 | 13 | 12 | 11 | 10 | 9 | Separate input |
| Position | Top | Upper right | Lower right | Bottom | Lower left | Upper left | Middle | Lower right dot |

**SEG7-CC** follows the [Kingbright SC56-11EWA](https://www.kingbrightusa.com/images/catalog/spec/sc56-11ewa.pdf)
numbering. Connect common pin 3 or 8 to ground. A high output lights a bar.
**SEG7-CA** follows the [Kingbright SA56-11EWA](https://www.kingbrightusa.com/images/catalog/spec/sa56-11ewa.pdf)
numbering. Connect the common to 5 V and drive low to light a bar.
Both common pins are joined internally. Breaded uses a compact carrier
across rows e and f. The real parts have wider row spacing. The schematic
groups the bars in decoder order and keeps the printed pin numbers.

### Electrical assumptions

- A lit bar has a fixed 2 V drop. At 5 V with 330 Ω it draws
  `(5 − 2) / 330 ≈ 9.09 mA`. Choose enough resistance to stay at or below
  the model's 10 mA limit per bar. Each active segment and the optional
  point need separate resistors. An open input stays dark.
- Use a single series resistor from a decoder output, logic driver or supply
  to each segment. The decoder switches its output directly to a rail.
  At startup six bars draw about 54.55 mA and the timer draws another
  0.16 mA through its resistors. The model omits chip quiescent currents,
  LED brightness variation and total package thermal limits.
- Use one 4.75–5.25 V logic supply. Counter outputs use the
  [logic load model](logic.md). The decoder and counter each have 10 ns
  inertial delay. The power-up clock level establishes a baseline. Wire
  every control to a defined level. Unknown controls may require a reset.
- Display signal traces and the pinout show the logic signal **before**
  each resistor. The meter can probe actual voltages on either side.

### Headless replay

After `npm run build`, use PowerShell to replay ten filtered presses.

```powershell
$trace = Get-Content -Raw examples/count-board.breaded.json |
  node dist/cli.js --step U1 10 debounce - | ConvertFrom-Json
$trace.frames | ForEach-Object { $_.displays.U4.digit } | Get-Unique
```

Expect 0 through 9 and then 0 again after the initial blank. Each frame
also includes `pins` and `displays.U4.lit`, a string in `abcdefgp` order.
The final `p` means the decimal point is on. Try the same command with
`count.breaded.json` to check the schematic.
