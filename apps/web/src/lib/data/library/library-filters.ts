/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { matchKey } from '$lib/data/discord/discord-covers';
import { levelGroup, levelGroupKey } from '$lib/data/difficulty/difficulty';
import type { MessageKey } from '$lib/i18n';

export interface LibraryFilter {
  key: string;
  label: MessageKey;
  test: (card: BookCardProps, now: number) => boolean;
}

export interface LibraryFilterSection {
  key: string;
  label: MessageKey;
  filters: LibraryFilter[];
}

const dayMs = 24 * 60 * 60 * 1000;
const completedThreshold = 0.995;

export function isFinished(card: BookCardProps) {
  return card.status ? card.status === 'finished' : card.progress >= completedThreshold;
}

/** Its place is past the start and before the end, whatever its status says. */
export function isPartRead(card: BookCardProps) {
  return card.progress > 0 && card.progress < completedThreshold;
}

/** Being read: started, not finished, and not set to On hold or Dropped. */
export function isReading(card: BookCardProps) {
  return !card.status && isPartRead(card);
}

/**
 * A card's percentage: "<1%" once started, as long visual novels stay there for hours, and '' for
 * a Windows game whose length isn't known (its progress only says it was started).
 */
export function percentLabel(card: BookCardProps) {
  if (card.vn && !card.characters && isPartRead(card)) return '';
  if (card.progress > 0 && card.progress < 0.01) return '<1%';

  return `${Math.round((card.progress || 0) * 100)}%`;
}

export const allBooksFilter: LibraryFilter = {
  key: 'all',
  label: 'library.allBooks',
  test: () => true
};

export const libraryFilterSections: LibraryFilterSection[] = [
  {
    key: 'type',
    label: 'library.type',
    filters: [
      { key: 'books', label: 'library.books', test: (card) => !card.manga && !card.vn },
      { key: 'manga', label: 'library.manga', test: (card) => !!card.manga },
      { key: 'vn', label: 'library.vn', test: (card) => !!card.vn }
    ]
  },
  {
    key: 'status',
    label: 'library.status',
    filters: [
      { key: 'unread', label: 'library.unread', test: (card) => !card.progress && !card.status },
      {
        key: 'reading',
        label: 'library.reading',
        test: isReading
      },
      {
        key: 'completed',
        label: 'library.completed',
        test: isFinished
      },
      { key: 'on-hold', label: 'book.onHold', test: (card) => card.status === 'onHold' },
      { key: 'dropped', label: 'book.dropped', test: (card) => card.status === 'dropped' }
    ]
  },
  {
    key: 'activity',
    label: 'library.lastRead',
    filters: [
      {
        key: 'week',
        label: 'library.pastWeek',
        test: (card, now) => !!card.lastBookOpen && now - card.lastBookOpen <= 7 * dayMs
      },
      {
        key: 'month',
        label: 'library.pastMonth',
        test: (card, now) => !!card.lastBookOpen && now - card.lastBookOpen <= 30 * dayMs
      },
      {
        key: 'older',
        label: 'library.older',
        test: (card, now) => !!card.lastBookOpen && now - card.lastBookOpen > 30 * dayMs
      },
      { key: 'never', label: 'library.neverOpened', test: (card) => !card.lastBookOpen }
    ]
  },
  {
    key: 'difficulty',
    label: 'book.difficulty',
    filters: [
      // 1-10 levels in groups of two (the 0-5 bands' keys were difficulty-N: those filters reset)
      ...[0, 1, 2, 3, 4].map((group) => ({
        key: `level-${group + 1}`,
        label: levelGroupKey(group),
        test: (card: BookCardProps) =>
          card.difficulty !== undefined && levelGroup(card.difficulty) === group
      })),
      {
        key: 'difficulty-none',
        label: 'library.notEstimated',
        test: (card) => card.difficulty === undefined
      }
    ]
  },
  {
    key: 'length',
    label: 'library.length',
    filters: [
      {
        key: 'short',
        label: 'library.lengthShort',
        test: (card) => card.characters > 0 && card.characters < 100_000
      },
      {
        key: 'medium',
        label: 'library.lengthMedium',
        test: (card) => card.characters >= 100_000 && card.characters < 150_000
      },
      {
        key: 'medium-long',
        label: 'library.lengthMediumLong',
        test: (card) => card.characters >= 150_000 && card.characters < 200_000
      },
      {
        key: 'longer',
        label: 'library.lengthLonger',
        test: (card) => card.characters >= 200_000 && card.characters <= 300_000
      },
      {
        key: 'long',
        label: 'library.lengthLong',
        test: (card) => card.characters > 300_000
      }
    ]
  }
];

