/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import loadCbz from './cbz/load-cbz';
import loadEpub from './epub/load-epub';
import { formatOf } from './formats';
import loadHtmlz from './htmlz/load-htmlz';
import loadTxt from './txt/load-txt';
import type { LoadData } from './types';

/** Loads a book or manga file by its extension (`ext` overrides the file name's); anything else loads as HTMLZ. */
export function loadBookFile(
  file: File,
  document: Document,
  lastBookModified: number,
  {
    ext = formatOf(file.name)?.ext,
    cancelSignal
  }: { ext?: string; cancelSignal?: AbortSignal } = {}
): Promise<LoadData> {
  switch (ext) {
    case 'epub':
      return loadEpub(file, document, lastBookModified);
    case 'txt':
      return loadTxt(file, lastBookModified);
    case 'cbz':
    case 'zip':
      return loadCbz(file, lastBookModified, cancelSignal);
    default:
      return loadHtmlz(file, document, lastBookModified);
  }
}
