/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import type { VnOcrChar } from './vn-ocr.worker';

// What a line's cuts cost, in characters (the pitch is 1); set on drawn lines of many fonts and sizes.
/** Being off the recognizer's cut, squared */
const offCost = 0.3;
/** A cell wider or narrower than its character, squared; proportional half-width ones vary */
const fullWidthCost = 16;
const halfWidthCost = 0.5;
/** The most one cell's width costs: past it, it's a narrow or spaced glyph */
const widthCostMax = 0.6;
/** Every cut of the line being off the same way, squared, per character */
const shiftCost = 0.3;
/** Ink before the first cell or after the last, per square character */
const outsideCost = 10;
/** A half-width character's usual width */
const halfWidth = 0.6;
/** A spacing from here on has a space in it, which the OCR leaves out */
const spaceFrom = 1.4;
/** How far from the recognizer's cut (moved by the line's shift) a cut may be */
const reach = 0.4;
/** Mostly up: 。 at the left of its square makes a short line's pitch come out small */
const pitchScales = [0.94, 0.97, 1, 1.03, 1.06, 1.1, 1.15, 1.2, 1.25, 1.3];
/** A column's pitch being off its glyphs' usual size, squared */
const columnPitchCost = 1;
/** How many of a column's likeliest grids are tried */
const gridsMax = 6;
const shifts = [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4];

/**
 * The recognizer's cells lie halfway between its character centres, which are off by up to a third
 * of a character; here they are fitted to the line's ink (`counts`, per column). All the cuts are
 * chosen together, at the least cost: the ink they cross, uneven widths, and their distance from the
 * recognizer's. So a cut can go through touching glyphs (tight, bold or outlined text) rather than
 * to the blank inside に or 飲, which would make two cells uneven.
 */
export function fitCells(chars: VnOcrChar[], counts: number[]): VnOcrChar[] {
  const n = chars.length;

  if (n < 2) return chars;
  const half = chars.map(({ text }) => /[ -~｡-ﾟ]/.test(text));
  const widths = half.map((is) => (is ? halfWidth : 1));
  const centres = chars.map(({ x0, x1 }) => (x0 + x1) / 2);
  const spacings = centres
    .slice(1)
    .map((v, i) => (v - centres[i]) / ((widths[i] + widths[i + 1]) / 2));
  const median = [...spacings].sort((a, b) => a - b)[Math.floor((n - 2) / 2)];

  if (!(median > 0)) return chars;
  // The centres come in steps of a quarter of a character, and so does their median.
  const usual = spacings.filter((v) => v < 1.5 * median);
  const pitch = (median + usual.reduce((sum, v) => sum + v, 0) / usual.length) / 2;

  // The recognizer's cuts; a space goes to the character before it.
  const start = [centres[0] - (pitch * widths[0]) / 2];

  spacings.forEach((spacing, i) => {
    const [a, b] = [widths[i], widths[i + 1]];

    if (spacing > spaceFrom * pitch) {
      widths[i] += Math.max(1, Math.round(spacing / pitch - 1));
      start.push(centres[i + 1] - (pitch * b) / 2);
    } else start.push((centres[i] * b + centres[i + 1] * a) / (a + b));
  });
  start.push(centres[n - 1] + (pitch * widths[n - 1]) / 2);

  const radius = Math.ceil(reach * pitch);
  const places = 2 * radius + 1;
  // The ink before each column.
  const before = [0];

  for (const ink of counts) before.push(before[before.length - 1] + ink);
  const inkBefore = (x: number) => before[Math.min(Math.max(x, 0), counts.length)];
  const outside = (ink: number) => (outsideCost * ink) / pitch ** 2;
  let best: number[] = [];
  let bestCost = Infinity;

  for (const scale of pitchScales) {
    for (const shift of shifts) {
      const first = start.map((x) => Math.round(x + shift * pitch) - radius);
      const placeCost = (cut: number, place: number) =>
        (counts[first[cut] + place] ?? 0) / pitch + offCost * ((place - radius) / pitch) ** 2;
      // The least cost of the line up to each place of the latest cut, and the cut before's place there.
      let costs = Array.from(
        { length: places },
        (_, place) => placeCost(0, place) + outside(inkBefore(first[0] + place))
      );
      const from: number[][] = [];

      for (let cut = 1; cut <= n; cut += 1) {
        const width = widths[cut - 1] * pitch * scale;
        const widthCost = half[cut - 1] ? halfWidthCost : fullWidthCost;
        const next: number[] = [];
        const back: number[] = [];

        for (let place = 0; place < places; place += 1) {
          const x = first[cut] + place - first[cut - 1];
          let least = Infinity;
          let at = 0;

          for (let last = 0; last < places && x - last >= 0.3 * width; last += 1) {
            const off = (x - last - width) / pitch;
            const cost = costs[last] + Math.min(widthCostMax, widthCost * off * off);

            if (cost < least) [least, at] = [cost, last];
          }
          next.push(least + placeCost(cut, place));
          back.push(at);
        }
        costs = next;
        from.push(back);
      }
      costs = costs.map(
        (cost, place) => cost + outside(inkBefore(counts.length) - inkBefore(first[n] + place))
      );
      const least = Math.min(...costs);
      const cost = least + n * shiftCost * shift * shift;

      if (cost < bestCost) {
        let place = costs.indexOf(least);

        bestCost = cost;
        best = [first[n] + place];
        for (let cut = n - 1; cut >= 0; cut -= 1) {
          place = from[cut][place];
          best.unshift(first[cut] + place);
        }
      }
    }
  }
  // No line of cells fits (characters read on top of each other).
  if (!best.length) return chars;
  return chars.map((char, i) => ({ ...char, x0: best[i], x1: best[i + 1] }));
}

