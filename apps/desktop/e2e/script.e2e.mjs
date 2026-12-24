/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of the game's own script on /hook (script-scan.js, vn-script.ts) on Linux with
// Wine: the real app, helper and LunaHook, the test VN (testvn.c, scenes) showing lines of a made-up
// script that lies beside it in Shift JIS with every byte XORed. No sound: a silent sound server
// address is given. Not in CI.
//
//   cd apps/desktop && pnpm run fetch && pnpm run build:web
//   xvfb-run -a node e2e/script.e2e.mjs        (E2E_DIR=<dir> keeps the run's files there)
//
// It fails when: the script isn't found, or a readme beside it is taken for it; the length waits for
// the place to be sure, though the opening's lines are the same in both files; the place stays
// unknown, or the opening is marked read while its lines are still in two files (it is in both, as a
// flashback); the page shows a file's name or how many places fit (spoilers); in a second run the
// flashback, shown after a jump elsewhere, isn't told from the opening although only its lead-in was
// read just before; the length isn't the shown text's (comments and labels left
// out); text shown while in doubt isn't marked once settled, or marked in the wrong file; lines the
// game skips through aren't marked read, or count as today's; what was read isn't there after a restart.
// Artifact: script.png (/hook at the end) and script.json (what was measured).

/* global document, indexedDB, localStorage, TextDecoder -- used inside page.evaluate */
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const desktop = join(import.meta.dirname, '..');
const { _electron } = createRequire(join(desktop, '../web/package.json'))('playwright');
const root = process.env.E2E_DIR ?? mkdtempSync(join(tmpdir(), 'chimi-script-'));
const gameDir = join(root, 'games', 'Test VN');
const home = join(root, 'home');
const title = 'テストVN';
const step = (text) => console.log(`- ${text}`);
const fail = (text) => {
  throw new Error(text);
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(what, check, ms = 60_000) {
  let value;
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    value = await check();
    if (value) return value;
  }
  fail(`timed out: ${what}`);
}

rmSync(root, { recursive: true, force: true });
mkdirSync(gameDir, { recursive: true });
mkdirSync(home, { recursive: true });
const runtime = join(root, 'runtime');
mkdirSync(runtime, { mode: 0o700 });

// Shift JIS from its decoder: Node only encodes UTF-8.
const codes = new Map();
const decoder = new TextDecoder('shift_jis');
for (let high = 0x81; high < 0xeb; high += high === 0x9f ? 0x41 : 1)
  for (let low = 0x40; low < 0xfd; low += 1) {
    const char = decoder.decode(Uint8Array.of(high, low));
    if (char.length === 1 && !codes.has(char)) codes.set(char, [high, low]);
  }
const toSjis = (text) => Buffer.from([...text].flatMap((c) => codes.get(c) ?? [c.charCodeAt(0)]));

// Every line different, of common words: a seeded pick, so each run has the same script.
let seed = 11;
const pick = (list) => list[(seed = (seed * 48271) % 2147483647) % list.length];
const line = () =>
  `${pick(['私は', '彼は', '妹が', '先生も', '友人の'])}${pick(['昨日の', '静かな', '遠い町の', '古びた', '冬の'])}${pick(['教室で', '駅前に', '海辺を', '屋上から', '図書館へ'])}${pick(['小さな声を', '長い手紙を', '白い花を', '忘れた傘を', '約束の話を'])}${pick(['そっと見つけたのだ。', 'ずっと待っていたのだ。', 'また思い出したのだ。', 'ひとりで探していたのだ。', '急に信じたくなったのだ。'])}`;
const unique = (count) => {
  const lines = new Set();
  while (lines.size < count) lines.add(line());
  return [...lines];
};
const all = unique(1000);
const opening = all.slice(0, 30);
const files = {
  'aa_flashback.scr': [...all.slice(500, 700), ...opening, ...all.slice(700)],
  'bb_start.scr': [...opening, ...all.slice(30, 500)]
};
const counted = (text) => text.replace(/[^ぁ-ゖァ-ヺー一-鿿]/g, '').length;
const shownLength = Object.values(files)
  .flat()
  .reduce((sum, text) => sum + counted(text), 0);
