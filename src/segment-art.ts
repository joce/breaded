import type { Html } from "effect/ui/html";

type Lens = { outline: string; highlight: string };
type Bar = readonly [name: string, transform: string, lens: Lens];

// A bevel at each end leaves a narrow gap where two segments meet.
function straight(name: string, x: number, y: number, angle = 0, radius = 16, bevel = 4): Bar {
  const edge = radius - bevel;
  return [name, `translate(${x} ${y}) rotate(${angle})`, {
    outline: `M-${radius} 0L-${edge} -${bevel}H${edge}L${radius} 0L${edge} ${bevel}H-${edge}Z`,
    highlight: `M-${edge} 0H${edge}`,
  }];
}

const seven = [
  straight("a", 0, -34), straight("b", 18, -17, 90), straight("c", 18, 17, 90),
  straight("d", 0, 34), straight("e", -18, 17, 90), straight("f", -18, -17, 90), straight("g", 0, 0),
];

// Mirror one diagonal into the four quadrants. The clipped shoulders
// keep the neighboring vertical segments visible even at breadboard scale.
const diagonal: Lens = {
  outline: "M-16 -30L-11.5 -26L-4 -9V-4L-8.5 -8L-16 -25Z",
  highlight: "M-14 -25.5L-6 -8.5",
};
function alphabet(split: boolean): Bar[] {
  return [
    ...(split ? [
      straight("a", -10, -34, 0, 8.5, 3), straight("o", 10, -34, 0, 8.5, 3),
      straight("d", -10, 34, 0, 8.5, 3), straight("q", 10, 34, 0, 8.5, 3),
    ] : [straight("a", 0, -34, 0, 18.5, 3), straight("d", 0, 34, 0, 18.5, 3)]),
    straight("b", 20, -17, 90, 15.5, 3), straight("c", 20, 17, 90, 15.5, 3),
    straight("e", -20, 17, 90, 15.5, 3), straight("f", -20, -17, 90, 15.5, 3),
    straight("g", -10, 0, 0, 8.5, 3), straight("j", 10, 0, 0, 8.5, 3),
    straight("h", 0, split ? -17 : -15.5, 90, split ? 15.5 : 14, 2.75),
    straight("i", 0, split ? 17 : 15.5, 90, split ? 15.5 : 14, 2.75),
    ["k", "scale(1 1)", diagonal], ["l", "scale(-1 1)", diagonal],
    ["m", "scale(1 -1)", diagonal], ["n", "scale(-1 -1)", diagonal],
  ];
}

const layouts = {
  7: seven,
  9: [...seven, straight("h", 0, -17, 90, 11.5, 3.5), straight("i", 0, 17, 90, 11.5, 3.5)],
  14: alphabet(false),
  16: alphabet(true),
};

export function sevenSegment<M>(h: Html.H<M>, lit: string) {
  return segmentDisplay(h, 7, lit);
}

/** Centered lens. Standalone SVG viewBox is -32 -48 64 96. */
export function segmentDisplay<M>(h: Html.H<M>, size: keyof typeof layouts, lit: string) {
  const active = "#ff6542", dark = "#3d3032";
  const names = [...lit].map(s => s === "p" ? "decimal point" : s).join(", ");
  return h.g.attrs({
    role: "img", "aria-label": names ? "Lit segments " + names : "No segments lit", stroke: "none",
  }).children(
    h.rect.attrs({ x: "-32", y: "-48", width: "64", height: "96", rx: "6", fill: "#30373b" }),
    h.rect.attrs({ x: "-30", y: "-46", width: "60", height: "92", rx: "5", fill: "#17191d" }),
    h.g.attr("transform", "translate(-2 0) skewX(-5)").children(
      ...layouts[size].map(([name, transform, { outline, highlight }]) => {
        const on = lit.includes(name);
        return h.g.attr("transform", transform).children(
          on ? h.path.attrs({ d: outline, fill: "none", stroke: "#ff422033", "stroke-width": size < 14 ? "5" : "3", "stroke-linejoin": "round" }) : null,
          h.path.attrs({ d: outline, fill: on ? active : dark }),
          on ? h.path.attrs({ d: highlight, stroke: "#ffb897", "stroke-width": size < 14 ? "2" : "1.5", "stroke-linecap": "round" }) : null,
        );
      }),
    ),
    h.circle.attrs({ cx: "25", cy: "34", r: "3.8", fill: lit.includes("p") ? active : dark }),
  );
}
