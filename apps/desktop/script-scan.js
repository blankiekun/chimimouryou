/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// A game's script straight from its files, whatever the engine: files that hold Shift JIS, UTF-8 or
// UTF-16 Japanese as they are or with one byte XORed or added to every byte. Packed or strongly
// encrypted scripts aren't found (undefined). Runs as a worker (`scanScript`), since a big game's
// files take seconds. The text stays on this computer. lib/data/vn/vn-script.ts reads the result.

/* global TextDecoder */
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync
} from 'node:fs';
import { extname, join } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

// The commonest kana and marks: の い に … in Shift JIS and UTF-16LE byte order.
const common = 'いのにたなとをがしてはる、。か';
const sjis = [
  0x82a2, 0x82cc, 0x82c9, 0x82bd, 0x82c8, 0x82c6, 0x82f0, 0x82aa, 0x82b5, 0x82c4, 0x82cd, 0x82e9,
  0x8141, 0x8142, 0x82a9
];
const utf16 = [...common].map((char) => {
  const code = char.charCodeAt(0);
  return ((code & 0xff) << 8) | (code >> 8);
});
// The last two of a character's three bytes, which tell them apart: い is E3 81 84.
const utf8 = [...common].map((char) => Buffer.from(char).readUInt16BE(1));
// shortcut: only a file's first 8 MB are looked at to tell whether it holds text; a script behind
// that much other data in one archive is missed. Sample more places if a game needs it.
const sampleBytes = 8 << 20;
const maxFileBytes = 256 << 20;
/** Japanese characters below which it is a manual or a list of names, not a script */
const minCharacters = 20_000;
const media =
  /\.(?:exe|dll|ogg|wav|mp3|mp4|avi|mpe?g|wmv|bik|usm|png|jpe?g|bmp|ico|ttf|otf|ttc|pdf|html?|md|rtf|docx?|url|lnk|iso|mdf|bin|cue)$/i;

/** The rarer common kana per 1000 bytes from which a piece is text; Japanese has 20 and more */
const minScore = 8;
/** A piece of a file: its text can be a small part, between pictures or code. */
const pieceBytes = 64 << 10;

/**
 * The byte change that turns most of a sample's best piece into kana: { encoding, add, xor };
 * `plain`: only as it is.
 */
function readable(bytes, plain = false) {
  if (bytes.length < 256) return undefined;
  const pairs = new Uint32Array(65536);
  let best;
  for (let start = 0; start === 0 || start + 256 < bytes.length; start += pieceBytes) {
    const end = Math.min(bytes.length, start + pieceBytes);
    pairs.fill(0);
    for (let index = start; index + 1 < end; index += 1)
      pairs[(bytes[index] << 8) | bytes[index + 1]] += 1;
    for (const [encoding, codes] of [
      ['sjis', sjis],
      ['utf16', utf16],
      ['utf8', utf8]
    ]) {
      for (let key = 0; key < (plain ? 1 : 512); key += 1) {
        const xor = key < 256 ? key : 0;
        const add = key < 256 ? 0 : key - 256;
        const found = codes.map((code) => {
          const high = (((code >> 8) ^ xor) + add) & 0xff;
          const low = (((code & 0xff) ^ xor) + add) & 0xff;
          return pairs[(high << 8) | low];
        });
        const total = found.reduce((sum, count) => sum + count, 0);
        // Most keys end here: too little to be worth sorting.
        if ((total * 1000) / (end - start) < Math.max(minScore, best?.score ?? 0)) continue;
        // Without the few commonest pairs: many different kana, not one repeated pair.
        const score =
          (found
            .sort((a, b) => a - b)
            .slice(3, 11)
            .reduce((sum, count) => sum + count, 0) *
            1000) /
          (end - start);
        if (score >= minScore && (!best || score > best.score))
          best = { encoding, xor, add, score };
      }
    }
  }
  return best;
}

const isLetter = (byte) =>
  (byte >= 48 && byte < 58) || (byte >= 65 && byte < 91) || (byte >= 97 && byte < 123);

/** A neighbouring byte: itself when a mark or line end, `a` for a letter, `#` for anything else. */
function mark(byte) {
  if (byte === undefined) return '';
  if (isLetter(byte)) return 'a';
  if (byte === 0 || byte === 9 || byte === 10 || byte === 13 || (byte >= 32 && byte < 127))
    return String.fromCharCode(byte);
  return '#';
}

const isLead = (byte) => (byte >= 0x81 && byte <= 0x9f) || (byte >= 0xe0 && byte <= 0xea);
const isTrail = (byte) => byte >= 0x40 && byte <= 0xfc && byte !== 0x7f;
/** Unicode: kana, kanji, CJK marks and full-width forms */
const isWide = (code) =>
  (code >= 0x3000 && code < 0x3100) ||
  (code >= 0x3400 && code < 0xa000) ||
  (code >= 0xff00 && code < 0xffa0) ||
  (code >= 0x2010 && code < 0x2040) ||
  (code >= 0x2500 && code < 0x2670);

