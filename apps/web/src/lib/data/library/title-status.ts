/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * A title's status set by hand (book page, Select bar): Finished, On hold or Dropped instead of what
 * its progress says, until it is set back to Automatic (no entry). Its place, statistics and
 * highlights are untouched. By title, as everything synced is; merged per title between devices, and
 * read by the KOReader plugin (`titleStatus` in the settings doc). Not part of upstream.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { writableObjectLocalStorageSubject } from '$lib/data/internal/writable-object-local-storage-subject';
import { record } from '$lib/data/setting-parsers';
import type { MessageKey } from '$lib/i18n';

export type TitleStatus = 'finished' | 'onHold' | 'dropped';

export const titleStatusLabels: Record<TitleStatus, MessageKey> = {
  finished: 'book.finished',
  onHold: 'book.onHold',
  dropped: 'book.dropped'
};

export const titleStatus$ = writableObjectLocalStorageSubject<Record<string, TitleStatus>>()(
  'titleStatus',
  {},
  record
);

/** `status` undefined: Automatic. */
export function setTitleStatus(titles: string[], status?: TitleStatus) {
  const next = { ...titleStatus$.getValue() };

  titles.forEach((title) => {
    if (status) next[title] = status;
    else delete next[title];
  });
  titleStatus$.next(next);
}

/** The card with its status; one this version doesn't know (a newer device's) counts as none. */
export function withStatus(card: BookCardProps, statuses: Record<string, TitleStatus>) {
  const status = Object.hasOwn(statuses, card.title) ? statuses[card.title] : undefined;

  return status && Object.hasOwn(titleStatusLabels, status) ? { ...card, status } : card;
}
