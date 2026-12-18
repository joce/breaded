# Watching a capacitor charge and discharge

A capacitor stores charge. A resistor limits how quickly charge can move.
What happens to the voltage across the capacitor when the supply suddenly
changes from 5 V to 0 V?

## Run the experiment

1. In **Draw circuit**, expand **Example circuits**. Load **Charging
   capacitor**. If you already have a drawing, this replaces it. **Undo**
   restores it until you reload the page. **Files** can save a backup.
   You can also import [the example](../examples/rc.breaded.json) directly.
2. Choose **Open oscilloscope**. The orange trace shows the supply V1.
   The green trace shows the voltage across C1, measured from a to b.
   Each horizontal division spans 100 milliseconds. Read volts vertically.
3. Choose **Run**. Watch the green trace rise, then fall. Use **Pause**
   and **Step** to advance by one sample. **Playback** changes viewing
   speed. At 1×, the scope displays one sweep in five seconds of wall time.
4. Leave cursor A at 100 ms and B at 500 ms. The starting voltage is
   0 V. Expect about 3.15 V at A and 4.97 V at B. Move the sliders or
   use their arrow keys. ΔV and Δt give B minus A. A dash means that
   sample hasn't arrived yet.
5. Change **Trace** to R1. After 500 ms its voltage goes negative. The
   capacitor now drives current back through the resistor toward the 0 V
   supply. Switch back to C1. Its voltage changes continuously at the edge.
6. Choose **Reset**, run briefly, then pause. Choose **Open S1** and
   step again. With nowhere for current to flow, the ideal capacitor holds
   its charge. **Close S1** lets current flow again. Scope switch changes
   last for this sweep only. Reset or close the scope to discard them.

## Make a prediction

Multiply resistance in ohms by capacitance in farads to get the **time
constant** τ in seconds. In this circuit, 1000 Ω × 0.0001 F gives 0.1 s.
After one time constant the voltage has covered about 63% of the distance
from its starting value to its target. After five it has covered over 99%.

For a constant supply level Vs and starting voltage V₀, the continuous
solution is V(t) = Vs + (V₀ − Vs) exp(−t / τ). The supply stays high for
500 ms, then low for 500 ms. Start the second calculation with the voltage
reached at the end of the first.

| Time | Supply | Analytical C1 | Scope C1 at 1 ms per step |
| --- | ---: | ---: | ---: |
| 0 ms | 5 V | 0 V | 0 V |
| 100 ms | 5 V | 3.1606 V | 3.1514 V |
| 500 ms | 0 V | 4.9663 V | 4.9655 V |
| 1000 ms | 5 V | 0.0335 V | 0.0343 V |

Double R1 to 2000 Ω. Now τ is 200 ms. Look at the 100 ms cursor again.
Expect just under 2 V. Try setting the initial voltage on C1 to 5 V, or
change V1 to a 200 ms period with 25% time high. How many peaks fit in a
second?

## Wire your own

In **Wire board**, add a board. Place V1 at a3 and a11, S1 at c3 and c5,
R1 at e5 and e9, and C1 at c9 and c11. Each group of five holes a–e in a
column shares a connection. Set R1 to 1000 Ω. Select V1, choose **Use
pulse train** and use 5 V high, 0 V low, 1000 ms period and 50% time high.
The scope should match the schematic.

The multimeter shows the steady DC solution with V1 held high. At steady
state a capacitor carries no current. The scope starts from the specified
initial voltage at each capacitor and follows the changing supply instead.

## Export and replay

**Export samples** downloads JSON through the current sample. After
`npm run build`, run the same example from PowerShell with a 1 ms step and
1000 intervals.

```powershell
Get-Content -Raw examples/rc.breaded.json | node dist/cli.js --scope 0.001 1000 -
```

The CLI accepts a schematic or board. It returns `dt` in seconds and
`samples`, including tick zero. Each sample has an integer `tick`, a
`time` in seconds and `volts` keyed by part ID. Each value is V(a) − V(b).
The browser also records manual `switches` as changes after a numbered
tick. To replay a change programmatically, use
`simulate(circuit, dt, steps)` from `dist/transient.js` up to that tick.
Change the switch's `closed` value and call
`simulate(updatedCircuit, dt, steps, previousSample)`. The continuation
returns only new samples. Keep the other components, wiring and time step
unchanged.

## Accuracy and limits

The simulator solves the resistor network with ideal switches and one
ideal voltage source. Each capacitor uses backward Euler. Its current
equals C times its change in voltage divided by the step. This approximation
introduces a small time error. A smaller step reduces it. The scope takes
100 steps per division. Changing **Time / div** starts a new sweep. Both
halves of a pulse must span a whole number of steps. At an edge the supply
changes immediately and capacitor voltage stays continuous.

The scale marked **Auto** can use a custom interval so both pulse edges
land on sample points. For example, try a 16.666667 ms period and 50%
duty. If a manual scale misses an edge, return to **Auto**. When no
available scale fits every signal, edit the period or duty cycle.

[Analytical tests](../test/transient.test.js) check every sample through
five time constants using 2 kΩ and 150 µF. They cover charging from 0 to 6 V
and discharging from 4 to 0 V. Peak absolute error is expressed as a
percentage of the full voltage change.

| Step | Observed peak | Accepted maximum |
| --- | ---: | ---: |
| 12 ms (τ/25) | 0.724% | 0.8% |
| 6 ms (τ/50) | 0.365% | 0.4% |
| 3 ms (τ/100) | 0.183% | 0.2% |

The example has a 0.01 V absolute tolerance over its first full cycle.
[Playback tests](../test/playback.test.js) require identical samples at
30, 60 and 144 frames per second and after speed changes.

The RC scope accepts up to 32 parts including at least one capacitor.
It supports resistors from 1 Ω to 1 GΩ, capacitors from 1 pF to 1 F,
initial and supply levels from −1000 to 1000 V, and steps from 1 ns to
1 s. A call can advance at most 10,000 steps. Pulse periods can span at
most one billion steps. Give each capacitor a resistive path, avoid
loops of ideal voltage constraints and connect every island to the
reference circuit. This model omits leakage, parasitic resistance and
component damage. LED transients are outside its scope.
