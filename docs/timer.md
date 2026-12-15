# Turn a charging capacitor into a clock

In **Draw circuit**, open **Example circuits** and choose **555 clock &
single step**. You can also import the [breadboard version](../examples/timer-board.breaded.json)
using **Files**. Both projects feed a four-pin inverter from a 555 timer.
When the timer goes high, the inverter goes low 10 ns later.

## Measure one full cycle

Choose **Open logic analyzer**. The upper trace shows the voltage across
C1. Below it, U1.3 is the clock output. Step to the first falling edge.
At about 3.33 V, the timer starts discharging C1 through R2. At about
1.67 V the output rises and C1 starts charging through both resistors.

The first charge starts at 0 V, so it takes longer. To measure an ordinary
cycle, start at the first **rising** edge. Keep stepping to see the fall
and the next rise. The span between those rises is the period. The fraction
of that span spent high is the duty cycle.

| Measurement | 10 kΩ R1, 22 kΩ R2, 1 µF C1 |
| --- | ---: |
| First high | 35.16 ms |
| Regular high | 22.18 ms |
| Low | 15.25 ms |
| Period | 37.43 ms |
| Time high | 59.26% |

Close the analyzer and set R1 to 20,000 Ω. Which interval stays the same?
Only the charge path contains R1, so the high interval grows while the
low interval stays at 15.25 ms. Double C1 to 2 µF to stretch both intervals
by the same factor.

## Why one press can look like five

Choose **Manual** and **Send pulse**. The analyzer substitutes a virtual
pushbutton for the oscillator on pin 3 during this trace. Enable **Switch
bounce**. Brief changes when the contact closes and opens now produce five
rising edges. Select **U2 · Y** to see how the inverter responds.

Enable **Debounce**. The signal must remain unchanged for 3 ms before
the filter accepts it. The same press now produces a single rise and
a single fall. Send another pulse to add another 20 ms slot. Changing
the settings replays the whole sequence. **Oscillator** restores the
automatic clock. Nothing in the saved circuit changes.
With multiple timers, selecting another 555 routes the button and recorded
presses to it. Probing a gate preserves the current clock selection.

## Wiring and model limits

Breaded models the astable circuit in [Texas Instruments' xx555 data
sheet](https://www.ti.com/lit/ds/symlink/ne555.pdf), table 4-1 and
figure 6-5. The eight pins follow the PDIP top view.

| Pin | Wire it to |
| --- | --- |
| 1 GND | Supply negative |
| 2 TRIG | Pin 6 |
| 3 OUT | A digital input |
| 4 RESET | Pin 8 to run, or pin 1 to hold the output low |
| 5 CONT | Leave open or add a bypass capacitor to ground |
| 6 THRES | Timing capacitor to ground and R2 to pin 7 |
| 7 DISCH | R1 to pin 8 and R2 to pin 6 |
| 8 VCC | Steady 5 V supply |

- This is an ideal 5 V model (4.75–5.25 V), with fixed thresholds of
  one and two thirds of the supply. Use a steady reset. A held reset
  grounds DISCH and discharges C1 through R2. Leave extra loads off
  the timing pins. The optional bypass is treated as already charged.
- Regular high time is `ln(2) × (R1 + R2) × C1`, low time is
  `ln(2) × R2 × C1`. Use ohms and farads to get seconds. Breaded uses
  effective resistances including deviations and rounds absolute
  transitions to the nearest nanosecond. The maximum is 100 kHz.
- C1 starts at its configured voltage from a to b. Its timing pin
  must start between ground and VCC. Below the upper threshold it
  starts charging. Otherwise it starts discharging.
- The meter freezes the clock at startup while logic settles. The model
  omits chip supply current, leakage, transistor drops inside the timer,
  propagation delay in the 555 and edge slew. OUT uses Breaded’s
  [logic load approximation](logic.md), including its conservative
  current warnings. Use the analyzer for changing voltages. Other 555
  circuits, including one-shots and voltage control, are outside this model.
- Manual mode sends a 10 ms press starting 1 ms into each 20 ms slot.
  The repeatable bounce example toggles at 0.25, 0.5, 1 and 1.5 ms
  after each contact change. This is an instrument for experimenting
  with a switch and filter. The 555 itself does not debounce its output.

## Replay the experiment

After `npm run build`, run these commands in PowerShell. Swap in
`timer-board.breaded.json` to reproduce the same signals on the board.

```powershell
Get-Content -Raw examples/timer.breaded.json | node dist/cli.js --logic 200000000 -
Get-Content -Raw examples/timer.breaded.json | node dist/cli.js --step U1 1 bounce -
Get-Content -Raw examples/timer.breaded.json | node dist/cli.js --step U1 1 debounce -
```

The trace reports digital pins at each transition in ns. The `timers`
array holds component values in SI units and the reset state. Pins 2, 5,
6 and 7 carry analog voltages and have no logic bit. The `--step` arguments
are the timer ID, 1–50 presses and `clean`, `bounce` or `debounce`.
