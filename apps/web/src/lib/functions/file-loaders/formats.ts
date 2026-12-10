/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Not part of upstream: the one list of media files the library imports. Pickers' `accept`,
 * import errors and the loader switch come from it; its book and manga extensions match the
 * server's import service (`FORMATS` in server/import/service.py, checked by formats.test.ts).
 * The switch is load-book-file.ts, so pickers don't pull in the loaders.
 */

export type MediaKind = 'book' | 'manga' | 'vn' | 'mokuro';

export interface MediaFormat {
  ext: string;
  kind: MediaKind;
  mime?: string;
  label: string;
}

export const mediaFormats: MediaFormat[] = [
  { ext: 'epub', kind: 'book', mime: 'application/epub+zip', label: 'EPUB' },
  { ext: 'htmlz', kind: 'book', label: 'HTMLZ' },
  { ext: 'txt', kind: 'book', mime: 'text/plain', label: 'TXT' },
  { ext: 'cbz', kind: 'manga', label: 'CBZ' },
  // Manga, or a visual novel's game ZIP: loadCbz (findVnRoot) and vn-upload.ts tell them apart.
  { ext: 'zip', kind: 'manga', label: 'ZIP' },
  // A manga's text, imported beside its CBZ (mokuro.ts).
  { ext: 'mokuro', kind: 'mokuro', label: 'mokuro' }
];

/** The format of a file name by its extension, any case. */
export function formatOf(name: string) {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();

  return name.includes('.') ? mediaFormats.find((format) => format.ext === ext) : undefined;
}

function formatsOf(kinds: MediaKind[]) {
  return mediaFormats.filter((format) => kinds.includes(format.kind));
}

/** The `accept` of a file input for these kinds. */
export function acceptFor(kinds: MediaKind[]) {
  return formatsOf(kinds)
    .flatMap((format) => [...(format.mime ? [format.mime] : []), `.${format.ext}`])
    .join(',');
}

/** "EPUB, HTMLZ, TXT, CBZ or ZIP" */
export function formatList(kinds: MediaKind[]) {
  const labels = formatsOf(kinds).map((format) => format.label);

  return labels.length > 1
    ? `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1]}`
    : labels.join('');
}
