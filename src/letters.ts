import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import type { Report } from "./circuit.js";
import { commonAnode, displaySize, isDisplay, packagePins, type IC } from "./packages.js";
import { segmentDisplay } from "./segment-art.js";

const Choose = UiSchema.TaggedEnum({ Pin: { number: Schema.Int } });
const Props = Schema.Struct({
  size: Schema.Literals([9, 14, 16]), lit: Schema.String, anode: Schema.Boolean,
  pins: Schema.Array(Schema.Struct({ number: Schema.Int, name: Schema.String })),
});

// A local reference lens. Browsing a pin must never drive the circuit.
const PinGuide = Html.component({
  name: "SegmentGuide", props: Props, model: Schema.Int, message: Choose,
}).make({
  init: () => 7,
  onPropsChange: (next, last) => next.size === last.size ? undefined : Choose.Pin({ number: 7 }),
  update: (_, msg) => msg.number,
  view: (h, number) => {
    const { size, pins, lit, anode } = h.props;
    const pin = pins.find(p => p.number === number) ?? pins[0]!;
    const letter = pin.name === "DP" ? "p" : pin.name;
    const active = lit.includes(letter);
    return h.div.class("pin-guide").children(
      h.svg.attrs({ viewBox: "-32 -48 64 96", width: "60", height: "90", "aria-label": "Pin preview" })
        .children(segmentDisplay(h, size, letter)),
      h.div.children(
        h.strong.children("Find a segment"),
        h.select.attr("aria-label", "Preview segment pin").value(String(pin.number))
          .on("input", ({ value }) => Choose.Pin({ number: Number(value) })).children(
            ...pins.map(p => h.option.attr("value", String(p.number)).children("Pin " + p.number + " · " + p.name))),
        h.small.children(active ? "Lit in this circuit" : "Off · drive " + (anode ? "low" : "high") + " to light"),
      ),
    );
  },
});

export function guide<M>(h: Html.H<M>, part: IC, lit: string) {
  if (!isDisplay(part.chip)) return null;
  const size = displaySize(part.chip);
  if (size === 7) return null;
  const pins = packagePins(part).filter(p => p.role === "segment").map(({ number, name }) => ({ number, name }));
  return PinGuide(h, { props: { size, lit, anode: commonAnode(part.chip), pins } });
}

export function letters<M>(h: Html.H<M>, report: Report, position: (id: string) => { x: number; y: number }) {
  const cells = Object.entries(report.logic?.displays ?? {}).flatMap(([id, s]) =>
    s.size ? [{ id, ...position(id), size: s.size, lit: s.lit }] : []);
  if (!cells.length) return null;
  cells.sort((a, b) => a.x - b.x || a.y - b.y);
  return h.section.class("letter-strip").attr("aria-label", "Live segments").children(
    ...cells.map(c => h.div.children(
      h.svg.attrs({ viewBox: "-32 -48 64 96", width: "48", height: "72" })
        .children(segmentDisplay(h, c.size, c.lit)),
      h.small.children(c.id + " · " + c.size),
    )),
  );
}
