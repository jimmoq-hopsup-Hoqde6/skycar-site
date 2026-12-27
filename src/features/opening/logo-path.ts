// Reads the logo artwork as points, so the light knows the way around the mark.
export type Point = { x: number; y: number };
type Segment = { ax: number; ay: number; bx: number; by: number; start: number; length: number };

/** Flattens the M, L, H, V, Q and Z commands used by the logo artwork into closed outlines. */
export function outlines(path: string, scale = 1, dx = 0, dy = 0, steps = 6): Point[][] {
  const tokens = path.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [], shapes: Point[][] = [];
  let shape: Point[] = [], command = "", x = 0, y = 0, index = 0;
  const next = () => Number(tokens[index++]);
  const push = () => shape.push({ x: x * scale + dx, y: y * scale + dy });
  while (index < tokens.length) {
    if (/[A-Za-z]/.test(tokens[index])) command = tokens[index++];
    if (command === "Z") { shapes.push(shape); shape = []; continue; }
    if (command === "M" || command === "L") { x = next(); y = next(); push(); if (command === "M") command = "L"; }
    else if (command === "H") { x = next(); push(); }
    else if (command === "V") { y = next(); push(); }
    else if (command === "Q") {
      const x0 = x, y0 = y, cx = next(), cy = next(), x1 = next(), y1 = next();
      for (let step = 1; step <= steps; step++) {
        const t = step / steps, u = 1 - t;
        x = u * u * x0 + 2 * u * t * cx + t * t * x1; y = u * u * y0 + 2 * u * t * cy + t * t * y1; push();
      }
    } else throw new Error("Unsupported logo path");
  }
  return shapes;
}

function segments(shape: Point[]): { list: Segment[]; total: number } {
  const list: Segment[] = []; let total = 0;
  shape.forEach((a, i) => {
    const b = shape[(i + 1) % shape.length], length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length < 1e-6) return;
    list.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, start: total, length }); total += length;
  });
  return { list, total };
}

/** The point a given share (0 to 1) of the way around an outline. */
export function pointAlong(shape: Point[], share: number): Point {
  const { list, total } = segments(shape), target = (((share % 1) + 1) % 1) * total;
  const hit = list.find(s => target <= s.start + s.length) ?? list[list.length - 1], t = (target - hit.start) / hit.length;
  return { x: hit.ax + (hit.bx - hit.ax) * t, y: hit.ay + (hit.by - hit.ay) * t };
}
