/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// A server game installed natively: the page sends its files (its discs already unpacked, one
// folder each: "Disc 1"), main writes them under a folder picked in its own dialog and opens the
// installer among them. The page only names files inside that download, never a path on the disk.

import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeSync
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

/** A name every system takes: Windows refuses these characters and a dot or space at the end. */
const safeName = (name) =>
  // eslint-disable-next-line no-control-regex
  name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/[. ]+$/, '') || '_';

/** The download's folder in a picked one. */
export const downloadDir = (picked, title) => join(picked, safeName(String(title).slice(0, 200)));

/** A download's file on the disk; undefined for a path that would leave its folder. */
export function downloadPath(dir, path) {
  const parts = String(path).split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return undefined;
  return join(dir, ...parts.map(safeName));
}

export function downloadedSize(dir, path) {
  const file = downloadPath(dir, path);
  return file && existsSync(file) ? statSync(file).size : -1;
}

/** Writes a part of a file; the one at 0 starts it over. */
export function writeDownload(dir, path, offset, bytes) {
  const file = downloadPath(dir, path);
  if (!file) throw new Error('Not a file of this download');
  mkdirSync(dirname(file), { recursive: true });
  const handle = openSync(file, offset ? 'r+' : 'w');
  try {
    for (let done = 0; done < bytes.length;)
      done += writeSync(handle, bytes, done, bytes.length - done, offset + done);
  } finally {
    closeSync(handle);
  }
}

/** Puts a disc's folder into a Wine prefix's D: (installers find it by its CD-ROM drive type). */
export function insertDisc(drives, disc) {
  const drive = join(drives, 'd:');
  rmSync(drive, { force: true });
  symlinkSync(disc, drive);
}

/** Folders Wine itself puts in a new prefix */
const wineOwn =
  /^(windows|users|programdata|common files|internet explorer|windows media player|windows nt|windowsapps|proton_.*)$/i;

/**
 * The folders in a prefix's drive_c that hold an installed game: the topmost ones with a program
 * `isTool` doesn't rule out, down to `levels` folders deep.
 */
export function installedFolders(driveC, isTool, levels = 5) {
  const found = [];
  const scan = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (
      depth &&
      entries.some((entry) => entry.isFile() && /\.exe$/i.test(entry.name) && !isTool(entry.name))
    ) {
      found.push(dir);
      return;
    }
    for (const entry of entries)
      if (depth < levels && entry.isDirectory() && !(depth < 2 && wineOwn.test(entry.name)))
        scan(join(dir, entry.name), depth + 1);
  };
  scan(driveC, 0);
  return found;
}

/** Folders inside a game that hold its program, not its name */
const programFolder = /^(bin|win(32|64)|x(86|64)|game|data|program)$/i;

/**
 * The games' folders under a picked one (a publisher's or series' folder between them is fine), or
 * that folder itself when it is a game's.
 * shortcut: three levels, read at once; walk in the background if deeper collections turn up.
 */
export function gameFolders(root, isTool) {
  const hasGame = (dir) =>
    readdirSync(dir, { withFileTypes: true }).some(
      (entry) => entry.isFile() && /\.exe$/i.test(entry.name) && !isTool(entry.name)
    );
  if (hasGame(root)) return [root];
  const found = installedFolders(root, isTool, 3).map((dir) =>
    programFolder.test(basename(dir)) ? dirname(dir) : dir
  );
  return [...new Set(found)];
}
