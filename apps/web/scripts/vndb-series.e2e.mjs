/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of series made from VNDB's sequels (vndb-series.ts) in the library: three games
// whose titles share nothing, seeded with their VNDB details, and a book. Screenshots of the Series
// view and the series are the artifact. Not in CI (a dev server, Chromium).
//
//   cd apps/web && VITE_EDITION=standalone pnpm exec vite dev --port 5185 &
//   BASE_URL=http://localhost:5185 node scripts/vndb-series.e2e.mjs   (OUT=<dir> for the shots)
//
// It fails when: the games aren't one series, or the book is in it; they aren't in release order; the
// book page doesn't name the series, or calls a game "Vol."; a game a reader takes out comes back,
// now or after a reload; the page has errors.

/* global console, indexedDB, localStorage, process -- Node, and the page inside page.evaluate */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

const base = process.env.BASE_URL ?? 'http://localhost:5185';
const out = process.env.OUT ?? join(tmpdir(), 'chimi-vndb-series-e2e');
const step = (text) => console.log(`- ${text}`);
const same = (what, got, wanted) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted))
    throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};

mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];

page.setDefaultTimeout(15_000);
page.on('pageerror', (error) => errors.push(error.message));

const store = async () => {
  await page.goto(`${base}/manage`);
  await page.locator('.library-card-title, .series-card').first().waitFor();
};
const openSeries = async () => {
  await page.getByRole('radio', { name: 'Series' }).click();
  await page.locator('.series-card').first().waitFor();
};
const cards = () =>
  page
    .locator('.series-card')
    .evaluateAll((all) =>
      all.map((card) => [
        card.querySelector('.series-name').textContent,
        card.querySelector('.series-count').textContent
      ])
    );
const titles = () => page.locator('.library-card-title').allInnerTexts();

try {
  await page.goto(`${base}/manage`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => {
    localStorage.setItem('storageChosen', '1');
    localStorage.setItem('libraryTab', 'store');

    return new Promise((resolve, reject) => {
      const open = indexedDB.open('books');

      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('data', 'readwrite');
        const vn = (id, title, released, related) =>
          `<!--ttu-vn-->${JSON.stringify({
            encoding: 'sjis',
            files: [],
            engine: 'vnbox',
            folder: id,
            exe: 'game.exe',
            metadata: {
              source: 'vndb',
              url: `https://vndb.org/${id}`,
              title,
              description: '',
              cover: '',
              genres: [],
              released,
              score: null,
              related,
              modified: 1
            }
          })}`;

        [
          ['虚ノ少女', vn('v3', '虚ノ少女', '2013-02-08', ['v2'])],
          ['カルタグラ', vn('v1', 'カルタグラ ～ツキ狂イノ病～', '2005-04-28', ['v2'])],
          ['殻ノ少女', vn('v2', '殻ノ少女', '2008-06-27', ['v1', 'v3'])],
          ['普通の本', '<div>本文</div>']
        ].forEach(([title, elementHtml], index) =>
          tx.objectStore('data').put({
            id: index + 1,
            title,
            elementHtml,
            characters: index === 3 ? 100 : 0,
            styleSheet: '',
            blobs: {},
            coverImage: '',
            hasThumb: true,
            sections: [],
            lastBookModified: index + 1,
            lastBookOpen: 0
          })
        );
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      };
    });
  });

  step('the games are one series, the book is in none');
  await store();
  await openSeries();
  same('the series', await cards(), [['カルタグラ', '3']]);
  await page.screenshot({ path: join(out, 'series.png') });

  step('in release order, and named on the book page without a volume number');
  await page.locator('.series-open').click();
  await page.locator('.library-card-title').first().waitFor();
  same('the order', await titles(), ['カルタグラ ～ツキ狂イノ病～', '殻ノ少女', '虚ノ少女']);
  await page.screenshot({ path: join(out, 'order.png') });
  await page.locator('.cover-card-main').nth(1).click();
  const line = page.locator('.details-series');
  await line.waitFor();
  same('the book page', /カルタグラ/.test(await line.innerText()), true);
  same('a volume number', /Vol/.test(await line.innerText()), false);
  await page.screenshot({ path: join(out, 'book.png') });

  step('a game taken out stays out');
  await line.getByRole('button', { name: 'Make series' }).click();
  await page.getByRole('checkbox', { name: '虚ノ少女' }).uncheck();
  await page.getByRole('button', { name: 'Save series' }).click();
  await page.getByRole('button', { name: 'Save series' }).waitFor({ state: 'detached' });
  await store();
  if (!(await page.locator('.series-card').count())) await openSeries();
  same('after a reload', await cards(), [['カルタグラ', '2']]);

  same('page errors', errors, []);
  console.log(`Passed; screenshots in ${out}`);
} catch (error) {
  await page.screenshot({ path: join(out, 'failed.png') });
  throw error;
} finally {
  await browser.close();
}