const duplicatesPrefix = 'duplicates:';

/** Library tools → Duplicates, of one shelf's titles or ('') all: the page finds them (duplicatesFor). */
export const duplicatesFilterKey = (shelf: string) => `${duplicatesPrefix}${shelf}`;

export const isDuplicatesFilter = (key: string) => key.startsWith(duplicatesPrefix);

export const shelfOfDuplicates = (key: string) => key.slice(duplicatesPrefix.length);

const filtersByKey = new Map(
  [allBooksFilter, ...libraryFilterSections.flatMap((section) => section.filters)].map((filter) => [
    filter.key,
    filter
  ])
);

const seriesPrefix = 'series:';
const shelfPrefix = 'shelf:';

/** Filter key showing one series (Store → Series). */
export function seriesFilterKey(series: string) {
  return `${seriesPrefix}${series}`;
}

/** Filter key showing one of the reader's shelves. */
export function shelfFilterKey(shelf: string) {
  return `${shelfPrefix}${shelf}`;
}

export const shelfOfFilter = (key: string) =>
  key.startsWith(shelfPrefix) ? key.slice(shelfPrefix.length) : '';

export function getLibraryFilter(key: string): LibraryFilter {
  if (isDuplicatesFilter(key)) return { key, label: 'tools.duplicates', test: () => true };
  if (key.startsWith(shelfPrefix)) {
    const shelf = shelfOfFilter(key);

    return { key, label: 'library.shelves', test: (card) => !!card.shelves?.includes(shelf) };
  }

  if (key.startsWith(seriesPrefix)) {
    const series = key.slice(seriesPrefix.length);

    return { key, label: 'library.sortSeries', test: (card) => card.series === series };
  }

  return filtersByKey.get(key) ?? allBooksFilter;
}

/** What the filter is called: its label, or the series' or shelf's name. */
export function libraryFilterLabel(key: string, t: (key: MessageKey) => string) {
  return key.startsWith(seriesPrefix)
    ? key.slice(seriesPrefix.length)
    : shelfOfFilter(key) || t(getLibraryFilter(key).label);
}

/** Width, case, accents, spaces and punctuation ignored; ト and ド stay apart. */
export const searchKey = (text: string) =>
  matchKey(text.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''));

/** Whether a title, the author or one of `more` holds the search (a `searchKey`). */
export const cardHolds = (card: BookCardProps, key: string, more: string[] = []) =>
  [card.title, card.authors ?? '', ...(card.names ?? []), ...more].some((text) =>
    searchKey(text).includes(key)
  );

export function filterBookCards(
  bookCards: BookCardProps[],
  filterKey: string,
  searchTerm: string,
  now = Date.now()
) {
  const filter = getLibraryFilter(filterKey);
  const key = searchKey(searchTerm);

  return bookCards.filter(
    (card) =>
      filter.test(card, now) &&
      (!key || cardHolds(card, key, [card.series ?? '', ...(card.tags ?? [])]))
  );
}

export function countBookCards(
  bookCards: BookCardProps[],
  sections: LibraryFilterSection[] = libraryFilterSections,
  now = Date.now()
) {
  const counts = new Map<string, number>();

  [allBooksFilter, ...sections.flatMap((section) => section.filters)].forEach((filter) => {
    counts.set(filter.key, bookCards.filter((card) => filter.test(card, now)).length);
  });

  return counts;
}
