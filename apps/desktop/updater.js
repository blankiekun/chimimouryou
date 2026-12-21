/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Updates from GitHub releases: checked once per start in packaged builds, downloaded in the
// background, installed only when the reader picks "Restart to update". macOS builds are unsigned,
// which its updater refuses, so there the app only points at the release page.

import { app, dialog, net, shell } from 'electron';
import updater from 'electron-updater';
import { startInstaller } from './start-installer.js';
import { isNewerVersion } from './version.js';

const repo = 'blankiekun/chimimouryou';

async function offerReleasePage(window) {
  const response = await net.fetch(`https://api.github.com/repos/${repo}/releases/latest`);
  if (!response.ok) return;
  const { tag_name: tag, html_url: url } = await response.json();
  // A build newer than /releases/latest (prerelease, local dist) must not be offered an older one.
  if (!tag || !isNewerVersion(tag, app.getVersion())) return;
  const { response: choice } = await dialog.showMessageBox(window, {
    type: 'info',
    buttons: ['Open the release page', 'Later'],
    defaultId: 0,
    cancelId: 1,
    message: `chimimouryou ${tag.replace(/^v/, '')} is out`,
    detail: 'Download it from the release page and replace this copy in Applications.'
  });
  if (choice === 0) shell.openExternal(url);
}

/**
 * Windows: the installer starts off the main thread (start-installer.js) and the app quits once it
 * runs, with the arguments electron-updater's quitAndInstall gives it.
 */
async function installOnWindows(window, file, log) {
  window.setProgressBar(2);
  // eslint-disable-next-line no-undef -- a global only: no node: module exports it
  const waiting = new AbortController();
  dialog
    .showMessageBox(window, {
      type: 'info',
      buttons: ['OK'],
      message: 'Starting the update…',
      detail:
        'Windows checks the installer first, which can take half a minute. The app closes by itself when it’s ready.',
      signal: waiting.signal
    })
    .catch(() => {});
  try {
    await startInstaller(file, ['--updated', '--force-run']);
    waiting.abort();
    app.quit();
  } catch (error) {
    log(`update: the installer didn't start: ${error.message}`);
    waiting.abort();
    if (window.isDestroyed()) return;
    window.setProgressBar(-1);
    const { response } = await dialog.showMessageBox(window, {
      type: 'error',
      buttons: ['Open the release page', 'Later'],
      cancelId: 1,
      message: 'The update couldn’t start',
      detail: `${error.message}\nYou can download and run the installer yourself.`
    });
    if (response === 0) shell.openExternal(`https://github.com/${repo}/releases/latest`);
  }
}

export function checkForUpdates(window, log) {
  if (!app.isPackaged) return;
  if (process.platform === 'darwin') {
    offerReleasePage(window).catch((error) => console.error('Update check failed:', error));
    return;
  }
  const { autoUpdater } = updater;
  // Never install behind the reader's back; a declined update is offered again next start
  // (the download stays cached).
  autoUpdater.autoInstallOnAppQuit = false;
  autoUpdater.on('error', (error) => log(`update failed: ${error.message}`));
  autoUpdater.on('update-downloaded', async ({ version, downloadedFile }) => {
    log(`update: ${version} downloaded`);
    const { response } = await dialog.showMessageBox(window, {
      type: 'info',
      buttons: ['Restart to update', 'Later'],
      defaultId: 0,
      cancelId: 1,
      message: `chimimouryou ${version} is ready`,
      detail: 'Restart now to use it, or keep reading: it is offered again next time.'
    });
    if (response !== 0) return;
    log(`update: installing ${version}`);
    if (process.platform === 'win32') installOnWindows(window, downloadedFile, log);
    else autoUpdater.quitAndInstall();
  });
  autoUpdater.checkForUpdates().catch(() => {});
}
