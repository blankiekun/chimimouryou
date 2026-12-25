/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of /hook's Game size (scaler.js, scaled.html, chimicursor.c) on Linux/X11 with
// Wine: the real app, helper and LunaHook, the test VN (testvn.c) reading clicks as engines that
// poll do (TESTVN_POLL: GetAsyncKeyState and GetCursorPos, no WM_LBUTTONDOWN; then DirectInput's
// mouse, its state and buffered data), so a click on the view counts only through chimicursor. Pointer through xdotool (XTest). A window manager is
// needed (Chromium lists only windows it manages for capture): openbox, or E2E_WM. Not in CI.
//
//   (Wine, mingw-w64, xdotool and ImageMagick as overlay.e2e.mjs)
//   cd apps/desktop && pnpm run fetch && pnpm run build:web
//   xvfb-run -a -s '-screen 0 1280x900x24' node e2e/scale.e2e.mjs   (E2E_DIR=<dir>: its folder;
//   KDE: E2E_WM='kwin_x11 --replace' under dbus-run-session)
//
// It fails when: 150 % doesn't open a view 1.5 times the game's size centred on it, or it shows
// no live picture of the game; the picture isn't drawn sharp from the game's pixels (exactly
// doubled at 200 %), or Smooth doesn't go back to the video; the overlay doesn't move onto the
// picture; a click on the picture doesn't reach the game (no new line), by any of the three ways
// it reads the button; clicks leave the view above the overlay; Full screen doesn't cover the
// screen with the game letterboxed in it, the overlay on the picture, or clicks there don't reach
// the game; Invisible doesn't sit on the picture either; 100 % leaves the view open or the overlay
// off the game.
// Artifacts: scaled.png, fullscreen.png (the whole screen).

/* global document, getComputedStyle, localStorage, window -- used inside page.evaluate */
import { execFileSync, spawn } from 'node:child_process';
import {
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openGame } from './hook-page.mjs';

const desktop = join(import.meta.dirname, '..');
const { _electron } = createRequire(join(desktop, '../web/package.json'))('playwright');
const root = process.env.E2E_DIR ?? mkdtempSync(join(tmpdir(), 'chimi-scale-'));
const config = join(root, 'config');
const home = join(root, 'home');
const gameDir = join(root, 'games', 'Test VN');
const title = 'テストVN';

const step = (text) => console.log(`- ${text}`);
const fail = (text) => {
  throw new Error(text);
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const xdo = (...args) =>
  execFileSync('xdotool', args.map(String), { timeout: 10_000 }).toString().trim();
let seen = '';
async function until(what, check, ms = 15_000) {
  seen = '';
  for (const end = Date.now() + ms; Date.now() < end; await wait(200)) {
    const value = await check();
    if (value) return value;
  }
  fail(`timed out: ${what}${seen && ` (${seen})`}`);
}
const near = (a, b, slack = 2) =>
  ['x', 'y', 'width', 'height'].every((key) => Math.abs(a[key] - b[key]) <= slack);

rmSync(root, { recursive: true, force: true });
mkdirSync(gameDir, { recursive: true });
mkdirSync(join(home, 'Documents'), { recursive: true });
execFileSync('i686-w64-mingw32-gcc', [
  '-municode',
  '-mwindows',
  '-O2',
  '-s',
  '-o',
  join(gameDir, 'testvn.exe'),
  join(import.meta.dirname, 'testvn.c'),
  '-lole32',
  '-luuid',
  '-lwinmm',
  '-ldinput8',
  '-ldxguid'
]);

const [wmCommand, ...wmArgs] = (process.env.E2E_WM ?? 'openbox').split(' ');
const wm = spawn(wmCommand, wmArgs, { stdio: 'ignore' });
await wait(3000);

const app = await _electron.launch({
  executablePath: join(desktop, 'node_modules/electron/dist/electron'),
  // Xvfb has no GPU: WebGL (the sharp picture) through Chromium's software renderer.
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', desktop],
  env: {
    ...process.env,
    XDG_CONFIG_HOME: config,
    HOME: home,
    PULSE_SERVER: 'unix:/nonexistent',
    // Xvfb's X11 even when run from a Wayland session (the app would re-exec itself onto X11).
    WAYLAND_DISPLAY: '',
    XDG_SESSION_TYPE: 'x11',
    // A line per click only; a small window, as the games this is for.
    TESTVN_MS: '600000',
    TESTVN_POLL: '1',
    TESTVN_WIDTH: '640',
    TESTVN_HEIGHT: '400'
  }
});
const appLog = createWriteStream(join(root, 'app.log'));
app.process().stdout.pipe(appLog);
app.process().stderr.pipe(appLog);

/** A window of the app by its address: bounds and visibility. */
const appWindow = (part) =>
  app.evaluate(({ BrowserWindow }, wanted) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes(wanted));
    return win && { bounds: win.getBounds(), visible: win.isVisible() };
  }, part);
