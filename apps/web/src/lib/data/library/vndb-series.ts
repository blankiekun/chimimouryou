/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Visual novel series from VNDB's sequels and prequels (`BookMetadata.related`), for games without a
 * series or with one only guessed from their titles; a reader's own series and Calibre's stay, and
 * the others join it. Only official sequels and prequels: "same setting", "same series" and side
 * stories lead from マブラヴ to 君が望む永遠 and from Rance to 闘神都市. Read in release order
 * (`seriesVolumes`). Not part of upstream.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import type { SeriesOverrides } from './series-overrides';

/** A name without its subtitle: "… -We will wing wonder world-", "…: …", "…~…~" */
export const mainName = (name: string) => name.normalize('NFKC').split(/\s+[-‐－–—]|\s*[~〜:]/)[0];

/** What a volume's number or subtitle leaves at the end of what titles share */
const loose =
  /[\s\-‐－–—~〜:・,、(（[【『「<]*(?:vol(?:ume)?\.?)?[\s\-‐－–—~〜:・,、(（[【『「<\d.]*$/iu;

/** What all the titles start with, else the first game's name. */
function seriesName(titles: string[]) {
  const names = titles.map((title) => title.normalize('NFKC'));
  const [first] = names;
  let length = 0;

  while (length < first.length && names.every((name) => name[length] === first[length])) {
    length += 1;
  }

  let shared = first.slice(0, length);

  // Not in the middle of a word: "Starl" of Starless and Starlight
  if (names.some((name) => /^[a-z]{2}/i.test(name.slice(length - 1)))) {
    shared = shared.replace(/[a-z]+$/i, '');
  }
  shared = shared.replace(loose, '');

  return shared.length >= 3 ? shared : mainName(first);
}

const vndbId = (card: BookCardProps) => card.vndbUrl?.split('/').pop();

export function withVndbSeries(cards: BookCardProps[], overrides: SeriesOverrides) {
  const parents = new Map<string, string>();
  const root = (id: string): string => {
    const parent = parents.get(id) ?? id;

    return parent === id ? id : root(parent);
  };

  // shortcut: joins two games over one the library lacks, not over two in a row; ask VNDB for the
  // lacking ones' own if series come out split.
  cards.forEach((card) => {
    const id = vndbId(card);

    if (id) card.related?.forEach((other) => parents.set(root(other), root(id)));
  });

  const groups = new Map<string, BookCardProps[]>();

  cards.forEach((card) => {
    const id = vndbId(card);

    // Taken out of its series by a reader: neither in this one nor counted for it.
    if (!id || (Object.hasOwn(overrides, card.title) && !card.series)) return;
    groups.set(root(id), [...(groups.get(root(id)) ?? []), card]);
  });

  const names = new Map<BookCardProps, string>();

  groups.forEach((members) => {
    if (new Set(members.map(vndbId)).size < 2) return;

    const ordered = [...members].sort((a, b) =>
      (a.released || '9999').localeCompare(b.released || '9999')
    );
    const free = ordered.filter(
      (card) =>
        !Object.hasOwn(overrides, card.title) && (!card.series || card.seriesInferred === true)
    );
    const set = ordered.find((card) => !free.includes(card))?.series;
    const name = set ?? seriesName(ordered.map((card) => card.displayTitle ?? card.title));

    free.forEach((card) => names.set(card, name));
  });

  return cards.map((card) =>
    names.has(card)
      ? { ...card, series: names.get(card), seriesIndex: null, seriesInferred: true }
      : card
  );
}
