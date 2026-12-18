# Breaded

A browser workbench for learning electronics. **First light** is a working
experiment with one fixed circuit. Look at a breadboard, switch to the
schematic and see how the same LED responds. Start your own design with
**Draw circuit** or **Wire board**.

Choose **Practice** on First light to predict what happens when you
double a resistance, open a switch or reverse the LED. Each question
starts with a fresh copy of the circuit. Check the meter in either
view, retry or leave at any time. Practice works offline and leaves
your saved circuits alone.

Follow [Measuring a DC circuit](docs/dc.md) to try the multimeter in either
editor. Import the LED loop and voltage divider, predict their readings,
then swap the leads or open a switch. The command line accepts the same files.

Try [Two LED branches](docs/dc.md#two-led-branches) in either editor.
Predict which LED carries more current and what happens to its neighbor
when you open a switch.

To [watch a capacitor charge](docs/rc.md), open **Draw circuit** and
expand **Example circuits**. Load **Charging capacitor**, open the oscilloscope
and run one sweep. Change the resistance and predict where the curve will
be at 100 ms.

Use the [semiconductor exercises](docs/semiconductors.md) to compare a
rectifier, a transistor switch and an amplifier with their ngspice results.

Try the [AC experiments](docs/ac.md). Sweep an RC filter and an RLC
circuit, move the gain and phase cursor, then compare a sine, triangle
or square wave on the scope. **RLC resonance** is available in both editors.

Open the [NAND indicator](docs/logic.md) to see why a low output lights
an LED. Place a 74LS00 across the breadboard gap and use the logic analyzer
to see the nanoseconds between an input edge and its effect. For one
signal, follow the red multimeter lead with the
[logic probe](docs/logic.md#read-one-signal).

Build a [custom counter and passive filter](docs/models.md) in the IC
library. Drive the counter from a voltage divider, trace its reset and
probe components inside the filter. Both examples work offline.

Try the [555 timer](docs/timer.md) to turn a capacitor into a clock.
Change a resistor to stretch the high part of a pulse, then compare a
bouncing button with a debounced single step.

Load [Count to nine](docs/count.md) from **Example boards** or **Example
circuits**. Send pulses through a counter and decoder, then follow the
individual wires to a seven-segment display.

Try the [24-hour clock](docs/clock.md) in **Wire board**. Step from
23:59:59 to midnight, watch the carry move between boards and find
out what happens when a minute goes missing.

Open [8-bit register and bus](docs/bus.md) to follow a byte through two
adders. Trigger on a clock edge, read the pins in binary or hex, then
compare the bus with the signal each chip is driving.

[Copy a byte into RAM](docs/memory.md) from a programmable EEPROM.
Inspect the data wires, try write protection and keep a binary or hex image.

Run the [8-bit computer](docs/computer.md) across 12 breadboards. Step
through a program, change its data and trace the carry between two adders.

[Spell TRY with segments](docs/letters.md) on three displays. Preview
each pin and find the resistor that turns a P into an R.

## Run locally

Use Node.js 24 or newer and npm. From the repository root, run

```sh
npm ci
npm run dev
```

Open [Breaded](http://127.0.0.1:5173/). Try raising the resistance to 660 Ω.
What happens to the loop current? Select **Show connections** to see which
holes are linked. Click the switch or the LED in either drawing to open
the loop or reverse polarity. Reset restores the example in the current view.

Turn on **Probe voltage** and click a hole, or choose one from the list.
While probing, use **Circuit controls** to flip the LED or toggle the switch.
Compare `c17` (the resistor output), `top-3` (the return rail) and `j1`
(a floating strip). The rings show the contacts linked by strips and
jumpers. Two separate groups can have equal voltage.

The browser saves the experiment automatically on this device and origin.
**Export** lets you copy or download the settings as JSON. Use the folder button to load
a file or paste its contents. The application needs no backend or external
assets. For offline use, open the production build as described below.

## Work offline and back up your projects

Run `npm run build`, then `npm start`. Visit the printed local address
in a normal browser profile. The production build caches the app and its
assets after the first successful visit. Once **Offline ready** appears,
bookmark that address. Return to the same address and port in the same
profile to use Breaded without the server. Localhost and HTTPS support
this feature. The development server keeps live updates enabled and
uses a separate origin.

When a new build appears, the installed version keeps working while the
browser checks and caches the replacement. Reload after the update finishes
to open the new build.

In either editor, open **Files**. Use **Project** to download your draft
or **IC library** to back up chip definitions. Choose **Import…** to
restore a file or paste JSON. Importing replaces the current draft and
clears undo history. Back up first. Each version 1 editor project contains
its `kind` (`board` or `schematic`), `version`, `requires` list of chip IDs
and `data`. Files can be up to 2 MiB. To keep drawings renderable the
editor accepts up to 24,000 combined holes, parts, junctions, wires and bends.
Each numbered IC contact counts separately in a schematic.
First light uses its own small settings file.

Build an [XOR from a truth table and gates](docs/library.md) and compare
the results in **Files → IC library**. Each placed chip keeps its definition
inside the project. Import any explicitly required library before its
projects. Browser storage can be cleared or evicted. If a draft reports a
conflict, export your local edits before reloading. Downloaded files are
independent of the browser cache.

## Draw your own schematic

Choose **Draw circuit** and click a tool, then the grid. Place a 5 V
supply, a switch, a 330 Ω resistor and an LED. Click the positive supply
pin, then the left switch pin. Repeat from the other side of the switch
to the resistor, through the LED (anode first) and back to the negative
supply pin. Select the LED and look for **9.09 mA**.

Click the grid between pins to bend a wire. A crossing stays insulated.
Finish on a wire to branch there. Choose **Junction** and click a crossing
to join both wires explicitly. Select
a wire to highlight the entire connection and drag its square bend handles.
The **Inspect element** menu also lets you reach every part, wire and
junction by keyboard. Drag the background to pan. **Fit** brings the
whole circuit into view. **R** turns a part, **Esc** cancels routing,
and **Ctrl+Z** or **Ctrl+Shift+Z** undoes or redoes an edit.

The schematic saves locally, separately from First light. You can also
pipe a drawing into `node dist/cli.js --schematic -` to inspect nets and
measurements without a browser. The [drawing tests](test/drawing.test.js)
show its JSON structure. Wires reference named pins or junctions, so
moving a symbol keeps it connected.

### Follow the current

Load **Parallel resistors** from **Example circuits**. Turn on **Voltage
colors** and **Current flow**. Both resistors see the same 5 V. Which one
carries more current? Select W1 to see 7.50 mA from the supply. At J1,
5.00 mA goes through R1 (1 kΩ) and 2.50 mA through R2 (2 kΩ). Try
changing R2 to 1 kΩ and predict the new current in W1.

Colors show voltage relative to the supply return. Red is positive,
blue negative and charcoal zero. The strongest color marks the largest
magnitude in this drawing. Dashed wires have no voltage reading. Arrows
show conventional current at the DC operating point. The dots move at
one speed and disappear with reduced motion. Use the scope for changes
over time. Select a wire for exact values, even with both layers off.

Pipe a saved schematic into `node dist/cli.js --wires -`. Each wire lists
its endpoints, volts and signed amps. Positive means `from` to `to`.
W4 in [the example](examples/parallel.breaded.json) reads −0.0025 A
because it was drawn from R2 back to J1. A null current comes with a
reason. An ideal wire loop has no unique split, a floating wire has no
reference, logic chips lack pin currents, or the DC solve failed.

## Wire a breadboard

Choose **Wire board**, add a breadboard and open **Build First light** in
the inspector for step-by-step hole addresses. Select a part or a jumper
and click two free holes. Switches and LEDs need a gap of two grid units
between leads. The first LED pin is the anode. Each strip connects five
holes on one side of the center gap. Hover over a hole to reveal its net
or choose it from **Probe a hole** to keep the reading visible.

Drag a board by its frame. Use **Move** on a part to reposition its first
lead and keep the spacing. **Rotate** turns the part about that lead or
reverses it when the turn cannot fit. **Flip** exchanges the two leads.
Select a jumper to change its color, move its ends or drag its bend
handles. Automatic routes follow the boards. Edited bends stay at their
workbench coordinates until you choose **Auto route**.

Drag the background to pan, even between clicks on different boards.
**Fit** shows the entire workbench. The [board model](docs/board.md)
explains physical connections and headless simulation.

## Turn a board into a schematic

On the breadboard, choose **Schematic copy**. Breaded places the symbols
and routes wires locally, even offline. You can cancel while it works.
Select a symbol in the editable drawing to see the original board and
hole for each pin. Change the resistance and compare the current with
**Back to board**. The physical layout and your hand-drawn schematic
each keep their own draft.

Breaded keeps one generated copy per browser origin. On subsequent visits,
**Open copy** resumes your edits. **Replace copy** discards them and
generates a new drawing from the current board. Changes never flow back
to the board. See [conversion and limits](docs/board.md#schematic-copies).

## Build and verify

- `npm test` compiles TypeScript, bundles the application and runs Node tests.
- `npm run build` writes the static site to `dist/web/` and Node modules to `dist/`.
- `npm start` previews the production site after building, without DevTools.
- [AGENTS.md](AGENTS.md) describes coordination and independent review.
  See [issues](https://github.com/joce/breaded/issues) and
  [milestones](https://github.com/joce/breaded/milestones) for active work.

## Run a circuit without a browser

To start from scratch, [replay a command sequence](docs/commands.md) or
[trace a breadboard layout](docs/board.md). Both paths support structured
JSON input and output. First light builds its circuit from physical hole
addresses through the same commands.

After a build, `npm run --silent simulate` outputs the default project,
its parts, voltage by net, current by part, LED state and warnings as JSON.
Pass the saved project as one argument or use `-` to read it from stdin.

```sh
node dist/cli.js '{"version":1,"volts":5,"ohms":100,"closed":true,"reversed":false,"view":"breadboard"}'
```

In PowerShell, replay a downloaded experiment with
`Get-Content -Raw .\first-light.breaded.json | node dist/cli.js -`.

A version 1 project requires all six fields. Supply voltage runs from
0 to 12 V in 0.5 V steps, resistance from 10 to 1000 Ω in 10 Ω steps.
The view is `breadboard` or `schematic`. Invalid input returns a nonzero
exit status. The example above reports about 0.03 A at `amps.D1` and an
overcurrent warning. Set `closed` to false and current falls to zero.
See [model assumptions and validation](docs/architecture.md).

## Inspect a development session

Vite starts [Effect UI DevTools](https://github.com/Effect-TS/ui/tree/main/packages/ui-devtools#the-mcp-server)
on loopback. The project Codex configuration points to
`http://127.0.0.1:4774/mcp`. Start Vite before connecting an MCP client.
Use `list_sessions`, `list_instances` and `get_state` on the FirstLight
instance. Its `model.project` is directly replayable through the CLI.
The overlay also exposes inspection tools to WebMCP browsers.

Message dispatch is off by default. For a trusted local development session,
set `BREADED_DISPATCH=1` in the Vite process environment before startup.
The HTTP MCP server then accepts messages such as `{"_tag":"ToggleSwitch"}`.
Any local client can use this endpoint and changes are autosaved.
The standalone `npm run devtools` command uses the same port and should
only run when the Vite plugin is stopped.

[MIT license](LICENSE)
