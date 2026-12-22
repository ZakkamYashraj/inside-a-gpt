/** The lead's strip: one bar per average, up for positive and down for negative. Height is linear in the value. */
const NS = "http://www.w3.org/2000/svg";
const HALF = 20;

/** `top` is the value drawn at full height. A bar that goes past it is drawn full, with a gap near its end. */
export function drawStrip(svg: SVGSVGElement, values: number[], top: number): void {
  svg.setAttribute("viewBox", `0 ${-HALF - 1} ${values.length * 10} ${2 * HALF + 2}`);
  svg.setAttribute("preserveAspectRatio", "none");
  const rect = (x: number, width: number, value: number, from: number, to: number) => {
    const bar = document.createElementNS(NS, "rect");
    const [a, b] = [from * HALF, to * HALF];
    const box = { x, width, y: value < 0 ? a : -b, height: b - a };
    for (const [name, v] of Object.entries(box)) bar.setAttribute(name, String(v));
    return bar;
  };
  const middle = rect(0, values.length * 10, -1, 0, 0.02);
  middle.classList.add("middle");
  svg.replaceChildren(
    middle,
    ...values.map((value, i) => {
      const group = document.createElementNS(NS, "g");
      group.dataset.value = String(value);
      const share = Math.abs(value) / top;
      group.append(...(share > 1 ? [rect(i * 10 + 1, 8, value, 0, 0.74), rect(i * 10 + 1, 8, value, 0.86, 1)] : [rect(i * 10 + 1, 8, value, 0, share)]));
      const title = document.createElementNS(NS, "title");
      title.textContent = `Average ${i + 1} of ${values.length}: ${value.toPrecision(3)}`;
      group.append(title);
      return group;
    }),
  );
}
