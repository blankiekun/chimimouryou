/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/** CSS pixels in a unit; any other (%, em) says nothing about a picture on its own. */
const units: Record<string, number> = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4
};

/**
 * An SVG's size as browsers give it (`naturalWidth`), read from its root tag: `createImageBitmap`
 * takes no SVG files, and the dictionary worker has no `Image` or `DOMParser`. Not part of upstream.
 */
export function svgSize(text: string) {
  const root = /<(?:[\w-]+:)?svg(?=[\s>/])(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(
    text.replace(/<!--[\s\S]*?-->/g, '')
  )?.[0];
  if (!root) throw new Error('Not an SVG');

  const attribute = (name: string) =>
    new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(root)?.slice(1).join('').trim();
  const length = (name: string) => {
    const [, value, unit] =
      /^\+?([\d.]+(?:e[+-]?\d+)?)([a-z]*)$/i.exec(attribute(name) ?? '') ?? [];
    return Number(value) * units[unit?.toLowerCase()] || undefined;
  };
  const [, , boxWidth, boxHeight] = (attribute('viewBox') ?? '').split(/[\s,]+/).map(Number);
  const ratio = boxWidth > 0 && boxHeight > 0 ? boxWidth / boxHeight : undefined;
  let width = length('width');
  let height = length('height');

  if (ratio) {
    // Neither: as large as fits CSS's default box for pictures, 300 × 150.
    if (!width && !height) width = Math.min(300, 150 * ratio);
    width ??= height! * ratio;
    height ??= width / ratio;
  }
  return { width: Math.round(width ?? 300), height: Math.round(height ?? 150) };
}
