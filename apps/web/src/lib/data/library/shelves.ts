/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Shelves the reader makes in the library ("To read in winter"): each title's shelf names, by title
 * like the title status and merged per title between devices. A shelf exists while a title is on it.
 * Not part of upstream.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { writableObjectLocalStorageSubject } from '$lib/data/internal/writable-object-local-storage-subject';
import { isRecord, strings } from '$lib/data/setting-parsers';
import { offerUndo } from '$lib/data/undo-toast';
import { tr } from '$lib/i18n';

type Shelves = Record<string, string[]>;

export const bookShelves$ = writableObjectLocalStorageSubject<Shelves>()(
  'bookShelves',
  {},
  (value) =>
    isRecord(value) && Object.values(value).every((names) => strings(names))
      ? (value as Shelves)
      : undefined
);

export const shelvesOf = (shelves: Shelves, title: string) =>
  Object.hasOwn(shelves, title) ? shelves[title] : [];

export const shelfNames = (shelves: Shelves) =>
  [...new Set(Object.values(shelves).flat())].sort((a, b) => a.localeCompare(b, 'ja'));

export function withShelves(card: BookCardProps, shelves: Shelves) {
  const names = shelvesOf(shelves, card.title);

  return names.length ? { ...card, shelves: names } : card;
}

/** Changes these titles' shelves; a title on none has no entry. */
function change(titles: string[], names: (now: string[]) => string[]) {
  const next = { ...bookShelves$.getValue() };

  titles.forEach((title) => {
    const shelves = [...new Set(names(shelvesOf(next, title)))].sort((a, b) =>
      a.localeCompare(b, 'ja')
    );

    if (shelves.length) next[title] = shelves;
    else delete next[title];
  });
  bookShelves$.next(next);
}

export function setOnShelf(titles: string[], shelf: string, on: boolean) {
  change(titles, (now) => (on ? [...now, shelf] : now.filter((name) => name !== shelf)));
}

const titlesOn = (shelf: string) =>
  Object.entries(bookShelves$.getValue())
    .filter(([, names]) => names.includes(shelf))
    .map(([title]) => title);

/** Onto an existing shelf's name: the two become one. */
export function renameShelf(shelf: string, name: string) {
  change(titlesOn(shelf), (now) => now.map((other) => (other === shelf ? name : other)));
}

/** The shelf only, its titles stay in the library; an Undo toast brings it back. */
export function deleteShelf(shelf: string) {
  const titles = titlesOn(shelf);

  setOnShelf(titles, shelf, false);
  offerUndo({
    message: tr('undo.deletedShelf', { shelf }),
    undo: () => setOnShelf(titles, shelf, true)
  });
}
