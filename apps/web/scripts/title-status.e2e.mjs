/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of a title's status (title-status.ts) in the library, on a desktop and a phone:
// a book at 40%, one at 60%, one never opened and a visual novel of unknown length, all seeded.
// Screenshots of the book page, Home, the Store's filter and the Select bar are the artifact. Not in
// CI (a dev server, Chromium).
//
//   cd apps/web && VITE_EDITION=standalone pnpm exec vite dev --port 5183 &
//   BASE_URL=http://localhost:5183 node scripts/title-status.e2e.mjs   (OUT=<dir> for the shots)
//
// It fails when: a dropped or paused title stays on Continue reading, or its place is lost (no
// "Resume at 40%"); a status is gone after a reload; a title counts under Reading and its status
// both, or under neither; a visual novel of unknown length can't be finished; Automatic doesn't
// bring the old state back; the Select bar sets only one of the selected, or stays open; the control
// or the filters don't fit a phone; the page has errors.

/* global console, indexedDB, innerWidth, localStorage, process -- Node, and the page inside page.evaluate */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright';

const base = process.env.BASE_URL ?? 'http://localhost:5183';
const out = process.env.OUT ?? join(tmpdir(), 'chimi-title-status-e2e');

mkdirSync(out, { recursive: true });

const step = (text) => console.log(`- ${text}`);
const expect = (ok, text) => {
  if (!ok) throw new Error(text);
};

const seed = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('books');

        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(['data', 'bookmark'], 'readwrite');
          const vn = `<!--ttu-vn-->${JSON.stringify({ encoding: '', files: [], engine: 'vnbox', folder: 'g1', exe: 'game.exe' })}`;

          [
            ['読みかけ', 0.4, 1000],
            ['もう一冊', 0.6, 1000],
            ['未読の本', 0, 1000],
            ['長さ不明のゲーム', 0.001, 0]
          ].forEach(([title, progress, characters], index) => {
            const id = index + 1;

            tx.objectStore('data').put({
              id,
              title,
              characters,
              styleSheet: '',
              elementHtml: characters ? '<div>本文</div>' : vn,
              blobs: {},
              coverImage: '',
              hasThumb: true,
              sections: [],
              lastBookModified: id,
              lastBookOpen: progress ? Date.now() - id * 1000 : 0
            });
            if (progress) {
              tx.objectStore('bookmark').put({
                dataId: id,
                exploredCharCount: progress * characters,
                progress,
                lastBookmarkModified: Date.now() - id * 1000
              });
            }
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      })
  );

async function run(name, options) {
  const browser = await chromium.launch();
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  const shot = (what) => page.screenshot({ path: join(out, `${name}-${what}.png`) });

  context.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(error.message));

  const continuing = async () =>
    (await page.locator('.shelf').count())
      ? page.locator('.shelf').first().locator('.shelf-title').allInnerTexts()
      : [];
  const open = async (title) => {
    await page.locator(`.cover-card-main[title="${title}"]`).first().click();
    await page.locator('.details').waitFor();
  };
  const back = async () => {
    await page.locator('.details-bar button').first().click();
    await page.locator('.details').waitFor({ state: 'detached' });
  };
  const status = () => page.locator('.details').getByLabel('Status', { exact: true });
  const filters = async () => {
    const toggle = page.locator('.library-sidebar-toggle');

    if (await toggle.isVisible()) await toggle.click();
  };
  const row = (label) =>
    page.locator('.library-filter-row', { hasText: new RegExp(`^\\s*${label}\\s*\\d+\\s*$`) });
  const count = async (label) =>
    Number((await row(label).locator('.library-filter-count').innerText()).trim());

  try {
    await page.goto(`${base}/manage`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => localStorage.setItem('storageChosen', '1'));
    await seed(page);
    await page.reload();
    await page.locator('.shelf-title').first().waitFor();
    expect((await continuing()).length === 3, `Continue reading: ${await continuing()}`);

    step(`${name}: a dropped book leaves Continue reading and keeps its place`);
    await open('読みかけ');
    expect((await status().inputValue()) === '', 'the status starts as Automatic');
    await status().selectOption({ label: 'Dropped' });
    await page.getByRole('button', { name: 'Resume at 40%' }).waitFor();
    await status().scrollIntoViewIfNeeded();
    const box = await status().boundingBox();
    const width = await page.evaluate(() => innerWidth);
    expect(box.x >= 0 && box.x + box.width <= width, 'the status control fits the screen');
    await shot('book-page');
    await back();
    expect(!(await continuing()).includes('読みかけ'), 'the dropped book is still being read');

    step(`${name}: a visual novel of unknown length can be finished, and a reload keeps both`);
    await open('長さ不明のゲーム');
    await status().selectOption({ label: 'Finished' });
    await back();
    await page.reload();
    await page.locator('.shelf-title').first().waitFor();
    expect((await continuing()).join() === 'もう一冊', `Continue reading: ${await continuing()}`);
    await shot('home');

    step(`${name}: every title counts under one status in the Store`);
    await page.evaluate(() => localStorage.setItem('libraryTab', 'store'));
    await page.reload();
    await page.locator('.library-card-title').first().waitFor();
    await filters();
    const counts = {};
    for (const label of ['Unread', 'Reading', 'Completed', 'On hold', 'Dropped'])
      counts[label] = await count(label);
    expect(
      JSON.stringify(Object.values(counts)) === '[1,1,1,0,1]',
      `the filters count ${JSON.stringify(counts)}`
    );
    await shot('filters');
    await row('Dropped').click();
    expect(
      (await page.locator('.library-card-title').allInnerTexts()).join() === '読みかけ',
      'the Dropped filter shows another list'
    );
    await shot('dropped');
    await filters();
    await row('All books').click();

    step(`${name}: the Select bar sets every selected title, and Automatic undoes it`);
    for (const label of ['On hold', 'Automatic']) {
      const cards = page.locator('.library-card .cover-card-main');

      // A long press selects, as a right-click does.
      await cards.first().click({ button: 'right' });
      await page.locator('.library-select-bar').waitFor();
      await page.locator('.library-select-bar').getByRole('button', { name: 'Select all' }).click();
      await shot(`select-${label.replace(' ', '-')}`);
      await page
        .locator('.library-select-bar')
        .getByLabel('Status', { exact: true })
        .selectOption({ label });
      await page.locator('.library-select-bar').waitFor({ state: 'detached' });
      await filters();
      const [held, reading, unread] = [
        await count('On hold'),
        await count('Reading'),
        await count('Unread')
      ];
      expect(
        [held, reading, unread].join() === (label === 'On hold' ? '4,0,0' : '0,3,1'),
        `${label} for all: on hold ${held}, reading ${reading}, unread ${unread}`
      );
      await row('All books').click();
    }

    expect(!errors.length, `page errors: ${errors.join('; ')}`);
  } catch (error) {
    await shot('failed');
    throw new Error(`${name}: ${error.message}\n${errors.join('\n')}`, { cause: error });
  } finally {
    await browser.close();
  }
}

await Promise.all([
  run('desktop', { viewport: { width: 1280, height: 900 } }),
  run('phone', { ...devices['Pixel 7'] })
]);
console.log(`Passed; screenshots in ${out}`);
