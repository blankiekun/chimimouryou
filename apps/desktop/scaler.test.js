import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gameScale, scaledPlace } from './scaler.js';

const display = {
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 }
};

test('fill letterboxes the game on the whole screen', () => {
  const place = scaledPlace({ x: 100, y: 100, width: 800, height: 600 }, display, 'fill');
  assert.deepEqual(place.window, display.bounds);
  assert.deepEqual(place.picture, { x: 240, y: 0, width: 1440, height: 1080 });
});

test('a factor centres the picture on the game, kept inside the work area', () => {
  const centred = scaledPlace({ x: 600, y: 300, width: 640, height: 480 }, display, 1.5);
  assert.deepEqual(centred.picture, { x: 440, y: 180, width: 960, height: 720 });
  assert.deepEqual(centred.window, centred.picture);
  const corner = scaledPlace({ x: 0, y: 0, width: 640, height: 480 }, display, 1.5);
  assert.deepEqual(corner.picture, { x: 0, y: 0, width: 960, height: 720 });
});

test('a factor too big for the work area shrinks to fit it', () => {
  const place = scaledPlace({ x: 0, y: 0, width: 800, height: 600 }, display, 2);
  assert.equal(place.picture.height, 1040);
  assert.equal(place.picture.width, Math.round(800 * (1040 / 600)));
});

test('sizes outside the steps are 100 %', () => {
  for (const value of [undefined, 3, '2', 0]) assert.equal(gameScale(value), 1);
  assert.equal(gameScale('fill'), 'fill');
  assert.equal(gameScale(1.25), 1.25);
});
