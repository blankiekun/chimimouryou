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

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  addGame,
  buildGame,
  counted,
  fail,
  placeText,
  startApp,
  state,
  step,
  toSjis,
  unique,
  until,
  wait
} from './script-lib.mjs';
import { openGame } from './hook-page.mjs';

const root = process.env.E2E_DIR ?? mkdtempSync(join(tmpdir(), 'chimi-script-'));
const gameDir = join(root, 'games', 'Test VN');
const title = 'テストVN';
rmSync(root, { recursive: true, force: true });
mkdirSync(gameDir, { recursive: true });

const all = unique(1000);
const opening = all.slice(0, 30);
const files = {
  'aa_flashback.scr': [...all.slice(500, 700), ...opening, ...all.slice(700)],
  'bb_start.scr': [...opening, ...all.slice(30, 500)]
};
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
buildGame('testvn', gameDir);

let app = await startApp(root);
const seen = [];
try {
  let page = await app.firstWindow();
  await addGame(app, page, gameDir, 'testvn', title);
  step('the game is in the library');

  await page.goto(`http://127.0.0.1:41917/hook?native=${(await state(page, title)).id}`);
  // The title line is on for 12 s: time to pick its thread before the script starts.
  await openGame(page);
  await page.locator('.nt-row', { hasText: titleLine }).first().click({ timeout: 180_000 });
  step('the text thread is picked');
  // Both files hold the opening, so its length is known before the place is.
  const early = await until('the length', async () => (await state(page, title)).length, 180_000);
  if (early !== shownLength) fail(`length ${early} during the opening, not ${shownLength}`);
  if ((await placeText(page))?.includes('is known')) fail('no length before the place was sure');
  if ((await state(page, title)).ranges?.length) fail('read text is marked while two files fit');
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
  await until('the length', async () => (await state(page, title)).length);
  // The last line comes within the hook's 500 ms of the skipped ones, so in one text with them.
  const flewPast = [...skippedLines, lastLine];
  const today = chars([titleLine, ...readLines]);
  const settled = await until(
    'the skipped lines',
    async () => {
      const now = await state(page, title);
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

  app = await startApp(root);
  page = await app.firstWindow();
  await page.waitForURL(/^http/);
  const after = await state(page, title);
  if (JSON.stringify(after.ranges) !== JSON.stringify(settled.ranges))
    fail('what was read is gone after a restart');
  step('kept after a restart');
  await page.goto(`http://127.0.0.1:41917/hook?native=${after.id}`);
  const wanted = chars([...leadIn, ...opening]);
  const flashback = await until(
    'the flashback told from the opening',
    async () => {
      const now = await state(page, title);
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
  console.log(JSON.stringify(await state(page, title)));
  console.log((await page.locator('.hook-text li').allTextContents()).slice(-12).join('\n'));
  throw error;
} finally {
  await app.close().catch(() => {});
}
