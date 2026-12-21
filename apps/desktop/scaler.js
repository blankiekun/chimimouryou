/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { toDip } from './overlay.js';

// The scaled view of a game played natively (games.js, /hook's Size buttons): a frameless window
// showing the game's window live (its capture, as Anki's screenshots: game-media.js) 1.25–2 times
// as big, or filling its screen ('fill': pseudo fullscreen, the game stays windowed behind it).
// - The game keeps the keyboard: the view never takes focus (focusable: false, as the overlay),
//   and its pointer goes to the game through the helper (`mouse …` on its stdin, posted as window
//   messages by chimihook.c), in the game's own pixels. While it shows (`onView`, `view 1`; hidden,
//   the game has the real pointer back), chimihook loads chimicursor.c into the game,
//   so its cursor and button questions (engines that poll) get the view's pointer too. (Parking the game off-screen to keep the real pointer off it was
//   tried: KWin keeps the X window on screen, and the game loses focus.)
// - Shown only while the game is in front and not minimized, like the overlay, which moves onto
//   the picture (`window` returns its place) and stays above it: on X11 by being made after it
//   (`prepare`), on Windows raised each time the view shows. Invisible's screen read
//   scales by the overlay's width over the captured frame's, so it lines up at any size.

/** The sizes /hook offers besides 100 % (1) and the whole screen ('fill'). */
export const scaleSteps = [1.25, 1.5, 1.75, 2];

/** A game's size: 1 (as is), a step, or 'fill'. */
export const gameScale = (value) => (value === 'fill' || scaleSteps.includes(value) ? value : 1);

/**
 * Where the scaled view goes (DIP): `game` is the game's client area, `display` its screen's
 * `{ bounds, workArea }`. `fill` covers the whole screen, the picture letterboxed in it; a factor
 * centres the picture on the game, shrunk to the work area if it doesn't fit and kept inside it.
 */
export function scaledPlace(game, display, scale) {
  const fill = scale === 'fill';
  const area = fill ? display.bounds : display.workArea;
  const k = Math.min(fill ? Infinity : scale, area.width / game.width, area.height / game.height);
  const width = Math.round(game.width * k);
  const height = Math.round(game.height * k);
  if (fill) {
    const x = area.x + Math.round((area.width - width) / 2);
    const y = area.y + Math.round((area.height - height) / 2);
    return { window: { ...area }, picture: { x, y, width, height } };
  }
  const inside = (start, size, from, room) => Math.min(Math.max(start, from), from + room - size);
  const x = inside(Math.round(game.x + (game.width - width) / 2), width, area.x, area.width);
  const y = inside(Math.round(game.y + (game.height - height) / 2), height, area.y, area.height);
  const picture = { x, y, width, height };
  return { window: picture, picture };
}

export function gameScaler({
  BrowserWindow,
  screen,
  platform,
  page,
  preload,
  prepare = () => {},
  sourceId,
  onShown,
  onView
}) {
  let win;
  let scale = 1;
  let game; // the game's client area in DIP, active, minimized
  let pixels; // its size in screen pixels (the capture's), and where it is in the capture (crop)
  let windowKey;
  let source;
  let place;
  let loaded = false; // the view's page, while not 100 %
  let sharp = true; // scaled.js: crisp upscaling, else the browser's smooth one
  let viewed = false; // what onView was last told

  const alive = () => win && !win.isDestroyed();

  function view(on) {
    if (on === viewed) return;
    viewed = on;
    onView(on);
  }

  function send() {
    if (!alive() || !place || !pixels) return;
    const { picture, window } = place;
    win.webContents.send('scaled-state', {
      source,
      sharp,
      ...pixels,
      picture: { ...picture, x: picture.x - window.x, y: picture.y - window.y }
    });
  }

  function apply() {
    place =
      scale !== 1 && game?.width > 0
        ? scaledPlace(game, screen.getDisplayMatching(game), scale)
        : undefined;
    if (!alive()) return;
    if (place) {
      const now = win.getBounds();
      const to = place.window;
      if (now.x !== to.x || now.y !== to.y || now.width !== to.width || now.height !== to.height)
        win.setBounds(to);
    }
    const show = !!place && !!source && game.active && !game.minimized;
    if (show && !win.isVisible()) {
      win.showInactive();
      onShown();
    } else if (!show && win.isVisible()) win.hide();
    view(!!show);
    send();
  }

  async function findSource() {
    const id = await sourceId();
    if (!alive() || id === source) return;
    source = id;
    apply();
  }

  return {
    get webContents() {
      return alive() ? win.webContents : undefined;
    },

    get scale() {
      return scale;
    },

    /**
     * Makes the view's window, hidden and empty, before the overlay's (games.js): X keeps these
     * override-redirect windows in the order they were made, whatever is shown or raised later,
     * so the overlay stays over the view (its text gets the pointer: hover lookups). Kept until
     * the game ends.
     */
    prepare() {
      if (alive()) return;
      loaded = false;
      win = new BrowserWindow({
        show: false,
        frame: false,
        backgroundColor: '#000000',
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        focusable: false,
        skipTaskbar: true,
        alwaysOnTop: true,
        title: 'chimimouryou scaled view',
        webPreferences: { preload, backgroundThrottling: false }
      });
      prepare(win, 'scaled view');
      win.webContents.on('did-finish-load', send);
    },

    /** Crisp (true) or smooth (false) upscaling of the picture. */
    setSharp(on) {
      sharp = !!on;
      send();
    },

    /** A new size: 1 hides the view and unloads its page (its capture stops). */
    set(value) {
      scale = gameScale(value);
      if (scale === 1) {
        view(false);
        place = undefined;
        source = undefined;
        if (alive() && loaded) {
          win.hide();
          win.webContents.loadURL('about:blank');
          loaded = false;
        }
        return;
      }
      this.prepare();
      if (!loaded) {
        source = undefined;
        loaded = true;
        win.loadFile(page);
        findSource();
      }
      apply();
    },

    /**
     * The helper's `window` message; returns what the overlay follows: the picture while scaled
     * (in DIP), else the message itself.
     */
    window(message) {
      const { x, y, width, height, active, minimized, hwnd, xid, frame } = message;
      if (minimized) game = { ...game, active: active !== false, minimized: true };
      else if ([x, y, width, height].every(Number.isFinite) && width > 0 && height > 0) {
        game = {
          ...toDip(screen, platform, { x, y, width, height }),
          active: active !== false,
          minimized: false
        };
        // Windows: the captured part of the window around the game (chimihook's `frame`; X11's
        // capture is the game's own window already, as game-media.js).
        const crop =
          platform === 'win32' && frame?.width > 0 && frame.height > 0
            ? { x: x - frame.x, y: y - frame.y, width: frame.width, height: frame.height }
            : undefined;
        pixels = { width, height, crop };
      } else return message;
      // Another window of the game (a launcher's, a new main window), or none found yet: its
      // capture source.
      if (`${hwnd}:${xid}` !== windowKey || !source) {
        windowKey = `${hwnd}:${xid}`;
        if (alive() && loaded) findSource();
      }
      apply();
      return place
        ? { dip: true, ...place.picture, active: game.active, minimized: game.minimized }
        : message;
    },

    /** The game ended or the view was turned off. */
    close() {
      view(false);
      if (alive()) win.destroy();
      win = undefined;
      place = undefined;
      source = undefined;
    },

    /** A new game: nothing of the last one's kept. */
    reset() {
      this.close();
      scale = 1;
      game = undefined;
      pixels = undefined;
      windowKey = undefined;
    }
  };
}
