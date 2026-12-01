/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { BlobReader, BlobWriter, ZipReader, type FileEntry } from '@zip.js/zip.js';
import type { LoadData } from '../types';
import { assertMemberSize, getMimeTypeFromName } from '../htmlz/extract-htmlz';
import { mangaElementHtml, sortPages } from '$lib/data/manga/manga';
import { findVnRoot } from '$lib/data/vn/vn';
import loadVn from '../vn/load-vn';

/**
 * Manga as a book: the pages are its blobs, in reading order in elementHtml. A zip holding
 * an ONScripter script is a visual novel instead.
 */
export default async function loadCbz(
  file: File,
  lastBookModified: number,
  cancelSignal?: AbortSignal
): Promise<LoadData> {
  const reader = new ZipReader(new BlobReader(file));
  const allEntries = await reader.getEntries();
  const vnRoot = findVnRoot(
    allEntries.filter((entry) => !entry.directory).map((entry) => entry.filename)
  );

  if (vnRoot !== undefined) {
    try {
      return await loadVn(file, allEntries, vnRoot, lastBookModified, cancelSignal);
    } finally {
      await reader.close();
    }
  }

  const entries = allEntries.filter(
    (entry): entry is FileEntry =>
      !entry.directory &&
      !!getMimeTypeFromName(entry.filename) &&
      !entry.filename.includes('__MACOSX/') &&
      !entry.filename.split('/').pop()!.startsWith('.')
  );
  const blobs: Record<string, Blob> = {};

  // Per page: a long CBZ is fine however big the whole file is.
  entries.forEach(assertMemberSize);

  for (const entry of entries) {
    blobs[entry.filename] = await entry.getData(
      new BlobWriter(getMimeTypeFromName(entry.filename))
    );
  }

  await reader.close();

  const pages = sortPages(Object.keys(blobs));

  if (!pages.length) {
    throw new Error(`${file.name} contains no images`);
  }

  return {
    title: file.name.replace(/\.(?:cbz|zip)$/i, ''),
    styleSheet: '',
    elementHtml: mangaElementHtml(pages),
    blobs,
    coverImage: blobs[pages[0]],
    hasThumb: true,
    characters: pages.length,
    lastBookModified,
    lastBookOpen: 0
  };
}
