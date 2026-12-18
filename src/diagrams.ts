import type { Html } from "effect/ui/html";
import type { Experiment } from "./lesson.js";
import { Message } from "./messages.js";
import { holeNets } from "./first-light.js";

type H = Html.H<Message>;
const series = (count: number) => Array.from({ length: count }, (_, i) => i);

function draw(h: H, interactive = true) {
  return {
    box: (x: number, y: number, w: number, height: number, fill: string, radius = 0) =>
      h.rect.attrs({ x: String(x), y: String(y), width: String(w), height: String(height), fill, rx: String(radius) }),
    dot: (x: number, y: number, r: number, fill: string) =>
      h.circle.attrs({ cx: String(x), cy: String(y), r: String(r), fill }),
    label: (x: number, y: number, text: string, size = 16, fill = "#253b39") =>
      h.svgText.attrs({ x: String(x), y: String(y), "font-size": String(size), fill, "text-anchor": "middle" }).children(text),
    line: (d: string, stroke: string, width = 3) =>
      h.path.attrs({ d, fill: "none", stroke, "stroke-width": String(width), "stroke-linecap": "round", "stroke-linejoin": "round" }),
    action: (name: string, message: Message) => !interactive ? h.g : h.g.class("action")
      .attrs({ role: "button", tabindex: "0", "aria-label": name })
      .on("click", message)
      // Effect UI cancels only events that emit a message. Tab and Shift+Tab pass through.
      .on("keydown", ({ key }) => key === "Enter" || key === " " ? message : undefined, { preventDefault: true }),
  };
}

const colors = ["#272221", "#894329", "#d02221", "#f17b15", "#ffdb20",
  "#1c874d", "#2365ba", "#813ba4", "#7c8380", "#f5f2ef"];

// Two significant digits and a power of ten, followed by a gold tolerance band.
export function bands(ohms: number) {
  const exponent = Math.floor(Math.log10(ohms)) - 1;
  const digits = ohms / 10 ** exponent;
  return [Math.floor(digits / 10), digits % 10, exponent];
}

function resistor(h: H, ohms: number) {
  const { line, box, dot } = draw(h);
  const stripes = bands(ohms).map(digit => colors[digit]!);
  return h.g.children(
    dot(280, 356, 5, "#282f32"), dot(440, 356, 5, "#282f32"),
    line("M280 356H440", "#6d7175", 6), line("M280 355H440", "#d5d7da", 3),
    h.g.class("part").children(
      h.path.attrs({ d: "M308 356Q308 340 321 340H328L338 343H382L392 340H399Q412 340 412 356T399 372H392L382 369H338L328 372H321Q308 372 308 356", fill: "url(#ceramic)", stroke: "#986e42" }),
      ...[...stripes, "#bf9434"].map((c, i) =>
        box([321, 340, 357, 392][i]!, i === 0 || i === 3 ? 340 : 343, 8, i === 0 || i === 3 ? 32 : 26, c, 1)),
      box(313, 347, 94, 4, "#ffffff59", 2),
    ),
  );
}

const rows = [188, 208, 228, 248, 268, 316, 336, 356, 376, 396];

function socketField(h: H) {
  const { box, label, line } = draw(h);
  // The five contacts in a column are linked on each side of the trench.
  // Each supply rail is continuous, even between groups of five holes.
  const socket = (x: number, y: number) => h.use.attrs({ href: "#hole", x: String(x), y: String(y) });
  return h.g.children(
    box(70, 99, 680, 386, "#c3c5bf", 13).class("shadow"),
    box(70, 94, 680, 386, "#fdfbf5", 12).attrs({ stroke: "#c7c8c0", "stroke-width": "1.5" }),
    ...[164, 418].map(y => line("M71 " + y + "H749", "#deded5", 2)),
    box(84, 281, 652, 22, "#d9d9d0", 4),
    box(85, 284, 650, 19, "#eae9e1", 3),
    ...[126, 438].flatMap(y => [
      line("M104 " + (y - 13) + "H706", "#ec5c55", 2),
      line("M104 " + (y + 33) + "H706", "#4b8acb", 2),
      ...[91, 728].flatMap(x => [label(x, y + 5, "+", 19, "#e84c45"), label(x, y + 26, "−", 19, "#3976b3")]),
      ...series(30).filter(i => i % 6 !== 5).flatMap(i => [socket(120 + 20 * i, y), socket(120 + 20 * i, y + 20)]),
    ]),
    ...rows.flatMap((y, i) => [
      ...[94, 726].map(x => label(x, y + 4, "jihgfedcba"[i]!, 13, "#797f7c")),
      ...series(30).map(n => socket(120 + 20 * n, y)),
    ]),
    ...[1, 5, 10, 15, 20, 25, 30].flatMap(n =>
      [179, 412].map(y => label(100 + 20 * n, y, String(n), 12, "#747973"))),
  );
}