const comment = '演出メモ背景を切り替える';
/** Where aa_flashback.scr ends in the script's characters */
const flashbackEnd = files['aa_flashback.scr'].reduce(
  (sum, text) => sum + counted(comment) + counted(text),
  0
);
mkdirSync(join(gameDir, 'data'));
for (const [name, lines] of Object.entries(files)) {
  const text = lines
    .map((each, index) => `; ${comment}\r\n@bg ${index}\r\n\t"${each}"\r\n`)
    .join('');
  writeFileSync(
    join(gameDir, 'data', name),
    toSjis(text).map((byte) => byte ^ 0x5a)
  );
}
writeFileSync(join(gameDir, 'readme.txt'), toSjis('このゲームの遊び方の説明です。\r\n'.repeat(60)));
// The game shows the opening and goes on in bb_start, then skips fast through the lines after.
const readLines = files['bb_start.scr'].slice(0, 48);
const skippedLines = files['bb_start.scr'].slice(48, 82);
// The last is shown long enough for the hook to send what flew past.
const lastLine = files['bb_start.scr'][82];
const titleLine = 'タイトルの画面です';
writeFileSync(
  join(gameDir, 'scenes.txt'),
  [
    `-1 1 once auto 12000 ${titleLine}`,
    ...readLines.map((text) => `-1 1 once auto 700 ${text}`),
    ...skippedLines.map((text) => `-1 1 once auto 60 ${text}`),
    `-1 1 once auto 6000 ${lastLine}`
  ].join('\n')
);
execFileSync('i686-w64-mingw32-gcc', [
  '-municode',
  '-mwindows',
  '-O2',
  '-s',
  '-o',
  join(gameDir, 'testvn.exe'),
  join(import.meta.dirname, 'testvn.c'),
  ...['-lole32', '-luuid', '-lwinmm', '-ldinput8', '-ldxguid']
]);

const start = () =>
  _electron.launch({
    executablePath: join(desktop, 'node_modules/electron/dist/electron'),
    args: ['--no-sandbox', '--ozone-platform=x11', desktop],
    env: {
      ...process.env,
      // Only the X display it was given, never the desktop's own Wayland session or sound.
      WAYLAND_DISPLAY: '',
      XDG_SESSION_TYPE: 'x11',
      XDG_RUNTIME_DIR: runtime,
      XDG_CONFIG_HOME: join(root, 'config'),
      HOME: home,
      // Nothing listens there and ALSA has only its null device: the run can't be heard.
      PULSE_SERVER: `unix:${root}/no-sound`,
      ALSA_CONFIG_PATH: join(root, 'silent.conf')
    }
  });
writeFileSync(
  join(root, 'silent.conf'),
  'pcm.!default { type null }\nctl.!default { type null }\n'
);
/** The database's and the page's state */
const state = (page) =>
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
const placeText = (page) =>
  page.evaluate(() => document.querySelector('.vp [role=status]')?.textContent.trim());

