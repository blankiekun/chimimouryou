/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of a packed script read out of the running game (native/chimiscript.c,
// chimihook --script, games.js, script-scan.js grabbedScript) on Linux with Wine: the real app,
// helpers and LunaHook, and packedvn.c, whose made-up script only its own loader can read. Silent.
// Not in CI.
//
//   cd apps/desktop && pnpm run fetch && pnpm run build:web
//   xvfb-run -a node e2e/packed.e2e.mjs        (E2E_DIR=<dir> keeps the run's files there)
//
// It fails when: a game is read though nobody asked; the button isn't offered, or stays once the
// script is there; a file or line is missing, doubled or wrong (the length isn't the shown text's);
// the game crashes, stops, or shows another line than it would have (it writes down each one); the
// text hook gives no lines after; the place isn't found; the game is read again at a later start, or
// the script is gone then; it is still used after the game was patched; a save counts as a patch.
// Artifact: packed.png (/hook with the length and place) and packed.json (what was measured).

/* global window -- used inside page.evaluate */
import { Buffer } from 'node:buffer';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  until
} from './script-lib.mjs';
import { openGame, openSession } from './hook-page.mjs';

const root = process.env.E2E_DIR ?? mkdtempSync(join(tmpdir(), 'chimi-packed-'));
const gameDir = join(root, 'games', 'Packed VN');
const title = '圧縮VN';
rmSync(root, { recursive: true, force: true });
mkdirSync(gameDir, { recursive: true });

const lines = unique(1500);
const scenes = Array.from({ length: 15 }, (each, index) =>
  lines.slice(index * 100, index * 100 + 100)
);
const shownLength = lines.reduce((sum, text) => sum + counted(text), 0);

/** packedvn.c's archive: count, entries (name, offset, packed size, size) XORed, then the files. */
function archive() {
  const files = scenes.map((scene) => {
    const text = toSjis(scene.map((line) => `${line}\n`).join(''));
    const packed = [];
    let key = 0x5a;
    const put = (byte) => {
      packed.push(byte ^ key);
      key = (key * 77 + 13 + packed.length - 1) & 255;
    };
    for (let at = 0; at < text.length;) {
      let times = 1;
      while (times < 255 && text[at + times] === text[at]) times += 1;
      put(times);
      put(text[at]);
      at += times;
    }
    return { size: text.length, packed: Buffer.from(packed) };
  });
  const head = Buffer.alloc(files.length * 60);
  let offset = 4 + head.length;
  files.forEach(({ size, packed }, index) => {
    head.write(`scene${String(index).padStart(3, '0')}.scr`, index * 60);
    [offset, packed.length, size].forEach((value, each) =>
      head.writeUInt32LE(value, index * 60 + 48 + each * 4)
    );
    offset += packed.length;
  });
  const count = Buffer.alloc(4);
  count.writeUInt32LE(files.length);
  // Pictures and sound make a real archive big; a patch is seen by its size and time.
  return Buffer.concat([
    count,
    head.map((byte) => byte ^ 0x33),
    ...files.map(({ packed }) => packed),
    Buffer.alloc(1 << 20)
  ]);
}
writeFileSync(join(gameDir, 'data.pak'), archive());
buildGame('packedvn', gameDir);

