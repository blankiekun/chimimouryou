/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Windows games played natively in the desktop app (apps/desktop/games.js): the game's record is
 * the same VN record VNBox plays (`engine: 'vnbox'`, `folder`, `exe`); where it is installed on
 * this computer lives only in the app's main process, set through its own folder dialog. The
 * built-in hook (LunaHook) sends lines on many threads; /hook shows the picked one, saved on the
 * record as `VnInfo.nativeHook`. Nothing here exists outside the desktop app.
 */

import { logger } from '$lib/data/logger';
import { BehaviorSubject } from 'rxjs';
// Types only: settings-sections imports this file, and the save code opens IndexedDB on load.
import type { VnSaves } from './vn';
import type { VnSaveSync } from './vn-save-store';
import type { GameScript } from './vn-script';
import type { HookThread } from './windows-game';

/** The thread a game's text comes from, kept across starts and devices. */
export interface NativeHook {
  hookcode: string;
  name: string;
}

export interface NativeThreadInfo {
  pid: number;
  addr: number;
  ctx: number;
  ctx2: number;
  hookcode: string;
  name: string;
}

export type NativeMessage =
  /** `seq`: the line's number for its Anki media (`media`), `at` its arrival time */
  | { type: 'text'; thread: NativeThreadInfo; sentence: string; seq?: number; at?: number }
  /** Where Anki clips' sound comes from: the game alone, the whole system, or nowhere */
  | { type: 'audio'; mode: 'game' | 'process' | 'system' | 'none' }
  | { type: 'thread'; thread: NativeThreadInfo }
  | { type: 'status'; text: string }
  | { type: 'error'; message: string }
  | { type: 'inject'; ok: boolean; bits: number }
  /** A hook code inserted from /hook: whether LunaHook took it */
  | { type: 'hookcode'; ok: boolean; code: string }
  | { type: 'connect' | 'disconnect'; pid: number }
  /** The game reads its packed script out (`options` readScript): it stands still while `reading` */
  | { type: 'script'; state: 'reading' | 'done' | 'none' }
  | { type: 'exit' };

export type LaunchResult =
  | { status: 'started' | 'missing' | 'unsupported' }
  | { status: 'gone'; path: string }
  | { status: 'running'; title: string }
  | { status: 'error'; message: string };

export type PickResult =
  | { status: 'cancelled' }
  | {
      status: 'picked';
      id: string;
      dir: string;
      folderName: string;
      /** .exe paths relative to the folder, the record's program first */
      programs: string[];
      /** The record's program among them, else -1 */
      match: number;
      nameDiffers: boolean;
    };

/** A game found in a folder of games; its `id` is a pick for `link` */
export interface ScannedGame {
  id: string;
  /** Relative to the picked folder */
  path: string;
  name: string;
  programs: string[];
  /** The likeliest of them */
  program: number;
  /** The title of the linked game it is */
  linked?: string;
  /** The title of the linked game that was elsewhere and is gone from there */
  moved?: string;
}

export type ScanResult =
  | { status: 'cancelled' }
  | { status: 'error'; message: string }
  /** `installed`: the titles of the linked games whose program is in place */
  | { status: 'scanned'; dir: string; games: ScannedGame[]; installed: string[] };

export interface NativeGameEntry {
  folder: string;
  title: string;
  installDir: string;
  exe: string;
  linkedAt: number;
  present: boolean;
  /** Linux: this game's own runner; without it, the app's */
  runner?: NativeRunner;
  overlay: GameOverlay;
}

/** Linux: what starts the games. Automatic = Wine when installed, else the newest Proton. */
export type NativeRunner = 'auto' | 'wine' | { proton: string };