// Map the board model's hole addresses to this drawing's grid once.
const contacts = Object.keys(holeNets(false)).map(hole => {
  const [, row, column] = /^B1\.([a-z+-]+)(\d+)$/.exec(hole)!;
  const rails: Record<string, number> = { "top+": 126, "top-": 146, "bottom+": 438, "bottom-": 458 };
  return { hole, x: 100 + 20 * Number(column), y: rails[row!] ?? rows["jihgfedcba".indexOf(row!)]! };
});

export function breadboard(h: H, reading: Experiment, guide: boolean, selected: string | null, interactive = true) {
  const { project: p, lit, amps } = reading;
  // While measuring, only the separate circuit controls may edit the circuit.
  const { line, dot, label, box, action } = draw(h, interactive && !selected);
  const red = "#db443b";
  const dark = "#303a45";
  const green = "#078769";
  const blue = "#397dd7";
  const nets = holeNets(p.reversed);
  const colors: Record<string, string> = { "0": dark, a: blue, p: red, s: green };
  const wire = (d: string, color: string) => h.g.class("wire").children(
    line(d, "#0002", 12), line(d, color, 9),
    line(d, "#ffffff55", 2).attr("transform", "translate(-1 -2)"),
  );
  const tag = (x: number, text: string, width: number) => h.g.children(
    box(x - width / 2, 280, width, 24, "#344843", 5),
    label(x, 297, text, 14, "#fff"),
  );
  return h.svg.class("diagram board").attrs({ viewBox: "0 0 820 510", "aria-label": "Breadboard with a DC supply, slide switch, resistor and red LED" }).children(
    h.defs.children(
      h.g.id("hole").children(box(-6, -6, 12, 12, "#d4d4cb", 3), box(-4, -4, 8, 8, "#464946", 2)),
      h.linearGradient.attrs({ id: "ceramic", x1: "0", y1: "0", x2: "0", y2: "1" }).children(
        ...["#b78955", "#f1d097", "#e8bc80", "#ab804a"].map((color, i) => h.stop.attrs({ offset: String(i / 3), "stop-color": color })),
      ),
      h.radialGradient.id("lens").children(
        h.stop.attrs({ offset: "0", "stop-color": lit ? "#fffddb" : "#c34940" }),
        h.stop.attrs({ offset: "0.55", "stop-color": lit ? "#ff6943" : "#a91e23" }),
        h.stop.attrs({ offset: "1", "stop-color": lit ? "#fb191c" : "#760d19" }),
      ),
    ),
    socketField(h),
    guide ? h.g.attr("opacity", "0.36").children(
      ...contacts.flatMap(({ hole, x, y }) => {
        const color = colors[nets[hole]!];
        return color ? [box(x - 10, y - 10, 20, 20, color, 5)] : [];
      }),
    ) : null,
    wire("M140 66V146", dark), wire("M200 66V126", red),
    h.g.class("part").children(
      box(96, 7, 246, 65, "#213531", 10), box(96, 7, 246, 60, "#344843", 10),
      ...[140, 200].map((x, i) => h.g.children(
        dot(x, 38, 20, "#1c2727"), dot(x, 38, 17, i ? red : "#465456"),
        dot(x, 38, 12, i ? "#ec594d" : "#253234"), label(x, 45, i ? "+" : "−", 22, "#fff"),
      )),
      box(235, 19, 94, 37, "#132523", 4),
      label(282, 44, p.volts.toFixed(1) + " V", 19, "#adf1ce"),
    ),
    wire("M240 126V208", red),
    wire("M280 268V336", green),
    wire("M440 316V228", blue),
    wire("M440 208H560", blue),
    wire("M600 188V146", dark),
    resistor(h, p.ohms),
    action("Toggle slide switch", Message.ToggleSwitch()).children(
      box(219, 220, 82, 45, "#777f7c", 5).class("part"),
      box(219, 220, 82, 41, "#393f41", 5),
      box(226, 226, 68, 29, "#111819", 4),
      box(p.closed ? 259 : 228, 227, 33, 27, p.closed ? "#ffa749" : "#c6c9c9", 3),
      ...series(4).map(i => box((p.closed ? 266 : 235) + 6 * i, 231, 2, 19, "#0004", 1)),
    ),
    action("Reverse the LED", Message.FlipLED()).children(
      line("M560 248H600", "#70767b", 7),
      dot(580, 248, 26, lit ? "#ff554755" : "#a0191933").class(lit ? "shine" : ""),
      dot(580, 248, 22, "url(#lens)").attrs({ stroke: "#a40d15", "stroke-width": "2" }),
      dot(580, 248, 15, "#ffce77").attr("opacity", lit ? String(Math.min(0.88, amps.D1! * 40)) : "0"),
      line("M568 242Q570 236 578 235", "#ffffffac", 4),
      box(p.reversed ? 558 : 598, 237, 4, 22, "#680b1c", 1),
      label(540, 255, p.reversed ? "−" : "+", 20),
      label(620, 255, p.reversed ? "+" : "−", 20),
    ),
    tag(212, p.closed ? "S1  ON" : "S1  OFF", 82),
    tag(360, "R1  " + p.ohms + " Ω", 110),
    tag(580, "D1", 46),
    selected ? h.g.class("probes").children(
      ...contacts.map(({ hole, x, y }) => box(x - 10, y - 10, 20, 20, "transparent")
        .attr("data-hole", hole).on("click", Message.Probe({ hole }))),
    ) : null,
    selected ? h.g.attr("pointer-events", "none").children(
      ...contacts.filter(({ hole }) => nets[hole] === nets[selected]).map(({ hole, x, y }) =>
        hole === selected
          ? dot(x, y, 7, "#fff").attrs({ stroke: "#452500", "stroke-width": "3" })
          : dot(x, y, 8, "#ffed8355").attrs({ stroke: "#ea9707", "stroke-width": "3" })),
    ) : null,
  );
}

