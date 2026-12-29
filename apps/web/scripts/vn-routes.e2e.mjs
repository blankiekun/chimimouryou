/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of a visual novel's characters and routes on its book page
// (details-characters.svelte, details-routes.svelte), on a desktop and a phone: two games and a book,
// seeded; VNDB's answers are the test's own, the portraits drawn. Screenshots are the artifact. Not in
// CI (a dev server, Chromium).
//
//   cd apps/web && VITE_EDITION=standalone pnpm exec vite dev --port 5187 &
//   BASE_URL=http://localhost:5187 node scripts/vn-routes.e2e.mjs   (OUT=<dir> for the shots)
//
// It fails when: VNDB is asked before the reader asks; a character that is a spoiler in this game is
// named anywhere, or one that is a spoiler only in another game is left out; VNDB's second page is
// missed; the order isn't by role; an explicit portrait is sharp; a failed request can't be tried
// again; a route's tick or a removal is gone after a reload, a route is there twice, or shows on the
// other game; VNDB's routes hold more than the main characters; a malformed synced list breaks the
// page; a book has either section; a control doesn't fit a phone or a thumb; the page has errors.

/* global console, document, getComputedStyle, indexedDB, innerWidth, localStorage, process -- Node, and the page inside page.evaluate */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright';

const base = process.env.BASE_URL ?? 'http://localhost:5187';
const out = process.env.OUT ?? join(tmpdir(), 'chimi-vn-routes-e2e');
const step = (text) => console.log(`- ${text}`);
const same = (what, got, wanted) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted))
    throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="260"><rect width="200" height="260" fill="#246"/><circle cx="100" cy="100" r="50" fill="#fc6"/></svg>`;
const character = (id, name, original, vns, sexual = 0) => ({
  id,
  name,
  original,
  image: { url: `https://t.vndb.org/ch/${id}.jpg`, sexual },
  vns: vns.map(([vn, role, spoiler]) => ({ id: vn, role, spoiler }))
});
const pages = [
  [
    character('c1', 'Sunohara Youhei', '春原 陽平', [['v1', 'side', 0]]),
    character('c2', 'Furukawa Nagisa', '古河 渚', [['v1', 'primary', 0]]),
    character('c3', 'Okazaki Ushio', '岡崎 汐', [
      ['v1', 'primary', 2],
      ['v9', 'primary', 0]
    ])
  ],
  [
    character('c4', 'Fujibayashi Kyou', '藤林 杏', [['v1', 'primary', 0]], 1.8),
    character('c5', 'Okazaki Tomoya', '岡崎 朋也', [
      ['v9', 'side', 2],
      ['v1', 'main', 0]
    ]),
    { ...character('c6', 'Gentleman', null, [['v1', 'appears', 0]]), image: null }
  ]
];

mkdirSync(out, { recursive: true });

