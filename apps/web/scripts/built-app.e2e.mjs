/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Uses the finished standalone build, as readers get it: every other front-end test runs the
// development version, and building rewrites the code. In CI after the standalone build.
//
//   cd apps/web && VITE_EDITION=standalone pnpm build && node scripts/built-app.e2e.mjs [build folder]
//                                                              (OUT=<dir> for the screenshots)
//
// It fails when, in the build only or everywhere:
// - a page throws while it loads or the mouse moves over it, or shows nothing (#628: every mouse move
//   threw once a page had the lookup popup, so no word could be looked up);
// - a dictionary doesn't import (its worker), or one missing image costs it its words;
// - a word on the texthooker page or the desktop game overlay opens no popup, a word in the popup
//   doesn't open its own on top, or Escape doesn't close them one by one;
// - the overlay doesn't tell the desktop app where the popups are (clicks would reach the game).

/* global BroadcastChannel, Buffer, console, document, localStorage, navigator, NodeFilter, process, window -- Node, and the page inside page.evaluate */
import { mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { chromium } from 'playwright';
import { serve } from '../../desktop/serve.js';

const root = process.argv[2] ?? 'build';
const out = process.env.OUT ?? join(tmpdir(), 'chimi-built-app-e2e');
const errors = [];
const step = (text) => console.log(`- ${text}`);
const fail = (text) => {
  throw new Error([text, ...new Set(errors)].join('\n  '));
};

mkdirSync(out, { recursive: true });

async function dictionary() {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  const missing = { type: 'structured-content', content: { tag: 'img', path: 'gaiji/none.svg' } };
  const rows = [
    ['猫', '', '', '', 0, ['動物の一種'], 1, ''],
    ['動物', '', '', '', 0, ['生き物', missing], 1, '']
  ];
  const index = { title: 'E2E', revision: '1', format: 3 };
  await writer.add('index.json', new TextReader(JSON.stringify(index)));
  await writer.add('term_bank_1.json', new TextReader(JSON.stringify(rows)));
  return Buffer.from(await writer.close());
}

const server = await serve(root, 0);
const base = `http://127.0.0.1:${server.address().port}`;
// CI has Google Chrome; elsewhere Playwright's own Chromium.
const browser = await chromium.launch(process.env.CI ? { channel: 'chrome' } : {});
const context = await browser.newContext({
  viewport: { width: 1000, height: 700 },
  permissions: ['clipboard-read', 'clipboard-write']
});

context.setDefaultTimeout(10_000);
context.on('page', (page) =>
  page.on('pageerror', (error) => errors.push(`${new URL(page.url()).pathname}: ${error.message}`))
);

/** The middle of a word's first character, in the page's text or the top popup's definitions */
const pointOf = (page, word, selector) =>
  page.evaluate(
    ([text, where]) => {
      const within = [...document.querySelectorAll(where)].at(-1);
      const walker = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = node.nodeValue.indexOf(text);
        if (at < 0 || node.parentElement.closest('style, .source-text, .headword-term')) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const { left, top, width, height } = range.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
      }
      throw new Error(`${text} isn't in ${where}`);
    },
    [word, selector]
  );

async function popups(page, expected) {
  const titles = page.locator('.ttu-dict .dict-query');
  let shown;
  for (let i = 0; i < 50; i += 1) {
    shown = await titles.allInnerTexts();
    if (shown.join() === expected.join()) return;
    await page.waitForTimeout(100);
  }
  await page.screenshot({ path: join(out, 'failed.png') });
  fail(`popups: ${JSON.stringify(shown)}, not ${JSON.stringify(expected)}`);
}

async function lookUp(page, name) {
  await page.keyboard.down('Shift');
  for (const [word, selector, expected] of [
    ['猫', '.hook-text', ['猫']],
    ['動物', '.ttu-dict .dict-body', ['猫', '動物']]
  ]) {
    const { x, y } = await pointOf(page, word, selector);
    await page.mouse.move(x, y, { steps: 5 });
    await popups(page, expected);
  }
  await page.keyboard.up('Shift');
  await page.screenshot({ path: join(out, `${name}.png`) });
}