/** The length in bytes of the Japanese character at `at`, 0 when there is none. */
const charLength = {
  sjis: (bytes, at) => (isLead(bytes[at]) && isTrail(bytes[at + 1]) ? 2 : 0),
  utf16: (bytes, at) => (isWide(bytes[at] | (bytes[at + 1] << 8)) ? 2 : 0),
  utf8: (bytes, at) =>
    bytes[at] >> 4 === 14 &&
    bytes[at + 1] >> 6 === 2 &&
    bytes[at + 2] >> 6 === 2 &&
    isWide(((bytes[at] & 15) << 12) | ((bytes[at + 1] & 63) << 6) | (bytes[at + 2] & 63))
      ? 3
      : 0
};
/** Where the runs of `least` or more Japanese characters start and end */
function runsOf(bytes, encoding, least) {
  const runs = [];
  for (let at = 0; at < bytes.length;) {
    let end = at;
    let characters = 0;
    for (let length; (length = charLength[encoding](bytes, end)); end += length) characters += 1;
    if (characters >= least) runs.push([at, end]);
    at = Math.max(end, at + 1);
  }
  return runs;
}

const labels = { sjis: 'shift_jis', utf16: 'utf-16le', utf8: 'utf-8' };
const kana = /[ぁ-ゖァ-ヺ]/;
const japanese = /[ぁ-ゖァ-ヺ一-鿿]/g;

/** The runs of Japanese text and the bytes around them. */
function segmentsOf(bytes, encoding) {
  const wide = encoding === 'utf16';
  const step = wide ? 2 : 1;
  const decoder = new TextDecoder(labels[encoding]);
  const isText = (at) => charLength[encoding](bytes, at);
  const segments = [];
  let lineStart = 0;
  let afterLineEnd = false;

  for (let at = 0; at < bytes.length;) {
    if (!isText(at)) {
      const zero = bytes[at] === 0 && (!wide || bytes[at + 1] === 0);
      const line = bytes[at] === 10 && (!wide || bytes[at + 1] === 0);
      if (zero || line) {
        lineStart = at + step;
        afterLineEnd = line;
      }
      // A UTF-16 script can start at an odd byte of its file.
      at += wide && !line && !zero && isText(at + 1) ? 1 : step;
      continue;
    }
    let end = at;
    for (let length = isText(at); length; length = isText(end)) end += length;
    const text = decoder.decode(bytes.subarray(at, end));
    // Without kana this long it is Chinese: some games hold every language's text side by side.
    if (text.length > 12 && !kana.test(text)) {
      at = end;
      continue;
    }
    const before = [at - 2 * step, at - step].filter((each) => each >= 0);
    let head = '';
    // Comments and commands show at the start of a line.
    if (afterLineEnd && at - lineStart < 200) {
      for (let each = lineStart; each < at && each < lineStart + 12 * step; each += step) {
        const next = mark(bytes[each]);
        if (next !== 'a' || !head.endsWith('a')) head += next;
      }
    }
    segments.push([text, before.map((each) => mark(bytes[each])).join(''), mark(bytes[end]), head]);
    at = end;
  }
  return segments;
}

const count = (segments, chars) =>
  segments.reduce((sum, [text]) => sum + (text.match(chars)?.length ?? 0), 0);

function sampleOf(path) {
  const file = openSync(path, 'r');
  try {
    const sample = Buffer.allocUnsafe(sampleBytes);
    return sample.subarray(0, readSync(file, sample, 0, sampleBytes, 0));
  } finally {
    closeSync(file);
  }
}

/**
 * Changes when a game is patched, not when it saves (many save in their own folder).
 * shortcut: only files of 1 MB and more count, so a smaller patch goes unnoticed until read again.
 */
export const filesState = (dir) =>
  createHash('sha256')
    .update(JSON.stringify(scriptFiles(dir).filter(({ size }) => size >= 1 << 20)))
    .digest('hex');

/** The files a script can be in, with what tells whether they changed. */
export function scriptFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !media.test(entry.name))
    .flatMap((entry) => {
      const path = join(entry.parentPath, entry.name);
      try {
        const { size, mtimeMs } = statSync(path);
        return size >= 256 && size <= maxFileBytes ? [{ path, size, mtimeMs }] : [];
      } catch {
        return []; // Gone or unreadable: the others are still looked at.
      }
    })
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
}

