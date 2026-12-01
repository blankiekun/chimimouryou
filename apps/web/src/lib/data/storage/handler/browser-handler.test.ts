/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { StorageKey } from '$lib/data/storage/storage-types';

const { BrowserStorageHandler } = await import('./browser-handler');
const { database } = await import('$lib/data/store');

describe('BrowserStorageHandler.updateLastRead', () => {
  // Bug: getBook() hands a visual novel back with its game files, and saving the open time stored them again.
  it('keeps a visual novel record free of its game files', async () => {
    const handler = new BrowserStorageHandler(window, StorageKey.BROWSER);
    const db = await database.db;
    const book = {
      title: 'vn',
      vnFiles: 'vn-1',
      blobs: { 'game/a.png': new Blob(['x']) },
      lastBookOpen: 5
    } as any;
    const id = await db.add('data', { ...book, blobs: {} });

    handler.startContext({ id, title: 'vn' });
    await handler.updateLastRead({ ...book, id });

    expect(await db.get('data', id)).toMatchObject({ vnFiles: 'vn-1', blobs: {}, lastBookOpen: 5 });
  });
});