async function run(name, options) {
  const browser = await chromium.launch();
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  let asked = 0;
  let failing = true;

  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await context.route('https://t.vndb.org/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: drawing })
  );
  await context.route('https://api.vndb.org/**', (route) => {
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };

    if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
    asked += 1;
    if (failing) return route.fulfill({ status: 500, headers, body: '' });

    const index = (route.request().postDataJSON().page ?? 1) - 1;

    return route.fulfill({ headers, json: { results: pages[index], more: index === 0 } });
  });

  const open = async (title) => {
    await page.goto(`${base}/manage`);
    await page.locator(`.cover-card-main[title="${title}"]`).first().click();
    await page.locator('.details').waitFor();
  };
  const characters = page.locator('.details-characters');
  const routes = page.locator('.details-routes');
  const listed = () =>
    routes
      .locator('li')
      .evaluateAll((all) =>
        all.map((item) => [item.innerText.trim(), item.querySelector('input').checked])
      );
  const add = async (text) => {
    await routes.getByLabel('Add a route').fill(text);
    await routes.getByRole('button', { name: 'Add', exact: true }).click();
  };

  try {
    await page.goto(`${base}/manage`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => {
      localStorage.setItem('storageChosen', '1');
      localStorage.setItem('libraryTab', 'store');
      localStorage.setItem('vnRoutes', JSON.stringify({ ゲーム二: { broken: 1 } }));

      return new Promise((resolve, reject) => {
        const request = indexedDB.open('books');

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction('data', 'readwrite');

          ['ゲーム一', 'ゲーム二', '本'].forEach((title, index) =>
            tx.objectStore('data').put({
              id: index + 1,
              title,
              elementHtml:
                title === '本'
                  ? '<div>本文</div>'
                  : `<!--ttu-vn-->${JSON.stringify({
                      encoding: 'sjis',
                      files: [],
                      engine: 'vnbox',
                      folder: `g${index}`,
                      exe: 'game.exe',
                      ...(index === 0 && {
                        metadata: {
                          source: 'vndb',
                          url: 'https://vndb.org/v1',
                          title,
                          description: '',
                          cover: '',
                          explicit: false,
                          genres: [],
                          released: '2004-04-28',
                          score: null,
                          developers: [],
                          related: [],
                          modified: 1
                        }
                      })
                    })}`,
              characters: 2,
              styleSheet: '',
              blobs: {},
              coverImage: '',
              hasThumb: true,
              sections: [],
              lastBookModified: 9 - index,
              lastBookOpen: 0
            })
          );
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        };
      });
    });

    step(`${name}: characters come when asked, again after a failure, without spoilers`);
    await open('ゲーム一');
    await characters.waitFor();
    await page.waitForTimeout(500);
    same('requests before asking', asked, 0);
    await characters.getByRole('button', { name: 'Show characters' }).click();
    await characters.getByRole('alert').waitFor();
    failing = false;
    await characters.getByRole('button', { name: 'Show characters' }).click();
    await characters.locator('li').first().waitFor();
    same(
      'the characters',
      await characters
        .locator('li')
        .evaluateAll((all) => all.map((item) => item.innerText.split('\n').filter(Boolean))),
      [
        ['岡崎 朋也', 'Okazaki Tomoya', 'Protagonist'],
        ['古河 渚', 'Furukawa Nagisa', 'Main character'],
        ['藤林 杏', 'Fujibayashi Kyou', 'Main character'],
        ['春原 陽平', 'Sunohara Youhei', 'Side character'],
        ['Gentleman', 'Brief appearance']
      ]
    );
    same(
      'blurred portraits',
      await characters
        .locator('img')
        .evaluateAll((all) => all.map((image) => getComputedStyle(image).filter !== 'none')),
      [false, false, true, false]
    );
    await characters.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(out, `${name}-characters.png`) });

    step(`${name}: routes from VNDB and typed ones, ticked and removed, stay`);
    await routes.getByRole('button', { name: 'Add the main characters' }).click();
    await routes.locator('li').first().waitFor();
    same('from VNDB', await listed(), [
      ['古河 渚', false],
      ['藤林 杏', false]
    ]);
    await add('  アフターストーリー ');
    await add('古河 渚');
    await add('   ');
    await routes.getByLabel('古河 渚', { exact: true }).check();
    await routes.getByRole('button', { name: 'Remove 藤林 杏' }).click();
    await open('ゲーム一');
    await routes.locator('li').first().waitFor();
    same('after a reload', await listed(), [
      ['古河 渚', true],
      ['アフターストーリー', false]
    ]);
    await routes.scrollIntoViewIfNeeded();
    same(
      'controls outside the screen',
      await page.evaluate(() =>
        [...document.querySelectorAll('.details-routes *, .details-characters *')]
          .filter((element) => element.getBoundingClientRect().right > innerWidth + 1)
          .map((element) => element.className)
      ),
      []
    );
    const cross = await routes.getByRole('button', { name: 'Remove 古河 渚' }).boundingBox();

    same('a remove button of 44px', [cross.width >= 44, cross.height >= 44], [true, true]);
    await page.screenshot({ path: join(out, `${name}-routes.png`) });

    step(`${name}: the other game has its own, a book neither`);
    await open('ゲーム二');
    await routes.waitFor();
    same('the other game', [await listed(), await characters.count()], [[], 0]);
    await add('真ルート');
    same('the other game, added', await listed(), [['真ルート', false]]);
    await open('本');
    await page.waitForTimeout(500);
    same('a book', [await routes.count(), await characters.count()], [0, 0]);

    same('page errors', errors, []);
  } catch (error) {
    await page.screenshot({ path: join(out, `${name}-failed.png`) });
    throw new Error(`${name}: ${error.message}`, { cause: error });
  } finally {
    await browser.close();
  }
}

await Promise.all([
  run('desktop', { viewport: { width: 1280, height: 900 } }),
  run('phone', { ...devices['Pixel 7'] })
]);
console.log(`Passed; screenshots in ${out}`);