/** What a font tells of the glyphs, in em */
export interface GlyphShapes {
  /** Where along its square a character's ink starts and ends */
  ink: (text: string) => [number, number];
  /** The text's size by its ink's height, in px */
  size?: number;
  /** Half-width characters' widths, as each of some fonts sets them */
  fonts?: ((text: string) => number)[];
}

/** How much the text's size counts for its pitch: about one more character's worth in a short line */
const sizeWeight = 0.5;
/** A line of at most this many characters is laid by its glyphs' shapes, not from the cells read */
const shortLine = 4;

/**
 * So few characters don't show their pitch, and can be read with cells far off: the pitch and start
 * where the ink the glyphs should have agrees with the line's in the most columns.
 */
function shortCells(
  chars: VnOcrChar[],
  counts: number[],
  size: number,
  ink: GlyphShapes['ink']
): VnOcrChar[] {
  const shapes = chars.map(({ text }) => ink(text));
  const first = counts.findIndex((v) => v > 0);
  let best = chars;
  let least = Infinity;

  for (let scale = 0.88; scale <= 1.2; scale += 0.02) {
    const pitch = size * scale;

    for (let start = first - 0.8 * size; start <= first + 1; start += 0.5) {
      const wanted = new Array<number>(counts.length).fill(0);
      let off = 0;

      shapes.forEach((shape, i) => {
        const [from, to] = shape;
        const at = (em: number) => Math.round(start + i * pitch + (pitch - size) / 2 + em * size);

        // Ink it should have outside the line's box.
        off += Math.max(0, -at(from)) + Math.max(0, at(to) - counts.length);
        wanted.fill(1, Math.max(0, at(from)), Math.max(0, at(to)));
      });
      counts.forEach((count, x) => (off += wanted[x] !== Number(count > 0) ? 1 : 0));
      // The usual pitch on a tie.
      off += size * (scale - 1) ** 2;
      if (off >= least) continue;
      least = off;
      best = chars.map(({ text }, i) => ({
        text,
        x0: start + i * pitch,
        x1: start + (i + 1) * pitch
      }));
    }
  }
  return best;
}

/**
 * Games set full-width text at one even pitch: the pitch and start that put the glyphs' ink where a
 * font has it in their squares, more exact than each cut by itself. Half-width stretches between
 * keep to the ends this gives them, divided as one of `fonts` sets them. A line that isn't even (a
 * proportional font) is left as it was.
 */
