/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * One game kept on the server more than once (versions, a disc image beside its installed folder):
 * each folder is a catalog row, but the library shows one card for those with the same VNDB page,
 * whose book page lists the others. Not upstream.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';

const started = (card: BookCardProps) =>
  !!(card.progress || card.status || card.lastBookOpen || card.lastBookmarkModified);

/** The cards without a game's further copies. A started one always shows: its reading is its own. */
export function mergeCopies(cards: BookCardProps[]) {
  const played = new Set(cards.filter(started).map((card) => card.vndbUrl));
  const shown = new Set<string>();

  return cards.filter((card) => {
    if (!card.vndbUrl || started(card)) return true;
    if (played.has(card.vndbUrl) || shown.has(card.vndbUrl)) return false;
    shown.add(card.vndbUrl);
    return true;
  });
}

/** All the copies of a card's game, itself included; none when it is the only one. */
export function gameCopies(card: BookCardProps, cards: BookCardProps[]) {
  const copies = card.vndbUrl ? cards.filter((other) => other.vndbUrl === card.vndbUrl) : [];

  return copies.length > 1 ? copies : [];
}
