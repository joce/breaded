# Three experiments with semiconductors

Open **Draw circuit** and expand **Example circuits** in the inspector.
Pick an example, then load it. This replaces your drawing. Use **Undo**
before reloading or save a backup in **Files** first.

Each experiment has two useful views of the voltages. The multimeter
holds the input high for a steady reading. **Open oscilloscope** and
choose **Run** to see both input levels. Each pulse lasts 5 ms high
and 5 ms low. The orange line shows the input. The green line follows
the component selected in **Trace**, measured from a to b. Cursor A
starts during the high half. Cursor B starts just as the input goes low.

## 1. Which half of a signal gets through?

Load **Diode rectifier**. V1 alternates between +5 V and −5 V. Before
running, predict the voltage across the 1 kΩ load R1. A positive voltage
from the anode (D1.a) to the cathode (D1.b) allows current to flow easily
in one direction. On the breadboard the dark band marks the cathode.

Read **R1** on the scope. Expect **4.14 to 4.15 V** during the positive
half and **within 1 mV of zero** during the negative half. The tiny
negative number is reverse leakage. Select D1. Its forward voltage
accounts for the missing 0.86 V. Reverse the diode by swapping its wires
or using **Flip** on the board. Which half reaches R1 now?

Select D1 and expand **Model parameters**. Changing the ideality factor
changes how quickly the current grows with forward voltage. Compare at
the same input voltage. The diode has a curved current–voltage relation.
The simpler red LED model holds its voltage at a fixed drop while on.

## 2. What makes a transistor act like a switch?

Load **Transistor switch**. V1 supplies 5 V to the load. V2 drives the
base of Q1 through R2. A small base current controls a larger current
from the collector to the emitter.

| Q1 terminal | Probe name | Connection in this example |
| --- | --- | --- |
| Collector | `Q1.a` | R1, the load |
| Base | `Q1.base` | R2, the input resistor |
| Emitter | `Q1.b` | The common 0 V reference |

Choose Q1 as the multimeter branch. At a 5 V input expect about **0.43 mA**
into the base and **4.93 mA** into the collector. The collector has been
pulled down to **0.070–0.071 V**. Multiplying the base current by 100
would predict 43 mA. The 1 kΩ load and 5 V supply can provide at most
5 mA here. This is the transistor's saturated region.

Run the scope. When V2 falls to zero, base drive disappears and the
collector rises to **4.99–5.00 V**. The output is inverted. At this scale
the transistor behaves like the switching element in a logic inverter.

## 3. Can the same device amplify a small change?

Load **Transistor amplifier**. The larger input resistor limits base
current and the collector has room to move in either direction. V2 falls
from 2.7 V to 2.5 V. The collector rises from **0.94–0.95 V** to
**1.34–1.35 V**. Divide the output change by the input change to get
the gain, about **−1.97 V/V**. The sign tells you which way the output
moves. The magnitude tells you that it moves almost twice as far.

Try this on one breadboard. Add two supplies and two resistors, then
place the transistor by clicking its collector and emitter locations.
Breaded reserves the middle hole for the base. Each row in the table
gives the holes in click order. The two jumpers cross the center gap.

| Part | First hole | Last hole | Settings |
| --- | --- | --- | --- |
| V1 | j3 | j11 | 5 V DC |
| V2 | a3 | a11 | Use pulse train, 2.7 V high, 2.5 V low, 10 ms period, 50% high |
| R1 | g3 | g9 | 2000 Ω |
| R2 | c3 | c10 | 100000 Ω |
| Q1 | e9 | e11 | Default NPN, base in e10 |
| W1 | f9 | d9 | Connect the load to the collector |
| W2 | f11 | d11 | Give both supplies a common reference |

Put the red probe on c10 and black on a11. Expect about **0.67 V** at
the base. Choose **Schematic copy** to check that all three Q1 pins
still trace to the same components.

## Tolerance, overload and repair

- Select R1 in the amplifier. Expand **Deviation**, enter a deviation of
  5% and apply it. The nominal value stays at 2000 Ω and the simulation
  uses 2100 Ω. Predict how this affects collector voltage. Try −5% next.
  A gold band marks a ±5% tolerance. Try +10% to simulate a part outside
  its marked range. Deviation is a reproducible choice from −50% to +50%. Zero restores
  nominal operation. The JSON field `deviation` is a fraction.
- In Q1's **Model parameters**, set the collector limit to 1 mA and
  apply the model. The nominal example exceeds this limit. Warnings
  leave the part working. The scope reports the first overloaded sample,
  and exported samples list affected part IDs in `overloads`.
- Choose **Simulate damage** to model an open circuit deliberately.
  The collector rises to 5 V. **Repair** reconnects the device. Both
  actions can be undone and the state is saved with the part.

## What the model assumes

Breaded uses the Shockley equation for diodes and the transport form of
Ebers–Moll for NPN transistors at 27 °C. The defaults use a diode
saturation current of 1 pA, ideality 1.5 and a 20 mA warning limit.
Q1 has a 10 fA transport saturation current, forward gain 100, reverse
gain 1 and a 100 mA collector warning limit. These are teaching models.
They omit breakdown, heating, internal series resistance, junction charge,
transistor output conductance and switching delay. Use series resistance.
Large calculated currents can be physically unrealistic.

The solver iterates on node currents and voltages using a damped Newton
method. It requires a common reference and rejects isolated nets. It
reports convergence failures after 80 iterations or when a junction
exponent exceeds 80. If there is no reading, check the named part, the
path back to the supply and the series resistance. Capacitors use the
[RC step convention](rc.md). One fixed-drop LED may be included in
a nonlinear circuit. Its conducting and open configurations must be
solvable. The drawing treats current below 1 nA as dark.

For headless inspection, use the same schematic or a board file.

```powershell
Get-Content -Raw examples/switch.breaded.json | node dist/cli.js --measure Q1.base Q1.b Q1 -
Get-Content -Raw examples/amplifier.breaded.json | node dist/cli.js --scope 0.00001 1000 -
```

In the report, `amps.Q1` measures collector current and
`amps["Q1.base"]` measures base current. Power includes both the
collector and base contributions relative to the emitter. See the
[independent checks](semiconductor-reference.md) for equations,
ngspice netlists, expected values and accepted errors.
