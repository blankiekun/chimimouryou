/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * The texthooker page (`/hook`): game text sent by a hooking tool over a WebSocket on this
 * computer, or pasted. The lines stay in this browser (localStorage, never synced); their
 * characters and time go to a library VN's progress and statistics (vn-text.ts VnReadingSaver)
 * when the title is one, else into the immersion log (immersion-log.ts). Line editing, notes, setting
 * presets, the stats strip and the layout settings follow texthooker-ui (Renji-XD, MIT; NOTICE).
 * Not part of upstream.
 */

import { writableBooleanLocalStorageSubject } from '$lib/data/internal/writable-boolean-local-storage-subject';
import { writableNumberLocalStorageSubject } from '$lib/data/internal/writable-number-local-storage-subject';
import {
  writableArrayLocalStorageSubject,
  writableObjectLocalStorageSubject
} from '$lib/data/internal/writable-object-local-storage-subject';
import { writableStringLocalStorageSubject } from '$lib/data/internal/writable-string-local-storage-subject';
import type { HookCleanup } from '$lib/data/vn/hook-cleanup';
import { countTextCharacters } from '$lib/functions/get-character-count';

/** The usual tools' default addresses (Textractor's WebSocket extension, LunaTranslator, agent). */
export const hookPresets = [
  { label: 'Textractor', url: 'ws://localhost:6677' },
  { label: 'LunaTranslator', url: 'ws://localhost:2333/api/ws/text/origin' },
  { label: 'agent', url: 'ws://localhost:9001' }
];

/** Per computer: the tool runs here. */
export const hookSocketUrl$ = writableStringLocalStorageSubject()(
  'hookSocketUrl',
  hookPresets[0].url
);

/** A second tool's address, '' for none: both feed the same list. */
export const hookSocketUrl2$ = writableStringLocalStorageSubject()('hookSocketUrl2', '');

/** The game's name, for the log and Discord */
export const hookTitle$ = writableStringLocalStorageSubject()('hookTitle', '');

export const minFontSize = 14;
export const maxFontSize = 48;

/** The lines' text size in px */
export const hookFontSize$ = writableNumberLocalStorageSubject()('hookFontSize', 20, (value) =>
  typeof value === 'number' && value >= minFontSize && value <= maxFontSize
    ? Math.round(value)
    : undefined
);

/** Newest line on top */
export const hookReverse$ = writableBooleanLocalStorageSubject()('hookReverse', false);

/** A new line lights up briefly */
export const hookFlash$ = writableBooleanLocalStorageSubject()('hookFlash', true);

const isCleanup = (value: unknown): value is HookCleanup =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * The WebSocket lines' cleanup (hook-cleanup.ts). New text only is off: a tool's lines are
 * whole lines already, and turning it on would change what they show.
 */
export const hookCleanup$ = writableObjectLocalStorageSubject<HookCleanup>()(
  'hookCleanup',
  { newOnly: false },
  (value) => (isCleanup(value) ? value : undefined)
);

/** /hook's pomodoro timer, in minutes; `every`: focuses until a long break */
export interface PomodoroLengths {
  focus: number;
  break: number;
  long: number;
  every: number;
}

export const hookPomodoro$ = writableObjectLocalStorageSubject<PomodoroLengths>()(
  'hookPomodoro',
  { focus: 25, break: 5, long: 15, every: 4 },
  (value) => {
    const lengths = value as PomodoroLengths | null;

    return [lengths?.focus, lengths?.break, lengths?.long, lengths?.every].every(
      (each) => Number.isInteger(each) && each! >= 1
    )
      ? lengths!
      : undefined;
  }
);

export interface PomodoroTimer {
  phase: 'off' | 'focus' | 'break' | 'long';
  /** When the phase ends; undefined while a focus is paused, with `left` ms to go */
  endsAt?: number;
  left: number;
  focusesDone: number;
}

/** Auto-pause off, a gap still ends: a night with the game open isn't reading. */
export const longestGap = 1800;

export const minAutoPause = 5;
export const maxAutoPause = 3600;

/** Time stops this many seconds after a line, until the next one */
export const hookAutoPause$ = writableBooleanLocalStorageSubject()('hookAutoPause', true);
export const hookAutoPauseSeconds$ = writableNumberLocalStorageSubject()(
  'hookAutoPauseSeconds',
  60,
  (value) =>
    typeof value === 'number' && value >= minAutoPause && value <= maxAutoPause
      ? Math.round(value)
      : undefined
);

