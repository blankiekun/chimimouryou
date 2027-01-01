/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Finds the details of the server's visual novels (VN_PATH) on VNDB by themselves, from their
 * folder names, and saves them like a Find details pick (shared by everyone). Run by the library
 * of a reader who may edit details. A game with details, or whose details someone removed, is left
 * alone; one without a match is asked again after a month. Not upstream.
 */

import { matchKey } from '$lib/data/discord/discord-covers';
import {
  hasNoDetails,
  saveBookMetadata,
  searchMetadata,
  vndbEntry,
  vndbRelease,
  type BookMetadata,
  type MetadataCandidate
} from '$lib/data/library/book-metadata';
import { mainName } from '$lib/data/library/vndb-series';
import { logger } from '$lib/data/logger';
import { calibreVnUrl, loadCalibreCatalog, type CalibreBook } from '$lib/data/remote/calibre';
import { syncMirror } from '$lib/data/remote/server-api';
import { isGameFolder } from '$lib/data/vn/server-games';
import { fetchOk } from '$lib/functions/file-loaders/vn/load-vn';

/** 2: names missed before the subtitle, guess and release searches are asked again */
const missesKey = 'gameMatchMisses2';
const missAge = 30 * 86_400_000;
/** VNDB allows 200 requests in 5 minutes */
const pause = 1600;
const japanese = /[\u3040-\u30ff\u3400-\u9fff]/;

/** A VNDB release or visual novel id in a name: "RY-r3950", "[…] RY-v44199" */
export const vndbId = (name: string) =>
  name.match(/(?<![A-Za-z0-9])[rv]\d{3,6}(?![A-Za-z0-9])/)?.[0];

/** What to search for a folder name: without its [brand], (format) and date, then its parts */
export function gameQueries(name: string) {
  const bare = name
    .normalize('NFKC')
    .replace(/\.part\d+$/i, '')
    .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】|※.*$/g, '  ')
    .trim();
  const [first] = bare.split(/\s/);
  const parts = [
    bare,
    ...bare.split(/\s+[-‐－–—~]\s*|\s*[~─][^~─]*[~─]?|-\s+|\s{2,}|[『』「」]| \+ /),
    ...(japanese.test(first) ? [first] : [])
  ].map((part) => part.replace(/^[\s\-~─]+|[\s\-~─]+$/g, ''));

  return [...new Set(parts)].filter((part) => matchKey(part).length >= 3).slice(0, 5);
}

/** What the name may be without its version (gss2.02) or the 1 of a first game (ランス1) */
export const gameGuesses = (name: string) =>
  gameQueries(name).flatMap((query) => {
    // "Rance 4.2" is a game: one decimal is no version without a v.
    const guess = query
      .replace(/[\s_-]*(?:v(?:er)?\.?\s*\d+(?:\.\d+)*|(?<![\d.])\d+\.\d{2,}(?:\.\d+)*)$/i, '')
      .replace(/(?<=[^\d.\s])\s*1$/, '');

    return guess !== query && matchKey(guess).length >= 3 ? [guess] : [];
  });

const nameIs =
  (key: string, part = (name: string) => name) =>
  (candidate: MetadataCandidate) =>
    [candidate.title, ...(candidate.names ?? [])].some((name) => matchKey(part(name)) === key);

/**
 * The candidate of that very name, else for a long query the only one it is the name of without
 * the subtitle, or the only one found when its name holds the query
 */
export function pickMatch(query: string, candidates: MetadataCandidate[]) {
  const key = matchKey(query);
  const [only, ...more] = candidates;

  const subtitled = key.length >= 6 ? candidates.filter(nameIs(key, mainName)) : [];

  return (
    candidates.find(nameIs(key)) ??
    (subtitled.length === 1 ? subtitled[0] : undefined) ??
    (only &&
    !more.length &&
    key.length >= 6 &&
    [only.title, ...(only.names ?? [])].some((name) => matchKey(name).includes(key))
      ? only
      : undefined)
  );
}

/** Folder names inside a game's folder, when there are few: "r56068/[…] C_Channel" */
async function innerNames(book: CalibreBook) {
  if (!isGameFolder(book)) return [];

  const entries: { name: string; type: string }[] = await (
    await fetchOk(calibreVnUrl(book))
  ).json();
  const folders = entries.filter(({ type }) => type === 'directory').map(({ name }) => name);

  // Many folders are a game's own (data, movie…).
  return folders.length <= 3 ? folders : [];
}

const paced = async <T>(ask: () => Promise<T>) => {
  await new Promise((resolve) => setTimeout(resolve, pause));
  return ask();
};

export async function findMatch(book: CalibreBook) {
  const inner = await innerNames(book);

  for (const id of [book.title, ...inner].map(vndbId)) {
    const entry = id && (await paced(() => vndbEntry(id)));

    if (entry) return entry;
  }

  const queries = [
    ...gameQueries(book.title),
    // Short ones are the game's parts (Game, icon), not its name.
    ...inner
      .flatMap(gameQueries)
      .filter((query) => japanese.test(query) || matchKey(query).length >= 6)
  ];

  for (const query of new Set(queries)) {
    const match = pickMatch(query, await paced(() => searchMetadata('vn', query)));

    if (match) return match;
  }

  for (const query of new Set(gameQueries(book.title))) {
    const release = await paced(() => vndbRelease(query));

    if (release) return release;
  }

  // Guesses: only a game of exactly that name.
  for (const guess of new Set(gameGuesses(book.title))) {
    const found = (await paced(() => searchMetadata('vn', guess))).filter(nameIs(matchKey(guess)));

    if (found.length === 1) return found[0];
  }
  return undefined;
}

function misses(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(missesKey) ?? '{}') || {};
  } catch {
    return {};
  }
}

let running = false;

/**
 * Matches the games without details, one at a time, and fills in what VNDB details saved by an
 * earlier version lack (developers, titles, sequels, the cover's rating), keeping all they have; whether any changed. Never throws.
 */
export async function matchServerGames() {
  if (running) return false;
  running = true;

  let matched = false;

  try {
    const missed = misses();
    const games = (await loadCalibreCatalog()).filter(
      (book) =>
        (book.format === 'GAME' || book.format === 'VN') &&
        !(Date.now() - missed[book.title] < missAge)
    );

    if (!games.length) return false;

    for (const book of games) {
      // Read for each game: someone may have picked its details meanwhile.
      const row = (await syncMirror(false)).metadata.find((found) => found.book === book.bookId);
      const saved = row?.data as Partial<BookMetadata> | undefined;
      const id = saved?.url?.match(/^https:\/\/vndb\.org\/(v\d+)$/)?.[1];

      // Removed details are a row too (`{}`): nobody wants them back.
      if (
        !hasNoDetails(row?.data) &&
        (!id || (saved?.developers && saved.related && saved.explicit !== undefined))
      )
        continue;

      const match = id ? await paced(() => vndbEntry(id)) : await findMatch(book);

      if (match) {
        await saveBookMetadata(book.title, { ...match, ...saved });
        matched = true;
      } else {
        localStorage.setItem(missesKey, JSON.stringify({ ...misses(), [book.title]: Date.now() }));
      }
    }
  } catch (error: any) {
    // Offline or a rate limit: the next library load goes on with the rest.
    logger.warn(`Visual novel details: ${error.message}`);
  } finally {
    running = false;
  }
  return matched;
}