/** The files' script: { id, files: [{ name, segments }] }, undefined when none is readable. */
export function findScript(dir, files = scriptFiles(dir)) {
  const groups = new Map();
  for (const { path } of files) {
    try {
      const found = readable(sampleOf(path));
      if (!found) continue;
      const key = `${found.encoding} ${found.xor} ${found.add} ${extname(path).toLowerCase()}`;
      const bytes = readFileSync(path);
      // Undone in place: the stored byte is (text ^ xor) + add.
      if (found.xor || found.add)
        for (let index = 0; index < bytes.length; index += 1)
          bytes[index] = (bytes[index] - found.add) ^ found.xor;
      const segments = segmentsOf(bytes, found.encoding);
      const characters = count(segments, japanese);
      // Pictures can look like text by chance, but then as random kanji: Japanese is half kana (less
      // with Chinese beside it).
      if (count(segments, /[ぁ-ゖァ-ヺ]/g) < characters / 6) continue;
      const group = groups.get(key) ?? { files: [], characters: 0 };
      group.files.push({ name: path.slice(dir.length + 1), segments });
      group.characters += characters;
      groups.set(key, group);
    } catch {
      // Unreadable: the others are still looked at.
    }
  }
  // One engine writes its script files one way and under one extension (readmes aside): the group with the most text is the script.
  const best = [...groups.values()].sort((a, b) => b.characters - a.characters)[0];
  return best && named(best.files);
}

/** Bytes kept around a file's text, for what stands before its first line and after its last */
const around = 4;

/**
 * One file's text out of the memory its load changed (chimiscript.c): `old` is what was there
 * before. The loader's buffer and the engine's copy of it are the same text twice, one fixed
 * distance apart: only the first is kept.
 */
function caught(bytes, old, encoding) {
  // Text left there by an earlier file changes by a few bytes too, when something is put on it.
  const isNew = ([from, to]) => {
    let changed = 0;
    for (let at = from; at < to; at += 1) if (bytes[at] !== old[at]) changed += 1;
    return changed * 4 >= to - from;
  };
  const runs = runsOf(bytes, encoding, 6).filter(isNew);
  if (!runs.length) return undefined;

  const seen = new Map();
  const gaps = new Map();
  for (const [from, to] of runs) {
    const text = bytes.latin1Slice(from, to);
    const gap = from - seen.get(text);
    if (gap) gaps.set(gap, (gaps.get(gap) ?? 0) + 1);
    seen.set(text, from);
  }
  const [gap, times] = [...gaps].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const kept =
    times >= 20 && times >= runs.length * 0.4
      ? runs.filter(
          ([from, to]) =>
            to + gap <= bytes.length && bytes.compare(bytes, from + gap, to + gap, from, to) === 0
        )
      : runs;
  // UTF-16 stays on the text's own even or odd bytes.
  return bytes.subarray(Math.max(kept[0][0] % 2, kept[0][0] - around), kept.at(-1)[1] + around);
}

/** The script chimiscript.dll read out of the game into `dir`; undefined when too little. */
export function grabbedScript(dir) {
  const sets = new Map();
  for (const line of readFileSync(join(dir, 'list.txt'), 'latin1').split('\n')) {
    const [set, number, found, , name] = line.split('\t');
    if (!name) continue;
    const each = sets.get(set) ?? { found: 0, files: [] };
    each.found += Number(found);
    each.files.push({ number, name });
    sets.set(set, each);
  }
  // A first try can have caught something else (system scripts): the set with the most text.
  const best = [...sets.values()].sort((a, b) => b.found - a.found)[0];
  const grabbed = (best?.files ?? []).flatMap(({ number, name }) => {
    const path = join(dir, `${number}.new`);
    return existsSync(path) ? [{ name, number, bytes: readFileSync(path) }] : [];
  });
  // One game writes one way: files too short to tell go with the others.
  const votes = new Map();
  for (const { bytes } of grabbed) {
    const encoding = readable(bytes, true)?.encoding;
    if (encoding) votes.set(encoding, (votes.get(encoding) ?? 0) + 1);
  }
  const [encoding] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
  if (!encoding) return undefined;
  const files = grabbed.flatMap(({ name, number, bytes }) => {
    // KiriKiri gives the whole file itself, with nothing around it.
    const old = join(dir, `${number}.old`);
    const own = existsSync(old) ? caught(bytes, readFileSync(old), encoding) : bytes;
    const segments = own ? segmentsOf(own, encoding) : [];
    return segments.length ? [{ name, segments }] : [];
  });
  return named(files);
}

/** A script with its id, undefined when it has too little text. */
function named(files) {
  if (files.reduce((sum, each) => sum + count(each.segments, japanese), 0) < minCharacters)
    return undefined;
  const id = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16);
  return { id, files };
}

/** `task` (findScript, or grabbedScript) off the main thread; undefined too when it fails. */
export function scanScript(dir, task = 'findScript') {
  return new Promise((resolve) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { scanDir: dir, task } });
    worker.once('message', resolve);
    worker.once('error', () => resolve(undefined));
    worker.once('exit', () => resolve(undefined));
  });
}

if (!isMainThread && workerData?.scanDir)
  parentPort.postMessage({ findScript, grabbedScript }[workerData.task](workerData.scanDir));
