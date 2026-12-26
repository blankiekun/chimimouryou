/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// An installed game with a file over Chromium's IndexedDB value limit (CARNIVAL's 212 MB one) lost
// its whole install. Fails when: a large file is left for IndexedDB, dropped, or put in the wrong
// place; the player goes before the rest is stored; an update's file of the same size is ignored.
import { afterAll, expect, it } from 'vitest';
import { listSaves, vnSaveAreas } from '$lib/data/vn/vn-save-store';
import { keepLargeFiles, moveInstalledGame } from '$lib/data/vn/windows-install';

const folder = 'glarge';
const [game, prefix] = vnSaveAreas('Large', {
  encoding: 'sjis',
  files: [],
  engine: 'vnbox',
  folder
});
const opfs = async () =>
  (await navigator.storage.getDirectory()).getDirectoryHandle('vnbox', { create: true });

afterAll(async () => (await opfs()).removeEntry(folder, { recursive: true }));

/** A player whose program left `files` (absolute path → bytes) in its file system */
function player(files: Record<string, Uint8Array>, log: string[]) {
  const tree = { mode: 'd', contents: {} as Record<string, any> };
  const find = (path: string) =>
    path
      .split('/')
      .filter(Boolean)
      .reduce((node: any, name) => node?.contents[name], tree);

  for (const [path, bytes] of Object.entries(files)) {
    const parts = path.split('/').filter(Boolean);
    const name = parts.pop()!;
    const dir = parts.reduce((node: any, part) => {
      node.contents[part] ??= { mode: 'd', contents: {} };
      return node.contents[part];
    }, tree);

    dir.contents[name] = { mode: 'f', contents: bytes, usedBytes: bytes.length };
  }

  return {
    find,
    window: {
      FS: {
        isDir: (mode: string) => mode === 'd',
        isFile: (mode: string) => mode === 'f',
        analyzePath: (path: string) => ({ exists: !!find(path), object: find(path) }),
        unlink(path: string) {
          log.push(`unlink ${path.split('/').pop()}`);
          delete find(path.slice(0, path.lastIndexOf('/'))).contents[path.split('/').pop()!];
        }
      },
      vnboxStoreSaves: async () => !!log.push('stored')
    } as unknown as Window
  };
}

const large = (last: number) => {
  const bytes = new Uint8Array(65 * 1024 ** 2);

  bytes[bytes.length - 1] = last;
  return bytes;
};
const lastByte = async (name: string) => {
  const file = await (
    await (await (await opfs()).getDirectoryHandle(folder)).getFileHandle(name)
  ).getFile();

  return [file.size, new Uint8Array(await file.slice(-1).arrayBuffer())[0]];
};

it('keeps large files, and an update replaces them', async () => {
  const log: string[] = [];
  const installed = player(
    {
      [`${prefix.root}/drive_c/Program Files/Game/cg.pd`]: large(1),
      [`${prefix.root}/drive_c/Program Files/Game/game.exe`]: new Uint8Array(8)
    },
    log
  );

  await keepLargeFiles(installed.window, 'Large', folder, () => {});
  expect(log).toEqual(['unlink cg.pd', 'stored']);
  expect(installed.find(`${prefix.root}/drive_c/Program Files/Game/game.exe`)).toBeTruthy();

  const path = 'drive_c/Program Files/Game/game.exe';

  await moveInstalledGame(folder, { area: prefix, path, size: 8, shortcut: false }, () => {});
  expect(await lastByte('cg.pd')).toEqual([65 * 1024 ** 2, 1]);
  // What still names its old folder finds it.
  expect((await listSaves(prefix, () => true)).filter((entry) => !entry.dir)).toMatchObject([
    { path: 'drive_c/Program Files/Game.link' }
  ]);

  const updated = player({ [`${game.root}/cg.pd`]: large(2) }, log);

  await keepLargeFiles(updated.window, 'Large', folder, () => {});
  await moveInstalledGame(
    folder,
    { area: game, path: 'game.exe', size: 8, shortcut: false },
    () => {}
  );
  expect(await lastByte('cg.pd')).toEqual([65 * 1024 ** 2, 2]);
});
