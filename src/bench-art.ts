import type { Html } from "effect/ui/html";
import type { Device } from "./circuit.js";
import { type IC, commonAnode, displaySize, isDisplay, packagePins, partNumber } from "./packages.js";
import { segmentDisplay } from "./segment-art.js";

const accent = "#12725b";
const red = "#d94740";
const blue = "#3176ba";

function shapes<M>(h: Html.H<M>) {
  return {
    box: (x: number, y: number, w: number, height: number, fill: string, rx = 0) =>
      h.rect.attrs({ x: String(x), y: String(y), width: String(w), height: String(height), fill, rx: String(rx) }),
    dot: (x: number, r: number, fill: string) =>
      h.circle.attrs({ cx: String(x), r: String(r), fill }),
    line: (d: string, stroke: string, width: number) =>
      h.path.attrs({ d, stroke, "stroke-width": String(width), fill: "none", "stroke-linecap": "round" }),
  };
}

/** The contact targets are drawn separately above this 700 × 420 moulding. */
export function boardFace<M>(h: Html.H<M>, id: string, split: boolean, selected: boolean) {
  const { box, line } = shapes(h);
  const label = (x: number, y: number, text: string, size: number, fill: string) =>
    h.svgText.attrs({ x: String(x), y: String(y), "font-size": String(size), fill }).children(text);
  const name = id.length > 18 ? id.slice(0, 17) + "…" : id;
  const width = Math.max(36, name.length * 8 + 14);
  // The spaces after each group of five rail contacts are not electrical breaks.
  const stripe = split ? "M-300 0H-7M7 0H300" : "M-300 0H300";
  return h.g.attrs({
    "font-family": "var(--mono)", "font-weight": "600", "text-anchor": "middle", stroke: "none",
  }).children(
    box(-350, -207, 700, 417, "#b9bdb6", 13).class("shadow"),
    box(-350, -210, 700, 416, "#fdfcf6", 13).attr("stroke", "#c7cac1"),
    ...[-139, 139].map(y => line("M-349 " + y + "H349", "#dcded5", 2)),
    ...[-170, 170].map(y => h.g.attr("transform", "translate(0 " + y + ")").children(
      line(stripe, red, 2.5).attr("transform", "translate(0 -23)"),
      line(stripe, blue, 2.5).attr("transform", "translate(0 23)"),
      split ? line("M0 -24V24", "#938675", 2).attr("stroke-dasharray", "3 4") : null,
      ...[-322, 322].flatMap(x => [label(x, -4, "+", 20, red), label(x, 16, "−", 20, blue)]),
    )),
    ...[-322, 322].flatMap(x => [..."jihgfedcba"].map((row, i) =>
      label(x, (i < 5 ? -110 : -70) + i * 20 + 4, row, 14, "#586660"))),
    ...[-123, 132].flatMap(y => Array.from({ length: 30 }, (_, i) => {
      const prominent = i === 0 || (i + 1) % 5 === 0;
      return label((i - 14.5) * 20, y, String(i + 1), prominent ? 13 : 11, prominent ? "#344d45" : "#747f78");
    })),
    box(-338, -13, 676, 26, "#cfd1c8", 5),
    box(-337, -10, 674, 23, "#e9eae2", 4),
    box(-335, -10, width, 21, "#344d45", 4),
    label(-335 + width / 2, 5, name, 13, "#fff"),
    selected ? box(-350, -210, 700, 420, "none", 13).attrs({ stroke: accent, "stroke-width": "2.5" }) : null,
  );
}

const colors = ["#272221", "#894329", "#d02221", "#f17b15", "#ffdb20",
  "#1c874d", "#2365ba", "#813ba4", "#7c8380", "#f5f2ef"];
const gold = "#bf9434";

// Freeform values may have more precision than a four-band resistor can show.
// Use the shortest decimal representation to avoid rounding e.g. 4.7 Ω down.
function stripes(ohms: number) {
  const [coefficient, exponent] = ohms.toExponential().split("e");
  const digits = coefficient!.replace(".", "").padEnd(2, "0");
  const power = Number(exponent) - 1;
  if (digits.length > 2 || power < -2 || power > 9) return [];
  const multiplier = power === -2 ? "#b7babe" : power === -1 ? gold : colors[power]!;
  return [colors[Number(digits[0])]!, colors[Number(digits[1])]!, multiplier, gold];
}

