/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Preload for the app's own windows: tells the web build it runs in the desktop app, where cloud
// sign-in continues in the system browser (oauth.js), and lets Sources fetch sites without CORS
// (main.js sourcesFetch), runs Mihon extensions (mihon.js), and plays Windows games natively (games.js) with an overlay over them
// (overlay.js), and gives the page zoom for the dictionary popup's popupScaleRelativeToPageZoom.
// Nothing else is exposed.

/* global require */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- sandboxed preloads are CommonJS
const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('chimiDesktop', {
  browserSignIn: true,
  zoomFactor: () => webFrame.getZoomFactor(),
  fetch: (url, options) => ipcRenderer.invoke('sources-fetch', url, options),
  mihon: {
    status: () => ipcRenderer.invoke('mihon-status'),
    installJava: () => ipcRenderer.invoke('mihon-install-jre'),
    removeJava: () => ipcRenderer.invoke('mihon-remove-jre'),
    // No signing key here: the desktop's jars are trust on first use.
    install: (url, _signingKey, replaces) => ipcRenderer.invoke('mihon-install', url, replaces),
    remove: (pin) => ipcRenderer.invoke('mihon-remove', pin),
    load: (pin) => ipcRenderer.invoke('mihon-load', pin),
    call: (pin, op, params) => ipcRenderer.invoke('mihon-call', pin, op, params),
    onProgress: (callback) => {
      const listener = (_event, progress) => callback(progress);
      ipcRenderer.on('mihon-progress', listener);
      return () => ipcRenderer.removeListener('mihon-progress', listener);
    }
  },
  games: {
    launch: (folder, saves) => ipcRenderer.invoke('games-launch', folder, saves),
    saves: (folder, names) => ipcRenderer.invoke('games-saves', folder, names),
    saveFolders: (folder, keep) => ipcRenderer.invoke('games-save-folders', folder, keep),
    pick: (game) => ipcRenderer.invoke('games-pick', game),
    scan: () => ipcRenderer.invoke('games-scan'),
    missing: () => ipcRenderer.invoke('games-missing'),
    configs: (folder) => ipcRenderer.invoke('games-configs', folder),
    openConfig: (folder, exe) => ipcRenderer.invoke('games-open-config', folder, exe),
    download: (title) => ipcRenderer.invoke('games-download', title),
    downloaded: (id, path) => ipcRenderer.invoke('games-downloaded', id, path),
    write: (id, path, offset, bytes) => ipcRenderer.invoke('games-write', id, path, offset, bytes),
    install: (id, path, folder) => ipcRenderer.invoke('games-install', id, path, folder),
    disc: (id, disc, folder) => ipcRenderer.invoke('games-disc', id, disc, folder),
    link: (id, index, folder, title) => ipcRenderer.invoke('games-link', id, index, folder, title),
    forget: (folder) => ipcRenderer.invoke('games-forget', folder),
    list: () => ipcRenderer.invoke('games-list'),
    script: (folder) => ipcRenderer.invoke('games-script', folder),
    runner: (folder, runner) => ipcRenderer.invoke('games-runner', folder, runner),
    session: (folder) => ipcRenderer.invoke('games-session', folder),
    mark: (seq) => ipcRenderer.invoke('games-mark', seq),
    media: (seq, want) => ipcRenderer.invoke('games-media', seq, want),
    hotkeys: (changes) => ipcRenderer.invoke('games-hotkeys', changes),
    onHotkey: (callback) => {
      const listener = (_event, action) => callback(action);
      ipcRenderer.on('native-hotkey', listener);
      return () => ipcRenderer.removeListener('native-hotkey', listener);
    },
    options: (folder, changes) => ipcRenderer.invoke('games-options', folder, changes),
    anki: (changes, url) => ipcRenderer.invoke('games-anki', changes, url),
    startAnki: (url) => ipcRenderer.invoke('games-start-anki', url),
    insertHook: (code) => ipcRenderer.invoke('games-hook-code', code),
    scale: (value, picture) => ipcRenderer.invoke('games-scale', value, picture),
    stamp: () => ipcRenderer.invoke('games-stamp'),
    windows: (folder) => ipcRenderer.invoke('games-windows', folder),
    attach: (folder, index) => ipcRenderer.invoke('games-attach', folder, index),
    diagnostics: () => ipcRenderer.invoke('games-diagnostics'),
    openLogs: () => ipcRenderer.invoke('games-open-logs'),
    onHook: (callback) => {
      const listener = (_event, message) => callback(message);
      ipcRenderer.on('native-hook', listener);
      return () => ipcRenderer.removeListener('native-hook', listener);
    }
  },
  overlay: {
    settings: (changes) => ipcRenderer.invoke('overlay-settings', changes),
    edit: (on) => ipcRenderer.invoke('overlay-edit', on),
    setRects: (rects, solid, reading) => ipcRenderer.invoke('overlay-rects', rects, solid, reading),
    setArea: (area) => ipcRenderer.invoke('overlay-area', area),
    frame: () => ipcRenderer.invoke('overlay-frame'),
    onState: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on('overlay-state', listener);
      return () => ipcRenderer.removeListener('overlay-state', listener);
    },
    onLeft: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('overlay-left', listener);
      return () => ipcRenderer.removeListener('overlay-left', listener);
    }
  }
});
