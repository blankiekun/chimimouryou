/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check, in a real Electron with real windows, of what keeps the app from going white or
// dead (recovery.js, start-installer.js) and of the scaled view's hand-over (scaler.js). Needs no
// build, game or Wine. Not in CI.
//
//   cd apps/desktop && npx electron e2e/recovery.e2e.mjs
//   E2E_SLOW_EXE=<file>: a program Windows hasn't scanned yet (any new, big, unsigned one that just
//   exits), to see the main thread stay free while it starts.
//
// It fails when: a window whose renderer crashed or hangs isn't loaded again; one that crashes on
// and on is reloaded without end instead of asking; starting a program holds the main thread for
// 1 s, or one that can't start doesn't say so; the game isn't told the view is off while it is
// hidden (its own clicks are masked then), or on again when it is back.
// Artifact: the steps printed, or written to E2E_OUT.

import { app, BrowserWindow, screen } from 'electron';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { clearInterval, setInterval, setTimeout } from 'node:timers';
import { recoverWindow } from '../recovery.js';
import { gameScaler } from '../scaler.js';
import { startInstaller } from '../start-installer.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const step = (text) => {
  console.log(text);
  if (process.env.E2E_OUT) appendFileSync(process.env.E2E_OUT, `${text}\n`);
};
async function until(what, check, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await check()) return;
  throw new Error(`Not in ${ms} ms: ${what}`);
}

async function recovery() {
  const window = new BrowserWindow({ width: 300, height: 200 });
  const asked = [];
  const dialog = {
    showMessageBox: async (_window, box) => (asked.push(box.message), { response: 0 })
  };
  recoverWindow(window, { name: 'test', log: (text) => step(`    log: ${text}`), dialog });
  let loads = 0;
  window.webContents.on('did-finish-load', () => (loads += 1));
  await window.loadURL('data:text/html,<p>alive');
  const crash = () => window.webContents.forcefullyCrashRenderer();
  const text = () => window.webContents.executeJavaScript('document.body.textContent');

  crash();
  await until('the crashed page is back', () => loads === 2);
  if ((await text()) !== 'alive') throw new Error('the page came back empty');
  step('- a crashed window loads its page again');

  // What Chromium says after 30 s of a page not answering input.
  window.emit('unresponsive');
  await until('the hung page is back', () => loads === 3);
  if (asked.join() !== 'This page isn’t responding') throw new Error(`asked: ${asked}`);
  step('- a hung one asks, then loads it again');

  crash();
  await until('the third reload', () => loads === 4);
  crash();
  await until('it asks', () => asked.length === 2);
  if (asked[1] !== 'This page keeps crashing') throw new Error(`asked: ${asked}`);
  await until('Reload reloads', () => loads === 5);
  step('- one that keeps crashing asks before it goes on');
  window.destroy();
}

async function installer() {
  const file = process.env.E2E_SLOW_EXE ?? process.execPath;
  let longest = 0;
  let last = performance.now();
  const beat = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 10);
  const from = performance.now();
  await startInstaller(file, ['--version']);
  const took = Math.round(performance.now() - from);
  clearInterval(beat);
  step(`- a program started in ${took} ms, the main thread held ${Math.round(longest)} ms at most`);
  if (longest > 1000) throw new Error('the main thread was held');
  const failed = await startInstaller(join(import.meta.dirname, 'missing.exe'), []).then(
    () => undefined,
    (error) => error.message
  );
  if (!failed) throw new Error('a missing program "started"');
  step(`- one that can't says so: ${failed}`);
}

async function view() {
  const game = new BrowserWindow({ width: 320, height: 240, useContentSize: true });
  await game.loadURL('data:text/html,<body style="background:teal">');
  const told = [];
  const scaler = gameScaler({
    BrowserWindow,
    screen,
    platform: process.platform,
    page: join(import.meta.dirname, '../scaled.html'),
    preload: join(import.meta.dirname, '../scaled-preload.cjs'),
    sourceId: async () => game.getMediaSourceId(),
    onShown() {},
    onView: (on) => told.push(on)
  });
  const { x, y, width, height } = game.getContentBounds();
  const front = (active) => scaler.window({ x, y, width, height, active, hwnd: 1, xid: 0 });
  front(true);
  scaler.set(1.5);
  await until('the view shows', () => told.join() === 'true');
  front(false);
  if (told.join() !== 'true,false') throw new Error(`hidden, the game was told: ${told}`);
  front(true);
  if (told.join() !== 'true,false,true') throw new Error(`back, the game was told: ${told}`);
  scaler.set(1);
  scaler.close();
  if (told.join() !== 'true,false,true,false') throw new Error(`off, the game was told: ${told}`);
  step('- the game has the real pointer back whenever the scaled view is hidden');
  game.destroy();
}

app.setPath('userData', join(app.getPath('temp'), `chimi-recovery-${process.pid}`));
app.on('window-all-closed', () => {});
app
  .whenReady()
  .then(() => Promise.all([recovery(), installer(), view()]))
  .then(
    () => (step('PASS'), app.exit(0)),
    (error) => (step(`FAIL: ${error.stack}`), app.exit(1))
  );
