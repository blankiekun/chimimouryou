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
  saveBookMetadata,
  searchMetadata,
  vndbEntry,
  type MetadataCandidate
} from '$lib/data/library/book-metadata';
import { logger } from '$lib/data/logger';
import { calibreVnUrl, loadCalibreCatalog, type CalibreBook } from '$lib/data/remote/calibre';
import { syncMirror } from '$lib/data/remote/server-api';
import { isGameFolder } from '$lib/data/vn/server-games';
import { fetchOk } from '$lib/functions/file-loaders/vn/load-vn';

const missesKey = 'gameMatchMisses';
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

/** The candidate of that very name, else the only one found when its name holds a long query */
export function pickMatch(query: string, candidates: MetadataCandidate[]) {
  const key = matchKey(query);
  const has = (test: (name: string) => boolean) => (candidate: MetadataCandidate) =>
    [candidate.title, ...(candidate.names ?? [])].some((name) => test(matchKey(name)));
  const [only, ...more] = candidates;

  return (
    candidates.find(has((name) => name === key)) ??
    (only && !more.length && key.length >= 6 && has((name) => name.includes(key))(only)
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

async function findMatch(book: CalibreBook) {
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

/** Matches the games without details, one at a time; whether any got theirs. Never throws. */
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

    // Removed details are a row too (`{}`): nobody wants them back.
    const known = new Set((await syncMirror(false)).metadata.map((row) => row.book));

    for (const book of games.filter(({ bookId }) => !known.has(bookId))) {
      const match = await findMatch(book);

      if (match) {
        await saveBookMetadata(book.title, match);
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
