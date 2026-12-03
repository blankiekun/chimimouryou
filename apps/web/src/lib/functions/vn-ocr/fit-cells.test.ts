/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { describe, expect, it } from 'vitest';
import { columnGrids, evenCells, fitCells } from './fit-cells';

const size = 20;

/** Column ink of glyphs given as [start, end) strokes in their square, and the recognizer's cells, `off` px late. */
function line(text: string, strokes: Record<string, [number, number][]>, off: number) {
  const counts = new Array<number>(text.length * size).fill(0);

  [...text].forEach((ch, i) =>
    (strokes[ch] ?? [[1, 19]]).forEach(([from, to]) =>
      counts.fill(8, i * size + from, i * size + to)
    )
  );
  const chars = [...text].map((ch, i) => ({
    text: ch,
    x0: i * size + off,
    x1: (i + 1) * size + off
  }));

  return { counts, chars };
}

describe('fitCells', () => {
  it('keeps に and 飲 whole when other glyphs touch', () => {
    const { counts, chars } = line(
      '吸い飲みの口腔に滑り',
      {
        に: [
          [1, 5],
          [9, 19]
        ],
        飲: [
          [1, 9],
          [11, 19]
        ]
      },
      5
    );

    // み and の touch, and so do 口 and 腔: no blank between them.
    counts.fill(2, 4 * size - 1, 4 * size + 1);
    counts.fill(2, 6 * size - 1, 6 * size + 1);
    fitCells(chars, counts).forEach(({ x0, x1 }, i) => {
      expect(Math.abs(x0 - i * size)).toBeLessThanOrEqual(2);
      expect(Math.abs(x1 - (i + 1) * size)).toBeLessThanOrEqual(2);
    });
  });

  it('gives a space the OCR left out to the character before it', () => {
    const { counts, chars } = line('聞いてる　さっきから', { '　': [] }, 4);
    const read = chars.filter(({ text }) => text !== '　');

    // The recognizer's cells tile the line: the two beside the space meet in its middle.
    read[3] = { ...read[3], x1: read[3].x1 + size / 2 };
    read[4] = { ...read[4], x0: read[4].x0 - size / 2 };
    const starts = fitCells(read, counts).map(({ x0 }) => Math.round(x0 / size));

    expect(starts).toEqual([0, 1, 2, 3, 5, 6, 7, 8, 9]);
  });

  it('leaves a line of one character as read', () => {
    const chars = [{ text: 'え', x0: 2, x1: 20 }];

    expect(fitCells(chars, new Array(22).fill(3))).toEqual(chars);
  });
});

describe('columnGrids', () => {
  // Catches: a whole-pixel pitch, whose cuts drift into the glyphs down a long column.
  it('finds a column’s pitch to a fraction of a pixel', () => {
    const pitch = 19.4;
    const rows = new Array<number>(440).fill(0);

    for (let i = 0; i < 21; i += 1)
      // Every third glyph has a gap inside, as 二 does.
      for (let y = 1; y < 18.4; y += 1)
        if (i % 3 || y < 5 || y > 12) rows[Math.round(8 + i * pitch + y)] = 9;
    const [best] = columnGrids(rows, 18);

    expect(best.count).toBe(21);
    for (const cell of [0, 10, 20])
      expect(Math.abs(best.top + cell * best.pitch - (8 + cell * pitch))).toBeLessThan(2);
  });
});

describe('evenCells', () => {
  /** Where each glyph's ink is in its square: 。 at its left, the rest with a little blank around. */
  const ink = (text: string): [number, number] => (text === '。' ? [0.08, 0.36] : [0.08, 0.92]);
  const inked = (text: string, pitch: number, from: number) => {
    const counts = new Array<number>(Math.ceil(from + pitch * text.length) + 4).fill(0);

    [...text].forEach((ch, i) => {
      const [a, b] = ink(ch);

      for (let x = Math.round(from + (i + a) * pitch); x < from + (i + b) * pitch; x += 1)
        counts[x] = 8;
    });
    return counts;
  };
  const starts = (text: string, read: number[], pitch: number, from: number) =>
    evenCells(
      [...text].map((ch, i) => ({ text: ch, x0: read[i], x1: read[i + 1] })),
      inked(text, pitch, from),
      { ink, size: pitch }
    ).map(({ x0 }, i) => Math.abs(x0 - from - i * pitch));

  it('puts the cells on the line’s pitch, two that share a cell too', () => {
    const text = '古い神社の前で待つ。';
    // Each a few px off; つ and 。 read as one.
    const read = [...text].map((_, i) => 5 + i * 22.6 + (i % 3) - 1);

    read[9] = read[8] + 11;
    read.push(read[8] + 22);
    // 。 was read half a character off, 11 px.
    expect(Math.max(...starts(text, read, 22.6, 5))).toBeLessThan(3);
  });

  it('lays a short line by its glyphs, whatever its cells were', () => {
    expect(Math.max(...starts('はい。', [5, 19, 32, 45], 24, 5))).toBeLessThan(1.5);
  });

  it('leaves a line of uneven widths as read', () => {
    const chars = [...'漢字仮名交文'].map((ch, i) => ({
      text: ch,
      x0: i * i * 6,
      x1: (i + 1) ** 2 * 6
    }));
    const counts = new Array<number>(216).fill(0);

    chars.forEach(({ x0, x1 }) => counts.fill(8, x0 + 1, x1 - 1));
    expect(evenCells(chars, counts, { ink })).toEqual(chars);
  });
});
