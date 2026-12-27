/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of what visual novels add to the statistics (/v and /hook) when the reader does
// everyday things: a stub player and a fake WebSocket feed, no game or tool. Prints the counts and
// leaves screenshots as the artifact. Not in CI (a dev server, Chromium).
//
//   cd apps/web && VITE_EDITION=standalone pnpm exec vite dev --port 5181 &
//   BASE_URL=http://localhost:5181 node scripts/vn-stats.e2e.mjs        (OUT=<dir> for the shots)
//
// It fails when: /v doesn't count from the first line on without a click, or counts the title
// screen; the time while the page is hidden or Stats is off counts; the last line's time is lost
// on leaving; a correction made while the game is open is overwritten; lines sent while another
// page of the app is open are lost or counted twice; two /hook tabs both count a line, or none does
// once the first closes; a title typed a little differently misses its book.

/* global console, document, Event, process, setTimeout, window -- Node, and the page inside page.evaluate */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE_URL ?? 'http://localhost:5181';
const out = process.env.OUT ?? join(tmpdir(), 'chimi-vn-stats-e2e');
const tool = 'ws://localhost:6677';

mkdirSync(out, { recursive: true });

const step = (text) => console.log(`- ${text}`);
const expect = (ok, text) => {
  if (!ok) throw new Error(text);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, text, timeout = 15_000) {
  const end = Date.now() + timeout;

  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(text);
}

const addGame = (page, title) =>
  page.evaluate(async (name) => {
    const { database } = await import('/src/lib/data/store.ts');

    await database.upsertData(
      {
        title: name,
        styleSheet: '',
        elementHtml: `<!--ttu-vn-->${JSON.stringify({ encoding: 'utf8', files: ['0.txt'] })}`,
        blobs: { '0.txt': new Blob(['']) },
        coverImage: '',
        hasThumb: false,
        characters: 1000,
        sections: [],
        lastBookModified: Date.now(),
        lastBookOpen: 0
      },
      'overwrite'
    );
    return (await database.getDataByTitle(name)).id;
  }, title);

/** The game's counts over all days, as saved */
const counts = (page, title) =>
  page.evaluate(async (name) => {
    const { database } = await import('/src/lib/data/store.ts');
    const rows = await database.getStatisticsForBook(name);

    return {
      characters: rows.reduce((sum, row) => sum + row.charactersRead, 0),
      seconds: rows.reduce((sum, row) => sum + row.readingTime, 0)
    };
  }, title);

const browser = await chromium.launch();

async function context() {
  const made = await browser.newContext({ viewport: { width: 1280, height: 860 } });

  // The engine's page: keeps startGame's options for the test to send texts with.
  await made.route('**/vn/player.html*', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><canvas id="canvas"></canvas><script>window.startGame = async (options) => { window.game = options; }; window.engineSet = () => {};</script>'
    })
  );
  return made;
}

async function player() {
  const made = await context();
  const page = await made.newPage();
  const title = 'テストの青写真';
  const frame = () => page.frames().find((each) => each.url().includes('player.html'));
  const say = (text) =>
    frame().evaluate(
      (line) => window.game.onText(new TextEncoder().encode(line), 0, new Int32Array(), 0),
      text
    );
  const hide = (state) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { value, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);

  await page.goto(`${base}/hook`);
  const id = await addGame(page, title);

  await page.goto(`${base}/v?id=${id}`);
  await waitFor(() => frame()?.evaluate(() => !!window.game), '/v: the game never started');

  step('/v: counts from the first line, without the title screen');
  await sleep(4000);
  await say('吾輩は猫である。');
  await sleep(2000);
  await say('名前はまだ無い。');
  await waitFor(async () => (await counts(page, title)).characters === 14, '/v: 14 expected');
  let now = await counts(page, title);

  console.log(`  ${JSON.stringify(now)}`);
  expect(now.seconds >= 2 && now.seconds < 4, `/v: ${now.seconds} s, 2 expected`);

  step('/v: hidden time stops, a correction made meanwhile stays');
  await hide('hidden');
  await sleep(4000);
  await page.evaluate(async (name) => {
    const { database } = await import('/src/lib/data/store.ts');
    const [row] = await database.getStatisticsForBook(name);

    await database.storeStatistics(
      name,
      [{ ...row, charactersRead: 1000, readingTime: 100, lastStatisticModified: Date.now() }],
      'overwrite',
      'local'
    );
  }, title);
  await hide('visible');
  await say('どこで生れたか');
  await waitFor(
    async () => (await counts(page, title)).characters === 1007,
    '/v: the correction was overwritten'
  );
  now = await counts(page, title);
  console.log(`  ${JSON.stringify(now)}`);
  expect(now.seconds < 103, `/v: ${now.seconds} s, hidden time counted`);

  step("/v: Stats off counts nothing; leaving keeps the last line's time");
  await page.getByRole('button', { name: 'Stats' }).click();
  await say('とんと見当がつかぬ');
  await sleep(3000);
  await page.getByRole('button', { name: 'Stats' }).click();
  await say('何でも薄暗い所で');
  await sleep(3000);
  await page.screenshot({ path: join(out, 'v.png') });
  const before = (await counts(page, title)).seconds;

  await hide('hidden');
  await waitFor(
    async () => (await counts(page, title)).seconds >= before + 3,
    "/v: the last line's time was lost"
  );
  now = await counts(page, title);
  console.log(`  ${JSON.stringify(now)}`);
  expect(now.characters === 1015, `/v: ${now.characters} characters, 1015 expected`);
  expect(now.seconds < before + 5, `/v: ${now.seconds} s: time with Stats off counted`);
  await made.close();
}

