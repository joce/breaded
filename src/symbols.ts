import type { Html } from "effect/ui/html";
import type { Device } from "./circuit.js";
import { displaySize, isDisplay, packagePins, partNumber, pinOffset, symbolExtent, type IC } from "./packages.js";
import { segmentDisplay } from "./segment-art.js";

const accent = "#12725b";
const ink = "#243b38";

// Hide floating-point noise from the conversion, e.g. 100 µF × 1e-6 and back.
export function microfarads(farads: number) {
  return Number((farads * 1e6).toPrecision(15));
}

function valueLabel(part: Exclude<Device, IC>, vertical: boolean) {
  switch (part.kind) {
    case "source": {
      if (!part.generator) return part.volts + " V";
      const hz = part.generator.hz;
      if (vertical && hz >= 10000 && hz % 1000 === 0) return hz === 1e6 ? "1 MHz" : hz / 1000 + " kHz";
      return hz + " Hz";
    }
    case "inductor": return Number((part.henries * 1000).toPrecision(12)) + " mH";
    case "diode": return part.damaged ? "Open" : "Diode";
    case "npn": return part.damaged ? "Open" : "NPN";
    case "resistor": return part.ohms + " Ω";
    case "capacitor": {
      const value = microfarads(part.farads);
      // Leave room for µF even at the ends of the inspector's range.
      return (vertical && (value < 0.0001 || value >= 1e6) ? value.toExponential() : value) + " µF";
    }
    case "switch": return part.closed ? "Closed" : "Open";
    case "led": return part.drop + " V";
  }
}

// The source's long plate and the LED's anode face terminal a on the left.
function artwork<M>(h: Html.H<M>, part: Device, lit: boolean, turn: number) {
  const line = (d: string) => h.path.attr("d", d);
  switch (part.kind) {
    case "diode":
      return h.g.children(line("M-60 0H-13M13 0H60M-13 -16L13 0L-13 16ZM13 -16V16"));
    case "npn":
      return h.g.children(
        line("M-60 0H-26L-9 -12M0 -60V-12M-20 -12H20M9 -12L26 0H60"),
        line("M24 -1L13 -3L19 -11Z").attr("fill", ink),
      );
    case "source":
      if (part.pulse || part.generator) return h.g.children(
        line("M-60 0H-19M19 0H60"),
        h.circle.attr("r", "19"),
        line(part.generator?.wave === "sine" ? "M-12 0C-6 -20 6 20 12 0"
          : part.generator?.wave === "triangle" ? "M-12 0L-6 -7L6 7L12 0" : "M-12 6H-6V-6H6V6H12")
          .attr("transform", "rotate(" + (-90 * turn) + ")"),
        line("M-33 -11H-25M-29 -15V-7"),
        line("M-4 0H4").attr("transform", "translate(29 -11) rotate(" + (-90 * turn) + ")"),
      );
      return h.g.children(
        line("M-60 0H-6M6 0H60M-6 -18V18M6 -10V10"),
        h.g.attr("stroke-width", "2").children(
          line("M-26 -12H-18M-22 -16V-8"),
          line("M-4 0H4").attr("transform", "translate(22 -12) rotate(" + (-90 * turn) + ")"),
        ),
      );
    case "resistor":
      return line("M-60 0H-30L-25 -12 -15 12 -5 -12 5 12 15 -12 25 12 30 0H60");
    case "inductor":
      return line("M-60 0H-32" + "a8 11 0 0 1 16 0".repeat(4) + "H60");
    case "capacitor":
      return line("M-60 0H-5M5 0H60M-5 -17V17M5 -17V17");
    case "switch":
      return h.g.children(
        line("M-60 0H-20M20 0H60"),
        line(part.closed ? "M-20 0H20" : "M-20 0L14 -19"),
        ...["-20", "20"].map(cx => h.circle.attrs({ cx, cy: "0", r: "4.5", fill: "#fff" })),
      );
    case "led":
      return h.g.children(
        lit ? h.circle.class("shine").attrs({ r: "19", fill: "#ff473832", stroke: "none" }) : null,
        line("M-60 0H-13M13 0H60M13 -16V16"),
        line("M-13 -16L13 0 -13 16Z").attr("fill", lit ? "#ff5948" : "#f8fbf8"),
        line("M-2 -14L10 -26M3 -26H10V-19M11 -12L23 -24M16 -24H23V-17")
          .attrs({ stroke: lit ? "#da342b" : ink, "stroke-width": "2" }),
      );
  }
}

function chipGlyph<M>(h: Html.H<M>, part: IC, turn: number, selected: boolean, segments: string) {
  const pins = packagePins(part), half = symbolExtent(part);
  const title = part.id + " · " + partNumber(part);
  const display = isDisplay(part.chip);
  const label = (x: number, y: number, value: string, size: number, fill: string) => h.svgText.attrs({
    x: String(x), y: String(y + 5), fill, "font-size": String(size), "text-anchor": "middle",
    "font-family": "var(--mono)", "font-weight": "600", transform: turn === 2 ? "rotate(180 " + x + " " + y + ")" : "",
  }).children(value);
  return h.g.attr("transform", "rotate(" + turn * 90 + ")").children(
    h.rect.attrs({ x: "-70", y: String(-half), width: "140", height: String(half * 2), rx: "8",
      stroke: selected ? accent : ink, fill: selected ? "#dbf3e9" : "#fcfdfb", "stroke-width": "2.5" }),
    label(0, -half - 18, title.length > 16 ? title.slice(0, 15) + "…" : title, 15, ink),
    display ? h.g.attr("transform", `rotate(${-turn * 90}) scale(${turn % 2 ? 0.7 : 1})`)
      .children(segmentDisplay(h, displaySize(part.chip), segments)) : null,
    ...pins.map(({ number, name, role }) => {
      const { x, y } = pinOffset(part, number), dir = Math.sign(x);
      return h.g.children(
        h.path.attrs({ d: "M" + x + " " + y + "H" + dir * 70, stroke: ink, "stroke-width": "2.5" }),
        label(dir * 84, y - 12, String(number), 12, "#46695d"),
        label(dir * (display ? 52 : 38), y, name.length > 7 ? name.slice(0, 6) + "…" : name, name.length > 5 ? 12 : 15,
          role === "output" ? "#a14514" : role === "io" ? "#65479a" : role === "power" ? "#b72d39" : role === "nc" ? "#788782" : ink),
      );
    }),
  );
}