/** A sound when a focus or break ends by itself */
export const hookPomodoroSound$ = writableBooleanLocalStorageSubject()('hookPomodoroSound', true);

export const maxNotes = 20_000;

/** The notes beside the lines */
export const hookNotes$ = writableStringLocalStorageSubject()('hookNotes', '', (value) =>
  typeof value === 'string' ? value.slice(0, maxNotes) : undefined
);

export interface HookSettingPreset {
  name: string;
  url: string;
  url2: string;
  fontSize: number;
  reverse: boolean;
  flash: boolean;
  cleanup: HookCleanup;
}

export const maxPresets = 20;
export const maxPresetName = 40;

const isPreset = (value: any): value is HookSettingPreset =>
  typeof value?.name === 'string' &&
  !!value.name &&
  typeof value.url === 'string' &&
  typeof value.url2 === 'string' &&
  typeof value.fontSize === 'number' &&
  isCleanup(value.cleanup);

/** Named sets of the settings above (not the game's name, notes or lines) */
export const hookSettingPresets$ = writableArrayLocalStorageSubject<HookSettingPreset>()(
  'hookSettingPresets',
  [],
  (value) => (Array.isArray(value) ? value.filter(isPreset).slice(0, maxPresets) : undefined)
);

/** The settings now, as a preset */
export function currentPreset(name: string): HookSettingPreset {
  return {
    name: name.trim().slice(0, maxPresetName),
    url: hookSocketUrl$.getValue(),
    url2: hookSocketUrl2$.getValue(),
    fontSize: hookFontSize$.getValue(),
    reverse: hookReverse$.getValue(),
    flash: hookFlash$.getValue(),
    cleanup: hookCleanup$.getValue()
  };
}

/** Saved under its name, replacing one of the same name; false when the list is full. */
export function savePreset(preset: HookSettingPreset) {
  const presets = hookSettingPresets$.getValue();
  const others = presets.filter((other) => other.name !== preset.name);

  if (!preset.name || others.length >= maxPresets) return false;
  hookSettingPresets$.next(
    others.length === presets.length
      ? [...presets, preset]
      : presets.map((other) => (other.name === preset.name ? preset : other))
  );
  return true;
}

export function deletePreset(name: string) {
  hookSettingPresets$.next(hookSettingPresets$.getValue().filter((other) => other.name !== name));
}

export function applyPreset(preset: HookSettingPreset) {
  hookSocketUrl$.next(preset.url);
  hookSocketUrl2$.next(preset.url2);
  hookFontSize$.next(preset.fontSize);
  hookReverse$.next(!!preset.reverse);
  hookFlash$.next(preset.flash !== false);
  hookCleanup$.next(preset.cleanup);
}

export const linesKey = 'hookLines';
/** Lines kept across reloads */
export const maxLines = 500;

export interface HookLine {
  id: string;
  text: string;
  /** Epoch ms */
  at: number;
  /** A natively played game's line: its number for its Anki media (native-games.ts) */
  seq?: number;
}

export type HookStatus = 'connecting' | 'connected' | 'closed' | 'blocked' | 'invalid' | 'off';

/** Holds (or waits for) the right to count an address's lines */
interface LineClaim {
  release?: () => void;
  abort: AbortController;
}

/**
 * One tool's WebSocket: retried quietly with backoff (2 s to 30 s) while the tool isn't running.
 * `denied`: whether the browser blocks local network access (discord.ts `localNetworkDenied`).
 */
export class HookSocket {
  status: HookStatus = 'off';
  /** Another tab here already counts this address's lines: this one only shows them */
  elsewhere = false;
  #claim: LineClaim | undefined;
  #socket: WebSocket | undefined;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #delay = 2000;
  #url = '';

  constructor(
    public onmessage: (data: unknown) => void,
    public onstatus: (status: HookStatus) => void,
    private denied: () => Promise<boolean>
  ) {}