async function texthooker() {
  const made = await context();
  const sockets = [];

  await made.routeWebSocket(tool, (ws) => {
    const socket = { ws, open: true };

    sockets.push(socket);
    ws.onClose(() => (socket.open = false));
  });
  const send = (text) => sockets.filter((each) => each.open).forEach(({ ws }) => ws.send(text));
  const connected = (page) =>
    page
      .getByRole('status')
      .filter({ hasText: /^Connected$/ })
      .waitFor();
  const lines = (page) => page.locator('.hook-text li').allInnerTexts();
  const title = 'CROSS†CHANNEL';
  const page = await made.newPage();

  await page.goto(`${base}/hook`);
  await addGame(page, title);
  await page.evaluate(() => window.localStorage.setItem('hookTitle', 'ｃｒｏｓｓ channel'));
  await page.reload();
  await connected(page);

  step('/hook: a title typed a little differently counts toward its book');
  await sleep(1000);
  send('吾輩は猫である。');
  await waitFor(async () => (await counts(page, title)).characters === 7, '/hook: not linked');

  step('/hook: lines sent while Settings is open count once back, with their time');
  await page.locator('a[href$="/settings"]:visible').first().click();
  await page.waitForURL(/\/settings/);
  send('名前はまだ無い。');
  await sleep(3000);
  send('どこで生れたか');
  await sleep(500);
  await page.goBack();
  await connected(page);
  await waitFor(
    async () => (await counts(page, title)).characters === 21,
    `/hook: ${JSON.stringify(await counts(page, title))}, 21 characters expected`
  );
  let now = await counts(page, title);

  console.log(`  ${JSON.stringify(now)}`);
  expect(now.seconds >= 3, `/hook: ${now.seconds} s, the time between them is missing`);
  expect((await lines(page)).length === 3, '/hook: the lines are not in the list');

  step('/hook: two tabs count a line once; the second goes on when the first closes');
  const second = await made.newPage();

  await second.goto(`${base}/hook`);
  await connected(second);
  await sleep(1000);
  send('とんと見当がつかぬ');
  await waitFor(async () => (await lines(second)).at(-1) === 'とんと見当がつかぬ', 'second tab');
  await sleep(4000);
  now = await counts(page, title);
  console.log(`  ${JSON.stringify(now)}`);
  expect(now.characters === 30, `/hook: ${now.characters} characters, 30 expected`);
  await second.locator('.hook-figures').click();
  await second.getByText('Another tab counts').waitFor();
  await second.screenshot({ path: join(out, 'second-tab.png') });
  await page.close();
  await sleep(500);
  send('何でも薄暗い所で');
  await waitFor(
    async () => (await counts(second, title)).characters === 38,
    '/hook: the second tab did not take over'
  );
  console.log(`  ${JSON.stringify(await counts(second, title))}`);
  await made.close();
}

try {
  await Promise.all([player(), texthooker()]);
  step(`passed; shots in ${out}`);
} finally {
  await browser.close();
}