export function schematic(h: H, { project: p, lit }: Experiment, flow: boolean, interactive = true) {
  const { line, label, dot, box, action } = draw(h, interactive);
  const ink = "#243b38";
  const wire = "#11745d";
  const path = "M154 216V126H265 M347 126H450 M558 126H658V217 M658 273V392H154V274";
  return h.svg.class("diagram schematic").attrs({ viewBox: "0 0 820 510", "aria-label": "Series schematic, positive supply through switch, resistor and LED to negative" }).children(
    line(path, wire, 5),
    lit && flow ? line(path, "#92efbc", 5).class("flow") : null,
    line("M154 216V235M118 235H190M135 256H173M154 256V274", ink, 5),
    label(209, 227, "+", 24), label(209, 267, "−", 24),
    label(81, 242, "V1"), label(81, 267, p.volts.toFixed(1) + " V", 21),
    action("Toggle schematic switch", Message.ToggleSwitch()).children(
      box(236, 44, 140, 132, "transparent"),
      label(306, 62, "S1"), label(306, 169, p.closed ? "Closed" : "Open", 19),
      line(p.closed ? "M265 126H347" : "M265 126L336 88", ink, 5),
      ...[265, 347].map(x => dot(x, 126, 7, "white").attrs({ stroke: ink, "stroke-width": "4" })),
    ),
    line("M450 126l9 -18 18 36 18 -36 18 36 18 -36 18 36 9 -18", ink, 4),
    label(504, 62, "R1"), label(504, 92, p.ohms + " Ω", 21),
    action("Reverse the LED", Message.FlipLED()).children(
      box(559, 184, 210, 126, "transparent"),
      lit ? dot(658, 245, 46, "#ff473832").class("shine") : null,
      h.g.attr("transform", p.reversed ? "rotate(180 658 245)" : "").children(
        h.path.attrs({ d: "M628 217H688L658 273Z", fill: lit ? "#f4483d" : "#f8fbf8", stroke: ink, "stroke-width": "4" }),
        line("M626 273H690", ink, 5),
      ),
      line("M692 236l26 -26m-12 1 13 -2 -2 13M708 253l26 -26m-12 1 13 -2 -2 13", lit ? "#e64334" : ink, 4),
      label(576, 237, "D1"), label(576, 264, "LED", 20),
    ),
    dot(154, 392, 6, ink), line("M154 392V415M131 415H177M140 424H168M148 433H160", ink, 4),
    label(104, 423, "0 V"),
  );
}
