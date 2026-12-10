/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { acceptFor, formatList, formatOf, mediaFormats } from './formats';

describe('media formats', () => {
  it('finds a format by extension in any case', () => {
    expect(formatOf('a.EPUB')?.kind).toBe('book');
    expect(formatOf('dir.x/b.cbz')?.kind).toBe('manga');
    expect(formatOf('c.mokuro')?.kind).toBe('mokuro');
    expect(formatOf('d.pdf')).toBeUndefined();
    expect(formatOf('epub')).toBeUndefined();
  });

  it('builds accept values and format lists', () => {
    expect(acceptFor(['book'])).toBe('application/epub+zip,.epub,.htmlz,text/plain,.txt');
    expect(acceptFor(['manga', 'mokuro'])).toBe('.cbz,.zip,.mokuro');
    expect(formatList(['book', 'manga'])).toBe('EPUB, HTMLZ, TXT, CBZ or ZIP');
    expect(formatList(['mokuro'])).toBe('mokuro');
    expect(en['library.importFilesHint']).toContain(formatList(['book', 'manga']));
    expect(en['library.importFilesHintCalibre']).toBe(formatList(['book', 'manga']));
  });

  it('matches the server import service', () => {
    const service = readFileSync(resolve(process.cwd(), '../../server/import/service.py'), 'utf8');
    const tuple = (name: string) =>
      [...service.match(new RegExp(`^${name} = \\(([^)]*)\\)`, 'm'))![1].matchAll(/'(\w+)'/g)]
        .map((m) => m[1])
        .sort();
    const exts = (...kinds: string[]) =>
      mediaFormats
        .filter((format) => kinds.includes(format.kind))
        .map((format) => format.ext)
        .sort();

    expect(exts('book', 'manga')).toEqual(tuple('FORMATS'));
    expect(exts('manga')).toEqual(tuple('MANGA_FORMATS'));
  });
});
