# Simulation and editing

## First experiment

The browser uses TypeScript, Effect UI and Vite. The LED lesson stores
versioned settings locally. Both views use the same component values and
electrical connections. Changing the drawing leaves the readings alone.
After building, agents can run `npm run simulate` to evaluate the circuit
without a browser. See the [README](../README.md) for invocation details.

The [DC solver](../src/dc.ts) has no UI or storage dependency. Each part
has an ID and two terminal net names, `a` and `b`. The solver returns volts
by net, amps by part and warnings. The source's `b` terminal sets the 0 V
reference. Positive current flows from `a` to `b`, so a source delivering
power can report negative current. The UI converts SI units for display.

The solver uses modified nodal analysis for small, steady-state circuits with
one ideal DC source, resistors, ideal switches and fixed-drop LEDs. With
one LED it first solves with the LED open. If the forward voltage exceeds
the specified drop, it solves again holding that drop constant.
A floating net has no defined
voltage relative to the reference. Its voltage is omitted and a warning is
returned. Conflicting ideal constraints can make a solution impossible.

At the exact LED threshold the current is zero. To absorb floating-point
roundoff, the solver requires the excess voltage to exceed 32 times
JavaScript's machine epsilon times the largest magnitude of the two pin
voltages and the forward drop. For multiple LEDs the scale also includes
the supply magnitude so roundoff in a series string does not light it.
Generated schematics preserve the source
part order so the solver processes constraints in the same order.

With several LEDs the [DC solver](../src/led-network.ts) searches for a
consistent set of conducting branches. A conducting LED holds its forward
drop and passes positive current. An open LED passes no current. To test
series strings it temporarily connects isolated sections, then removes
zero-current connections before reporting voltages. An ideal path that
could divert a lit LED's current without changing a voltage makes the
split ambiguous. Breaded asks for separate resistors in this case.
It also reports an error if the supply forces excess voltage across
a string without any resistance, or if the iteration limit is reached.

The multi-LED calculation applies to steady DC circuits. Junction diode,
transistor and digital models still accept one indicator LED each.
Segment displays have their own load model. Linear time sweeps and AC
analysis exclude LEDs.

For a closed loop with a 5 V supply, a 2 V LED and a 330 Ω resistor, the
resistor sees 3 V. Ohm's law gives `3 V / 330 Ω ≈ 9.09 mA`. Opening the switch
breaks the path and gives 0 A. Changing the resistor to 100 Ω with the switch
closed gives 30 mA. The example LED's 20 mA warning leaves the computed
current intact. The model omits thermal damage, leakage and real LED curves.

## Board to schematic placement

The browser worker and CLI call `autoPlace` with the same board. The
electrical model supplies the pin groups. ELK.js uses pin positions and
signal direction to propose placements. One candidate groups parallel
signals and omits supply edges so a common ground cannot pull unrelated
parts together. Every candidate still routes all physical connections.

The router grows a tree for each net on the editor's 20-unit grid. It
reserves terminal exits and allows crossings only on straight runs.
Breaded rejects a layout if it splits or joins electrical nets or loses
a single-pin strip. It ranks valid layouts by crossings, bends, wire
length and drawing size. All results use ordinary editable symbols,
wires and junctions. See [limits and fallback](board.md#schematic-copies).

## Boundaries for future work

1. **Document.** Give parts, pins and nets stable identifiers. Store symbol
   coordinates and physical package placement separately from behavior.
   Validate edits before committing them. Keep a versioned, human-readable
   JSON representation for offline projects and user IC libraries, with
   migrations as formats evolve. Isolate any future sync from local storage.
2. **Connectivity.** Derive nets from wires and terminals in the schematic,
   or from jumpers, pins, connected hole groups and rail breaks on the board.
   Check placement and occupancy before accepting a board edit. Verify a
   generated schematic by comparing sets of connected terminals across both
   drawings, independent of layout or generated net names.
3. **Simulation.** Compile the circuit into the inputs a solver needs. Keep
   internal matrices, time steps and event queues out of saved files. Add
   transient analog analysis and event-driven digital simulation behind this
   boundary. Define how voltages cross logic thresholds and when drivers
   update outputs. Support unknown and high-impedance states, and report
   conflicting drivers. Keep simulated time independent of display refresh.
4. **Chips.** Separate pin names, package mapping and supply requirements
   from the implementation. Start with truth tables and gate subcircuits.
   [State machines, local TypeScript models and passive networks](models.md)
   extend the same packages. Treat imported libraries as data. Keep
   part numbers, pinouts, timing and logic families explicit.
5. **Operation.** Route UI and agent edits through the same validated
   commands. Expose selection, measurements, diagnostics and simulation
   stepping in structured form. A recorded command sequence should reproduce
   a lesson headlessly. Exercise the browser independently to check the
   actual controls, rendering and persistence.

## What accuracy means

Aim for educational accuracy. Publish each model's assumptions, units,
operating range and known omissions. Add configurable tolerances, switch
bounce, leakage, delay and resettable failures as the models support them.

Check simple circuits against independent calculations, including sign,
conservation of current and limiting cases. Use datasheets for real parts.
Compare more complex circuits against a reference simulator such as
[ngspice](https://ngspice.sourceforge.io/docs.html) with equivalent models,
initial conditions and explicit tolerances. Record discrepancies and keep
regression cases. The [DC tests](../test/dc.test.js) start with analytical
examples, including a resistor bridge.

Engineering-grade analysis remains a possible later target. The separation
above lets a higher-fidelity solver reuse the editors. That upgrade would
also require characterized models, convergence and error checks, and
validation against measurements across the claimed operating ranges.
