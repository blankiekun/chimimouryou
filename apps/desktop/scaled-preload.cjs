/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// The scaled view's page (scaled.html, scaler.js): where to draw the game, and its pointer back.
/* global require */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- sandboxed preloads are CommonJS
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('scaled', {
  onState: (callback) => ipcRenderer.on('scaled-state', (event, state) => callback(state)),
  input: (kind, x, y, delta) => ipcRenderer.send('scaled-input', kind, x, y, delta)
});