const gameXid = () => xdo('search', '--onlyvisible', '--class', 'testvn.exe').split('\n').at(-1);
const geometry = (xid) => {
  const shell = Object.fromEntries(
    xdo('getwindowgeometry', '--shell', xid)
      .split('\n')
      .map((line) => line.split('='))
  );
  return { x: +shell.X, y: +shell.Y, width: +shell.WIDTH, height: +shell.HEIGHT };
};
const screenshot = (name) =>
  execFileSync('import', ['-window', 'root', join(root, name)], { timeout: 20_000 });

const page = await app.firstWindow();
try {
  page.setDefaultTimeout(180_000);
  await page.waitForLoadState('load');
  await page.evaluate(() => localStorage.setItem('storageChosen', '1'));

  step('Import → Installed game, overlay Band, opened natively');
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  }, gameDir);
  await page.goto('http://127.0.0.1:41917/manage');
  await page.getByTitle('Import books').click();
  await page.getByRole('button', { name: 'Installed game…' }).click();
  await page.getByRole('button', { name: 'Choose folder…' }).click();
  await page.locator('.ng-program', { hasText: 'testvn.exe' }).click();
  await page.locator('.ng-field input').fill(title);
  await page.getByRole('button', { name: 'Add game' }).click();
  await page.locator('.ng').waitFor({ state: 'detached' });
  const id = await page.evaluate(
    (wanted) =>
      new Promise((resolve) => {
        const open = window.indexedDB.open('books');
        open.onsuccess = () => {
          const request = open.result.transaction('data').objectStore('data').getAll();
          request.onsuccess = () =>
            resolve(request.result.find((book) => book.title === wanted).id);
        };
      }),
    title
  );
  await page.goto('http://127.0.0.1:41917/settings');
  await page.locator('.settings-nav-area-button', { hasText: 'Desktop games' }).click();
  await page
    .getByRole('radiogroup', { name: 'Text overlay over the game' })
    .getByRole('radio', { name: 'Band' })
    .click();
  await page.getByRole('radio', { name: 'Band', checked: true }).waitFor({ timeout: 10_000 });
  await page.goto(`http://127.0.0.1:41917/v?id=${id}`);
  await page.waitForURL(/\/hook\?native=/);

  const xid = await until(
    'the game window',
    () => {
      try {
        return gameXid();
      } catch {
        return undefined;
      }
    },
    180_000
  );
  const focusGame = () => xdo('windowactivate', '--sync', xid);
  // Held as a person's click is: the test VN polls the button every 30 ms.
  const clickAt = (x, y) => {
    xdo('mousemove', Math.round(x), Math.round(y));
    xdo('mousedown', 1);
    xdo('sleep', 0.15);
    xdo('mouseup', 1);
  };
  const clickGame = () => {
    const at = geometry(xid);
    clickAt(at.x + at.width / 2, at.y + at.height * 0.3);
  };
  focusGame();
  const caption = page.locator('.nt-row', { hasText: 'DrawTextExW' });
  await until(
    'the DrawTextExW thread',
    async () => {
      clickGame();
      await wait(1200);
      return caption.count();
    },
    60_000
  );
  await openGame(page);
  await caption.first().click();
  const lineCount = () => page.locator('.hook-text li').count();
  /** A click at (x, y) gives /hook a new line: the game got it. */
  async function advances(what, x, y) {
    const before = await lineCount();
    await until(
      what,
      async () => {
        clickAt(x, y);
        await wait(1500);
        seen = `${await lineCount()} lines, ${before} before`;
        return (await lineCount()) > before;
      },
      20_000
    );
  }
  await advances(
    'a line from a click on the game',
    ...(() => {
      const at = geometry(xid);
      return [at.x + at.width / 2, at.y + at.height * 0.3];
    })()
  );

  step('150 %: a view 1.5 times the game, centred on it, with its live picture');
  const game = geometry(xid);
  await page.getByRole('radio', { name: '150%' }).click();
  focusGame();
  const want = {
    width: Math.round(game.width * 1.5),
    height: Math.round(game.height * 1.5)
  };
  const view = await until('the scaled view', async () => {
    const win = await appWindow('scaled.html');
    seen = JSON.stringify({ view: win, game, want });
    return (
      win?.visible &&
      Math.abs(win.bounds.width - want.width) <= 2 &&
      Math.abs(win.bounds.height - want.height) <= 2 &&
      win.bounds
    );
  });
  // Centred on the game unless the screen's edge pushed it in.
  if (view.x > 0 && Math.abs(view.x + view.width / 2 - (game.x + game.width / 2)) > 2)
    fail(`not centred: ${JSON.stringify({ view, game })}`);
  const viewPage = await until('its page', () =>
    app.windows().find((w) => w.url().includes('scaled.html'))
  );
  await until('a live picture of the game', async () => {
    const size = await viewPage.evaluate(() => {
      const video = document.querySelector('video');
      return `${video.videoWidth}x${video.videoHeight}`;
    });
    seen = size;
    return !size.startsWith('0x');
  });

  step('The picture is the whole game, with no pointer painted into it');
  // The real pointer over the hidden game window, in an empty part of it (the view covers it).
  const under = { x: Math.round(game.width / 2), y: Math.round(game.height * 0.7) };
  xdo('mousemove', game.x + under.x, game.y + under.y);
  await wait(500);
  const frame = await viewPage.evaluate(({ x, y }) => {
    const video = document.querySelector('video');
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    context.drawImage(video, 0, 0);
    // Around where a painted cursor would be: one colour (the step's background) if none.
    const { data } = context.getImageData(x - 2, y - 2, 24, 24);
    const colours = new Set();
    for (let i = 0; i < data.length; i += 4)
      colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
    return { width: canvas.width, height: canvas.height, colours: colours.size };
  }, under);
  if (frame.width !== game.width || frame.height !== game.height)
    fail(`the capture isn't the game's client area: ${JSON.stringify({ frame, game })}`);
  if (frame.colours > 1) fail(`a pointer is painted into the picture: ${JSON.stringify(frame)}`);
  // The game's picture fills the view's (no crop offset: X11 captures the client area itself).
  const fit = await viewPage.evaluate(() =>
    [document.querySelector('video'), document.getElementById('picture')].map((element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    })
  );
  if (!near(fit[0], fit[1], 1)) fail(`the picture is off its box: ${JSON.stringify(fit)}`);
  if (!(await viewPage.evaluate(() => getComputedStyle(document.body).cursor === 'none')))
    fail('the system pointer shows over the view');

  step("Sharp (the default): drawn from the game's own pixels, not the smooth video");
  /**
   * The sharp picture against the game's frame: the largest difference of a colour at 400 points
   * of the picture and the game's pixel under each (nearest), and how many colours it has.
   */
  const sharpness = () =>
    viewPage.evaluate(() => {
      const canvas = document.getElementById('sharp');
      const video = document.querySelector('video');
      if (canvas.hidden || !canvas.width) return { shown: false };
      const frame = document.createElement('canvas');
      frame.width = video.videoWidth;
      frame.height = video.videoHeight;
      const context = frame.getContext('2d');
      context.drawImage(video, 0, 0);
      const game = context.getImageData(0, 0, frame.width, frame.height).data;
      const copy = document.createElement('canvas');
      copy.width = canvas.width;
      copy.height = canvas.height;
      copy.getContext('2d').drawImage(canvas, 0, 0);
      const drawn = copy.getContext('2d').getImageData(0, 0, copy.width, copy.height).data;
      let worst = 0;
      let total = 0;
      const colours = new Set();
      for (let j = 0; j < 20; j++)
        for (let i = 0; i < 20; i++) {
          const x = Math.floor(((i + 0.5) / 20) * copy.width);
          const y = Math.floor(((j + 0.5) / 20) * copy.height);
          const gx = Math.floor((x * frame.width) / copy.width);
          const gy = Math.floor((y * frame.height) / copy.height);
          const a = (y * copy.width + x) * 4;
          const b = (gy * frame.width + gx) * 4;
          colours.add(`${drawn[a]},${drawn[a + 1]},${drawn[a + 2]}`);
          for (let c = 0; c < 3; c++) {
            const diff = Math.abs(drawn[a + c] - game[b + c]);
            worst = Math.max(worst, diff);
            total += diff;
          }
        }
      return { shown: true, worst, mean: total / 1200, colours: colours.size };
    });
  const lanczos = await until('the sharp picture', async () => {
    const result = await sharpness();
    seen = JSON.stringify(result);
    return result.shown && result.colours > 1 && result;
  });
  if (lanczos.mean > 20) fail(`the sharp picture isn't the game: ${JSON.stringify(lanczos)}`);
  await page.getByRole('radio', { name: '200%' }).click();
  focusGame();
  await until("200 %, the game's pixels doubled exactly", async () => {
    const result = await sharpness();
    seen = JSON.stringify(result);
    return result.shown && result.colours > 1 && result.worst <= 4;
  });
  await page.getByRole('radio', { name: 'Smooth' }).click();
  await until('Smooth: the video itself', async () => !(await sharpness()).shown);
  await page.getByRole('radio', { name: 'Sharp' }).click();
  await page.getByRole('radio', { name: '150%' }).click();
  focusGame();
  await until('back at 150 %', async () => {
    const win = await appWindow('scaled.html');
    seen = JSON.stringify(win);
    return win?.visible && Math.abs(win.bounds.width - want.width) <= 2;
  });

  // Where windows stand in the X server's stacking, bottom 0 (a managed window by its frame):
  // XQueryTree through Python's ctypes, as xwininfo may be missing.
  const stackPlaces = (ids) =>
    JSON.parse(
      execFileSync('python3', [
        '-c',
        `import ctypes, json, sys
x = ctypes.CDLL('libX11.so.6')
x.XOpenDisplay.restype = ctypes.c_void_p
d = x.XOpenDisplay(None)
root = x.XDefaultRootWindow(ctypes.c_void_p(d))
def tree(w):
    r, p, kids, n = ctypes.c_ulong(), ctypes.c_ulong(), ctypes.POINTER(ctypes.c_ulong)(), ctypes.c_uint()
    x.XQueryTree(ctypes.c_void_p(d), ctypes.c_ulong(w), ctypes.byref(r), ctypes.byref(p), ctypes.byref(kids), ctypes.byref(n))
    return p.value, [kids[i] for i in range(n.value)]
order = tree(root)[1]
def top(w):
    while (parent := tree(w)[0]) != root: w = parent
    return w
print(json.dumps([order.index(top(int(w))) for w in sys.argv[1:]]))`,
        ...ids.map(String)
      ]).toString()
    );
  const xidOf = (wanted) =>
    app.evaluate(({ BrowserWindow }, wanted) => {
      const win = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().includes(wanted)
      );
      return win?.getNativeWindowHandle().readUInt32LE(0);
    }, wanted);
  step('The overlay sits on the picture');
  await until('the overlay on the scaled view', async () => {
    const win = await appWindow('/hook/overlay');
    seen = JSON.stringify({ overlay: win, view });
    return win && near(win.bounds, view);
  });
  screenshot('scaled.png');

  step('A click on the picture reaches the game');
  await advances(
    'a line from a click on the view',
    view.x + view.width / 2,
    view.y + view.height * 0.3
  );
  for (const how of ['state', 'data', 'keys']) {
    step(
      `…and to a game reading the button from ${how === 'keys' ? 'GetKeyboardState' : `DirectInput's mouse (${how})`}`
    );
    writeFileSync(join(gameDir, 'dinput.txt'), how);
    await advances(
      `a line from a click on the view, by ${how === 'keys' ? 'GetKeyboardState' : `DirectInput ${how}`}`,
      view.x + view.width / 2,
      view.y + view.height * 0.3
    );
  }
  rmSync(join(gameDir, 'dinput.txt'));

  step('The overlay stays above the view through clicks (hovering its text looks words up)');
  const [viewXid, overlayXid] = [await xidOf('scaled.html'), await xidOf('/hook/overlay')];
  const [viewPlace, overlayPlace] = stackPlaces([viewXid, overlayXid]);
  if (!(overlayPlace > viewPlace))
    fail(`the view is above the overlay: ${JSON.stringify({ viewPlace, overlayPlace })}`);

  step('Full screen: the whole screen, the game letterboxed, clicks still reach it');
  await page.getByRole('radio', { name: 'Full screen' }).click();
  focusGame();
  const screenSize = await app.evaluate(({ screen }) => screen.getPrimaryDisplay().bounds);
  await until('the view over the whole screen', async () => {
    const win = await appWindow('scaled.html');
    seen = JSON.stringify({ view: win, screenSize });
    return win?.visible && near(win.bounds, screenSize);
  });
  const k = Math.min(screenSize.width / game.width, screenSize.height / game.height);
  const picture = {
    width: Math.round(game.width * k),
    height: Math.round(game.height * k)
  };
  picture.x = Math.round((screenSize.width - picture.width) / 2);
  picture.y = Math.round((screenSize.height - picture.height) / 2);
  await until('the overlay on the letterboxed picture', async () => {
    const win = await appWindow('/hook/overlay');
    seen = JSON.stringify({ overlay: win, picture });
    return win && near(win.bounds, picture);
  });
  await advances(
    'a line from a click on the full-screen picture',
    picture.x + picture.width / 2,
    picture.y + picture.height * 0.3
  );
  screenshot('fullscreen.png');

  step('Invisible sits on the picture too');
  await page
    .getByRole('radiogroup', { name: 'Text overlay over the game' })
    .getByRole('radio', { name: 'Invisible' })
    .click();
  focusGame();
  await until('the Invisible overlay on the picture', async () => {
    const win = await appWindow('/hook/overlay');
    seen = JSON.stringify({ overlay: win, picture });
    return win && near(win.bounds, picture);
  });

  step('100 %: the view closes, the overlay goes back on the game');
  await page.getByRole('radio', { name: '100%' }).click();
  focusGame();
  await until('no scaled view', async () => !(await appWindow('scaled.html')));
  await until('the overlay on the game', async () => {
    const win = await appWindow('/hook/overlay');
    seen = JSON.stringify({ overlay: win, game: geometry(xid) });
    return win && near(win.bounds, geometry(xid));
  });
  console.log(`ok (artifacts in ${root})`);
} finally {
  await Promise.race([app.close().catch(() => {}), wait(10_000)]);
  app.process().kill('SIGKILL');
  wm.kill();
  const prefixes = execFileSync('find', [config, '-maxdepth', '3', '-name', 'wine-prefixes'])
    .toString()
    .split('\n')
    .filter(Boolean)
    .flatMap((dir) => readdirSync(dir).map((name) => join(dir, name)));
  for (const prefix of prefixes)
    execFileSync('wineserver', ['-k'], { env: { ...process.env, WINEPREFIX: prefix } });
  await wait(2000);
  rmSync(config, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}
