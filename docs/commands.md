# Building a circuit with commands

A circuit consists of parts, pin connections and the selected part ID.
The electrical document has no drawing coordinates or package geometry.
The [breadboard model](board.md) can determine the connections from physical
placement. The schematic can name those same connections directly.

## Replay a session

Run `npm run build` first. In PowerShell, start with an empty circuit and
replay [First light](../examples/first-light.commands.json).

```powershell
Get-Content -Raw examples/first-light.commands.json | node dist/cli.js --commands -
```

On a POSIX shell, use `node dist/cli.js --commands - < examples/first-light.commands.json`.
For a physical layout, `--trace` accepts [board JSON](board.md) and returns
the net for each hole and pin. Both modes accept a JSON argument in place
of `-`. With neither flag, the CLI still reads version 1 lesson settings.

The replay selects D1, with `measurements.amps.D1` about 0.00909 A,
`measurements.volts.a` at 2 V and an empty `diagnostics` list. Append
these commands to the array to model a larger resistor and inspect it.

```json
[
  { "_tag": "Configure", "part": { "id": "R1", "kind": "resistor", "ohms": 660 } },
  { "_tag": "Select", "id": "R1" }
]
```

The current should fall by half. Every CLI invocation starts from an
empty document. Keep the command list for reproducible experiments.

## Editing from TypeScript

Use [the circuit API](../src/circuit.ts) from an Effect workflow.

```ts
import { Effect } from "effect";
import { edit, emptyCircuit, inspect } from "./circuit.js";

const session = Effect.gen(function* () {
  const circuit = yield* edit(emptyCircuit(), [
    { _tag: "Place", part: { id: "V1", kind: "source", volts: 5 } },
    { _tag: "Wire", pin: "V1.b", net: "0" },
  ]);
  return inspect(circuit);
});
```

The example deliberately leaves V1.a disconnected. The document stays
editable and the report identifies the missing pin. To continue, call
`edit(circuit, moreCommands)` with the returned document.

| Command | Fields and behavior |
| --- | --- |
| Place | `part` has a unique ID, a kind and its value. |
| Wire | Bind `pin` to `net`. All pins with the same net name share a conductor. |
| Disconnect | Release `pin` before wiring it elsewhere. |
| Configure | Replace `part` settings, keeping ID, kind and connections. |
| Select | Set `id` to an existing part ID or `null`. |
| Remove | Delete the part with this `id`, its pin bindings and its selection. |

Each part has terminals `.a` and `.b`. Current is positive from a to b.
Use `volts` for a DC source (a positive relative to b for positive values),
`ohms` for a resistor, `closed` for a switch and `drop` for an LED (anode a).
The negative source terminal defines the voltage reference regardless of
net name. A floating net is omitted from `volts`.

An invalid edit fails with `EditError` and discards the entire batch.
The CLI writes the error to stderr and exits unsuccessfully. Valid edits
may produce an unsolvable circuit. In that case `inspect` returns
`measurements: null` and diagnostic codes and messages. The DC solver
handles up to 128 parts. Resistive DC circuits support one supply and
multiple LEDs. Circuits with junction diodes or transistors can use
additional supplies but accept one indicator LED. See
[the model assumptions](architecture.md) for accuracy limits.
