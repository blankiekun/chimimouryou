/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * A title's whole text as plain text, furigana left out, for work over the library (the tags of
 * library-tools.ts). From the copy in this browser, else read from the library's source without
 * keeping it. Manga have theirs from mokuro. Not part of upstream.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { bookContent } from '$lib/data/book-content';
import { keptMokuro, loadMokuro, mokuroPlainText } from '$lib/data/manga/mokuro';
import { MergeMode } from '$lib/data/merge-mode';
import { downloadCalibreBook, loadCalibreCatalog } from '$lib/data/remote/calibre';
import { ownStorageHandler } from '$lib/data/storage/storage-handler-factory';
import { StorageKey } from '$lib/data/storage/storage-types';
import { database } from '$lib/data/store';
import { coreText } from '$lib/functions/analysis/core';
import { loadBookFile } from '$lib/functions/file-loaders/load-book-file';
import { ReplicationSaveBehavior } from '$lib/functions/replication/replication-options';

async function mangaText({ title, calibreId }: BookCardProps) {
  const text =
    (await keptMokuro(title)) ??
    (calibreId === undefined ? undefined : await loadMokuro(calibreId));

  return text ? mokuroPlainText(text) : '';
}

/** The book as its source has it, not saved here. */
async function sourceBook({ title }: BookCardProps, source: StorageKey) {
  if (source === StorageKey.CALIBRE) {
    const book = (await loadCalibreCatalog()).find((found) => found.title === title);

    return (
      book &&
      loadBookFile(await downloadCalibreBook(book), document, 0, {
        ext: book.format.toLowerCase()
      })
    );
  }
  if (source === StorageKey.BROWSER) return undefined;

  const handler = ownStorageHandler(window, source);

  handler.updateSettings(
    window,
    true,
    ReplicationSaveBehavior.NewOnly,
    MergeMode.MERGE,
    MergeMode.MERGE,
    false,
    true,
    ''
  );
  handler.startContext({ title, imagePath: '' });

  const book = await handler.getBook();

  return book instanceof File ? undefined : book;
}

/** '' for a title without text: a manga without mokuro's, a visual novel. */
export async function bookPlainText(card: BookCardProps, source: StorageKey) {
  if (card.vn) return '';
  if (card.manga) return mangaText(card);

  const stored = await database.getDataByTitle(card.title);
  const book = stored?.elementHtml ? stored : await sourceBook(card, source);
  const content = book && bookContent(book);

  if (content?.kind === 'manga') return mangaText(card);

  return content?.kind === 'book'
    ? coreText(content.html)
        .replace(/\s*\n\s*/g, '\n')
        .trim()
    : '';
}
