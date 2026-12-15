# Why does a low output light an LED?

In **Draw circuit**, expand **Example circuits** and load **74LS00 NAND
indicator**. In **Wire board**, import the corresponding [breadboard
file](../examples/nand-board.breaded.json) through **Files**. Back up your
draft before importing. The [schematic](../examples/nand.breaded.json)
and board use the same component IDs and signals.

## Predict, then probe

A 74LS00 has four independent NAND gates sharing power. Each gate drives
low when both inputs are high. The first gate reads pins 1 and 2 and
drives pin 3. Select U1 for the pinout. The meter holds V2 high.

1. Leave S1 open. R2 holds pin 2 high by connecting it to 5 V through
   10 kΩ. Pin 1 is also high. Predict the state of pin 3.
2. Put the red probe on U1.3 and black on U1.7. Expect **0.35 V**.
   Current flows from the 5 V supply through R1, then D1, into the low
   output. The chip *sinks* the current. Select the D1 branch. Its current
   is `(5 − 2 − 0.35) / 1000 = 2.65 mA`.
3. Close S1. The switch now holds pin 2 at ground. R2 limits current
   through the switch to **0.50 mA**. The NAND output rises to **3.40 V**.
   Only 1.60 V remains across the resistor and LED together, below the
   LED's 2 V drop. The LED goes dark.
4. Reopen S1 and choose **Open logic analyzer**. Use **Next edge**.
   After startup the output first becomes low at **10 ns**. V2 drops at
   **50 ns** and pin 3 rises at **59 ns**. The next input rise at
   **100 ns** pulls the output low at **110 ns**. Change the time span,
   move the cursor or select another gate to compare signals.

## Read one signal

Open **Multimeter** in either editor. The logic probe follows **Red (+)**
and always uses the circuit return as its reference. Try this with the
NAND indicator and S1 open.

1. Set red to U1.3 or W5 in the schematic, or B1.d14 on the board.
   Set black to V1.b. Expect **0 · Low** and 0.35 V.
2. Move black to V1.a. The meter reads −4.65 V. The logic probe still
   reads low because the voltage relative to V1.b hasn't changed.
3. Close S1. The output is now **1 · High** at 3.40 V relative to V1.b,
   even though the meter reads −1.60 V. Move black back to V1.b.

The probe reads the resolved signal at the contact. Display segment
traces show the driver before the series resistor. Touch the other side
to see how the voltage changes across that resistor. A **Z** on
the connection means it floats. **X** means its level is unknown.
An individual output can release a bus while another device drives it.
Try **8-bit register and bus** and select Bus.2 with the red lead. The
pin reads low and its own drive is Z. The probe follows the current
instruction on the 8-bit computer board. Use the analyzer for edge timing.

Without a digital pin, the probe estimates what a TTL input would read
from the DC voltage. At or below 0.8 V it reads low. At or above 2 V it
reads high. The range in between is uncertain. This estimate says nothing
about the voltage a real part can withstand. A missing lead or failed
calculation shows **Unavailable**.

The same reading is available from a saved project after building.

```powershell
Get-Content -Raw examples/nand.breaded.json | node dist/cli.js --probe W5 -
Get-Content -Raw examples/bus-board.breaded.json | node dist/cli.js --probe Bus.2 -
```

The JSON includes the point, reference, voltage, resolved level and basis.
The drive field applies only to a selected tri-state pin.

## Find a missing jumper

In the example board, remove W3. The strip under U1.1 loses its driver.
The analyzer shows **Z** at that pin and **X** on U1.3. The meter cannot
predict the LED current. Undo the edit. Try removing W1 instead to cut
chip power and read the suggested repair.

To place a new chip, select **74LS00** and click row e or f at pin 1.
The notch and dot identify that end. With the notch to the left, the
lower row counts up from 1 to 7, then the upper row returns from 8 to 14.
A half turn exchanges the two diagonal corners. On the example board,
these are e12 and f18. The board file stores those holes in `a` and `b`.
A schematic copy retains each pin's original location.