function housing<M>(h: Html.H<M>, part: Exclude<Device, { kind: "npn" | "ic" }>, lit: boolean) {
  const { box, dot, line } = shapes(h);
  switch (part.kind) {
    case "diode":
      // Axial glass body. The dark band always follows the cathode (b).
      return h.g.children(
        box(-18, -7, 36, 14, part.damaged ? "#957964" : "#e3782a", 4).attr("stroke", "#803418"),
        box(-15, -6.5, 29, 13, part.damaged ? "#674234" : "#b94616", 2),
        box(-12, -6.5, 17, 13, part.damaged ? "#574036" : "#ee7424", 1),
        box(8, -7, 5.5, 14, "#1a2023"),
        box(-16, -5, 32, 2.5, "#ffffff69", 1.25),
        box(-16, 3, 32, 3, "#35180e40", 1.5),
      );
    case "resistor": {
      const id = "bench-resistor-" + part.id;
      return h.g.children(
        h.defs.children(
          h.linearGradient.attrs({ id, x1: "0", y1: "0", x2: "0", y2: "1" }).children(
            ...["#bd904e", "#f6d9a4", "#ebc183", "#a57a44"].map((color, i) =>
              h.stop.attrs({ offset: String(i / 3), "stop-color": color })),
          ),
        ),
        h.path.attrs({
          d: "M-32 0Q-32 -10 -25 -10H-19L-13 -8H13L19 -10H25Q32 -10 32 0T25 10H19L13 8H-13L-19 10H-25Q-32 10 -32 0Z",
          fill: "url(#" + id + ")", stroke: "#977042",
        }),
        ...stripes(part.ohms).map((color, i) => {
          const radius = i === 0 || i === 3 ? 10 : 8;
          return box([-24, -12, -2, 19][i]!, -radius, 5, radius * 2, color, 0.5);
        }),
        box(-29, -6, 58, 2.5, "#ffffff57", 1.25),
        box(-28, 4, 56, 3, "#40200526", 1.5),
      );
    }
    case "inductor":
      return h.g.children(
        box(-24, -8, 48, 16, "#394541", 4),
        ...Array.from({ length: 9 }, (_, i) => h.g.attr("transform", "translate(" + (i * 4 - 16) + " 0) skewX(-7)").children(
          box(-2, -11, 4, 22, "#96451e", 2),
          box(-1.6, -10, 2.8, 17, "#e58645", 1.4),
          box(-1.5, -7, 2.6, 4, "#ffd89b", 1),
        )),
      );
    case "capacitor":
      // Non-polarized film package with a matching two-plate mark.
      return h.g.children(
        box(-16, -9, 32, 19, "#123f71", 5),
        box(-16, -10, 32, 18, "#2679ba", 5).attr("stroke", "#185890"),
        box(-14, -9, 28, 3, "#58afe6", 1.5),
        line("M-11 -8H5", "#b6e6ff", 1),
        line("M-10 0H-3M3 0H10M-3 -4.5V4.5M3 -4.5V4.5", "#fff", 2),
      );
    case "source":
      return h.g.children(
        box(-23, -12, 46, 25, "#192e2c", 5),
        box(-23, -13, 46, 23, "#3e5451", 5),
        dot(-10.5, 9, "#8c2625"), dot(-10.5, 7.5, "#e74b40"),
        dot(10.5, 9, "#617270"), dot(10.5, 7.5, "#1a2a2c"),
        line("M-14 0H-7M-10.5 -3.5V3.5M7 0H14", "#fff", 2),
      );
    case "switch":
      return h.g.children(
        box(-16, -10, 32, 21, "#737c7b", 3),
        box(-16, -11, 32, 20, "#384342", 3),
        box(-13, -8, 26, 14, "#101a19", 2),
        h.g.attr("transform", part.closed ? "translate(6 0)" : "translate(-6 0)").children(
          box(-6, -7, 12, 13, part.closed ? "#cb7029" : "#8c9796", 2),
          box(-6, -8, 12, 12, part.closed ? "#ffac4b" : "#d2d9d7", 2),
          line("M-3 -5V1M0 -5V1M3 -5V1", "#0004", 1.3),
        ),
      );
    case "led": {
      const id = "bench-led-" + part.id;
      return h.g.children(
        h.defs.children(
          h.radialGradient.id(id).children(
            h.stop.attrs({ offset: "0", "stop-color": lit ? "#fffadb" : "#d55950" }),
            h.stop.attrs({ offset: ".57", "stop-color": lit ? "#ff804a" : "#b0232d" }),
            h.stop.attrs({ offset: "1", "stop-color": lit ? "#ff2e20" : "#810e1b" }),
          ),
        ),
        lit ? dot(0, 15, "#ff473855").class("shine").attr("pointer-events", "none") : null,
        // Flat rim at the cathode (b). The anode (a) is on the left.
        h.path.attrs({ d: "M12 -7A14 14 0 1 0 12 7Z", fill: lit ? "#ff5b38" : "#aa3335", stroke: "#831527" }),
        dot(0, 11.5, "url(#" + id + ")").attr("stroke", "#730d1c"),
        line("M-7 -5Q-5 -9 0 -9", "#ffffffa8", 2),
        line("M-9 1H-3M-6 -2V4M3 1H9", lit ? "#681220" : "#fff", 1.75),
      );
    }
  }
}