export interface NativeGamesList {
  platform: string;
  /** chimihook and LunaHook are bundled */
  hook: boolean;
  wine?: { version?: string; japaneseLocale: boolean; winetricks: boolean };
  /** Linux: Steam's Proton builds, the one Automatic takes first; `needs`: a runtime to install */
  proton?: { name: string; path: string; needs?: string }[];
  runner?: NativeRunner;
  /** Linux: what the app's setting starts games with now, or why it can't */
  runs?: { kind?: 'wine' | 'proton'; name?: string; error?: string };
  running?: string;
  /** Linux: the AppImage the app runs from, a Steam shortcut's target */
  appImage?: string;
  games: NativeGameEntry[];
}

/** Settings → Desktop games' Copy diagnostics, from main (`pactl`/`parec`: Linux only) */
export interface NativeDiagnostics {
  version: string;
  os: string;
  session: string;
  pactl?: boolean;
  parec?: boolean;
  /** The log file's last lines (never tokens, keys or game text) */
  log: string[];
}

export interface NativeSaveList {
  files: { name: string; modified: number; size: number }[];
  /** Windows: folders the game's first run here wrote, to confirm as its save folders */
  pending?: string[];
}

/** A game's size on screen (desktop scaler.js): as is, bigger, or its whole screen. */
export type GameScale = 1 | 1.25 | 1.5 | 1.75 | 2 | 'fill';
/** Crisp pixels or Lanczos (sharp), or the browser's bilinear (smooth). */
export type ScalePicture = 'sharp' | 'smooth';

