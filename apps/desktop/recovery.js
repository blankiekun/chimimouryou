/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// A window whose page process died stays on screen, white and dead, until the app is restarted:
// it is loaded again here, and a page that hangs can be. The game overlay and the scaled view reload
// quietly (no `dialog`). All of it goes to the log, for Copy diagnostics.

import { setInterval, setTimeout } from 'node:timers';

/** A page that keeps crashing is reloaded this often within `windowMs`, then the reader is asked. */
const maxReloads = 3;
const windowMs = 60_000;
/** The main process late by this much is logged: every window is dead meanwhile. */
const lateMs = 4000;

export function recoverWindow(window, { name, log, dialog }) {
  const { webContents: contents } = window;
  let reloads = [];
  let asking;

  function reload() {
    if (!window.isDestroyed()) contents.reload();
  }

  async function ask(message, detail, buttons) {
    if (!dialog || asking || window.isDestroyed()) return undefined;
    // eslint-disable-next-line no-undef -- a global only: no node: module exports it
    asking = new AbortController();
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      buttons,
      defaultId: 0,
      cancelId: 1,
      message,
      detail,
      signal: asking.signal
    });
    const answered = !asking.signal.aborted;
    asking = undefined;
    return answered ? response : undefined;
  }

  /** The page again, after a crash or a failed load; too often, only when asked to. */
  async function again() {
    const now = Date.now();
    reloads = reloads.filter((at) => at > now - windowMs);
    if (reloads.length < maxReloads) {
      reloads.push(now);
      setTimeout(reload, 500);
      return;
    }
    log(`${name} window: not reloaded again, ${maxReloads} times in a minute`);
    const answer = await ask(
      'This page keeps crashing',
      'What you read is saved. Settings → Desktop games → Copy diagnostics has the details for a bug report.',
      ['Reload', 'Close']
    );
    if (answer === 0) {
      reloads = [];
      reload();
    } else if (answer === 1 && !window.isDestroyed()) window.close();
  }

  contents.on('render-process-gone', (_event, { reason, exitCode }) => {
    log(`${name} window: renderer gone (${reason}, ${exitCode})`);
    asking?.abort();
    if (reason !== 'clean-exit') again();
  });
  contents.on('did-fail-load', (_event, code, description, _url, mainFrame) => {
    // -3: a navigation that another one replaced
    if (!mainFrame || code === -3) return;
    log(`${name} window: load failed (${code} ${description})`);
    again();
  });
  contents.on('preload-error', (_event, _path, error) =>
    log(`${name} window: preload failed: ${error.stack}`)
  );
  window.on('unresponsive', async () => {
    log(`${name} window: not responding`);
    const answer = dialog
      ? await ask('This page isn’t responding', 'Reload it, or wait for it to finish.', [
          'Reload',
          'Wait'
        ])
      : 0;
    // Its end is a render-process-gone, which loads it again.
    if (answer === 0 && !window.isDestroyed()) contents.forcefullyCrashRenderer();
  });
  window.on('responsive', () => {
    log(`${name} window: responding again`);
    asking?.abort();
  });
}

/**
 * Logs what takes every window down at once: a helper process gone (the GPU's: windows are painted
 * again once it is back) and the main process stuck, unless the computer slept.
 */
export function watchApp({ app, BrowserWindow, powerMonitor, log }) {
  app.on('child-process-gone', (_event, { type, reason, exitCode, name }) => {
    if (reason === 'clean-exit') return;
    log(`process gone: ${name ?? type} (${reason}, ${exitCode})`);
    if (type === 'GPU')
      setTimeout(() => {
        for (const window of BrowserWindow.getAllWindows()) window.webContents.invalidate();
      }, 1000);
  });
  let last = Date.now();
  let slept = false;
  powerMonitor.on('suspend', () => (slept = true));
  powerMonitor.on('resume', () => (slept = true));
  setInterval(() => {
    const late = Date.now() - last - 1000;
    if (late > lateMs && !slept) log(`main process stuck for ${(late / 1000).toFixed(1)} s`);
    slept = false;
    last = Date.now();
  }, 1000).unref();
}
