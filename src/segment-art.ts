import type { Html } from "effect/ui/html";

// The beveled ends leave a narrow gap at each corner. The decimal point
// sits outside the skewed digit so the lower right bar never covers it.
const bars = [
  ["a", 0, -34, 0], ["b", 18, -17, 90], ["c", 18, 17, 90],
  ["d", 0, 34, 0], ["e", -18, 17, 90], ["f", -18, -17, 90], ["g", 0, 0, 0],
] as const;
const bar = "M-16 0L-12 -4H12L16 0L12 4H-12Z";

/** Centered lens. Standalone SVG viewBox is -32 -48 64 96. */
export function sevenSegment<M>(h: Html.H<M>, lit: string) {
  const active = "#ff6542", dark = "#3d3032";
  const names = [...lit].map(s => s === "p" ? "decimal point" : s).join(", ");
  return h.g.attrs({
    role: "img", "aria-label": names ? "Lit segments " + names : "No segments lit", stroke: "none",
  }).children(
    h.rect.attrs({ x: "-32", y: "-48", width: "64", height: "96", rx: "6", fill: "#30373b" }),
    h.rect.attrs({ x: "-30", y: "-46", width: "60", height: "92", rx: "5", fill: "#17191d" }),
    h.g.attr("transform", "translate(-2 0) skewX(-5)").children(
      ...bars.map(([name, x, y, angle]) => {
        const on = lit.includes(name);
        return h.g.attr("transform", `translate(${x} ${y}) rotate(${angle})`).children(
          on ? h.path.attrs({ d: bar, fill: "none", stroke: "#ff422033", "stroke-width": "5", "stroke-linejoin": "round" }) : null,
          h.path.attrs({ d: bar, fill: on ? active : dark }),
          on ? h.path.attrs({ d: "M-12 0H12", stroke: "#ffb897", "stroke-width": "2", "stroke-linecap": "round" }) : null,
        );
      }),
    ),
    h.circle.attrs({ cx: "25", cy: "34", r: "3.8", fill: lit.includes("p") ? active : dark }),
  );
}