| Gate | Input A | Input B | Output Y |
| --- | --- | --- | --- |
| 1 | 1 | 2 | 3 |
| 2 | 4 | 5 | 6 |
| 3 | 10 | 9 | 8 |
| 4 | 13 | 12 | 11 |

Pin 14 needs a steady 4.75–5.25 V, and pin 7 connects to ground.
Use one common negative terminal for all sources. Connect unused inputs
to a defined level. Unused outputs can stay open. Avoid tying two outputs
together or connecting an output directly to either rail.

## Reading the model

The pin map, thresholds, drive levels and typical delays come from Texas
Instruments' [SN74LS00 datasheet, SDLS025D](https://www.ti.com/lit/ds/symlink/sn74ls00.pdf),
sections 5, 6.3, 6.6 and 6.9. The delays use the typical 5 V, 25 °C
case with 2 kΩ and 15 pF test loading. Actual parts vary with loading
and operating conditions.

| Level | Meaning |
| --- | --- |
| 0 | Low, at or below 0.8 V |
| 1 | High, at or above 2 V |
| X | Unknown, including the interval between thresholds and opposed drivers |
| Z | High impedance, no active drive on the net |

An undriven input stays visibly floating. Real bipolar inputs can drift
high. Treating Z as unknown inside a gate makes wiring errors visible.
A low input still forces a NAND high even when the other input is unknown.
An unpowered package releases all four outputs. Its pins can still read
any levels supplied by other drivers.

- Time is integer nanoseconds. Period and high duration are rounded once
  from seconds. Each phase needs at least 1 ns. Sources start high.
  At each instant the engine commits every source change and due output
  together. It resolves nets, then evaluates gates in pin order. Strong
  drivers override weak pulls. Opposing high and low drivers give X.
- A powered output starts at X. Rising edges take 9 ns and falling edges
  take 10 ns. An unknown result takes 10 ns. An input that changes back
  before the delay expires can cancel the pending transition. Pulses
  exactly as long as the delay pass.
- The analog input calculation includes resistive dividers and pull-ups.
  A 32-machine-epsilon allowance absorbs roundoff at the thresholds.
  Connect gate outputs to downstream inputs with wires. The model rejects
  resistors inserted between logic stages. A steady load calculation
  drives known outputs at 3.4 V or 0.35 V and warns above 0.4 mA sourced
  or 8 mA sunk. It omits supply current inside the chip, fan-out, load
  dependence, voltage slew, damage and input leakage.
- The mixed model supports supplies, switches, resistors, chips and one
  fixed-drop indicator. The analyzer follows digital changes. The meter
  and LED use the steady high phase. An uncertain output feeding a load
  suppresses the analog reading. A static edit restarts the logic model.
- The simulator flags odd inversion loops and repeating gate states with
  matching pending delays between input changes. More complex feedback
  can remain X without a specific instability diagnosis. A cross-coupled
  NAND latch can remember a bit within a trace. See the [latch experiment
  in the tests](../test/logic-circuit.test.js).
- Keep circuits within 128 parts and traces within 4,096 source events.
  The engine stops oversized traces at a budget of 10,000 event batches
  or two million combined driver, net and gate-input entries. Shorten the
  time span when the analyzer reports a limit.

## Headless replay

After `npm run build`, these commands print JSON. Each frame records
a time in ns and levels by physical pin. The trace includes changes at
the end time. The last command reports voltage, branch current and power.

```powershell
Get-Content -Raw examples/nand.breaded.json | node dist/cli.js --logic 110 -
Get-Content -Raw examples/nand-board.breaded.json | node dist/cli.js --logic 110 -
Get-Content -Raw examples/nand-board.breaded.json | node dist/cli.js --measure U1.3 U1.7 D1 -
```
