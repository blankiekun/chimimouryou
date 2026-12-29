/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Settings → Analysis tools' files (scripts/analysis-tools/build.sh, ~150 MB): the app doesn't carry
// them, so the page's /analysis-tools/ GETs are answered with the published site's, which has the
// latest release's. Only when the reader opens those settings or downloads them; the page keeps them.
// shortcut: an app older than the site gets newer tools than it was built with, put them on each
// release under its tag if they ever stop fitting older apps.

/* global fetch, AbortController */
import { extname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { types } from './serve.js';

const site = 'https://chimireader.blankie.moe';
const files =
  /^\/analysis-tools\/(?:pyodide\/)?[a-z0-9_][a-z0-9_.-]*\.(?:json|js|mjs|wasm|zip|gz)$/i;

/** `serve`'s handler for /analysis-tools/ (true when it answers). */
export const analysisToolsHandler =
  (from = site) =>
  (url, res, req) => {
    if (!url.pathname.startsWith('/analysis-tools/')) return false;
    // Any website can send requests here (or a rebound name, with its own Host): the app's own only.
    const sender = req.headers['sec-fetch-site'];
    if (
      req.headers.host !== `127.0.0.1:${req.socket.localPort}` ||
      (sender && sender !== 'same-origin')
    ) {
      res.writeHead(403).end();
    } else if (!files.test(url.pathname)) {
      res.writeHead(404).end();
    } else {
      send(from + url.pathname, res);
    }
    return true;
  };

async function send(address, res) {
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const response = await fetch(address, { signal: controller.signal, redirect: 'error' });
    if (!response.ok || !response.body) {
      controller.abort();
      res.writeHead(response.status === 404 ? 404 : 502).end();
      return;
    }
    // The type by name, never the site's own: this is the app's origin, with its bridge.
    res.writeHead(200, {
      'Content-Type': types[extname(address)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    // A download cut off cuts this answer too, so the page sees it fail.
    await pipeline(Readable.fromWeb(response.body), res);
  } catch {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end();
  }
}