export interface DesktopGames {
  /** `saves`: the synced vnsaves.json, written in before the game starts where newer */
  launch(folder: string, saves?: VnSaves): Promise<LaunchResult>;
  /** The game's save files on this computer (undefined while it runs), or the named ones' contents */
  saves(folder: string): Promise<NativeSaveList | undefined>;
  saves(folder: string, names: string[]): Promise<VnSaves>;
  /** `keep`: the pending folders that are the game's saves; the others are refused */
  saveFolders(folder: string, keep: string[]): Promise<void>;
  /** `installed`: the game's folder key: what its installer left is found without asking (Linux) */
  pick(game: {
    title: string;
    exe?: string;
    gone?: string;
    installed?: string;
  }): Promise<PickResult>;
  /** Finds the games in a folder the user picks */
  scan(): Promise<ScanResult>;
  /** The titles of the linked games whose program isn't where it was */
  missing(): Promise<string[]>;
  /** A linked game's own settings programs, as paths in its folder, and opening one */
  configs(folder: string): Promise<string[]>;
  openConfig(
    folder: string,
    exe: string
  ): Promise<{ status: 'ok' } | { status: 'error'; message: string }>;
  /**
   * Picks where a server game's files go (server-games.ts downloadServerGame): `discs`: the app
   * puts its disc folders into the game's CD-ROM drive. Undefined when cancelled
   */
  download(title: string): Promise<{ id: string; dir: string; discs: boolean } | undefined>;
  /** A downloaded file's size, -1 without one */
  downloaded(id: string, path: string): Promise<number>;
  write(id: string, path: string, offset: number, bytes: Uint8Array): Promise<void>;
  /** Opens a downloaded installer for the game of this folder key */
  install(
    id: string,
    path: string,
    folder: string
  ): Promise<{ status: 'ok' } | { status: 'error'; message: string }>;
  /** Linux: changes the disc in the drive */
  disc(id: string, disc: number, folder: string): Promise<void>;
  link(
    id: string,
    index: number,
    folder: string,
    title: string
  ): Promise<{ status: 'ok'; exe: string } | { status: 'error'; message: string }>;
  forget(folder: string): Promise<void>;
  list(): Promise<NativeGamesList>;
  /** The game's script from its files here; undefined when not linked or not readable */
  script(folder: string): Promise<GameScript | undefined>;
  /** Linux: sets the runner of all games (no folder) or of one (no runner: as the others) */
  runner(folder: string | undefined, runner: NativeRunner | undefined): Promise<void>;
  /** `folder`: this game's /hook takes over its lines; without it, only asks what's running. */
  session(
    folder?: string
  ): Promise<{ folder: string; running: boolean; messages: NativeMessage[] } | undefined>;
  onHook(callback: (message: NativeMessage) => void): () => void;
  /**
   * Per-game options on this computer (undefined when not linked); `launchOnly`: no LunaHook;
   * `readScript`: at its next start the game reads its packed script out, once
   */
  options(
    folder: string,
    changes?: { launchOnly?: boolean; readScript?: boolean }
  ): Promise<{ launchOnly: boolean; readScript: boolean } | undefined>;
  /**
   * Start Anki with games, on this computer: `on`, whether `url` (AnkiConnect's address) is this
   * computer, what would start (`command`, none when not found) and where it was looked for
   */
  anki(
    changes: { on?: boolean } | undefined,
    url: string
  ): Promise<{ on: boolean; local: boolean; command?: string; looked: string[] }>;
  /** Before a game starts: starts Anki when on, local and AnkiConnect doesn't answer, and waits */
  startAnki(
    url: string
  ): Promise<
    | { status: 'off' | 'remote' | 'running' | 'started' }
    | { status: 'missing'; looked: string[] }
    | { status: 'timeout'; seconds: number }
    | { status: 'error'; message: string }
  >;
  /** Inserts a hook code (H-code or R-code) into the running game; main checks its shape */
  insertHook(code: string): Promise<{ status: 'ok' } | { status: 'error'; message: string }>;
  /**
   * The running game's size, kept per game: 1 (as is), a factor, or 'fill' (pseudo fullscreen);
   * without `value` only asks. `available`: a game runs with the helper and can be captured.
   */
  /** `picture`: the scaled picture's upscaling, for every game (sharp unless chosen). */
  scale(
    value?: GameScale,
    picture?: ScalePicture
  ): Promise<{ available: boolean; scale: GameScale; picture: ScalePicture }>;
  /** Launch only: a number for a line from the reader's own hook, for its Anki media */
  stamp(): Promise<{ seq: number; at: number } | undefined>;
  /** The programs with a window now, to attach to: picked by index, kept by main */
  windows(
    folder: string
  ): Promise<
    | { status: 'ok'; windows: { title: string; exe: string }[] }
    | { status: 'missing' | 'unsupported' }
    | { status: 'error'; message: string }
  >;
  /** Hooks the running program at `index` of the last `windows` list, as `folder`'s game */
  attach(folder: string, index: number): Promise<LaunchResult>;
  diagnostics(): Promise<NativeDiagnostics>;
  /** Opens the log file's folder in the file manager */
  openLogs(): Promise<string>;
  /** /hook shows the line: its screenshot is taken once drawn */
  mark(seq: number): Promise<void>;
  /**
   * A mined line's screenshot (JPEG) and sound, each when kept: s16le mono `pcm` with the line's
   * window `start`-`end` in seconds into it (lib/data/vn/line-audio.ts)
   */
  media(
    seq: number,
    want: { picture: boolean; audio: boolean }
  ): Promise<{
    picture?: Uint8Array<ArrayBuffer>;
    audio?: {
      pcm: Uint8Array<ArrayBuffer>;
      rate: number;
      start: number;
      end: number;
    };
  }>;
  /** The global shortcuts while a game runs ('' = off); `failed`: those another program holds */
  hotkeys(changes?: Partial<NativeHotkeys>): Promise<NativeHotkeys & { failed: string[] }>;
  /** A global shortcut pressed while the game is in front: /hook mines the newest line */
  onHotkey(callback: (action: 'mine') => void): () => void;
}

export interface NativeHotkeys {
  mine: string;
  show: string;
}

/** The desktop app's games API, undefined everywhere else (web, Android, server builds). */
export function desktopGames(): DesktopGames | undefined {
  return (globalThis as { chimiDesktop?: { games?: DesktopGames } }).chimiDesktop?.games;
}

