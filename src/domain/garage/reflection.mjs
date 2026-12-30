// The soft reflection of a cut-out car in the glossy floor. Pictures show the car at an angle, so each wheel stands at its own height:
// the floor line runs along the wheels, and every column of the picture is mirrored around it.

const SOLID = 200, STRENGTH = .34, STEEPEST = .3;

/** The height of the floor in every column of an RGBA picture, or null when there is no cut-out car to stand on it. */
export function floorLine(data, width, height) {
  const line = [];
  for (let x = 0; x < width; x++) {
    let y = height - 1;
    while (y >= 0 && data[(y * width + x) * 4 + 3] <= SOLID) y--;
    if (y < 0) continue;
    // Keep only the points nothing hangs below: the tyres.
    while (line.length > 1) {
      const [ax, ay] = line.at(-2), [bx, by] = line.at(-1);
      if ((bx - ax) * (y - ay) - (by - ay) * (x - ax) < 0) break;
      line.pop();
    }
    line.push([x, y]);
  }
  if (line.length < 2 || Math.max(...line.map(([, y]) => y)) >= height - 2) return null;
  // Past the outer wheels the bumpers rise away from the floor: carry the floor straight on instead.
  const slope = i => (line[i + 1][1] - line[i][1]) / (line[i + 1][0] - line[i][0]);
  while (line.length > 2 && Math.abs(slope(0)) > STEEPEST) line.shift();
  while (line.length > 2 && Math.abs(slope(line.length - 2)) > STEEPEST) line.pop();
  const floor = new Float32Array(width);
  for (let x = 0, i = 0; x < width; x++) {
    while (i < line.length - 2 && x > line[i + 1][0]) i++;
    floor[x] = line[i][1] + slope(i) * (x - line[i][0]);
  }
  return floor;
}

/** The mirrored car as RGBA, strongest at the wheels and gone before the picture ends, or null when it can't stand on the floor. */
export function reflection(data, width, height) {
  const floor = floorLine(data, width, height);
  if (!floor) return null;
  const mirrored = new Uint8ClampedArray(data.length), reach = Math.min(height * .15, height - 1 - Math.max(...floor));
  for (let x = 0; x < width; x++) {
    for (let y = Math.max(0, Math.floor(floor[x]) + 1); y < height && y - floor[x] < reach; y++) {
      const from = Math.round(2 * floor[x] - y);
      if (from < 0 || from >= height) continue;
      const source = (from * width + x) * 4, target = (y * width + x) * 4;
      for (let part = 0; part < 3; part++) mirrored[target + part] = data[source + part];
      mirrored[target + 3] = data[source + 3] * STRENGTH * (1 - (y - floor[x]) / reach);
    }
  }
  return mirrored;
}