try {
  const settings = await context.newPage();
  await settings.goto(`${base}/settings?section=dictionary`);
  await settings.evaluate(() => localStorage.setItem('builtInLookups', '1'));
  await settings
    .locator('input[type=file][accept=".zip,application/zip"]')
    .setInputFiles({ name: 'e2e.zip', mimeType: 'application/zip', buffer: await dictionary() });
  await settings.getByText('gaiji/none.svg').waitFor();
  step('a dictionary imports, and says which image it left out');

  const hook = await context.newPage();
  await hook.goto(`${base}/hook`);
  await hook.evaluate(() => navigator.clipboard.writeText('猫がいる。'));
  await hook.locator('.hook-text').or(hook.locator('main, body')).first().waitFor();
  for (let i = 0; i < 20 && !(await hook.locator('.hook-text').count()); i += 1) {
    await hook.keyboard.press('Control+V');
    await hook.waitForTimeout(250);
  }
  await lookUp(hook, 'hook');
  await hook.keyboard.press('Escape');
  await popups(hook, ['猫']);
  await hook.keyboard.press('Escape');
  await popups(hook, []);
  step('words are looked up on the texthooker page, in the popup too, and closed one by one');

  const overlay = await context.newPage();
  // The desktop app's side (apps/desktop/preload.cjs), as far as the overlay page uses it.
  await overlay.addInitScript(() => {
    const state = {
      platform: 'win32',
      area: { x: 0.05, y: 0.6, w: 0.9, h: 0.3 },
      editing: false,
      mode: 'band',
      fontSize: 30,
      opacity: 0.8,
      scaled: false
    };
    window.chimiDesktop = {
      zoomFactor: () => 1,
      overlay: {
        onState: (callback) => {
          callback(state);
          return () => {};
        },
        onLeft: () => () => {},
        setRects: (rects) => (window.sentRects = rects)
      }
    };
  });
  await overlay.goto(`${base}/hook/overlay`);
  for (let i = 0; i < 20 && !(await overlay.getByText('猫がいる').count()); i += 1) {
    await hook.evaluate(() =>
      new BroadcastChannel('chimi-overlay').postMessage({ text: '猫がいる。' })
    );
    await overlay.waitForTimeout(250);
  }
  await lookUp(overlay, 'overlay');
  const untold = await overlay.evaluate(
    () =>
      [...document.querySelectorAll('.ttu-dict')].filter((popup) => {
        const { x, y, width, height } = popup.getBoundingClientRect();
        return !window.sentRects.some(
          (rect) => rect.x === x && rect.y === y && rect.width === width && rect.height === height
        );
      }).length
  );
  if (untold) fail(`${untold} popups on the overlay weren't reported to the desktop app`);
  step('the same on the game overlay, which reports both popups');

  const pages = readdirSync(root)
    .filter((name) => name.endsWith('.html') && !/^(404|source-)/.test(name))
    .map((name) => name.replace(/(index)?\.html$/, ''));
  for (const name of pages) {
    const page = await context.newPage();
    await page.goto(`${base}/${name}`);
    await page.waitForTimeout(500);
    await page.mouse.move(200, 200);
    await page.mouse.move(600, 400, { steps: 4 });
    // /auth only takes a sign-in's answer: opened by hand it is empty.
    if (name !== 'auth' && !(await page.locator('body').innerText()).trim())
      fail(`/${name} shows nothing`);
    await page.close();
  }
  step(`${pages.length} pages load and take the mouse`);

  if (errors.length) fail('Pages threw:');
  console.log(`Passed. Screenshots: ${out}`);
} finally {
  await browser.close();
  server.close();
}
