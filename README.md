# Breaded

A browser workbench for learning electronics. **First light** is a working
experiment with one fixed circuit. Look at a breadboard, switch to the
schematic and see how the same LED responds. Freeform wiring and custom
chips are on the [roadmap](docs/product.md).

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
Compare `c17` (the resistor output), `top-3` (the return rail) and `j1`
(a floating strip). The rings show the contacts linked by strips and
jumpers. Two separate groups can have equal voltage.

The browser saves one experiment automatically on this device and origin.
**Export** lets you copy or download the settings as JSON. Use the folder button to load
a file or paste its contents. The application needs no backend or external
assets. Keep the local server running to reload it. Offline installation
and library storage are tracked in [#8](https://github.com/joce/breaded/issues/8).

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
