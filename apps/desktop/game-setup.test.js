/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Fails when: a download writes or opens outside its folder; an interrupted file keeps its old
// tail; Wine's own programs or a lone uninstaller pass for the game.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { downloadDir, downloadedSize, installedFolders, writeDownload } from './game-setup.js';

const dir = mkdtempSync(join(tmpdir(), 'game-setup-'));
after(() => rmSync(dir, { recursive: true }));

test('a download stays in its folder', () => {
  assert.equal(downloadDir(dir, '../..'), join(dir, '.._'));
  for (const path of ['../x.exe', 'a/../../x.exe', '/x.exe', '', 'a//b'])
    assert.throws(() => writeDownload(dir, path, 0, Buffer.from('x')), /Not a file/, path);
  writeDownload(dir, 'Disc 1/a?.exe', 0, Buffer.from('longer'));
  writeDownload(dir, 'Disc 1/a?.exe', 0, Buffer.from('ab'));
  writeDownload(dir, 'Disc 1/a?.exe', 2, Buffer.from('c'));
  assert.equal(readFileSync(join(dir, 'Disc 1/a_.exe'), 'utf8'), 'abc');
  assert.equal(downloadedSize(dir, 'Disc 1/a?.exe'), 3);
  assert.equal(downloadedSize(dir, 'none'), -1);
});

test('finds the folder an installer made, wherever it put it', () => {
  const drive = join(dir, 'drive_c');
  for (const path of [
    'windows/notepad.exe',
    'Program Files/Internet Explorer/iexplore.exe',
    'Program Files (x86)/Old/uninst.exe',
    'Program Files/Lump of Sugar/いつか/game.exe',
    'Program Files/Lump of Sugar/いつか/tools/other.exe'
  ]) {
    mkdirSync(dirname(join(drive, path)), { recursive: true });
    writeFileSync(join(drive, path), '');
  }
  assert.deepEqual(
    installedFolders(drive, (name) => /^uninst/.test(name)),
    [join(drive, 'Program Files/Lump of Sugar/いつか')]
  );
});
