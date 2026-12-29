/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// It fails when: the tools don't arrive byte for byte with their type; another website, or a name
// that isn't a tools file, gets something through; a missing file or an unreachable site isn't an
// error the page can show; an answer cut off half-way looks whole.

import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createServer, request } from 'node:http';
import { test } from 'node:test';
import { analysisToolsHandler } from './analysis-tools.js';
import { serve } from './serve.js';

const listen = (handler) =>
  new Promise((resolve) => {
    const server = createServer(handler).listen(0, '127.0.0.1', () => resolve(server));
  });
const address = (server) => `http://127.0.0.1:${server.address().port}`;
/** fetch can't set Host or Sec-Fetch-Site. */
const get = (server, path, headers = {}) =>
  new Promise((resolve) => {
    request(`${address(server)}${path}`, { headers }, (response) => {
      const parts = [];
      response.on('data', (part) => parts.push(part));
      response.on('error', () => resolve({ cut: true }));
      response.on('end', () =>
        resolve({
          status: response.statusCode,
          type: response.headers['content-type'],
          body: Buffer.concat(parts)
        })
      );
    }).end();
  });

test('the analysis tools come from the published site, for the app’s own pages only', async () => {
  const data = Buffer.alloc(300_000, 'こ');
  const asked = [];
  const site = await listen((req, res) => {
    asked.push(req.url);
    if (req.url.endsWith('/missing.zip')) return res.writeHead(404).end('no');
    if (req.url.endsWith('/cut.gz')) {
      res.writeHead(200, { 'Content-Length': data.length });
      res.write(data.subarray(0, 1000), () => res.destroy());
      return undefined;
    }
    return res.writeHead(200, { 'Content-Type': 'text/html' }).end(data);
  });
  const app = await serve('.', 0, analysisToolsHandler(address(site)));

  try {
    const wasm = await get(app, '/analysis-tools/pyodide/pyodide.asm.wasm', {
      'Sec-Fetch-Site': 'same-origin'
    });
    assert.deepEqual([wasm.status, wasm.type], [200, 'application/wasm']);
    assert.ok(wasm.body.equals(data));
    assert.equal((await get(app, '/analysis-tools/core.dic.gz')).type, 'application/octet-stream');
    assert.equal((await get(app, '/analysis-tools/missing.zip')).status, 404);
    assert.equal((await get(app, '/analysis-tools/cut.gz')).cut, true);

    asked.length = 0;
    for (const [path, headers] of [
      ['/analysis-tools/core.dic.gz', { 'Sec-Fetch-Site': 'cross-site' }],
      ['/analysis-tools/core.dic.gz', { Host: 'evil.example' }]
    ])
      assert.equal((await get(app, path, headers)).status, 403);
    for (const path of [
      '/analysis-tools/%2e%2e%2fversion.txt',
      '/analysis-tools/a/b/c.js',
      '/analysis-tools/page.html',
      '/analysis-tools/'
    ])
      assert.equal((await get(app, path)).status, 404);
    assert.deepEqual(asked, []);

    site.close();
    site.closeAllConnections();
    assert.equal((await get(app, '/analysis-tools/manifest.json')).status, 502);
  } finally {
    app.close();
    site.close();
  }
});