/** Center at the origin. The caller places terminal targets over the leads. */
export function symbolGlyph<M>(
  h: Html.H<M>, part: Device, turn: number, lit: boolean, selected: boolean, segments = "",
) {
  if (part.kind === "ic") return chipGlyph(h, part, turn, selected, segments);
  const vertical = turn % 2 !== 0;
  const roundSource = vertical && part.kind === "source" && !!(part.generator || part.pulse);
  // Keep both labels upright. On a vertical capacitor they straddle the plates.
  const { offset, nameY, valueY, maxChars } = !vertical
    ? { offset: 0, nameY: part.kind === "npn" ? (turn === 0 ? "23" : "-34") : "-31",
      valueY: part.kind === "npn" && turn === 2 ? "-18" : "41", maxChars: 12 }
    : part.kind === "capacitor"
    ? { offset: 26, nameY: "-11", valueY: "20", maxChars: 8 }
    : { offset: 31, nameY: "-4", valueY: "13", maxChars: 6 };
  // Start at the edge of the circle and grow away from the stroke on either side.
  const anchor = roundSource ? (turn === 1 ? "end" : "start") : "middle";
  const x = String((turn === 1 ? -1 : 1) * (roundSource ? 25 : offset));
  const label = (text: string, y: string, color: string) => {
    const visible = text.length > maxChars ? text.slice(0, maxChars - 1) + "…" : text;
    return h.svgText.attrs({
      x, y, fill: color, "text-anchor": anchor, "font-family": "var(--mono)",
      ...(roundSource && visible.length >= 5 ? { textLength: "30", lengthAdjust: "spacingAndGlyphs" } : {}),
      "font-weight": "600", "font-size": vertical ? (visible.length > 5 ? "10" : "12") : "14",
    }).children(visible);
  };
  const value = valueLabel(part, vertical);
  const compact = part.kind === "resistor" && !vertical && part.id.length + value.length <= maxChars - 1;
  return h.g.children(
    h.rect.attrs({
      x: roundSource && turn === 1 ? "-59" : "-49", y: compact ? "-32" : "-47",
      width: roundSource ? "108" : "98", height: compact ? "50" : "94", rx: "10",
      fill: selected ? "#dbf3e9cc" : "transparent",
      stroke: selected ? accent : "none", "stroke-width": "1.5",
    }),
    h.g.attrs({
      transform: "rotate(" + turn * 90 + ")", fill: "none",
      stroke: selected ? accent : ink, "stroke-width": "3",
      "stroke-linecap": "round", "stroke-linejoin": "round",
    }).children(artwork(h, part, lit, turn)),
    label(compact ? part.id + " " + value : part.id, compact ? "-17" : nameY, selected ? accent : ink),
    compact ? null : label(vertical ? value.replace(" ", "") : value, valueY, "#425e57"),
  );
}

const icons = {
  ic: "M5 6H27V18H5ZM9 2V6M14 2V6M19 2V6M24 2V6M9 18V22M14 18V22M19 18V22M24 18V22M9 14H10",
  select: "M9 3L24 14L17 15L14 21Z",
  pan: "M16 2V22M12 6L16 2L20 6M12 18L16 22L20 18M6 12H26M10 8L6 12L10 16M22 8L26 12L22 16",
  junction: "M3 12H29M16 3V21",
  resistor: "M2 12H7L8.5 7L11.5 17L14.5 7L17.5 17L20.5 7L23.5 17L25 12H30",
  capacitor: "M2 12H13M19 12H30M13 4V20M19 4V20",
  inductor: "M2 13H4" + "a3 5 0 0 1 6 0".repeat(4) + "H30",
  diode: "M2 12H10M22 12H30M10 5L22 12L10 19ZM22 5V19",
  npn: "M23 2V5L14 10M14 5V19M3 12H14M14 14L23 19V22M18 19H23L21 15",
  source: "M2 12H13M19 12H30M13 4V20M19 8V16M4 6H9M6.5 3.5V8.5M23 6H28",
  switch: "M2 14H8M24 14H30M12 13L22 6M8 14a2 2 0 1 0 4 0a2 2 0 1 0-4 0M20 14a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  led: "M2 14H11M21 14H30M11 8L21 14L11 20ZM21 8V20M15 7L20 2M17 2H20V5M23 7L28 2M25 2H28V5",
};

export function paletteIcon<M>(h: Html.H<M>, kind: Device["kind"] | "junction" | "select" | "pan") {
  return h.svg.attrs({
    viewBox: "0 0 32 24", width: "32", height: "24", "aria-hidden": "true",
    fill: "none", stroke: "currentColor", "stroke-width": "1.8",
    "stroke-linecap": "round", "stroke-linejoin": "round",
  }).children(
    h.path.attr("d", icons[kind]),
    kind === "junction" ? h.circle.attrs({ cx: "16", cy: "12", r: "3", fill: "currentColor" }) : null,
  );
}