export function evenCells(
  read: VnOcrChar[],
  counts: number[],
  { ink, size, fonts = [] }: GlyphShapes
): VnOcrChar[] {
  const isHalf = read.map(({ text }) => /[ -~｡-ﾟ]/.test(text));
  const chars =
    size && read.length <= shortLine && !isHalf.includes(true)
      ? shortCells(read, counts, size, ink)
      : read;
  const usual = chars
    .filter((_, i) => !isHalf[i])
    .map(({ x0, x1 }) => x1 - x0)
    .sort((a, b) => a - b);
  const rough = usual[Math.floor((usual.length - 1) / 2)];

  if (!(rough > 0)) return read;
  // Each stretch's characters, with their places in it in characters (a cell may hold a space too).
  const runs: { from: number; to: number; at: number[] }[] = [];

  chars.forEach(({ x0, x1 }, i) => {
    if (isHalf[i]) return;
    const run = runs[runs.length - 1];
    const width = Math.max(1, Math.round((x1 - x0) / rough));

    if (run?.to === i) {
      run.to += 1;
      run.at.push(run.at[run.at.length - 1] + width);
    } else runs.push({ from: i, to: i + 1, at: [0, width] });
  });
  let points = runs.flatMap((run, r) =>
    run.at.slice(0, -1).flatMap((at, k) => {
      const { text, x0, x1 } = chars[run.from + k];

      const shape = ink(text);
      let a = Math.max(0, Math.round(x0));
      let b = Math.min(counts.length, Math.round(x0 + Math.min(x1 - x0, 1.2 * rough))) - 1;

      while (a <= b && !counts[a]) a += 1;
      while (b >= a && !counts[b]) b -= 1;
      return a > b ? [] : [{ r, at: at + (shape[0] + shape[1]) / 2, centre: (a + b + 1) / 2 }];
    })
  );
  const all = points.length;
  let pitch = rough;
  let starts: (number | undefined)[] = [];

  for (let round = 0; round < 3; round += 1) {
    const means = runs.map((_, r) => {
      const own = points.filter((point) => point.r === r);
      const mean = (of: (point: (typeof own)[number]) => number) =>
        own.reduce((sum, point) => sum + of(point), 0) / own.length;

      return own.length ? { at: mean((p) => p.at), centre: mean((p) => p.centre) } : undefined;
    });
    let over = size ? sizeWeight * size : 0;
    let under = size ? sizeWeight : 0;

    for (const { r, at, centre } of points) {
      over += (at - means[r]!.at) * (centre - means[r]!.centre);
      under += (at - means[r]!.at) ** 2;
    }
    if (under) pitch = over / under;
    starts = means.map((mean) => mean && mean.centre - pitch * mean.at);
    const kept = points.filter(
      ({ r, at, centre }) => Math.abs(centre - starts[r]! - pitch * at) < 0.12 * pitch
    );

    if (kept.length === points.length) break;
    points = kept;
  }
  if (points.length < 0.7 * all || !points.length || Math.abs(pitch / rough - 1) > 0.25)
    return read;
  const cells = chars.map((char) => ({ ...char }));

  runs.forEach(({ from, to, at }, r) => {
    const start = starts[r];

    if (start === undefined) return;
    for (let i = from; i < to; i += 1) {
      cells[i].x0 = start + pitch * at[i - from];
      cells[i].x1 = start + pitch * at[i - from + 1];
    }
    if (from > 0) cells[from - 1].x1 = cells[from].x0;
    if (to < cells.length) cells[to].x0 = cells[to - 1].x1;
  });

  // Half-width stretches with a full-width character on both sides.
  for (let from = 1; from < cells.length; from += 1) {
    if (!isHalf[from] || isHalf[from - 1]) continue;
    let to = from;

    while (isHalf[to]) to += 1;
    if (to === cells.length) break;
    const [left, right] = [cells[from].x0, cells[to].x0];
    let least = Infinity;

    for (const font of fonts) {
      const widths = cells.slice(from, to).map(({ text }) => font(text));
      const scale = (right - left) / widths.reduce((sum, width) => sum + width, 0);
      const cuts = [left];

      for (const width of widths) cuts.push(cuts[cuts.length - 1] + width * scale);
      const crossed = cuts
        .slice(1, -1)
        .reduce((sum, x) => sum + (counts[Math.floor(x)] ?? 0) + (counts[Math.ceil(x)] ?? 0), 0);

      if (crossed >= least) continue;
      least = crossed;
      for (let i = from; i < to; i += 1)
        [cells[i].x0, cells[i].x1] = [cuts[i - from], cuts[i - from + 1]];
    }
  }
  return cells.every(({ x0, x1 }) => x1 > x0) ? cells : read;
}

export interface ColumnGrid {
  pitch: number;
  /** The first cell's top */
  top: number;
  count: number;
}

/**
 * A vertical line's characters stand at one even pitch: the likeliest grids, those whose cuts cross
 * the least ink, best first. `rows`: the ink in each row; `size`: its extent across, about a glyph.
 */
export function columnGrids(rows: number[], size: number): ColumnGrid[] {
  const first = rows.findIndex((v) => v > 0);
  const last = rows.findLastIndex((v) => v > 0);

  if (first < 0) return [];
  // A cut in the middle of a gap rather than at a glyph's edge.
  const blur = Math.max(1, Math.round(size * 0.06));
  const near = rows.map((_, y) => {
    let sum = 0;

    for (let d = -blur; d <= blur; d += 1) sum += (blur + 1 - Math.abs(d)) * (rows[y + d] ?? 0);
    return sum / (blur + 1) ** 2;
  });
  const found: (ColumnGrid & { cost: number })[] = [];
  // Half a pixel of drift over the whole line.
  const step = size / (2 * Math.max(size, last - first));

  for (let pitch = size * 0.8; pitch <= size * 1.6; pitch += step) {
    let best: (typeof found)[number] | undefined;

    // 「 and … start low in their cells.
    for (let top = first - pitch * 0.7; top <= first + 1; top += 1) {
      const count = Math.max(1, Math.ceil((last + 1 - top) / pitch - 0.1));
      let ink = 0;

      for (let cut = 0; cut <= count; cut += 1) ink += near[Math.round(top + cut * pitch)] ?? 0;
      const cost = ink / ((count + 1) * size) + columnPitchCost * (pitch / size - 1.05) ** 2;

      if (!best || cost < best.cost) best = { pitch, top, count, cost };
    }
    if (best) found.push(best);
  }
  found.sort((a, b) => a.cost - b.cost);
  const grids: ColumnGrid[] = [];

  for (const { pitch, top, count } of found) {
    if (grids.length === gridsMax) break;
    // The same cells as a better one's, give or take a fifth of a character.
    const same = grids.some(
      (grid) =>
        Math.abs(grid.top - top) < 0.2 * size &&
        Math.abs(grid.top - top + count * (grid.pitch - pitch)) < 0.2 * size
    );

    if (!same) grids.push({ pitch, top, count });
  }
  return grids;
}
