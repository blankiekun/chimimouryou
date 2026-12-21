/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Starts a program from a worker thread. Windows Defender scans a new installer inside the call
// that starts it (23 s measured for ours, 240 MB and unsigned), which froze every window when the
// main thread made it: "not responding", and closing it then lost the update.

import { Worker } from 'node:worker_threads';

const source = `
const { parentPort, workerData } = require('node:worker_threads');
const { spawn } = require('node:child_process');
const child = spawn(workerData.file, workerData.args, { detached: true, stdio: 'ignore' });
child.on('error', (error) => parentPort.postMessage({ error: error.message }));
child.on('spawn', () => parentPort.postMessage({}));
child.unref();
`;

/** Resolves once the program runs, rejects when it can't start. It outlives the app. */
export function startInstaller(file, args) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(source, { eval: true, workerData: { file, args } });
    worker.on('message', ({ error }) => (error ? reject(new Error(error)) : resolve()));
    worker.on('error', reject);
    worker.on('exit', () => reject(new Error('The installer’s start was cut short')));
  });
}