let app = await start();
const seen = [];
try {
  let page = await app.firstWindow();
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
  await page.locator('.ng-program', { hasText: 'testvn.exe' }).click();
  await page.locator('.ng-field input').fill(title);
  await page.getByRole('button', { name: 'Add game' }).click();
  await page.locator('.ng').waitFor({ state: 'detached' });
  step('the game is in the library');

  await page.goto(`http://127.0.0.1:41917/hook?native=${(await state(page)).id}`);
  // The title line is on for 12 s: time to pick its thread before the script starts.
  await page.locator('button', { hasText: titleLine }).first().click({ timeout: 180_000 });
  step('the text thread is picked');
  // Both files hold the opening, so its length is known before the place is.
  const early = await until('the length', async () => (await state(page)).length, 180_000);
  if (early !== shownLength) fail(`length ${early} during the opening, not ${shownLength}`);
  if ((await placeText(page))?.includes('is known')) fail('no length before the place was sure');
  if ((await state(page)).ranges?.length) fail('read text is marked while two files fit');
  step(`the length during the opening: ${early}`);
  // Read text is only marked once the opening is over: its lines fit both files.
  await until(
    'a place in the script',
    async () => {
      const text = await placeText(page);
      if (text && seen.at(-1) !== text) seen.push(text);
      return text?.includes('is known');
    },
    180_000
  );
  const shownLines = await page.locator('.hook-text li').count();
  // The title, the opening, then a line or two (the page is asked 5 times a second).
  if (shownLines <= opening.length || shownLines > opening.length + 4)
    fail(`sure of the place after ${shownLines} lines`);
  if (await page.getByText(/\.scr|of 2 places/).count())
    fail('the page names a script file or the number of places');
  step(`the place, after ${shownLines} lines: ${seen.join(' / ')}`);

  const chars = (lines) => lines.reduce((sum, text) => sum + counted(text), 0);
  await until('the length', async () => (await state(page)).length);
  // The last line comes within the hook's 500 ms of the skipped ones, so in one text with them.
  const flewPast = [...skippedLines, lastLine];
  const today = chars([titleLine, ...readLines]);
  const settled = await until(
    'the skipped lines',
    async () => {
      const now = await state(page);
      const sum = now.ranges?.reduce((total, [from, to]) => total + to - from, 0) ?? 0;
      return sum >= chars([...readLines, ...flewPast]) ? { ...now, sum } : undefined;
    },
    20_000
  );
  if (settled.length !== shownLength) fail(`length ${settled.length}, not ${shownLength}`);
  if (settled.sum !== chars([...readLines, ...flewPast])) fail(`${settled.sum} read: too much`);
  if (settled.today !== today) fail(`${settled.today} characters today, not ${today}`);
  step(`length ${settled.length}, read ${settled.read}, today ${settled.today}`);
  await page.screenshot({ path: join(root, 'script.png'), fullPage: true });
  if (settled.ranges[0][0] < flashbackEnd) fail('the flashback was marked, not the opening');
  await wait(4000);
  await app.close();

  // Second run: the flashback's lead-in, a jump to later text, then the flashback itself.
  const leadIn = files['aa_flashback.scr'].slice(195, 200);
  writeFileSync(
    join(gameDir, 'scenes.txt'),
    [titleLine, ...leadIn, ...files['bb_start.scr'].slice(300, 303), ...opening, '終わりの画面']
      .map((text, index) => `-1 1 once auto ${index ? 700 : 8000} ${text}`)
      .join('\n')
  );

  app = await start();
  page = await app.firstWindow();
  await page.waitForURL(/^http/);
  const after = await state(page);
  if (JSON.stringify(after.ranges) !== JSON.stringify(settled.ranges))
    fail('what was read is gone after a restart');
  step('kept after a restart');
  await page.goto(`http://127.0.0.1:41917/hook?native=${after.id}`);
  const wanted = chars([...leadIn, ...opening]);
  const flashback = await until(
    'the flashback told from the opening',
    async () => {
      const now = await state(page);
      const marked = now.ranges
        .filter(([from]) => from < flashbackEnd)
        .reduce((sum, [from, to]) => sum + to - from, 0);
      return marked >= wanted ? marked : undefined;
    },
    90_000
  );
  if (flashback !== wanted) fail(`${flashback} characters of the flashback, not ${wanted}`);
  step('the flashback is told from the opening by what was read');
  writeFileSync(join(root, 'script.json'), JSON.stringify({ seen, shownLength, settled }, null, 1));
  console.log(`Passed. Artifacts in ${root}`);
} catch (error) {
  const page = app.windows()[0];
  if (!page) throw error;
  console.log(JSON.stringify(await state(page)));
  console.log((await page.locator('.hook-text li').allTextContents()).slice(-12).join('\n'));
  throw error;
} finally {
  await app.close().catch(() => {});
}
