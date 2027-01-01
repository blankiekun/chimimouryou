/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * The library tools' work over the whole library (library-tools.svelte): copies of one book, details
 * from AniList and VNDB for every title without, and tags an AI model picks from the text. On the server the
 * results are everyone's (admins only); a local library keeps its own (local-details.ts). Each run
 * saves title by title, so a stopped one carries on where it was. Not part of upstream.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { AiError } from '$lib/data/ai/ai-client';
import { fittingTags } from '$lib/data/ai/tagging';
import { writableStringLocalStorageSubject } from '$lib/data/internal/writable-string-local-storage-subject';
import {
  hasNoDetails,
  parseBookMetadata,
  parseBookTags,
  recordMetadata,
  saveBookMetadata,
  saveBookTags,
  searchMetadata,
  sharedDetails,
  type BookMetadata,
  type MetadataCandidate,
  type MetadataKind
} from '$lib/data/library/book-metadata';
import { bookPlainText } from '$lib/data/library/book-text';
import { gameQueries, pickMatch } from '$lib/data/library/game-match';
import { searchKey } from '$lib/data/library/library-filters';
import {
  loadLocalDetails,
  localDetails$,
  saveLocalMetadata,
  saveLocalTags
} from '$lib/data/library/local-details';
import { guessSeriesName } from '$lib/data/library/series-overrides';
import { StorageKey } from '$lib/data/storage/storage-types';
import { database } from '$lib/data/store';
import { isVn, vnInfo } from '$lib/data/vn/vn';
import { splitVolume } from '$lib/functions/split-volume';
import { tr } from '$lib/i18n';

const kindOf = (card: BookCardProps): MetadataKind =>
  card.vn ? 'vn' : card.manga ? 'manga' : 'book';

/**
 * Titles that are one book: the same name and volume, whatever the width, spaces, edition label or
 * [author] before it, of one kind; for games also the same VNDB page.
 */
export function duplicateGroups(cards: BookCardProps[]) {
  const groups = new Map<string, BookCardProps[]>();

  cards.forEach((card) => {
    const [name, volume] = splitVolume(card.title);
    const key = card.vndbUrl ?? `${kindOf(card)} ${volume} ${searchKey(name) || card.title}`;

    groups.set(key, [...(groups.get(key) ?? []), card]);
  });

  return [...groups.values()].filter((group) => group.length > 1);
}

/** The copies to show: every group, or with a shelf those of its titles, wherever the others are. */
export const duplicatesFor = (cards: BookCardProps[], shelf: string) =>
  duplicateGroups(cards)
    .filter((group) => !shelf || group.some((card) => card.shelves?.includes(shelf)))
    .flat();

async function savedRows(local: boolean) {
  if (!local) return sharedDetails(false);
  await loadLocalDetails();

  return localDetails$.getValue();
}

/** Titles nobody saved details for, or removed them from. */
export async function withoutDetails(cards: BookCardProps[], local: boolean) {
  const rows = await savedRows(local);

  return cards.filter((card) => !card.vndbUrl && hasNoDetails(rows[card.title]));
}

/** AniList allows 30 requests a minute while it is degraded (90 otherwise), VNDB 40. */
const searchPause = 2100;

/** A Windows game keeps its details on its record; undefined for anything else. */
async function windowsGame(card: BookCardProps) {
  const book = card.vn ? await database.getDataByTitle(card.title) : undefined;
  const info = book && isVn(book) ? vnInfo(book) : undefined;

  return info?.engine === 'vnbox' ? info : undefined;
}

/**
 * Finds and saves the details of these titles, only from an entry of the very name (`pickMatch`);
 * resolves the titles without one. The volumes of a series share one search. A cover is only taken
 * by a title without its own, and by games.
 */
