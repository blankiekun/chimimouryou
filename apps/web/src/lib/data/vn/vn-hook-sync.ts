/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * A game's text settings (its hooked lines' cleanup and the native hook picked on /hook), kept on
 * its record and synced as vnhook.json in the book's folder: the newer copy wins, by
 * `VnInfo.hookModified`. A small file of its own, so a change doesn't send the whole record.
 * Not part of upstream.
 */

import type { BooksDbBookData } from '$lib/data/database/books-db/versions/books-db';
import { logger } from '$lib/data/logger';
import { database } from '$lib/data/store';
import { bookSyncSource, syncFileStore, syncJsonFile } from '$lib/data/sync/sync-files';
import type { HookCleanup } from '$lib/data/vn/hook-cleanup';
import type { NativeHook } from '$lib/data/vn/native-games';
import { vnElementHtml, vnInfo, type VnInfo } from '$lib/data/vn/vn';
import { ReplicationSaveBehavior } from '$lib/functions/replication/replication-options';

export interface VnHookSettings {
  hookCleanup?: HookCleanup;
  nativeHook?: NativeHook;
}

interface VnHookDoc extends VnHookSettings {
  modified: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** vnhook.json from another device; undefined when it isn't one. */
export function parseVnHook(raw: unknown): VnHookDoc | undefined {
  if (!isObject(raw) || typeof raw.modified !== 'number' || !Number.isFinite(raw.modified)) {
    return undefined;
  }

  const { hookCleanup, nativeHook } = raw;

  return {
    modified: raw.modified,
    hookCleanup: isObject(hookCleanup) ? (hookCleanup as HookCleanup) : undefined,
    nativeHook:
      isObject(nativeHook) &&
      typeof nativeHook.hookcode === 'string' &&
      typeof nativeHook.name === 'string'
        ? { hookcode: nativeHook.hookcode, name: nativeHook.name }
        : undefined
  };
}

/** When the record's settings last changed; settings from before syncing count as oldest. */
const localModified = (info: VnInfo) =>
  info.hookModified ?? (info.hookCleanup || info.nativeHook ? 1 : 0);

async function writeRecord(id: number, change: Partial<VnInfo>) {
  const stored = await database.getData(id);

  if (!stored) return undefined;

  const info = { ...vnInfo(stored), ...change };

  await database.upsertData(
    { ...stored, elementHtml: vnElementHtml(info) },
    ReplicationSaveBehavior.Overwrite,
    false,
    false
  );

  return { ...stored, elementHtml: vnElementHtml(info) };
}

/**
 * Pulls and pushes a game's settings: the newer of its record's and vnhook.json's is written to
 * the other. Returns the record's info as it now is; offline or unsynced, the record's own.
 */
export async function syncVnHook(book: BooksDbBookData): Promise<VnInfo> {
  let info = vnInfo(book);

  try {
    const store = await syncFileStore(bookSyncSource(book.storageSource));

    if (!store) return info;

    await syncJsonFile(store, 'vnhook.json', book.title, parseVnHook, async (remote) => {
      const local = localModified(info);

      if (remote && remote.modified > local) {
        const change = {
          hookCleanup: remote.hookCleanup,
          nativeHook: remote.nativeHook,
          hookModified: remote.modified
        };
        const stored = await writeRecord(book.id, change);

        if (stored) info = vnInfo(stored);
        return undefined;
      }
      if (local <= (remote?.modified ?? 0)) return undefined;

      return { modified: local, hookCleanup: info.hookCleanup, nativeHook: info.nativeHook };
    });
  } catch (error: any) {
    logger.warn(`Visual novel hook settings sync failed: ${error.message}`);
  }

  return info;
}

/** Saves a change to a game's settings on its record, then sends it to the game's sync source. */
export async function saveVnHook(id: number, change: VnHookSettings) {
  const stored = await writeRecord(id, { ...change, hookModified: Date.now() });

  if (stored) await syncVnHook(stored);
}
