/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Every book's highlights kept in this browser, for the Highlights page (/highlights).
 * Restates annotations.ts's ownership rules (isOwnedByOther, heldKey): keep them in step.
 * Not part of upstream.
 */

import { readerDb } from '$lib/data/reader-db';
import {
  highlightsToMarkdown,
  mergeHighlights,
  type Highlight
} from '$lib/data/reader/annotations';

export interface BookHighlights {
  title: string;
  highlights: Highlight[];
}

/** Every book's highlights kept in this browser for `owner` (the account id, '' signed out). */
export async function allHighlights(owner: string): Promise<BookHighlights[]> {
  const records = await (await readerDb()).getAll('annotations');
  const newest = (book: BookHighlights) => Math.max(...book.highlights.map((h) => h.modified));
  const books = new Map<string, Highlight[]>();

  records.forEach((record) => {
    if (!Array.isArray(record?.highlights) || typeof record.title !== 'string') return;

    // A held copy (`title\0account`) waits for that account while another sign-in state holds the book.
    const held = record.title.indexOf('\0');
    const title = held < 0 ? record.title : record.title.slice(0, held);
    const account = held < 0 ? record.account : record.title.slice(held + 1);

    // Another account's record isn't ours.
    if (account !== undefined && account !== owner) return;

    books.set(title, mergeHighlights(books.get(title) ?? [], record.highlights));
  });

  return [...books]
    .map(([title, highlights]) => ({
      title,
      highlights: highlights
        .filter((h) => !h.deleted)
        .sort((a, b) => a.start - b.start || a.created - b.created)
    }))
    .filter((book) => book.highlights.length)
    .sort((a, b) => newest(b) - newest(a));
}

export function allHighlightsMarkdown(books: BookHighlights[]): string {
  return books.map((book) => highlightsToMarkdown(book.title, book.highlights)).join('\n');
}
