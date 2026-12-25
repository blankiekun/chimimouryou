/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { TextReader, Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { OptionsUtil } from '$lib/vendor/yomitan/data/options-util';
import type { TermDictionaryEntry } from '$lib/vendor/yomitan/types/dictionary';
import { DictionaryStore } from './collection-store';
import {
  deleteAllDictionaries,
  getMedia,
  importDictionary,
  listDictionaries,
  lookup
} from './dictionary-engine';
import { svgSize } from './svg-size';

// Imports of dictionaries with something wrong in them, in a real browser (its image decoder and
// IndexedDB). It fails when:
// - one bad part (an image that is missing, corrupt, of an unknown type or no image at all; an entry
//   or a definition the format doesn't know; an empty stylesheet) takes the other words with it;
// - what was left out isn't said, or is said once per use instead of once;
// - a missing character image leaves no trace in the definition;
// - an import that breaks off leaves a half-filled dictionary, or blocks trying again;
// - one left by an older version blocks importing it again;
// - importing an installed dictionary again changes the installed one;
// - an SVG doesn't import, isn't kept as it was, or gets another size than the browser gives it.

const title = '壊れた辞典';
const xmlns = 'xmlns="http://www.w3.org/2000/svg"';
const shape = '<rect width="7" height="7"/></svg>';
/** As Illustrator writes them: no width or height */
const illustrator = `<?xml version="1.0" encoding="utf-8"?>
<!-- Generator: Adobe Illustrator 25.1.0, <svg width="5" height="5"> -->
<svg version="1.0" id="レイヤー_1" ${xmlns} x="0px"
\t y="0px" viewBox="0 0 1024 512" style="enable-background:new 0 0 1024 512;" xml:space="preserve">
${shape}`;

type Row = unknown[];

const row = (word: string, ...definitions: unknown[]): Row => [
  word,
  '',
  '',
  '',
  0,
  definitions,
  1,
  ''
];
const image = (path: string, more = {}) => ({
  type: 'structured-content',
  content: ['見出し', { tag: 'img', path, ...more }]
});

async function png() {
  const canvas = new OffscreenCanvas(8, 6);
  canvas.getContext('2d')!.fillRect(0, 0, 8, 6);
  return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
}

async function zip(rows: Row[], files: Record<string, string | Uint8Array> = {}) {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  const all = {
    'index.json': JSON.stringify({ title, revision: '1', format: 3 }),
    'term_bank_1.json': JSON.stringify(rows),
    ...files
  };
  for (const [name, content] of Object.entries(all)) {
    await writer.add(
      name,
      typeof content === 'string' ? new TextReader(content) : new Uint8ArrayReader(content)
    );
  }
  return ((await writer.close()) as Uint8Array).slice().buffer as ArrayBuffer;
}

const load = (archive: ArrayBuffer) => importDictionary(archive, () => {});

/** The word's definitions as the popup gets them; undefined when the word isn't found */
async function definitions(word: string) {
  const util = new OptionsUtil();
  await util.prepare();
  const { options } = util.getDefault().profiles[0];
  options.dictionaries = [
    {
      name: title,
      alias: title,
      enabled: true,
      allowSecondarySearches: false,
      definitionsCollapsible: 'not-collapsible',
      partsOfSpeechFilter: true,
      useDeinflections: true,
      styles: ''
    }
  ];
  const { dictionaryEntries } = await lookup(word, options);
  return (dictionaryEntries as TermDictionaryEntry[])[0]?.definitions.flatMap(
    ({ entries }) => entries
  );
}

afterEach(() => deleteAllDictionaries());

describe('a dictionary with something wrong in it', () => {
  it.each([
    ['missing from the zip', 'gaiji/無い.png', {}],
    [
      'a corrupt PNG',
      'gaiji/壊.png',
      { 'gaiji/壊.png': new Uint8Array([137, 80, 78, 71, 1, 2, 3]) }
    ],
    ['empty', 'gaiji/空.png', { 'gaiji/空.png': new Uint8Array() }],
    ['of an unknown type', 'gaiji/字.heic', { 'gaiji/字.heic': new Uint8Array([1, 2, 3]) }],
    ['a web page named .svg', 'gaiji/字.svg', { 'gaiji/字.svg': '<html>Not found</html>' }]
  ])('keeps every word when an image is %s', async (_what, path, files) => {
    const good = await png();
    const { result, errors } = await load(
      await zip(
        [
          row('最初', 'first'),
          row('途中', image(path), 'middle'),
          row('再度', image(path)),
          row('最後', image('good.png'), 'last')
        ],
        { ...files, 'good.png': good }
      )
    );

    expect(result?.counts?.terms.total).toBe(4);
    expect(await definitions('最初')).toEqual(['first']);
    expect(await definitions('途中')).toContain('middle');
    expect(await definitions('最後')).toContain('last');
    expect((await getMedia('good.png', title))?.size).toBe(good.length);
    // Said once, with the file's name, though two words use it.
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(path);
    // The character that isn't there is marked, not silently gone from the sentence.
    expect(JSON.stringify(await definitions('再度'))).toContain('〓');
  });

  it('shows the image’s own description in its place when it has one', async () => {
    await load(await zip([row('参照', image('無い.png', { alt: '→' }))]));
    const shown = JSON.stringify(await definitions('参照'));
    expect(shown).toContain('→');
    expect(shown).not.toContain('〓');
  });

  it('leaves out only the entries and definitions it can’t read, and says how many', async () => {
    const { result, errors } = await load(
      await zip([
        row('前', 'before'),
        ['壊', null, '', '', 0, null, 1, ''],
        ['短'],
        row('半分', { type: 'hologram', data: 1 }, 'readable'),
        row('後', 'after')
      ])
    );
    expect(result?.counts?.terms.total).toBe(3);
    expect(await definitions('前')).toEqual(['before']);
    expect(await definitions('半分')).toEqual(['readable']);
    expect(await definitions('後')).toEqual(['after']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('3');
    expect(errors[0]).toContain('term_bank_1.json');
  });

  it('imports with an empty stylesheet', async () => {
    const { result } = await load(await zip([row('猫', 'cat')], { 'styles.css': '' }));
    expect(result?.title).toBe(title);
    expect(await definitions('猫')).toEqual(['cat']);
  });
});

describe('an import that can’t finish', () => {
  it('keeps nothing of a truncated word list, and the good file imports after it', async () => {
    const cut = await zip([row('猫', 'cat')], { 'term_bank_2.json': '[["犬","いぬ","","",0,["do' });
    await expect(load(cut)).rejects.toThrow('term_bank_2.json');
    expect(await listDictionaries()).toEqual([]);

    const { errors } = await load(await zip([row('猫', 'cat')]));
    expect(errors).toEqual([]);
    expect(await definitions('猫')).toEqual(['cat']);
  });

  it('keeps nothing when it breaks off among the words, and can be tried again', async () => {
    const archive = await zip([row('猫', 'cat')], {
      'term_bank_2.json': JSON.stringify([row('犬', 'dog')])
    });
    let calls = 0;
    // Breaks once the first words are stored.
    const broken = await importDictionary(archive, (done) => {
      if (done > 1000 && (calls += 1) === 1) throw new Error('broken off');
    });
    expect(broken.errors.join()).toContain('broken off');
    expect(broken.result).toBeNull();
    expect(await listDictionaries()).toEqual([]);
    expect(await definitions('猫')).toBeUndefined();

    const again = await load(archive);
    expect(again.errors).toEqual([]);
    expect(await definitions('犬')).toEqual(['dog']);
  });

  it('replaces the half-filled dictionary an older version left', async () => {
    const store = new DictionaryStore();
    await store.prepare();
    const left = { title, revision: '1', version: 3, importSuccess: false, styles: '' };
    await store.bulkAdd('dictionaries', [left] as never, 0, 1);
    await store.close();

    const { result, errors } = await load(await zip([row('猫', 'cat')]));
    expect(errors).toEqual([]);
    expect(result?.importSuccess).toBe(true);
    expect(await listDictionaries()).toHaveLength(1);
    expect(await definitions('猫')).toEqual(['cat']);
  });

  it('leaves an installed dictionary alone when it is imported again', async () => {
    await load(await zip([row('猫', 'cat')]));
    const { result, errors } = await load(await zip([row('猫', 'changed')]));
    expect(result).toBeNull();
    expect(errors[0]).toContain('already imported');
    expect(await definitions('猫')).toEqual(['cat']);
  });
});

describe('SVG images', () => {
  it('import, and the file is kept as it was', async () => {
    const { errors } = await load(
      await zip([row('あ', image('gaiji/参照.svg'))], { 'gaiji/参照.svg': illustrator })
    );
    expect(errors).toEqual([]);
    expect(await (await getMedia('gaiji/参照.svg', title))?.text()).toBe(illustrator);
  });

  it.each(
    Object.entries({
      'a viewBox only': illustrator,
      'a tall viewBox': `<svg ${xmlns} viewBox="0 0 10 40">${shape}`,
      'width and height': `<svg ${xmlns} width="40" height="30px" viewBox="0 0 10 10">${shape}`,
      points: `<svg ${xmlns} width="96.000000pt" height="48pt" viewBox="0 0 96 48">${shape}`,
      'width only': `<svg ${xmlns} width='80' viewBox='0,0,20,10'>${shape}`,
      'height only': `<svg ${xmlns} height="80" viewBox="-5 -5 20 10">${shape}`,
      percentages: `<svg ${xmlns} width="100%" height="100%" viewBox="0 0 30 30">${shape}`,
      'a stroke-width': `<svg ${xmlns} stroke-width="3" viewBox="0 0 60 30">${shape}`,
      'no size at all': `<svg ${xmlns}>${shape}`
    })
  )('have the browser’s size: %s', async (_name, svg) => {
    const shown = new Image();
    shown.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    await shown.decode();
    expect(svgSize(svg)).toEqual({ width: shown.naturalWidth, height: shown.naturalHeight });
  });
});