const app = await startApp(root);
let output = '';
app.process().stdout.on('data', (chunk) => (output += chunk));
app.process().stderr.on('data', (chunk) => (output += chunk));
const hint = (page) => page.locator('.hook-hint', { hasText: /script/i }).allTextContents();
try {
  const page = await app.firstWindow();
  await addGame(app, page, gameDir, 'packedvn', title);
  const { id } = await state(page, title);
  const open = () => page.goto(`http://127.0.0.1:41917/hook?native=${id}`);
  const titleThread = () => page.locator('.nt-row', { hasText: 'TextOutW' }).first();
  const closeGame = async () => {
    await page.goto('http://127.0.0.1:41917/manage');
    await app.evaluate(
      (electron, dir) =>
        new Promise((resolve) => {
          process.getBuiltinModule('node:child_process').execFile('pkill', ['-f', dir], resolve);
        }),
      'packedvn.exe'
    );
    await until(
      'the game to close',
      () => page.evaluate(async () => !(await window.chimiDesktop.games.list()).running),
      20_000
    );
  };
  const options = () =>
    page.evaluate(async () => {
      const { games } = window.chimiDesktop;
      const [{ folder }] = (await games.list()).games;
      return games.options(folder);
    });

  // First start: nobody asked, so the game isn't read; the button is offered.
  await open();
  const wanted = page.getByRole('button', { name: 'Read it at the next start' });
  await openSession(page);
  await wanted.waitFor({ timeout: 120_000 });
  await titleThread().waitFor({ state: 'attached', timeout: 120_000 });
  if ((await state(page, title)).length) fail('a length though nobody asked for the script');
  await wanted.click();
  await page.getByRole('button', { name: 'Don’t read it' }).waitFor();
  step('offered, and asked for');
  await closeGame();

  // Second start: read, while the game shows its lines.
  await open();
  await openGame(page);
  await titleThread().click({ timeout: 120_000 });
  const known = () =>
    until(
      'a place in the script',
      async () => (await placeText(page))?.includes('is known'),
      90_000
    );
  await known();
  const measured = await until(
    'the length',
    async () => {
      const now = await state(page, title);
      return now.length ? now : undefined;
    },
    60_000
  );
  if (measured.length !== shownLength) fail(`length ${measured.length}, not ${shownLength}`);
  if (await wanted.count()) fail('still offered though the script is there');
  if ((await options()).readScript) fail('asked for again at the next start');
  step(`length ${measured.length}, place known`);
  await openSession(page);
  await page.screenshot({ path: join(root, 'packed.png'), fullPage: true });
  // Ten scenes on, the game shows just what it would have.
  const played = await until(
    'the game to go on',
    () => {
      const text = readFileSync(join(gameDir, 'shown.txt'));
      return text.filter((byte) => byte === 10).length >= 40 ? text : undefined;
    },
    60_000
  );
  const shown = toSjis(
    scenes
      .flatMap((scene) => scene.slice(0, 5))
      .map((line) => `${line}\n`)
      .join('')
  );
  if (played.compare(shown, 0, played.length)) fail('the game showed other lines after the read');
  // Off the page: the app saves once the lines pause, which these don't.
  const shownOnPage = await page.locator('.hook-text li').allTextContents();
  const missed = scenes
    .flatMap((scene) => scene.slice(0, 5))
    .slice(0, 38)
    .filter((line) => !shownOnPage.some((each) => each.includes(line)));
  if (missed.length) fail(`${missed.length} lines didn't come: ${missed.join(' ')}`);
  const counts = await page.locator('.hook-session', { hasText: 'chars' }).textContent();
  const read = Number(counts.split('/')[0].replace(/\D/g, ''));
  const least = shownOnPage.slice(1).reduce((sum, line) => sum + counted(line), 0);
  if (read < least * 0.95) fail(`${read} characters read, not ${least}`);
  step(`the game goes on as it would have; ${read} characters read`);
  writeFileSync(join(gameDir, 'save01.dat'), 'a save');
  await closeGame();

  // Third start: the kept script at once, no reading.
  await open();
  await openSession(page);
  await page.locator('.vp').waitFor({ timeout: 60_000 });
  if ((await hint(page)).some((text) => text.includes('Reading'))) fail('read a second time');
  step('kept for the next start, a new save beside it');
  await closeGame();

  // Patched: offered again.
  writeFileSync(join(gameDir, 'patch.pak'), Buffer.alloc(2 << 20, 1));
  await open();
  await openSession(page);
  await wanted.waitFor({ timeout: 60_000 });
  step('offered again after a patch');
  await closeGame();
  writeFileSync(
    join(root, 'packed.json'),
    JSON.stringify({ shownLength, measured, read }, null, 1)
  );
  console.log(`Passed. Artifacts in ${root}`);
} catch (error) {
  const page = app.windows()[0];
  if (page) {
    await page.screenshot({ path: join(root, 'failed.png'), fullPage: true }).catch(() => {});
    console.log(JSON.stringify(await state(page, title)), await hint(page));
  }
  console.log(output.split('\n').slice(-25).join('\n'));
  throw error;
} finally {
  await app.close().catch(() => {});
}
