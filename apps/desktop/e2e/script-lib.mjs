/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// What the script tests share (script.e2e.mjs, packed.e2e.mjs): the app started in silence, made-up
// lines, Shift JIS, and what the app has stored.

/* global document, indexedDB, localStorage, TextDecoder -- used inside page.evaluate */
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const desktop = join(import.meta.dirname, '..');
const { _electron } = createRequire(join(desktop, '../web/package.json'))('playwright');
export const step = (text) => console.log(`- ${text}`);
export const fail = (text) => {
  throw new Error(text);
};
export const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function until(what, check, ms = 60_000) {
  let value;
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    value = await check();
    if (value) return value;
  }
  fail(`timed out: ${what}`);
}

// Shift JIS from its decoder: Node only encodes UTF-8.
const codes = new Map();
const decoder = new TextDecoder('shift_jis');
for (let high = 0x81; high < 0xeb; high += high === 0x9f ? 0x41 : 1)
  for (let low = 0x40; low < 0xfd; low += 1) {
    const char = decoder.decode(Uint8Array.of(high, low));
    if (char.length === 1 && !codes.has(char)) codes.set(char, [high, low]);
  }
export const toSjis = (text) =>
  Buffer.from([...text].flatMap((c) => codes.get(c) ?? [c.charCodeAt(0)]));

// Every line different, of common words: a seeded pick, so each run has the same script.
let seed = 11;
const pick = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];
const line = () =>
  `${pick(['私は', '彼は', '妹が', '先生も', '友人の'])}${pick(['昨日の', '静かな', '遠い町の', '古びた', '冬の'])}${pick(['教室で', '駅前に', '海辺を', '屋上から', '図書館へ'])}${pick(['小さな声を', '長い手紙を', '白い花を', '忘れた傘を', '約束の話を'])}${pick(['そっと見つけたのだ。', 'ずっと待っていたのだ。', 'また思い出したのだ。', 'ひとりで探していたのだ。', '急に信じたくなったのだ。'])}`;
export const unique = (count) => {
  const lines = new Set();
  while (lines.size < count) lines.add(line());
  return [...lines];
};
export const counted = (text) => text.replace(/[^ぁ-ゖァ-ヺー一-鿿]/g, '').length;

/** Starts the app with everything it writes under `root`. */
export function startApp(root) {
  const runtime = join(root, 'runtime');
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  mkdirSync(join(root, 'home'), { recursive: true });
  writeFileSync(
    join(root, 'silent.conf'),
    'pcm.!default { type null }\nctl.!default { type null }\n'
  );
  return _electron.launch({
    executablePath: join(desktop, 'node_modules/electron/dist/electron'),
    args: ['--no-sandbox', '--ozone-platform=x11', desktop],
    env: {
      ...process.env,
      // Only the X display it was given, never the desktop's own Wayland session or sound.
      WAYLAND_DISPLAY: '',
      XDG_SESSION_TYPE: 'x11',
      XDG_RUNTIME_DIR: runtime,
      XDG_CONFIG_HOME: join(root, 'config'),
      HOME: join(root, 'home'),
      // Nothing listens there and ALSA has only its null device: the run can't be heard.
      PULSE_SERVER: `unix:${root}/no-sound`,
      ALSA_CONFIG_PATH: join(root, 'silent.conf')
    }
  });
}

/** The database's and the page's state */
export const state = (page, title) =>
  page.evaluate(async (wanted) => {
    const all = (name, store) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(name);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const request = open.result.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => {
            open.result.close();
            resolve(request.result);
          };
        };
      });
    const book = (await all('books', 'data')).find((each) => each.title === wanted);
    const read = (await all('ttu-annotations', 'vnRead')).find((each) => each.title === wanted);
    const today = (await all('books', 'statistic')).filter((each) => each.title === wanted);
    return {
      id: book?.id,
      length: book?.characters,
      read: read?.characters,
      ranges: read?.script?.read,
      today: today.reduce((sum, each) => sum + each.charactersRead, 0)
    };
  }, title);
export const placeText = (page) =>
  page.evaluate(() => document.querySelector('.vp [role=status]')?.textContent.trim());

/** Builds <name>.c beside this file into the game's folder, as a 32-bit game. */
export const buildGame = (name, gameDir) =>
  execFileSync('i686-w64-mingw32-gcc', [
    '-municode',
    '-mwindows',
    '-O2',
    '-s',
    '-o',
    join(gameDir, `${name}.exe`),
    join(import.meta.dirname, `${name}.c`),
    ...['-lole32', '-luuid', '-lwinmm', '-ldinput8', '-ldxguid']
  ]);

/** Library → Import → Installed game, as a player adds one. */
export async function addGame(app, page, gameDir, name, title) {
  await page.waitForLoadState('load');
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  }, gameDir);
  await page.evaluate(() => {
    localStorage.setItem('storageChosen', '1');
    localStorage.setItem('statisticsEnabled', '1');
  });
  await page.goto('http://127.0.0.1:41917/manage');
  await page.getByTitle('Import books').click();
  await page.getByRole('button', { name: 'Installed game…' }).click();
  await page.getByRole('button', { name: 'Choose folder…' }).click();
  await page.locator('.ng-program', { hasText: `${name}.exe` }).click();
  await page.locator('.ng-field input').fill(title);
  await page.getByRole('button', { name: 'Add game' }).click();
  await page.locator('.ng').waitFor({ state: 'detached' });
}
