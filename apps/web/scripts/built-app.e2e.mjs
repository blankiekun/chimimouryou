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
// - the overlay doesn't tell the desktop app where the popups are (clicks would reach the game);
// - a card made while a game's line is still spoken loses the voice after a pause (the voice finder,
//   its worker and model, on real speech; the game, its recorder and Anki are stand-ins).

/* global atob, BroadcastChannel, Buffer, console, document, indexedDB, localStorage, performance, navigator, NodeFilter, process, window -- Node, and the page inside page.evaluate */
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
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

/** Two recorded sentences with a pause between, as the desktop app hands them over: mono s16, 24 kHz */
function spokenLine(pause) {
  const rate = 24000;
  const [first, second] = ['voice1', 'voice3'].map((name) => {
    const file = readFileSync(join(import.meta.dirname, `../../desktop/e2e/voices/${name}.wav`));
    const at = file.indexOf('data') + 8;
    const from = file.readUInt32LE(24);
    const samples = new Int16Array(
      file.buffer.slice(
        file.byteOffset + at,
        file.byteOffset + file.length - ((file.length - at) % 2)
      )
    );
    return Int16Array.from(
      { length: Math.floor((samples.length * rate) / from) },
      (_, i) => samples[Math.floor((i * from) / rate)]
    );
  });
  const samples = new Int16Array(first.length + pause * rate + second.length);
  samples.set(first);
  samples.set(second, first.length + pause * rate);
  return { rate, samples, seconds: samples.length / rate };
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
    .getByLabel('Import dictionaries', { exact: true })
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

  const spoken = spokenLine(2);
  const game = await context.newPage();
  let clip;
  await game.route('http://127.0.0.1:8765/**', async (route) => {
    const { action, params } = route.request().postDataJSON() ?? {};
    const empty = { value: '', order: 0 };
    const note = { noteId: 1, modelName: 'E2E', fields: { SentenceAudio: empty, Picture: empty } };
    if (params?.note?.audio) clip = Buffer.from(params.note.audio[0].data, 'base64');
    const result = { findNotes: [1], notesInfo: [note] }[action] ?? null;
    await route.fulfill({
      json: { result, error: null },
      headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' }
    });
  });
  await game.addInitScript(
    ({ pcm, rate }) => {
      const sound = Uint8Array.from(atob(pcm), (c) => c.charCodeAt(0));
      let began;
      const thread = { pid: 1, addr: 1, ctx: 0, ctx2: 0, hookcode: 'E2E', name: 'E2E' };
      const listeners = [];
      window.say = (sentence) => {
        began = performance.now();
        listeners.forEach((tell) =>
          tell({ type: 'text', thread, sentence, seq: 1, at: Date.now() })
        );
      };
      const answers = {
        session: async () => ({ folder: 'e2e', running: true, messages: [] }),
        onHook: (callback) => {
          listeners.push(callback);
          return () => {};
        },
        onHotkey: (callback) => {
          window.mine = () => callback('mine');
          return () => {};
        },
        media: async () => {
          // The recorder's window: what has played by now, silence after it.
          const end = (performance.now() - began) / 1000;
          const heard = new Uint8Array(Math.round(end * rate) * 2);
          heard.set(sound.subarray(0, heard.length));
          return { mode: 'process', audio: { pcm: heard, rate, start: 0, end } };
        }
      };
      window.chimiDesktop = {
        zoomFactor: () => 1,
        games: new Proxy(answers, {
          get: (own, name) => own[name] ?? (async () => (name === 'scale' ? {} : undefined))
        })
      };
    },
    { pcm: Buffer.from(spoken.samples.buffer).toString('base64'), rate: spoken.rate }
  );
  await game.goto(`${base}/manage`);
  const id = await game.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('books');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const add = open.result
            .transaction('data', 'readwrite')
            .objectStore('data')
            .add({
              title: 'E2E game',
              styleSheet: '',
              elementHtml:
                '<!--ttu-vn-->' +
                JSON.stringify({
                  files: [],
                  encoding: 'sjis',
                  engine: 'vnbox',
                  folder: 'e2e',
                  exe: 'e2e.exe',
                  nativeHook: { hookcode: 'E2E', name: 'E2E' }
                }),
              blobs: {},
              coverImage: '',
              hasThumb: false,
              characters: 0,
              sections: [],
              lastBookModified: 1,
              lastBookOpen: 0
            });
          add.onsuccess = () => resolve(add.result);
          add.onerror = () => reject(add.error);
        };
      })
  );
  await game.goto(`${base}/hook?native=${id}`);
  await game.getByText('Playing.').waitFor();
  await game.evaluate(() => window.say('動物もいる。'));
  await game.getByText('動物もいる').waitFor();
  await game.waitForTimeout(1000);
  await game.evaluate(() => window.mine());
  for (let i = 0; i < 300 && !clip; i += 1) await game.waitForTimeout(100);
  await game.screenshot({ path: join(out, 'game.png') });
  if (!clip) fail('A card made while its line was spoken got no sound');
  const length = (clip.length - 44) / 2 / spoken.rate;
  if (length < spoken.seconds - 0.3 || length > spoken.seconds + 1)
    fail(
      `A card made in the first sentence has ${length.toFixed(1)} s of a ${spoken.seconds.toFixed(1)} s line`
    );
  step(
    `a card made while its line is spoken holds all of it, pause included (${length.toFixed(1)} s)`
  );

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