/** Pin 1 is below the notch. Keep the numbers upright as the board or chip turns. */
export function dipBody<M>(
  h: Html.H<M>, part: IC, angle: number, selected: boolean, linked: (index: number) => boolean,
  hover: (index: number) => (event: Html.PointerPayload) => M | undefined,
  segments = "",
) {
  const { box, dot, line } = shapes(h);
  const pins = packagePins(part);
  const half = 10 * (pins.length / 2 - 1); // Outermost pin center
  const edge = half + 9;
  const id = part.id.length > 5 ? part.id.slice(0, 4) + "…" : part.id;
  const display = isDisplay(part.chip);
  const ink = { input: "#e7ece8", output: "#a6e9c8", io: "#d9c1ff", analog: "#ffe0a3", power: "#ffae98", ground: "#a4d3ff",
    nc: "#9aadae", segment: "#d9dfe1", common: commonAnode(part.chip) ? "#ffae98" : "#a4d3ff" };
  const max = Math.floor((edge * 2 - 23) / 7.5);
  const full = id + " " + partNumber(part);
  const tag = full.length <= max ? full : max <= id.length + 2 ? id : full.slice(0, max - 1) + "…";
  return h.g.attrs({
    transform: "rotate(" + angle + ")", stroke: "none", "font-family": "var(--mono)",
    "font-weight": "700", "text-anchor": "middle",
  }).children(
    box(-edge, -21, edge * 2, 45, "#101619", 4),
    box(-edge, -22, edge * 2, 43, "#384045", 4).attr("stroke", "#141b1e"),
    box(2 - edge, -19, edge * 2 - 4, 38, "#252d32", 3),
    line(`M${4 - edge} -20H${edge - 4}`, "#646c70", 1.3),
    // Moulded notch and the dimple beside pin 1.
    h.path.attrs({ d: `M${-edge} -6a6 6 0 0 1 0 12`, fill: "#0f1519", stroke: "#565f64" }),
    dot(4 - half, 2.8, "#ffda85").attr("cy", display ? "13" : "4"),
    display ? h.g.children(
      h.g.attr("transform", "scale(.44)").children(segmentDisplay(h, displaySize(part.chip), segments)),
      h.svgText.attrs({ transform: `translate(-29 0) rotate(${-angle})`, y: "4", "font-size": "11", fill: "#fff9e9" })
        .children(id.length > 3 ? id.slice(0, 2) + "…" : id),
      h.svgText.attrs({ transform: `translate(29 0) rotate(${-angle})`, y: "4", "font-size": "11", fill: ink.common })
        .children(commonAnode(part.chip) ? "CA" : "CC"),
    ) : h.svgText.attrs({
      transform: angle > 90 || angle < 0 ? "rotate(180)" : "rotate(0)",
      y: "4", "font-size": "12.5", fill: "#fff9e9",
    }).children(tag),
    ...pins.map(({ name, number, role }, i) => {
      const x = 20 * Math.min(i, pins.length - i - 1) - half;
      const side = i < pins.length / 2 ? 1 : -1;
      const bright = linked(i);
      return h.g.attrs({
        transform: `translate(${x} 0)`, "aria-label": `${part.id}.${number} · ${name}`,
      }).on("pointerenter", hover(i)).on("pointerleave", hover(-1)).children(
        h.g.attr("transform", `scale(1 ${side})`).children(
          box(-9, display ? 20 : 8, 18, display ? 18 : 30, "transparent"),
          // Put the numbers on the tabs to leave the entire lens visible.
          display ? box(-8, 22, 16, 15, bright ? "#8bffbf" : ink[role], 2).attr("stroke", "#414d50")
            : h.g.children(
              box(-3, 22, 6, 11, "#414d50", 2),
              box(-4, 22, 8, 7, "#7d898d", 1),
              box(-3, 23, 6, 4, bright ? "#8bffbf" : "#e7eff1", 1),
              box(-2, 28, 4, 4, bright ? "#8bffbf" : "#bec9ce", 1),
            ),
        ),
        h.svgText.attrs({
          transform: `translate(0 ${(display ? 29.5 : 14) * side}) rotate(${-angle})`, y: "3.5", "font-size": "10.5",
          fill: display ? "#1f2b30" : bright ? "#ffda85" : ink[role],
        }).children(String(number)),
      );
    }),
    selected ? box(-edge, -38, edge * 2, 76, "none", 5)
      .attrs({ stroke: accent, "stroke-width": "2", "pointer-events": "none" }) : null,
  );
}

