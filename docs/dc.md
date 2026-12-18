# Measuring a DC circuit

How can a switch carry current with **0 V** across it? Try the two
circuits below. Each is an editable schematic with no library dependencies.

Open **Draw circuit**. Save any work you want to keep with **Files** →
**Project** → **Download**. Importing replaces the draft and clears its
undo history. Choose **Files** → **Import…**, pick the example file or
paste its JSON, then choose **Import schematic**.

## Read the multimeter

Find **Multimeter** in the schematic or breadboard inspector.

- **Red (+)** and **Black (−)** measure voltage **across two points**.
  The result in volts (V) is red minus black. Put black on `V1.b` for
  readings relative to the supply's negative terminal, our 0 V reference.
- **Branch** measures current **through one component**. A positive
  reading in milliamps (mA) means current flows from its `.a` pin to
  its `.b` pin. A negative reading means it flows the other way.
- Power in milliwatts (mW) uses the branch's own voltage from `.a` to
  `.b` times its current. Positive power means the part absorbs energy.
  Negative power means it supplies energy. **Swap leads** reverses the
  voltage reading and leaves branch current and power unchanged.

## First light

Import [the LED circuit](../examples/led.breaded.json). Follow the loop
from `V1.a` through the closed switch S1, resistor R1 and LED D1, then
back to `V1.b`. **Predict** how much of the 5 V supply appears across
R1 if the lit LED takes 2 V and the closed switch takes 0 V.

**Measure** with red on `R1.a`, black on `R1.b` and R1 as the branch.
The remaining voltage is `5 − 2 = 3 V`. Ohm's law gives a current of
`3 V / 330 Ω ≈ 0.00909 A`, or **9.09 mA**. Repeat for each part.

| Branch | Red | Black | Voltage | Current | Power |
| --- | --- | --- | ---: | ---: | ---: |
| V1 | V1.a | V1.b | 5 V | −9.09 mA | −45.45 mW |
| S1 | S1.a | S1.b | 0 V | 9.09 mA | 0 mW |
| R1 | R1.a | R1.b | 3 V | 9.09 mA | 27.27 mW |
| D1 | D1.a | D1.b | 2 V | 9.09 mA | 18.18 mW |

The closed switch acts like a wire with zero resistance. Both pins are
at 5 V, so their difference is zero even as current flows. The same
current passes through each part because there is only one path. Inside
V1 it flows from `.b` to `.a`, leaving the supply at its positive pin.
V1 delivers the power R1 and D1 consume together.

**Try opening the path.** Keep the probes on D1. Select S1 and choose
**Open switch**. The LED goes dark and current falls to 0 mA. The model
treats the unlit LED as another open path, so the resistor between the
two gaps has no connection to the reference. Its pins and `D1.a` are
**floating**. The meter cannot determine D1's voltage or power.
Move the leads to `R1.a` and `R1.b` and choose **R1** under **Branch**.
With 0 A through the resistor,
Ohm's law gives **0 V** across it and it dissipates **0 W**. Either pin
alone still has an unknown voltage relative to the negative supply.
Check `V1.a` against `V1.b` to see that the supply still provides 5 V.

Close S1 again. Predict what doubling R1 will do, then select R1, enter
`660` in **Resistance (Ω)** and choose **Apply**. The same 3 V across
twice the resistance gives half the current, about **4.55 mA**. Now try
100 Ω in the simulator. The current rises to 30 mA, above this LED's
20 mA limit. Breaded warns you but does not simulate damage. Restore
330 Ω to bring the current back down.

## Voltage divider

Import [the divider](../examples/divider.breaded.json). R1 and R2 sit
in series across 6 V. **Predict** whether the voltage where they meet
will be above or below 3 V. Which resistor has the larger voltage drop?

