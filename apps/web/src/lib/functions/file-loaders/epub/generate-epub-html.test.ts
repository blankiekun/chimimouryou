/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { importHTMLFixMode$ } from '$lib/data/store';
import { ImportHTMLFixMode } from '$lib/data/import-html-fix-mode';
import buildDummyBookImage from '../utils/build-dummy-book-image';
import generateEpubHtml from './generate-epub-html';
import type { EpubContent } from './types';

/** One chapter at `href`; `data` keys are relative to the OPF, as extract-epub.ts gives them. */
function generate(href: string, html: string, data: Record<string, string | Blob> = {}) {
  const contents = {
    package: {
      manifest: {
        item: [{ '@_id': 'c1', '@_href': href, '@_media-type': 'application/xhtml+xml' }]
      },
      spine: { itemref: [{ '@_idref': 'c1' }] }
    }
  } as unknown as EpubContent;

  return generateEpubHtml({ ...data, [href]: html }, contents, document).element;
}

afterEach(() => importHTMLFixMode$.next(ImportHTMLFixMode.OFF));

describe('generateEpubHtml', () => {
  it('gives every stored picture its own dummy URL, whatever the folders and names', () => {
    const element = generate(
      'text/ch1.xhtml',
      '<html><body><p>本文</p><img src="../image/1.jpg"><img src="../image/11.jpg"><img src="../x.jpg"></body></html>',
      { 'image/1.jpg': new Blob(['a']), 'image/11.jpg': new Blob(['b']), 'x.jpg': new Blob(['c']) }
    );

    expect([...element.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([
      buildDummyBookImage('image/1.jpg'),
      buildDummyBookImage('image/11.jpg'),
      buildDummyBookImage('x.jpg')
    ]);
  });

  it('decodes astral entities in Extended mode and keeps markup entities as text', () => {
    importHTMLFixMode$.next(ImportHTMLFixMode.EXTENDED);

    const element = generate(
      'ch1.xhtml',
      '<html><body><p>&#x20B9F;る &#60;br&#62; &#38;</p></body></html>'
    );

    expect(element.querySelector('p')?.textContent).toBe('𠮟る <br> &');
  });
});