/** Local x runs from pin a to pin b. The caller rotates the body and keeps labels upright. */
export function componentBody<M>(
  h: Html.H<M>, part: Exclude<Device, IC>, length: number, angle: number, lit: boolean, selected: boolean,
) {
  const { box, dot, line } = shapes(h);
  const leads = (wire: string, pins: number[]) => [
    line(wire, "#1d302f33", 6).attr("transform", "translate(0 2)"),
    line(wire, "#646e73", 5),
    line(wire, "#d6dedf", 2.5).attr("transform", "translate(0 -.5)"),
    ...pins.map(x => dot(x, 3, "#dce2e1").attr("stroke", "#545e61")),
  ];
  if (part.kind === "npn") {
    // Flat face toward the three exposed leads. Keep the pin letters upright.
    const outline = "M-17 -4V-6C-17 -12 -10 -16 0 -16S17 -12 17 -6V-4Z";
    return h.g.attr("stroke", "none").children(
      ...leads("M-20 0L-10 -7M0 0V-7M20 0L10 -7", [-20, 0, 20]),
      selected ? box(-24, -19, 48, 26, "none", 6)
        .attrs({ stroke: accent, "stroke-width": "2", "pointer-events": "none" }) : null,
      h.path.attrs({ d: outline, fill: "#13191c", transform: "translate(0 1.5)" }),
      h.path.attrs({ d: outline, fill: part.damaged ? "#643b34" : "#333c42", stroke: "#161a1e" }),
      line("M-15 -8Q-12 -14 0 -14", "#ffffff36", 1.2),
      ...["C", "B", "E"].map((pin, i) => h.svgText.attrs({
        transform: "translate(" + (i - 1) * 10 + " -9) rotate(" + -angle + ")", y: "3.2",
        "text-anchor": "middle", "font-size": "9.5", "font-family": "var(--mono)", "font-weight": "700", fill: "#fff",
      }).children(pin)),
    );
  }
  const half = length / 2;
  const width = { resistor: 64, inductor: 48, capacitor: 32, diode: 36, led: 28, source: 46, switch: 32 }[part.kind];
  const minWidth = part.kind === "capacitor" || part.kind === "diode" ? 14 : 20;
  const scale = Math.min(1, Math.max(minWidth, length - 8) / width);
  const height = { resistor: 20, inductor: 22, capacitor: 20, diode: 14, led: 28, source: 26, switch: 22 }[part.kind];
  return h.g.attr("stroke", "none").children(
    ...leads("M" + -half + " 0H" + half, [-half, half]),
    selected ? box(-(width * scale / 2 + 3), -height / 2 - 3, width * scale + 6, height + 6, "none", 6)
      .attrs({ stroke: accent, "stroke-width": "2", "pointer-events": "none" }) : null,
    h.g.attr("transform", "scale(" + scale + " " + (part.kind === "led" ? scale : 1) + ")").children(
      housing(h, part, lit),
    ),
  );
}