**Measure** with red on `R2.a`, black on `R2.b` and R2 as the branch.
The total resistance is `1000 + 2000 = 3000 Ω`, so `6 V / 3000 Ω = 2 mA`.
Both resistors carry that current. R2 has twice the resistance of R1
and drops twice the voltage, `0.002 A × 2000 Ω = 4 V`.

| Branch | Red | Black | Voltage | Current | Power |
| --- | --- | --- | ---: | ---: | ---: |
| V1 | V1.a | V1.b | 6 V | −2 mA | −12 mW |
| R1 | R1.a | R1.b | 2 V | 2 mA | 4 mW |
| R2 | R2.a | R2.b | 4 V | 2 mA | 8 mW |

**Swap leads** on R2. Expect −4 V, still 2 mA and still 8 mW. Now
measure between `R1.b` and `R2.a`. They share a wire, so the difference
is 0 V. At that connection, 2 mA arrives through R1 and 2 mA leaves
through R2. The two resistors use all the power V1 supplies
(`−12 + 4 + 8 = 0 mW`).

**Try equal resistors.** Change R2 to 1000 Ω and measure `R2.a` against
`V1.b`. The midpoint moves to **3 V** and the current rises to **3 mA**.

## Check the same files without a browser

After `npm run build`, run these commands from the project root in PowerShell.
The three measurement arguments are red pin, black pin and branch ID.
The final `-` reads the schematic from standard input.

```powershell
Get-Content -Raw examples/led.breaded.json | node dist/cli.js --measure D1.a D1.b D1 -
Get-Content -Raw examples/divider.breaded.json | node dist/cli.js --measure R2.a R2.b R2 -
```

On a POSIX shell, use input redirection, for example
`node dist/cli.js --measure R2.a R2.b R2 - < examples/divider.breaded.json`.
Use `--schematic -` in place of `--measure R2.a R2.b R2 -` for a circuit report.

Look for `meter.volts`, `meter.amps` and `meter.watts`. The divider gives
4 V, 0.002 A and 0.008 W. An unavailable reading appears as `null`.

## Two LED branches

In **Example boards** or **Example circuits**, load **Two LED branches**.
Both paths start at 5 V and return to the same negative terminal. Each
contains its own switch, resistor and LED. Before probing, predict whether
opening S1 will change D2's current.

Open **Multimeter**. Set red to D1.a, black to D1.b and the branch to D1.
Repeat with D2. With both switches closed you should see the following.

| Branch | LED voltage | Resistor voltage | Current |
| --- | ---: | ---: | ---: |
| S1, R1 (330 Ω), D1 | 2.00 V | 3.00 V | 9.09 mA |
| S2, R2 (660 Ω), D2 | 2.00 V | 3.00 V | 4.55 mA |

Each LED uses 2 V, leaving 3 V across its resistor. Doubling the
resistance halves the current. Select V1 to see the sum, 13.64 mA out
of the supply. The glow shows whether a branch conducts. Use the meter
to compare currents.

Open S1. The total falls to 4.55 mA because D2 still has its own complete
path. Close S1 and change R2 to 330 Ω. Predict the total before measuring
it. In the schematic, turn on **Current flow** to follow both branches.

Identical ideal LEDs in parallel after a *single* shared resistor have
the same voltage. The resistor sets the total current, but this model
cannot say how much flows through each LED. Give each its own resistor
to get a separate reading.

The [board](../examples/two-leds-board.breaded.json) and
[schematic](../examples/two-leds.breaded.json) also work with
`node dist/cli.js --measure D2.a D2.b D2 -` using the pipe commands above.

## Assumptions and accuracy

The tables round to the nearest 0.01 mA and 0.01 mW. The
[automated checks](../test/measure.test.js) compare unrounded readings
against hand calculations. Absolute error must stay below 10⁻⁹ V, A or W,
including for current and power balances.

The [DC model](architecture.md#first-experiment) assumes steady state,
an ideal supply, exact resistances, ideal switches and a fixed LED drop
when conducting. The simulated meter draws no current. Real components
and meters can change the results.