  #set(status: HookStatus) {
    this.status = status;
    this.onstatus(status);
  }

  /**
   * One tab counts an address's lines: the first connected, then the next when it closes.
   * No Web Locks (plain HTTP): every tab counts.
   */
  #claimLines() {
    if (!navigator.locks) return;

    const claim: LineClaim = { abort: new AbortController() };
    const name = `hookLines:${this.#url}`;
    const hold = () => {
      if (this.#claim !== claim) return undefined;
      this.elsewhere = false;

      return new Promise<void>((resolve) => (claim.release = resolve));
    };

    this.#claim = claim;
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (lock) return hold();
        if (this.#claim !== claim) return undefined;
        this.elsewhere = true;
        navigator.locks.request(name, { signal: claim.abort.signal }, hold).catch(() => {});
        return undefined;
      })
      .catch(() => {});
  }

  #releaseLines() {
    this.#claim?.release?.();
    this.#claim?.abort.abort();
    this.#claim = undefined;
    this.elsewhere = false;
  }

  connect(url = this.#url) {
    // Taken over from the page before (takeParked): goes on as it is.
    if (this.status === 'connected' && url === this.#url) {
      this.onstatus(this.status);
      return;
    }
    this.disconnect();
    this.#url = url;
    if (!isSocketUrl(url)) {
      this.#set('invalid');
      return;
    }

    let ws: WebSocket;

    this.#set('connecting');
    try {
      ws = new WebSocket(url);
    } catch {
      this.#set('invalid');
      return;
    }
    this.#socket = ws;
    ws.onopen = () => {
      this.#set('connected');
      this.#claimLines();
      this.#delay = 2000;
    };
    ws.onmessage = (event) => this.onmessage(event.data);
    ws.onclose = async () => {
      if (this.#socket !== ws) return;
      this.#socket = undefined;
      this.#releaseLines();
      const denied = await this.denied();

      // Disconnected or reconnected while asking.
      if (this.#socket || this.status === 'off') return;
      this.#set(denied ? 'blocked' : 'closed');
      // The tool may start later: keep trying quietly.
      this.#retry = setTimeout(() => this.connect(), this.#delay);
      this.#delay = Math.min(this.#delay * 2, 30_000);
    };
  }

  disconnect() {
    clearTimeout(this.#retry);
    this.#releaseLines();
    const ws = this.#socket;

    this.#socket = undefined;
    ws?.close();
    this.#set('off');
  }
}

/** A line that came while /hook was away, counted once it is back */
export interface MissedLine {
  text: string;
  thread: string;
  at: number;
}

let parked: { key: string; sockets: HookSocket[]; lines: MissedLine[] } | undefined;

/**
 * Leaving /hook for another page of the app (Settings, the library) while a tool is connected:
 * the sockets stay open and keep their lines for `takeParked`. A full page load ends them.
 */
export function parkSockets(key: string, sockets: HookSocket[]) {
  const lines: MissedLine[] = [];

  parked = { key, sockets, lines };
  sockets.forEach((socket, index) => {
    socket.onmessage = (data) => {
      const text = parseHookMessage(data);

      if (text && !socket.elsewhere) lines.push({ text, thread: `ws${index + 1}`, at: Date.now() });
      if (lines.length > maxLines) lines.shift();
    };
    // The tool closed: nobody is here to wait for it.
    socket.onstatus = (status) => status === 'closed' && socket.disconnect();
    if (socket.status !== 'connected') socket.disconnect();
  });
}

/** What was parked for this game; another game's is closed and dropped. */
export function takeParked(key: string) {
  const taken = parked;

  parked = undefined;
  if (!taken || taken.key === key) return taken;
  taken.sockets.forEach((socket) => socket.disconnect());

  return undefined;
}

const titleKey = (title: string) =>
  title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/** The library's title for a typed one: the same, or the only one alike but for width, case and marks. */
export function libraryTitle(title: string, titles: string[]) {
  if (titles.includes(title)) return title;

  const key = titleKey(title);
  const alike = key ? titles.filter((other) => titleKey(other) === key) : [];

  return alike.length === 1 ? alike[0] : undefined;
}

export function isSocketUrl(url: string) {
  try {
    return ['ws:', 'wss:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * The text of a WebSocket message: plain text (Textractor, LunaTranslator), or JSON with a
 * `sentence` or `text` field (agent, GameSentenceMiner). '' for anything else.
 */
export function parseHookMessage(data: unknown) {
  if (typeof data !== 'string') return '';

  const text = data.trim();

  if (text.startsWith('{') || text.startsWith('"')) {
    try {
      const value = JSON.parse(text);

      if (typeof value === 'string') return value.trim();

      const field = value?.sentence ?? value?.text;

      return typeof field === 'string' ? field.trim() : '';
    } catch {
      // Not JSON after all: plain text that starts with a brace
    }
  }
  return text;
}

/**
 * What a new line adds: its characters (none for a repeat of the last line, which tools send
 * when a game redraws) and the time since the last line, at most `idleSeconds`. A last line from before `since` (the page was opened,
 * the lines are kept in localStorage) adds no time: the page was closed in between.
 */
export function lineCount(
  text: string,
  last: Pick<HookLine, 'text' | 'at'> | undefined,
  now: number,
  idleSeconds: number,
  since = 0
) {
  if (last?.text === text) return { characters: 0, seconds: 0, repeat: true };

  const gap = last && last.at >= since ? Math.max(0, (now - last.at) / 1000) : 0;

  return {
    characters: countTextCharacters(text),
    seconds: Math.round(Math.min(gap, idleSeconds > 0 ? idleSeconds : 120)),
    repeat: false
  };
}

export function loadLines(): HookLine[] {
  try {
    const lines = JSON.parse(window.localStorage.getItem(linesKey) ?? '[]');

    return Array.isArray(lines) ? lines.filter((line) => typeof line?.text === 'string') : [];
  } catch {
    return [];
  }
}

export function saveLines(lines: HookLine[]) {
  try {
    window.localStorage.setItem(linesKey, JSON.stringify(lines.slice(-maxLines)));
  } catch {
    // Storage full or blocked: the lines stay on the page
  }
}

/** /hook's session, kept while another page is open (Settings, the library) or it reloads */
export interface HookSession {
  characters: number;
  seconds: number;
  /** The newest line's characters, not timed yet */
  untimed: number;
  lines: number;
  paused: boolean;
  /** The last line; its time is counted up to `at` */
  last?: Pick<HookLine, 'text' | 'at'>;
  /** Whether that line's time goes on */
  timing: boolean;
  undo: HookUndo[];
  pomodoro: PomodoroTimer;
  leftAt: number;
}

const sessionKey = (game: string) => `hookSession:${game}`;
/** Away longer than this, the next visit is a new session. */
const maxAway = 3 * 60 * 60_000;

/** sessionStorage: gone with the tab or the app's window. */
export function keepSession(game: string, session: Omit<HookSession, 'leftAt'>) {
  try {
    window.sessionStorage.setItem(
      sessionKey(game),
      JSON.stringify({ ...session, leftAt: Date.now() })
    );
  } catch {
    // Storage full or blocked: the next visit starts a new session
  }
}

export function keptSession(game: string): HookSession | undefined {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(sessionKey(game)) ?? 'null');

    return kept && Date.now() - kept.leftAt < maxAway ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** What undo puts back: removed lines, or a line's text before an edit. */
export type HookUndo = { removed: HookLine[] } | { edited: string; text: string };

export const maxUndo = 50;

export function removeLines(lines: HookLine[], ids: Set<string>) {
  return {
    lines: lines.filter((line) => !ids.has(line.id)),
    undo: { removed: lines.filter((line) => ids.has(line.id)) }
  };
}

/** undefined when nothing changes (same or empty text) */
export function editLine(lines: HookLine[], id: string, text: string) {
  const line = lines.find((other) => other.id === id);
  const next = text.trim();

  if (!line || !next || next === line.text) return undefined;

  return {
    lines: lines.map((other) => (other.id === id ? { ...other, text: next } : other)),
    undo: { edited: id, text: line.text }
  };
}

/**
 * Undone by time, not position: lines that came in after a delete stay where they are. An edited
 * line that has since gone (deleted, or past maxLines) can't be undone.
 */
export function undoLines(lines: HookLine[], undo: HookUndo) {
  if ('edited' in undo) {
    return lines.map((line) => (line.id === undo.edited ? { ...line, text: undo.text } : line));
  }

  const ids = new Set(lines.map((line) => line.id));

  return [...lines, ...undo.removed.filter((line) => !ids.has(line.id))]
    .sort((a, b) => a.at - b.at)
    .slice(-maxLines);
}

/** h:mm:ss, tabular in the stats strip */
export function clock(seconds: number) {
  const total = Math.max(0, Math.floor(seconds));
  const pad = (value: number) => String(value).padStart(2, '0');

  return `${Math.floor(total / 3600)}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

/** Characters per hour over the logged time; 0 before any was logged. */
export function charsPerHour(characters: number, seconds: number) {
  return seconds > 0 ? Math.round((characters * 3600) / seconds) : 0;
}