/** Titles of games linked on this computer whose folder is gone, marked in the library (/manage) */
export const missingGames$ = new BehaviorSubject<ReadonlySet<string>>(new Set());

export async function refreshMissingGames() {
  const titles = await desktopGames()?.missing();

  if (titles) missingGames$.next(new Set(titles));
}

/** The game overlay's text box area: fractions of the game window. */
export interface OverlayArea {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Off, the line on a background over the text box (Band), or transparent over the game's own text. */
export type OverlayMode = 'off' | 'band' | 'invisible';

/** One game's overlay, kept on this computer. */
export interface GameOverlay {
  mode: OverlayMode;
  /** Invisible: placed from a read of the game's screen, or flowing in the adjusted area */
}

export interface OverlaySettings extends GameOverlay {
  /** Some game uses the overlay */
  on: boolean;
  /** Text size in px */
  fontSize: number;
  /** Background opacity, 0-1 */
  opacity: number;
}

/** What the overlay page is told (apps/desktop/overlay.js). */
export interface OverlayState {
  platform: string;
  area: OverlayArea;
  editing: boolean;
  mode: OverlayMode;
  fontSize: number;
  opacity: number;
  /**
   * Over the scaled view (apps/desktop/scaler.js): the page hides the system pointer and draws
   * its own, as the view does, or the capture paints it into the game's picture.
   */
  scaled: boolean;
}

/** The text overlay over a game played natively (apps/desktop/overlay.js). */
export interface DesktopOverlay {
  /**
   * Reads, or changes, its settings; `mode` is one game's (`folder`, else the running
   * game's; Off with none). `restart`: on Wayland it starts with the app's next start.
   * `nextStart`: the running game (Wine, Proton) takes the mode fully at its next start: until
   * then lookups over it fullscreen stop at the first click, or with Off its pointer isn't confined
   */
  settings(
    changes?: Partial<OverlaySettings> & { folder?: string }
  ): Promise<OverlaySettings & { restart: boolean; nextStart?: boolean }>;
  /** Adjust mode: the text box area can be moved and resized; false when no overlay is open */
  edit(on: boolean): Promise<boolean>;
  /**
   * Overlay page: the parts that take the mouse (window coordinates), or all of it (`solid`);
   * `reading`: the pointer is on the text or a popup, so Shift is Yomitan's, not the game's
   */
  setRects(
    rects: { x: number; y: number; width: number; height: number }[],
    solid: boolean,
    reading: boolean
  ): Promise<void>;
  /** Overlay page: the adjusted area, saved for this game on this computer */
  setArea(area: OverlayArea): Promise<void>;
  /** Overlay page: the game's window now, a PNG (none when it can't be captured) */
  frame(): Promise<Uint8Array | undefined>;
  onState(callback: (state: OverlayState) => void): () => void;
  /** The game was left while the overlay took every click (a popup open): it doesn't any more */
  onLeft(callback: () => void): () => void;
}

export function desktopOverlay(): DesktopOverlay | undefined {
  return (globalThis as { chimiDesktop?: { overlay?: DesktopOverlay } }).chimiDesktop?.overlay;
}

/** /hook's shown lines go to the overlay page (same origin) on this channel. A newly opened
 * overlay page posts `{ ask: true }` and gets the line shown now. */
export const overlayChannel = 'chimi-overlay';
let overlayLines: BroadcastChannel | undefined;
let overlayText = '';

function postOverlay(message: { text: string } | { notice: string }) {
  if (!desktopOverlay()) return;
  if (!overlayLines) {
    overlayLines = new BroadcastChannel(overlayChannel);
    overlayLines.onmessage = (event) => {
      if (event.data?.ask) overlayLines?.postMessage({ text: overlayText });
    };
  }
  overlayLines.postMessage(message);
}

/** A line /hook shows, for the overlay (desktop app only). */
export function postOverlayLine(text: string) {
  if (desktopOverlay()) overlayText = text;
  postOverlay({ text });
}

/** A failed mine (the shortcut, pressed in the game), shown on the overlay for a few seconds. */
export const postOverlayNotice = (notice: string) => postOverlay({ notice });

export interface NativeThread extends HookThread {
  hookcode: string;
}

const threadId = (thread: NativeThreadInfo) =>
  `${thread.hookcode}|${thread.addr}|${thread.ctx}|${thread.ctx2}`;

/** Lines closer together than this count as one "click" for rankThreads (one game event). */
const burstMs = 250;
/** A search-style hook can make a thread per call site: keep the most recently heard ones. */
const maxThreads = 200;

/**
 * Threads as /hook keeps them, in the shape rankThreads reads. LunaHook gives no clicks, so a
 * burst of lines (a game drawing one page through several hooks) stands in for one: a hook that
 * sends a page character by character fills one burst with many lines and ranks low.
 */
export class NativeThreads {
  threads = new Map<string, NativeThread>();
  private burst = 0;
  private lastAt = -Infinity;

