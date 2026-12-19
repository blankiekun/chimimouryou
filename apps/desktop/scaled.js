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
  // The game in the frame's own pixels, for the sharp picture.
  source = [left * across, top * across, width * across, height * across];
  sharpen();
}

// Sharp: the browser scales the video smoothly (bilinear), which blurs a small game's text. Drawn
// with WebGL instead: whole pixels when the screen's pixels per game pixel are a whole number
// (200 %, some full screens), else Lanczos2 kept within its four nearest pixels (no ringing).
const canvas = document.getElementById('sharp');
let gl;
let uniforms;
let source = [0, 0, 1, 1];

const shaders = [
  `attribute vec2 corner;
  varying vec2 uv;
  void main() {
    uv = corner;
    gl_Position = vec4(corner.x * 2.0 - 1.0, 1.0 - corner.y * 2.0, 0.0, 1.0);
  }`,
  `precision highp float;
  uniform sampler2D frame;
  uniform vec2 frameSize;
  uniform vec4 source;
  uniform float whole;
  varying vec2 uv;
  float lanczos2(float x) {
    if (abs(x) < 1e-4) return 1.0;
    if (abs(x) >= 2.0) return 0.0;
    float p = 3.14159265 * x;
    return 2.0 * sin(p) * sin(p * 0.5) / (p * p);
  }
  vec4 texel(vec2 at) {
    at = clamp(at, source.xy + 0.5, source.xy + source.zw - 0.5);
    return texture2D(frame, at / frameSize);
  }
  void main() {
    vec2 at = source.xy + uv * source.zw;
    if (whole > 0.5) { gl_FragColor = texel(floor(at) + 0.5); return; }
    vec2 base = floor(at - 0.5) + 0.5;
    vec2 f = at - base;
    vec4 sum = vec4(0.0);
    float total = 0.0;
    vec4 low = vec4(1.0);
    vec4 high = vec4(0.0);
    for (int j = -1; j <= 2; j++) {
      for (int i = -1; i <= 2; i++) {
        vec2 o = vec2(float(i), float(j));
        vec4 c = texel(base + o);
        float w = lanczos2(o.x - f.x) * lanczos2(o.y - f.y);
        sum += c * w;
        total += w;
        if (i >= 0 && i <= 1 && j >= 0 && j <= 1) { low = min(low, c); high = max(high, c); }
      }
    }
    gl_FragColor = clamp(sum / total, low, high);
  }`
];

/** WebGL set up once; false when it can't be (the smooth video then). */
function glReady() {
  if (gl) return true;
  // The drawing kept, so it can be read back (the scale E2E compares it with the game's pixels).
  const context = canvas.getContext('webgl', {
    alpha: false,
    antialias: false,
    preserveDrawingBuffer: true
  });
  if (!context) return false;
  const program = context.createProgram();
  shaders.forEach((text, i) => {
    const shader = context.createShader(i ? context.FRAGMENT_SHADER : context.VERTEX_SHADER);
    context.shaderSource(shader, text);
    context.compileShader(shader);
    context.attachShader(program, shader);
  });
  context.linkProgram(program);
  if (!context.getProgramParameter(program, context.LINK_STATUS)) {
    console.warn(`Sharp picture: ${context.getProgramInfoLog(program)}`);
    return false;
  }
  context.useProgram(program);
  context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
  context.bufferData(
    context.ARRAY_BUFFER,
    new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]),
    context.STATIC_DRAW
  );
  const corner = context.getAttribLocation(program, 'corner');
  context.enableVertexAttribArray(corner);
  context.vertexAttribPointer(corner, 2, context.FLOAT, false, 0, 0);
  context.bindTexture(context.TEXTURE_2D, context.createTexture());
  for (const [name, value] of [
    [context.TEXTURE_MIN_FILTER, context.NEAREST],
    [context.TEXTURE_MAG_FILTER, context.NEAREST],
    [context.TEXTURE_WRAP_S, context.CLAMP_TO_EDGE],
    [context.TEXTURE_WRAP_T, context.CLAMP_TO_EDGE]
  ])
    context.texParameteri(context.TEXTURE_2D, name, value);
  uniforms = Object.fromEntries(
    ['frameSize', 'source', 'whole'].map((name) => [
      name,
      context.getUniformLocation(program, name)
    ])
  );
  gl = context;
  return true;
}

function draw() {
  if (canvas.hidden || !video.videoWidth) return;
  const { picture } = state;
  const width = Math.round(picture.width * window.devicePixelRatio);
  const height = Math.round(picture.height * window.devicePixelRatio);
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  const across = width / source[2];
  gl.viewport(0, 0, width, height);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
  gl.uniform2f(uniforms.frameSize, video.videoWidth, video.videoHeight);
  gl.uniform4f(uniforms.source, ...source);
  gl.uniform1f(uniforms.whole, Math.abs(across - Math.round(across)) < 0.01 ? 1 : 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/** Each new frame of the game drawn (none while it shows the same picture). */
function eachFrame() {
  draw();
  video.requestVideoFrameCallback(eachFrame);
}
video.requestVideoFrameCallback(eachFrame);

function sharpen() {
  const on = state.sharp !== false && !!state.picture && glReady();
  canvas.hidden = !on;
  document.body.classList.toggle('sharp', on);
  if (on) draw();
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
