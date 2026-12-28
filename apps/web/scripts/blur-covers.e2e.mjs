/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of explicit covers blurred in the library (book-card.svelte), on a desktop and a
// phone: a series of two games with VNDB covers, the first one's explicit by VNDB's rating, seeded.
// The covers are drawn by the test, no VNDB. Screenshots are the artifact. Not in CI (a dev server,
// Chromium).
//
//   cd apps/web && VITE_EDITION=standalone pnpm exec vite dev --port 5186 &
//   BASE_URL=http://localhost:5186 node scripts/blur-covers.e2e.mjs   (OUT=<dir> for the shots)
//
// It fails when: the explicit cover is sharp in the Store, the Series view or the book page, or the
// other one is blurred; Show cover doesn't show it, or keeps it sharp for the next visit; it can't be
// tapped on a phone; the setting off leaves one blurred, or isn't kept; a search result's explicit
// cover is sharp; the page has errors.

/* global console, getComputedStyle, indexedDB, localStorage, process -- Node, and the page inside page.evaluate */
import { Buffer } from 'node:buffer';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, devices } from 'playwright';

const base = process.env.BASE_URL ?? 'http://localhost:5186';
const out = process.env.OUT ?? join(tmpdir(), 'chimi-blur-covers-e2e');
const step = (text) => console.log(`- ${text}`);
const same = (what, got, wanted) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted))
    throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};
const drawing = `<svg xmlns="http://www.w3.org/2000/svg" width="375" height="529"><rect width="375" height="529" fill="#246"/><circle cx="187" cy="200" r="90" fill="#fc6"/><text x="60" y="430" font-size="60" fill="#fff">COVER</text></svg>`;

mkdirSync(out, { recursive: true });

async function run(name, options) {
  const browser = await chromium.launch();
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];

  page.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(error.message));
  await context.route('https://t.vndb.org/**', (route) =>
    route.fulfill({ contentType: 'image/svg+xml', body: Buffer.from(drawing) })
  );
  await context.route('https://api.vndb.org/**', (route) =>
    route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: {
        results: [2, 1.3].map((sexual, index) => ({
          id: `v${index + 7}`,
          title: `Result ${index}`,
          image: { url: `https://t.vndb.org/cv/${index}.jpg`, sexual, violence: 0 }
        }))
      }
    })
  );

  /** Whether each cover inside `scope` is blurred, once all have loaded */
  const blurred = async (scope) => {
    const images = page.locator(`${scope} img`);

    await images.first().waitFor();
    // The loading blur goes over 0.85 s.
    await page.waitForTimeout(1200);
    return images.evaluateAll((all) =>
      Object.fromEntries(
        all.map((image) => [
          image.alt || image.src.split('/').pop(),
          getComputedStyle(image).filter.includes('blur') &&
            parseFloat(getComputedStyle(image).filter.slice(5)) > 0
        ])
      )
    );
  };
  const library = async () => {
    await page.goto(`${base}/manage`);
    await page.locator('.library-card-title, .series-card').first().waitFor();
  };
  const open = async (index) => {
    await page
      .locator('.cover-card-main[title="あ"], .cover-card-main[title="い"]')
      .nth(index)
      .click();
    await page.locator('.details').waitFor();
  };

  try {
    await page.goto(`${base}/manage`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => {
      localStorage.setItem('storageChosen', '1');
      localStorage.setItem('libraryTab', 'store');

      return new Promise((resolve, reject) => {
        const request = indexedDB.open('books');

        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction('data', 'readwrite');

          ['あ', 'い'].forEach((title, index) =>
            tx.objectStore('data').put({
              id: index + 1,
              title,
              elementHtml: `<!--ttu-vn-->${JSON.stringify({
                encoding: 'sjis',
                files: [],
                engine: 'vnbox',
                folder: `g${index}`,
                exe: 'game.exe',
                metadata: {
                  source: 'vndb',
                  url: `https://vndb.org/v${index + 1}`,
                  title,
                  description: '',
                  cover: `https://t.vndb.org/cv/${index}.jpg`,
                  explicit: index === 0,
                  genres: [],
                  released: `200${index}-01-01`,
                  score: null,
                  related: [`v${2 - index}`],
                  modified: 1
                }
              })}`,
              characters: 0,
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

    step(`${name}: the Store and the Series view blur the explicit cover only`);
    await library();
    same('the Store', await blurred('.library-card'), { あ_cover: true, い_cover: false });
    await page.screenshot({ path: join(out, `${name}-store.png`) });
    await page.getByRole('radio', { name: 'Series' }).click();
    same('the Series view', await blurred('.series-cover'), { あ_cover: true });
    await page.getByRole('radio', { name: 'Books' }).click();

    step(`${name}: Show cover shows it on its page, until it is opened again`);
    await open(0);
    same('the page', await blurred('.details-cover-image'), { あ_cover: true });
    await page.screenshot({ path: join(out, `${name}-page.png`) });
    await page.getByRole('button', { name: 'Show cover' }).click();
    same('shown', await blurred('.details-cover-image'), { あ_cover: false });
    await library();
    await open(0);
    same('opened again', await blurred('.details-cover-image'), { あ_cover: true });

    step(`${name}: so does a search for details`);
    await page.getByRole('button', { name: 'Change details' }).click();
    same('the results', await blurred('.details-candidates'), { '0.jpg': true, '1.jpg': false });
    await library();
    await open(1);
    await blurred('.details-cover-image');
    same(
      'Show cover on the other',
      await page.getByRole('button', { name: 'Show cover' }).count(),
      0
    );

    step(`${name}: the setting turns it off, and stays`);
    await page.goto(`${base}/settings?section=general`);
    // The page is prerendered: a click before its scripts have run does nothing.
    await page.waitForLoadState('networkidle');

    const setting = page.getByRole('switch', { name: 'Blur explicit covers' });

    await setting.click();
    same('the switch', await setting.getAttribute('aria-checked'), 'false');
    await page.screenshot({ path: join(out, `${name}-setting.png`) });
    await library();
    same('switched off', await blurred('.library-card'), { あ_cover: false, い_cover: false });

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
