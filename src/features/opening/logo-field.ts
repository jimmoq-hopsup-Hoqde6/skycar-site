// Turns the logo outlines into a distance map: for every point, how far it is from the logo's edge.
// The door picture uses it for the bevelled metal, the light that follows the edge, and the glow behind it.
export type Field = { width: number; height: number; data: Float32Array };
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

function nearest(list: Segment[], x: number, y: number) {
  let best = Infinity, along = 0, inside = false;
  for (const s of list) {
    const ex = s.bx - s.ax, ey = s.by - s.ay, px = x - s.ax, py = y - s.ay;
    const t = Math.max(0, Math.min(1, (px * ex + py * ey) / (s.length * s.length)));
    const qx = px - ex * t, qy = py - ey * t, d = qx * qx + qy * qy;
    if (d < best) { best = d; along = s.start + t * s.length; }
    if (s.ay > y !== s.by > y && x < s.ax + ex * ((y - s.ay) / ey)) inside = !inside;
  }
  return { distance: Math.sqrt(best) * (inside ? -1 : 1), along };
}

/** Channels: distance to the mark, cosine and sine of the position around the mark's edge, distance to the lettering. */
export function logoField(mark: Point[], word: Point[][], box: { x: number; y: number; width: number; height: number }, perUnit: number): Field {
  const width = Math.round(box.width * perUnit), height = Math.round(box.height * perUnit), data = new Float32Array(width * height * 4);
  const edge = segments(mark);
  const letters = word.map(shape => {
    const xs = shape.map(p => p.x), ys = shape.map(p => p.y);
    return { ...segments(shape), left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  });
  const reach = 9;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    const x = box.x + (column + 0.5) / perUnit, y = box.y + (row + 0.5) / perUnit, at = (row * width + column) * 4;
    const m = nearest(edge.list, x, y), angle = (m.along / edge.total) * Math.PI * 2;
    let distance = reach, inside = false;
    for (const letter of letters) {
      const gap = Math.max(letter.left - x, x - letter.right, letter.top - y, y - letter.bottom);
      if (gap >= distance) continue;
      const hit = nearest(letter.list, x, y);
      distance = Math.min(distance, Math.abs(hit.distance)); if (hit.distance < 0) inside = !inside;
    }
    data[at] = m.distance; data[at + 1] = Math.cos(angle); data[at + 2] = Math.sin(angle); data[at + 3] = inside ? -distance : distance;
  }
  return { width, height, data };
}
