/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of the analysis tools in the app, which doesn't carry them (analysis-tools.js):
// Settings' own download of the difficulty estimates from the real published site (~120 MB), then a
// seeded book's estimate made with them. Linux; not in CI (needs a display and the site).
//
//   cd apps/desktop && pnpm run fetch && pnpm run build:web
//   xvfb-run -a node e2e/analysis-tools.e2e.mjs        (OUT=<dir> for the screenshots)
//
// It fails when: the size isn't offered; the download fails or stops short of its files; the tools
// don't start in the app (a wrong type or a damaged file), so the book gets no estimate; the tools
// are asked from the network again after a reload; the page has errors.

/* global document, indexedDB, localStorage -- used inside page.evaluate */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const desktop = join(import.meta.dirname, '..');
const { _electron } = createRequire(join(desktop, '../web/package.json'))('playwright');
const root = mkdtempSync(join(tmpdir(), 'chimi-tools-'));
const out = process.env.OUT ?? join(tmpdir(), 'chimi-analysis-tools-e2e');
const step = (text) => console.log(`- ${text}`);

// Never on the desktop of whoever runs it (E2E_VISIBLE=1 to watch).
const running = execFileSync('ps', ['-eo', 'args']).toString();
if (!running.includes(`Xvfb ${process.env.DISPLAY} `) && !process.env.E2E_VISIBLE)
  throw new Error('Run it with xvfb-run -a');
mkdirSync(out, { recursive: true });

const app = await _electron.launch({
  executablePath: join(desktop, 'node_modules/electron/dist/electron'),
  args: ['--no-sandbox', '--ozone-platform=x11', desktop],
  env: {
    ...process.env,
    // xvfb-run changes only DISPLAY: a Wayland desktop's own variables would open it all there.
    WAYLAND_DISPLAY: undefined,
    XDG_SESSION_TYPE: 'x11',
    XDG_CONFIG_HOME: join(root, 'config')
  }
});

try {
  const page = await app.firstWindow();
  const errors = [];
  const asked = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.url().includes('/analysis-tools/')) asked.push(request.url());
  });
  page.setDefaultTimeout(30_000);
  await page.waitForLoadState('load');
  const origin = new URL(page.url()).origin;
  await page.evaluate(() => {
    localStorage.setItem('storageChosen', '1');
    localStorage.setItem('libraryTab', 'store');
  });
  await page.goto(`${origin}/manage`);
  await page.waitForLoadState('networkidle');
  await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('books');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('data', 'readwrite');
          const text = [
            '親譲りの無鉄砲で小供の時から損ばかりしている。',
            '小学校に居る時分学校の二階から飛び降りて一週間ほど腰を抜かした事がある。',
            'なぜそんな無闇をしたと聞く人があるかも知れぬ。',
            '別段深い理由でもない。新築の二階から首を出していたら、同級生の一人が冗談に、いくら威張っても、そこから飛び降りる事は出来まい。弱虫やーい。と囃したからである。'
          ];
          tx.objectStore('data').put({
            id: 1,
            title: '見本',
            elementHtml: `<div>${Array.from({ length: 60 }, () => text.map((line) => `<p>${line}</p>`).join('')).join('')}</div>`,
            characters: 9000,
            styleSheet: '',
            blobs: {},
            coverImage: '',
            hasThumb: true,
            sections: [],
            lastBookModified: 1,
            lastBookOpen: 0
          });
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        };
      })
  );

  step('Settings downloads the difficulty estimates');
  await page.goto(`${origin}/settings?section=general`);
  await page.waitForLoadState('networkidle');
  const row = page.locator('.settings-item', { hasText: 'Difficulty estimates' });
  await row.scrollIntoViewIfNeeded();
  await row.getByRole('button', { name: /^Download \(\d+ MB\)$/ }).click();
  await Promise.race([
    row.getByRole('button', { name: 'Remove' }).waitFor({ timeout: 240_000 }),
    row
      .getByRole('alert')
      .waitFor({ timeout: 240_000 })
      .then(async () => {
        throw new Error(await row.getByRole('alert').innerText());
      })
  ]);
  await page.screenshot({ path: join(out, 'settings.png') });

  step('the book gets its estimate, from the tools kept in the app');
  await page.goto(`${origin}/manage`);
  asked.length = 0;
  await page.locator('.cover-card-main[title="見本"]').first().click();
  await page.locator('.details').waitFor();
  const estimate = page.locator('.details').getByRole('button', { name: 'Estimate', exact: true });
  const level = page.locator('.details-difficulty-score');
  await Promise.race([level.waitFor(), estimate.waitFor()]);
  if (await estimate.isVisible()) await estimate.click();
  await level.waitFor({ timeout: 90_000 });
  await page.screenshot({ path: join(out, 'estimate.png') });
  const again = asked.filter((url) => !url.endsWith('/manifest.json'));
  if (again.length) throw new Error(`asked again: ${again.join(', ')}`);
  if (errors.length) throw new Error(`page errors: ${errors.join('; ')}`);
  console.log(
    `Passed: ${(await page.evaluate(() => document.querySelector('.details-difficulty').innerText)).replace(/\s+/g, ' ')}; screenshots in ${out}`
  );
} catch (error) {
  await (await app.firstWindow()).screenshot({ path: join(out, 'failed.png') }).catch(() => {});
  throw error;
} finally {
  await app.close();
  rmSync(root, { recursive: true, force: true });
}
