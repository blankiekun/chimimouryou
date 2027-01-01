/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Book details and tags of a local library (books in this browser, Drive or a folder), by title:
 * what the server's metadata rows are to a Calibre one (book-metadata.ts), kept in reader-db and as
 * details.json at the root of the library's Drive or folder. A Windows game keeps its details on
 * its own record. Not part of upstream.
 */

import { BehaviorSubject, map } from 'rxjs';
import {
  parseBookMetadata,
  parseBookTags,
  savedFields,
  type DetailsRow,
  type MetadataCandidate
} from '$lib/data/library/book-metadata';
import { logger } from '$lib/data/logger';
import { readerDb } from '$lib/data/reader-db';
import { isRecord } from '$lib/data/setting-parsers';

type Rows = Record<string, DetailsRow>;

export const localDetails$ = new BehaviorSubject<Rows>({});

/** The same, checked, as the cards take them. */
export const localCardDetails$ = localDetails$.pipe(
  map((rows) => ({ metadata: parseBookMetadata(rows), tags: parseBookTags(rows) }))
);

const syncDelayMs = 5000;
let syncTimer: ReturnType<typeof setTimeout> | undefined;
let loading: Promise<void> | undefined;

/** Reads them from this browser once, then takes over what other devices saved. */
export function loadLocalDetails() {
  loading ??= (async () => {
    const db = await readerDb();
    const [titles, rows] = await Promise.all([db.getAllKeys('details'), db.getAll('details')]);

    localDetails$.next(Object.fromEntries(titles.map((title, index) => [title, rows[index]])));
    syncSoon(0);
  })().catch((error) => {
    loading = undefined;
    throw error;
  });

  return loading;
}

async function keep(rows: Rows) {
  const tx = (await readerDb()).transaction('details', 'readwrite');

  await Promise.all([
    ...Object.entries(rows).map(([title, row]) => tx.store.put(row, title)),
    tx.done
  ]);
  localDetails$.next({ ...localDetails$.getValue(), ...rows });
}

/** A run of saves (library-tools.ts) uploads once; one cut off goes up at the next start. */
function syncSoon(delay = syncDelayMs) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(
    () => sync().catch((error) => logger.warn(`Book details sync: ${error.message}`)),
    delay
  );
}

/** The newest row per title wins, as with series.json. */
async function sync() {
  const { readerSyncSource, syncFileStore, syncJsonFile } =
    await import('$lib/data/sync/sync-files');
  const store = await syncFileStore(readerSyncSource());

  if (!store) return;

  await syncJsonFile(
    store,
    'details.json',
    undefined,
    (raw) => (isRecord(raw) ? (raw as Rows) : undefined),
    async (remote = {}) => {
      const local = localDetails$.getValue();
      const newer = (a: Rows, b: Rows) =>
        Object.fromEntries(
          Object.entries(a).filter(
            ([title, row]) =>
              Number.isFinite(row?.modified) && !(b[title]?.modified >= row.modified)
          )
        );
      const down = newer(remote, local);
      const up = newer(local, remote);

      if (Object.keys(down).length) await keep(down);

      return Object.keys(up).length ? { ...remote, ...up } : undefined;
    }
  );
}

/** Saves (or with `undefined` removes) a title's details; its tags stay. */
export async function saveLocalMetadata(title: string, entry: MetadataCandidate | undefined) {
  await loadLocalDetails();

  const tags = localDetails$.getValue()[title]?.tags;

  await keep({
    [title]: { ...(entry && savedFields(entry)), ...(tags ? { tags } : {}), modified: Date.now() }
  });
  syncSoon();

  return parseBookMetadata(localDetails$.getValue());
}

export async function saveLocalTags(title: string, tags: string[]) {
  await loadLocalDetails();
  await keep({ [title]: { ...localDetails$.getValue()[title], tags, modified: Date.now() } });
  syncSoon();
}
