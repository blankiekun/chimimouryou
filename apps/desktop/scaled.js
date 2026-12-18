/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// The scaled view's page (scaler.js): the game's window live from its capture source, cropped to
// its client area and scaled into `picture`; the pointer goes back to the game in its own pixels.
/* global scaled, document, window, navigator, requestAnimationFrame -- a page, not Node */

const video = document.querySelector('video');
const box = document.getElementById('picture');
let state = {};
let playing;

async function play(source) {
  playing = source;
  video.srcObject?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
  if (!source) return;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: source,
          maxWidth: 8192,
          maxHeight: 8192,
          maxFrameRate: 60
        }
      }
    });
    if (playing === source) video.srcObject = stream;
    else stream.getTracks().forEach((track) => track.stop());
  } catch (error) {
    console.warn(`The game's window couldn't be captured: ${error.message}`);
  }
}

const px = (value) => `${value}px`;

function layout() {
  const { picture, width, height } = state;
  if (!picture || !width) return;
  Object.assign(box.style, {
    left: px(picture.x),
    top: px(picture.y),
    width: px(picture.width),
    height: px(picture.height)
  });
  const k = picture.width / width;
  const frameWidth = video.videoWidth || width;
  const frameHeight = video.videoHeight || height;
  // Where the game is in the capture, in screen pixels: Windows says (`crop`, the captured part
  // of the window); else a capture larger than the game has a window manager's frame (X11 by
  // title), the game at its bottom, centred.
  const { crop } = state;
  const across = crop ? frameWidth / crop.width : 1;
  const left = crop ? crop.x : Math.max(0, (frameWidth - width) / 2);
  const top = crop ? crop.y : Math.max(0, frameHeight - height - left);
  Object.assign(video.style, {
    left: px(-left * k),
    top: px(-top * k),
    width: px((frameWidth / across) * k),
    height: px((frameHeight / across) * k)
  });
}

scaled.onState((next) => {
  state = next;
  if (state.source !== playing) play(state.source);
  layout();
});
video.addEventListener('resize', layout);

/**
 * The pointer in the game's client pixels, or undefined outside the picture (letterboxing);
 * `edge`: kept at its edge instead (a release must reach the game wherever it happens).
 */
function at(event, edge = false) {
  const { picture, width, height } = state;
  if (!picture || !width) return undefined;
  const k = picture.width / width;
  const x = Math.floor((event.clientX - picture.x) / k);
  const y = Math.floor((event.clientY - picture.y) / k);
  if (edge) return [Math.min(Math.max(x, 0), width - 1), Math.min(Math.max(y, 0), height - 1)];
  return x >= 0 && y >= 0 && x < width && y < height ? [x, y] : undefined;
}

// The view's own pointer (the system one is hidden over it: scaled.html).
const pointer = document.getElementById('pointer');
window.addEventListener('pointermove', (event) => {
  pointer.style.transform = `translate(${event.clientX}px, ${event.clientY}px)`;
  pointer.hidden = false;
});
document.documentElement.addEventListener('pointerleave', () => (pointer.hidden = true));

let moved;
function flushMove() {
  const point = moved && at(moved);
  moved = undefined;
  if (point) scaled.input('move', ...point);
}
window.addEventListener('pointermove', (event) => {
  if (!moved) requestAnimationFrame(flushMove);
  moved = event;
});

const buttons = { 0: 'l', 2: 'r' };
for (const [type, end] of [
  ['pointerdown', 'down'],
  ['pointerup', 'up']
]) {
  window.addEventListener(type, (event) => {
    const point = at(event, end === 'up');
    if (!point || !buttons[event.button]) return;
    // Its release comes here even off the window.
    if (end === 'down') event.target.setPointerCapture?.(event.pointerId);
    flushMove();
    scaled.input(`${buttons[event.button]}${end}`, ...point);
  });
}

window.addEventListener('wheel', (event) => {
  const point = at(event);
  if (point && event.deltaY) scaled.input('wheel', ...point, event.deltaY > 0 ? -120 : 120);
});
window.addEventListener('contextmenu', (event) => event.preventDefault());