export async function findDetails(
  cards: BookCardProps[],
  local: boolean,
  onprogress: (done: number) => void,
  signal: AbortSignal
) {
  const answers = new Map<string, MetadataCandidate | undefined>();
  const missed: string[] = [];
  let found = 0;

  const search = async (kind: MetadataKind, query: string) => {
    const key = `${kind} ${query}`;

    if (!answers.has(key)) {
      if (answers.size) await new Promise((resolve) => setTimeout(resolve, searchPause));
      if (signal.aborted) return undefined;
      answers.set(key, pickMatch(query, await searchMetadata(kind, query)));
    }

    return answers.get(key);
  };

  for (const [index, card] of cards.entries()) {
    const game = local ? await windowsGame(card) : undefined;

    // Details picked on the book page before.
    if (!recordMetadata(game?.metadata)) {
      const queries = card.vn ? gameQueries(card.title) : [guessSeriesName(card.title)];
      let match: MetadataCandidate | undefined;

      for (const query of queries) match ??= await search(kindOf(card), query);
      if (signal.aborted) break;

      if (match) {
        const entry = { ...match, cover: card.vn || !card.imagePath ? match.cover : '' };

        await (local && !game ? saveLocalMetadata : saveBookMetadata)(card.title, entry);
        found += 1;
      } else {
        missed.push(card.title);
      }
    }
    onprogress(index + 1);
  }

  return { found, missed };
}

/** Broad enough for any library; readers edit the list */
const baseTags = [
  ...['High Fantasy', 'Urban Fantasy', 'Dark Fantasy', 'Isekai', 'Reincarnation', 'Magic'],
  ...['Game World', 'Overpowered Protagonist', 'Villainess', 'Demon Lord', 'Adventure', 'Action'],
  ...['Martial Arts', 'Science Fiction', 'Space', 'Mecha', 'Virtual Reality', 'Time Travel'],
  ...['Dystopia', 'Post-Apocalyptic', 'Mystery', 'Detective', 'Crime', 'Thriller'],
  ...['Psychological', 'Horror', 'Supernatural', 'Yokai', 'Vampires', 'Survival', 'Death Game'],
  ...['Military', 'Historical', 'Politics', 'Romance', 'Romantic Comedy', 'Harem', "Boys' Love"],
  ...["Girls' Love", 'Comedy', 'Slice of Life', 'School Life', 'Coming of Age', 'Family'],
  ...['Workplace', 'Food', 'Sports', 'Music', 'Tragedy', 'Literary Fiction']
].join(', ');

/** The tags the model chooses from, separated by commas */
export const tagChoices$ = writableStringLocalStorageSubject()('libraryTagChoices', baseTags);

export const resetTagChoices = () => tagChoices$.next(baseTags);

const maxTags = 100;

export const tagChoices = (text: string) =>
  [...new Set(text.split(/[,、，\n]/).map((tag) => tag.trim()))].filter(Boolean).slice(0, maxTags);

/** Titles a model already chose tags for (or none, or cleared since). */
export const taggedTitles = async (local: boolean) =>
  new Set(Object.keys(parseBookTags(await savedRows(local))));

/** What the model is told of a book or manga volume: who and what it is, then all of its text. */
function tagInput(card: BookCardProps, details: BookMetadata | undefined, text: string) {
  return [
    `Title: ${card.title}`,
    card.authors && `Author: ${card.authors}`,
    details?.genres.length && `Genres: ${details.genres.join(', ')}`,
    details?.description && `Description:\n${details.description}`,
    `Full text:\n${text}`
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Tags books and manga from their whole text, one request each. Resolves how many were tagged and
 * the ones that couldn't be, with why; a problem with the connection stops the run instead.
 */
export async function tagBooks(
  cards: BookCardProps[],
  source: StorageKey,
  choices: string[],
  onprogress: (done: number) => void,
  signal: AbortSignal
) {
  const local = source !== StorageKey.CALIBRE;
  const details = parseBookMetadata(await savedRows(local));
  const missed: { title: string; reason: string }[] = [];
  let tagged = 0;

  for (const [index, card] of cards.entries()) {
    if (signal.aborted) break;

    const { title } = card;
    const skip = (reason: string) => missed.push({ title, reason });
    const text = await bookPlainText(card, source).catch((error) => {
      skip(error.message);

      return undefined;
    });

    if (text) {
      try {
        const tags = await fittingTags(tagInput(card, details[title], text), choices, signal);

        await (local ? saveLocalTags : saveBookTags)(title, tags);
        tagged += 1;
      } catch (error) {
        if (signal.aborted) break;
        if (!(error instanceof AiError && error.aboutText)) throw error;
        skip(error.message);
      }
    } else if (text === '') {
      skip(tr(card.manga ? 'tools.noMangaText' : 'tools.noText'));
    }
    onprogress(index + 1);
  }

  return { tagged, missed };
}