  /** Adds a text line; returns its thread. `hook`'s threads are the last to be dropped. */
  add(info: NativeThreadInfo, text: string, now: number, hook?: NativeHook) {
    if (now - this.lastAt > burstMs) this.burst += 1;
    this.lastAt = now;

    const id = threadId(info);
    const thread = this.threads.get(id) ?? {
      id,
      hookcode: info.hookcode,
      label: info.name || info.hookcode,
      kind: 'hcode' as const,
      count: 0,
      recent: []
    };
    const next = {
      ...thread,
      last: text,
      count: thread.count + 1,
      recent: [...thread.recent, { text, click: this.burst, at: now }].slice(-20)
    };

    // Last heard last, so the first over the cap is the one heard longest ago.
    this.threads.delete(id);
    this.threads.set(id, next);
    if (this.threads.size > maxThreads) {
      const all = [...this.threads.values()];

      this.threads.delete((all.find((known) => !isSavedThread(known, hook)) ?? all[0]).id);
    }
    return next;
  }
}

/** The saved hook's threads: same hook code (its address and context change between starts). */
/**
 * A game with no saved hook: the thread to pick without asking, from rankThreads' rows, or
 * undefined. Only a clear winner: at least 8 lines heard, score 0.8 or more, and no other hook
 * (its own other contexts aside) at 0.5, where the picker would call it Suggested too.
 */
export function autoThread(ranked: { thread: NativeThread; score: number }[]) {
  const [best] = ranked;
  const rival = ranked.find((row) => row.thread.hookcode !== best?.thread.hookcode);

  if (!best || best.thread.recent.length < 8 || best.score < 0.8 || (rival?.score ?? 0) >= 0.5)
    return undefined;
  return best.thread;
}

export function isSavedThread(thread: { hookcode: string }, hook: NativeHook | undefined) {
  return !!hook && thread.hookcode === hook.hookcode;
}

/** Before a native start: the synced saves VNBox's rules allow, or none when offline. */
export async function nativeSavesToPull(sync: VnSaveSync): Promise<VnSaves> {
  const { isWindowsSaveKey } = await import('./vn-save-store');

  try {
    const saves = await sync.fetch();

    return Object.fromEntries(Object.entries(saves).filter(([name]) => isWindowsSaveKey(name)));
  } catch (error: any) {
    logger.warn(`Visual novel save sync failed: ${error.message}`);
    return {};
  }
}

const stampKey = (folder: string) => `vnNativeSaveStamp:${folder}`;
const gameKey = (folder: string) => `vnNativeGame:${folder}`;

/** One at a time (a push reads vnsaves.json, merges and writes it): /hook and the watcher overlap. */
let pushes: Promise<unknown> = Promise.resolve();

/**
 * After the game closed: its save files on this computer merged into vnsaves.json as VNBox's
 * pushWindows does (same names and merge, the cap, skipped while `windowsSavesStamp`'s form is
 * unchanged since the last push in this window). Returns a note when they don't sync and Windows
 * folders to confirm.
 */
export function pushNativeSaves(games: DesktopGames, folder: string, sync: VnSaveSync) {
  const push = pushes.then(() => pushNow(games, folder, sync));

  pushes = push.catch(() => {});
  return push;
}

async function pushNow(
  games: DesktopGames,
  folder: string,
  sync: VnSaveSync
): Promise<{ note?: string; pending?: string[] }> {
  const [
    { syncJsonFile },
    { mergeVnSaves, parseVnSaves, sameVnSaves },
    { formatBytes },
    saveStore
  ] = await Promise.all([
    import('$lib/data/sync/sync-files'),
    import('./vn'),
    import('./vn-upload'),
    import('./vn-save-store')
  ]);
  const { isWindowsSaveKey, windowsSavesCap } = saveStore;
  const list = await games.saves(folder);

  if (!list) return {};

  const files = list.files.filter((file) => isWindowsSaveKey(file.name));
  const stamp = files
    .map((file) => `${file.name}\0${file.modified}`)
    .sort()
    .join('\n');
  const size = files.reduce((sum, file) => sum + file.size, 0);

  if (size > windowsSavesCap) {
    return {
      pending: list.pending,
      note: `This game's saves are ${formatBytes(size)}, over the ${formatBytes(windowsSavesCap)} that sync. They stay on this computer.`
    };
  }

  const store = await sync.store();

  if (stamp === sessionStorage.getItem(stampKey(folder)) || !store) {
    return { pending: list.pending };
  }

  const saves = await games.saves(
    folder,
    files.map((file) => file.name)
  );

  await syncJsonFile(store, 'vnsaves.json', sync.title, parseVnSaves, async (remote = {}) => {
    const merged = mergeVnSaves(saves, remote, isWindowsSaveKey);

    return sameVnSaves(merged, remote) ? undefined : merged;
  });

  sessionStorage.setItem(stampKey(folder), stamp);
  return { pending: list.pending };
}

/**
 * /hook opened this game: the record the watcher pushes for, as main only knows the folder. The
 * watcher's copy is per window, so only this window pushes; the localStorage copy outlives it so a
 * Steam `--game=` launch finds the record without reading the whole library.
 */
export function rememberNativeGame(folder: string, id: number) {
  sessionStorage.setItem(gameKey(folder), `${id}`);
  localStorage.setItem(gameKey(folder), `${id}`);
}

/** The record /hook last opened for this folder, if any (it may since have been deleted). */
export function rememberedNativeGame(folder: string) {
  return Number(localStorage.getItem(gameKey(folder))) || undefined;
}

/**
 * The root layout, desktop app only: a native game's saves go up when it closes, whichever page is
 * open. A page loaded after that (Back, reload) asks main, so it also catches an exit no page heard.
 * /hook pushes too, for its notes: pushNativeSaves runs them in turn, and the stamp skips the second.
 */
export function watchNativeExits() {
  const games = desktopGames();

  if (!games) return;

  const push = async () => {
    const session = await games.session();
    const id = session && !session.running && sessionStorage.getItem(gameKey(session.folder));

    if (!id) return;

    const [{ database }, { vnInfo }, { VnSaveSync }] = await Promise.all([
      import('$lib/data/store'),
      import('./vn'),
      import('./vn-save-store')
    ]);
    const book = await database.getData(Number(id));

    if (book) {
      const sync = new VnSaveSync(book.title, vnInfo(book), book.storageSource, () => {});

      await pushNativeSaves(games, session.folder, sync);
    }
  };
  const tryPush = () =>
    push().catch((error) => logger.warn(`Visual novel save sync failed: ${error.message}`));

  games.onHook((message) => {
    if (message.type === 'exit') tryPush();
  });
  tryPush();
}
