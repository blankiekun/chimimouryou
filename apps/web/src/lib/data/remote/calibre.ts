/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Access to the self-hosted Calibre library, served read-only by nginx
 * (see server/). Not part of upstream.
 */

import type { CoreNumbers } from '$lib/functions/analysis/core';
import { serverFetch, serverless } from '$lib/data/remote/server-connect';
import { apiVersion, catalog } from '$lib/data/remote/server-api';

export interface CalibreBook {
  /** The Calibre id (game folders: the catalog's); estimates, mokuro and readings key by it */
  id: number;
  /** The server's book id (books.id) for /api/v1 paths */
  bookId?: number;
  title: string;
  authors: string;
  series: string;
  seriesIndex: number | null;
  /** Series guessed from volume numbers in titles rather than set in Calibre */
  seriesInferred?: boolean;
  tags?: string[];
  /** 0-5 stars */
  rating?: number | null;
  publisher?: string;
  /** Epoch milliseconds */
  published?: number | null;
  /** Epoch milliseconds */
  added: number;
  /**
   * 'VN' for an ONScripter game's folder in VN_PATH, 'GAME' for a Windows game's files there
   * (server-games.ts); file and cover are relative to it
   */
  format: string;
  /** A visual novel: a VN_PATH game, or a CBZ/ZIP holding an ONScripter one rather than manga */
  vn?: boolean;
  size: number;
  file: string;
  cover: string;
}

/**
 * Difficulty estimate (run on demand on the server, or by the analysis tools): its level is the
 * core's V98 on the 1-10 scale (`levelOf` in difficulty-core.ts).
 */
export interface CalibreDifficulty {
  /** The retired model's 0-5 score: older estimates only, no longer shown or used */
  difficulty?: number;
  /** Top-N words a reader needs to know for 95% of the book's words (older estimates only) */
  words95?: number | null;
  characters: number;
  uniqueKanji: number;
  /**
   * Different words and their occurrences, without noise (`isNoiseWord`): older server estimates
   * and local ones; newer server lists carry their own (`totalsOf`)
   */
  uniqueWords?: number;
  tokens?: number;
  /**
   * Fingerprint of the engine that made it (engine/engine.py); older estimates have
   * none. `isCanonicalEstimate` tells whether it is this release's.
   */
  engine?: string;
  computedAt: number;
  /** The server's dictionaries when its word lists were made (`wordList`); older servers have none */
  wordsStamp?: string;
  /** The fast core's numbers (V98, histogram; difficulty-core.ts); estimates before it have none */
  core?: CoreNumbers;
}

const difficultyUrl = '/calibre/difficulty.json';
export const difficultyApiUrl = '/calibre/difficulty/api/';
const libraryUrl = '/calibre/library/';
const vnUrl = '/calibre/vn/';

let catalogCache: Promise<CalibreBook[]> | undefined;

/**
 * The catalog, read once per session (`catalog`: cached in IndexedDB, then only the changes);
 * `refresh` reads it again, e.g. when the library list is reloaded. Failures are not cached.
 */
export function loadCalibreCatalog(refresh = false) {
  if (refresh) {
    catalogCache = undefined;
  }

  // The standalone without a server: an empty catalog, never a request.
  if (serverless) return Promise.resolve([] as CalibreBook[]);

  catalogCache ??= apiVersion()
    .then(catalog)
    .catch((error) => {
      catalogCache = undefined;
      throw error;
    });

  return catalogCache;
}

export async function loadCalibreDifficulty(): Promise<Record<string, CalibreDifficulty>> {
  if (serverless) return {};

  const response = await serverFetch(difficultyUrl, { cache: 'no-cache' });

  // None computed yet; any other failure (offline, a restart's 502) must not read as no estimates.
  if (response.status === 404) return {};
  if (!response.ok) throw new Error(`difficulty.json: HTTP ${response.status}`);

  const { books, wordsStamp } = await response.json();

  if (!books || !wordsStamp) return books || {};

  return Object.fromEntries(
    Object.entries<CalibreDifficulty>(books).map(([id, book]) => [id, { ...book, wordsStamp }])
  );
}

function toLibraryUrl(path: string, base = libraryUrl) {
  return `${base}${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** URL of a VN_PATH game's folder, ending in a slash. */
export function calibreVnUrl(book: CalibreBook) {
  return `${toLibraryUrl(book.file, vnUrl)}/`;
}

export function calibreBookUrl(book: CalibreBook) {
  return toLibraryUrl(book.file);
}

export function calibreCoverUrl(book: CalibreBook) {
  return book.cover
    ? toLibraryUrl(book.cover, ['VN', 'GAME'].includes(book.format) ? vnUrl : libraryUrl)
    : '';
}

/**
 * The library card's copy of a Calibre or game cover (the catalog builder's thumbnail; nginx
 * sends the full cover until it exists). Other images are returned as they are.
 */
export function coverThumbUrl(imagePath: string) {
  return imagePath.replace(/^\/calibre\/(library|vn)\//, '/calibre/thumbs/$1/');
}

export function calibreBookFileName(book: CalibreBook) {
  return `${book.title.replace(/[\\/]/g, '_')}.${book.format.toLowerCase()}`;
}

export async function downloadCalibreBook(book: CalibreBook) {
  // Revalidated: a followed work's open volume is replaced in place at the same URL (Sources).
  const response = await serverFetch(calibreBookUrl(book), { cache: 'no-cache' });

  if (!response.ok) {
    throw new Error(`${book.title}: download failed (HTTP ${response.status})`);
  }

  return new File([await response.blob()], calibreBookFileName(book));
}
