/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { describe, expect, it } from 'vitest';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { getMedia, importDictionary } from './dictionary-engine';
import { svgSize } from './svg-size';

// It fails when: a dictionary with an SVG image doesn't import, or its file isn't kept as it was;
// the size read from the markup isn't the one the browser gives the picture (no width or height, one
// of them, units, percentages, a viewBox with commas or an offset, a stroke-width or a comment
// taken for the size); a file that is no SVG gets a size.

const xmlns = 'xmlns="http://www.w3.org/2000/svg"';
const shape = '<rect width="7" height="7"/></svg>';
/** As Illustrator writes them: no width or height */
const illustrator = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 25.1.0, <svg width="5" height="5"> -->
<svg version="1.0" id="レイヤー_1" ${xmlns} x="0px"
\t y="0px" viewBox="0 0 1024 512" style="enable-background:new 0 0 1024 512;" xml:space="preserve">
${shape}`;

const pictures: Record<string, string> = {
  'a viewBox only': illustrator,
  'a tall viewBox': `<svg ${xmlns} viewBox="0 0 10 40">${shape}`,
  'width and height': `<svg ${xmlns} width="40" height="30px" viewBox="0 0 10 10">${shape}`,
  points: `<svg ${xmlns} width="96.000000pt" height="48pt" viewBox="0 0 96 48">${shape}`,
  'width only': `<svg ${xmlns} width='80' viewBox='0,0,20,10'>${shape}`,
  'height only': `<svg ${xmlns} height="80" viewBox="-5 -5 20 10">${shape}`,
  percentages: `<svg ${xmlns} width="100%" height="100%" viewBox="0 0 30 30">${shape}`,
  'a stroke-width': `<svg ${xmlns} stroke-width="3" viewBox="0 0 60 30">${shape}`,
  'no size at all': `<svg ${xmlns}>${shape}`
};

async function shownSize(svg: string) {
  const image = new Image();
  image.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  await image.decode();
  URL.revokeObjectURL(image.src);
  return [image.naturalWidth, image.naturalHeight];
}

describe('SVG images in dictionaries', () => {
  it.each(Object.entries(pictures))('has the browser’s size: %s', async (_name, svg) => {
    const { width, height } = svgSize(svg);
    expect([width, height]).toEqual(await shownSize(svg));
  });

  it('refuses a file that is no SVG', () => {
    expect(() => svgSize('<html><body>Not found</body></html>')).toThrow();
  });

  it('imports a dictionary with one and keeps the file', async () => {
    const image = { tag: 'img', path: 'gaiji/参照.svg' };
    const files = {
      'index.json': JSON.stringify({ title: 'SVG', revision: '1', format: 3 }),
      'term_bank_1.json': JSON.stringify([
        ['あ', 'あ', '', '', 0, [{ type: 'structured-content', content: image }], 1, '']
      ]),
      [image.path]: illustrator
    };
    const writer = new ZipWriter(new Uint8ArrayWriter());
    for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text));
    const archive = ((await writer.close()) as Uint8Array).slice().buffer as ArrayBuffer;

    const { result, errors } = await importDictionary(archive, () => {});
    expect(errors).toEqual([]);
    expect(result?.counts?.media.total).toBe(1);
    expect(await (await getMedia(image.path, 'SVG'))?.text()).toBe(illustrator);
  });
});
