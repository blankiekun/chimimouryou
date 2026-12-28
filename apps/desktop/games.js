/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Windows games played natively: where each library game is installed on this computer, and its
// launch through chimihook (lunahook/, a separate GPL-3.0 program; scripts/fetch-lunahook.sh) with
// its text lines sent to the page that started it. Windows starts the game through Locale
// Remulator; Linux through the user's Wine or Steam's Proton (proton.js), one prefix per game.
//
// Install paths live only in <userData>/native-games.json, written only after main's own folder
// dialog: a page names a game by its record's folder and never hands main a path to run.

import { Buffer } from 'node:buffer';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  accessSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { homedir, userInfo } from 'node:os';
import {
  downloadDir,
  downloadedSize,
  downloadPath,
  gameFolders,
  insertDisc,
  installedFolders,
  writeDownload
} from './game-setup.js';
import { gameMedia } from './game-media.js';
import { gameHotkeys, hotkeySettings } from './hotkeys.js';
import { gameOverlay, overlayMode, overlaySettings } from './overlay.js';
import { gameScale, gameScaler } from './scaler.js';
import { filesState, scanScript } from './script-scan.js';
import { findProton, fontReplacements, protonCommand, protonEnv } from './proton.js';

/** Programs listed last when a folder is picked: setup and settings tools, not the game. */
const toolPattern =
  /^(setup|install|uninst|unins\d*|config|configure|settings?|update|updater|patch|vcredist|dxsetup|dotnet|directx)/i;

/** How a folder or title compares: NFKC, lower case, letters and digits only. */
const nameKey = (text) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

/**
 * The .exe files in `dir` and one level down (people pick the parent folder), as paths relative to
 * it with `/`: the record's program first (case-insensitive, as Windows; its path, else its name),
 * then the rest by name with setup tools last.
 */
export function listPrograms(dir, wanted = '') {
  const found = [];
  const scan = (folder, depth) => {
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(folder, entry.name);
      if (entry.isDirectory() && depth === 0) scan(path, 1);
      else if (entry.isFile() && /\.exe$/i.test(entry.name))
        found.push(relative(dir, path).split('\\').join('/'));
    }
  };
  scan(dir, 0);
  const want = wanted.toLowerCase().replaceAll('\\', '/');
  const wantName = want.split('/').pop();
  const rank = (path) => {
    const lower = path.toLowerCase();
    if (want && lower === want) return 0;
    if (want && lower.split('/').pop() === wantName) return 1;
    return toolPattern.test(lower.split('/').pop()) ? 3 : 2;
  };
  const programs = found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).slice(0, 200);
  return { programs, match: programs.length && want && rank(programs[0]) < 2 ? 0 : -1 };
}

/** A folder named unlike the game: neither name holds the other. */
export function nameDiffers(folderName, title) {
  const a = nameKey(folderName);
  const b = nameKey(title);
  return !!a && !!b && !a.includes(b) && !b.includes(a);
}

/** The stored install path of each game, by its record's folder. */
export function loadStore(file) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'));
    return value && typeof value.games === 'object' ? value : { games: {} };
  } catch {
    return { games: {} };
  }
}

/**
 * The page a `--game=<folder>` argument (a Steam shortcut's launch options) opens, at start or on a
 * second start: that game's `/hook`, which finds its record by the folder. Undefined without one.
 */
export function startPage(origin, argv) {
  const game = argv.findLast((arg) => arg.startsWith('--game='))?.slice('--game='.length);
  return game ? `${origin}/hook?game=${encodeURIComponent(game)}` : undefined;
}

/** Runs a program for its output; with `log`, its command line and exit code go to the log file. */
const run = (command, args, options = {}, log) =>
  new Promise((resolve) =>
    execFile(command, args, { timeout: 600_000, ...options }, (error, stdout) => {
      log?.(`${[command, ...args].join(' ')}: exit ${error ? (error.code ?? error.signal) : 0}`);
      resolve(error ? undefined : stdout.toString());
    })
  );

/** Wine: its version, and whether this system has the Japanese UTF-8 locale it runs games in. */
async function wineStatus() {
  const version = (await run('wine', ['--version'], { timeout: 10_000 }))?.trim();
  const locales = (await run('locale', ['-a'], { timeout: 10_000 })) ?? '';
  const winetricks = !!(await run('winetricks', ['--version'], { timeout: 10_000 }));
  return {
    version: version || undefined,
    japaneseLocale: /^ja_JP\.utf-?8$/im.test(locales),
    winetricks
  };
}

/** VNBox's prefix user (vn-save-store.ts vnSaveAreas: `home/username/.wine`): saves sync under it. */
const userKey = 'wine/drive_c/users/username/';

/** A synced name's path parts below its root, or undefined when it could leave it. */
const keyParts = (rest) => {
  const parts = rest.split('/');
  return parts.every((part) => part && part !== '.' && part !== '..' && !/[\\:\0]/.test(part))
    ? parts
    : undefined;
};

/** vn-save-store.ts isWindowsSaveKey's save folders, ported: main can't trust the page's check. */
const userFolders =
  /^wine\/drive_c\/(?:users\/[^/]+\/(?:AppData|Documents|Saved Games)|ProgramData(?=\/(?!Microsoft\/)))\/(.+)$/i;
const notSaves = /^(?:temp|tmp)$|cache/i;
/** Windows' own folders: Startup and Start Menu are in AppData/Roaming/Microsoft. */
const systemFolders = /^wine\/drive_c\/(?:users\/[^/]+\/AppData\/[^/]+|ProgramData)\/microsoft\//i;
/**
 * Files Windows or a game runs or loads (Windows drops trailing dots and spaces), engines' scripts
 * too (Ren'Py, Python, Lua, Java, Kirikiri): `game/game/x.rpy` would run on launch. Also what they
 * load by themselves from the game's folder: archives (`patch.xp3`, `.rpa`), Python modules and
 * Windows' side files (`game.exe.config`, `.manifest`, `.local`).
 */
const runnable =
  /\.(?:exe|dll|asi|ocx|sys|cpl|scr|com|bat|cmd|ps1|vbs|js|jse|wsf|msi|lnk|url|reg|hta|inf|pif|rpy|rpyc|rpym|rpymc|py|pyc|lua|jar|tjs|ks|xp3|rpa|rpyb|pyd|pyo|so|dylib|config|manifest|local)[. ]*$/i;

/**
 * Whether main may write or read a synced name: isWindowsSaveKey's rules plus no Microsoft
 * folder, no runnable file, no 8.3 short name (`MICROS~1` reaches Microsoft) and no part ending
 * in a dot or space (Windows drops them: `Microsoft.`, `.. `).
 */
export function isSafeSaveName(name) {
  const parts = typeof name === 'string' ? keyParts(name) : undefined;
  if (
    !parts ||
    parts.length < 2 ||
    runnable.test(name) ||
    parts.some((part) => /~\d|[. ]$/.test(part))
  )
    return false;
  if (parts[0] === 'game') return true;
  const inUser = userFolders.exec(name)?.[1];
  return (
    !!inUser && !systemFolders.test(name) && !inUser.split('/').some((part) => notSaves.test(part))
  );
}

/** Line breaks and other control characters: a hook code is one line of the helper's stdin. */
const hookCodeChars = '[^\\0-\\x1f\\x7f\\u2028\\u2029]';
const hookCodeShape = new RegExp(`^/?[HR]${hookCodeChars}*@${hookCodeChars}+$`);

/** A hook code main may hand the helper: an H-code's or R-code's shape, on one line, 500 at most. */
export const isHookCode = (code) =>
  typeof code === 'string' && code.length <= 500 && hookCodeShape.test(code);

/**
 * The files under `dir` as `{ path (relative, '/'), modified (ms), size }`. Links are never
 * followed: a prefix folder linked into the real home isn't the game's.
 */
function walkFiles(dir, prefix = '') {
  let entries;
  try {
    entries = readdirSync(join(dir, prefix), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return walkFiles(dir, path);
    if (!entry.isFile()) return [];
    const stat = statSync(join(dir, path));
    return [{ path, modified: Math.floor(stat.mtimeMs), size: stat.size }];
  });
}

/** The install folder's files when it was linked: files new or changed since are the game's saves. */
const manifestOf = (dir) =>
  Object.fromEntries(walkFiles(dir).map((file) => [file.path, `${file.size}:${file.modified}`]));

/** `Z:\…` for a Linux path, as Wine's Z: drive maps the root. */
const winePath = (path) => `Z:${path.replaceAll('/', '\\')}`;

/** Where a game's script goes: chimiscript's files while it reads, and what was made of them. */
function scriptPlaces(ctx, folder) {
  const name = createHash('sha256').update(folder).digest('hex').slice(0, 16);
  const dir = join(ctx.app.getPath('userData'), 'scripts');
  return { work: join(dir, name), kept: join(dir, `${name}.json`) };
}

/**
 * An empty folder for chimiscript when the player asked for this game's script, else undefined.
 * Asked for one start only: a game it goes wrong with starts as always the next time.
 */
function scriptWork(ctx, folder) {
  if (!ctx.store.games[folder].readScript) return undefined;
  update(ctx, folder, { readScript: undefined });
  const { work } = scriptPlaces(ctx, folder);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  return work;
}

/** chimiscript has finished: its files become the kept script. */
async function keepScript(ctx, folder, state) {
  const { work, kept } = scriptPlaces(ctx, folder);
  const script = state === 'done' ? await scanScript(work, 'grabbedScript') : undefined;
  if (script) {
    const files = filesState(ctx.store.games[folder].installDir);
    writeFileSync(kept, JSON.stringify({ files, script }));
  }
  rmSync(work, { recursive: true, force: true });
  ctx.log(`packed script: ${script ? `${script.files.length} files` : 'none'}`);
  return !!script;
}

/** The script chimiscript read, unless the game was patched since. */
function keptScript(ctx, folder) {
  try {
    const { files, script } = JSON.parse(readFileSync(scriptPlaces(ctx, folder).kept, 'utf8'));
    return files === filesState(ctx.store.games[folder].installDir) ? script : undefined;
  } catch {
    return undefined;
  }
}

/** Writes the store to its file. */
function save(ctx) {
  writeFileSync(ctx.storeFile, JSON.stringify(ctx.store, null, 2));
}

// A child's late lines go to its own session, never to a game started after it.
function send(ctx, message, target = ctx.session) {
  if (!target) return;
  target.messages.push(message);
  if (target.messages.length > 500) target.messages.splice(0, target.messages.length - 400);
  if (!target.sender.isDestroyed()) target.sender.send('native-hook', message);
}

const status = (ctx, text) => send(ctx, { type: 'status', text });

function update(ctx, folder, changes) {
  const { store } = ctx;
  ctx.store = {
    ...store,
    games: { ...store.games, [folder]: { ...store.games[folder], ...changes } }
  };
  save(ctx);
}

/** A game's overlay: its mode. (An older `overlayPlace` in the store is ignored.) */
const gameOverlayOf = (game) => ({ mode: overlayMode(game?.overlayMode) });

/** What the overlay window is told: the shared look and the game's mode. */
const overlayFor = ({ store }, folder) => ({
  ...overlaySettings(store.overlay),
  ...gameOverlayOf(store.games[folder])
});

const overlayOn = ({ store, platform, noX11, session }) =>
  gameOverlayOf(store.games[session?.folder]).mode !== 'off' &&
  (platform === 'win32' || platform === 'linux') &&
  !noX11;

/** Opens or closes the overlay to match the game, /hook and the setting; the shortcuts too. */
function syncOverlay(ctx) {
  const { session, store, overlay, scaler } = ctx;
  if (!session?.running) scaler.reset();
  ctx.hotkeys.sync(session, hotkeySettings(store.hotkeys));
  const wanted = session?.running && !session.sender.isDestroyed() && overlayOn(ctx);
  if (!wanted) overlay.close();
  else if (!overlay.webContents) {
    const { folder } = session;
    scaler.prepare();
    overlay.open(store.games[folder]?.overlay, overlayFor(ctx, folder), (area) =>
      update(ctx, folder, { overlay: area })
    );
    if (session.window) overlay.window(scaler.window(session.window));
  } else overlay.settings(overlayFor(ctx, session.folder));
}

/** /hook's page closing takes the overlay with it (its lines come from there). */
const watchSender = (ctx, sender) =>
  sender.once('destroyed', () => setTimeout(() => syncOverlay(ctx)));

/** A game's Proton compat-data folder holds its prefix as `pfx`; its user is always `steamuser`. */
const protonUser = 'steamuser';

/**
 * A game's prefix on Linux and its user's folder there: the one of the runner it last ran with
 * (`ranWith`; Wine for games from before Proton), where its saves are.
 */
const linuxPrefix = ({ prefixes, protonData }, folder, game) => {
  const proton = game.ranWith === 'proton';
  const dir = proton ? join(protonData, folder, 'pfx') : join(prefixes, folder);
  return { dir, user: join(dir, 'drive_c/users', proton ? protonUser : userInfo().username) };
};

/**
 * Where synced save names live on this computer, as [name prefix, folder]: on Linux the game's
 * own prefix (its user folders and ProgramData), on Windows the user's own folders, of which
 * only the game's save folders (`saveFolders`) are read or written.
 */
const saveRoots = (ctx, folder, game) =>
  ctx.platform === 'win32'
    ? [
        [`${userKey}AppData/`, join(homedir(), 'AppData')],
        [`${userKey}Documents/`, ctx.app.getPath('documents')],
        [`${userKey}Saved Games/`, join(homedir(), 'Saved Games')],
        ['wine/drive_c/ProgramData/', process.env.ProgramData ?? 'C:\\ProgramData'],
        ['game/', game.installDir]
      ]
    : [
        [userKey, linuxPrefix(ctx, folder, game).user],
        [
          'wine/drive_c/ProgramData/',
          join(linuxPrefix(ctx, folder, game).dir, 'drive_c/ProgramData')
        ],
        ['game/', game.installDir]
      ];

/** A synced name's root folder and path parts below it, or undefined. */
const locate = (ctx, folder, game, name) => {
  const [prefix, dir] =
    saveRoots(ctx, folder, game).find(([start]) => name.startsWith(start)) ?? [];
  const parts = prefix && keyParts(name.slice(prefix.length));
  return parts && { dir, parts };
};

/** A Windows save folder, as a name: `…/AppData/<Roaming|Local|LocalLow>/<name>`, `…/Documents/<name>`… */
const topFolder = (name) =>
  /^(wine\/drive_c\/(?:users\/username\/(?:AppData\/[^/]+|Documents|Saved Games)|ProgramData)\/[^/]+)\//.exec(
    name
  )?.[1];

/** The folders a game may make its save folder in on Windows, watched on its first run. */
const watchedParents = (app) =>
  [
    ['AppData/Roaming', join(homedir(), 'AppData/Roaming')],
    ['AppData/Local', join(homedir(), 'AppData/Local')],
    ['AppData/LocalLow', join(homedir(), 'AppData/LocalLow')],
    ['Documents', app.getPath('documents')],
    ['Saved Games', join(homedir(), 'Saved Games')]
  ]
    .map(([name, dir]) => [`${userKey}${name}/`, dir])
    .concat([['wine/drive_c/ProgramData/', process.env.ProgramData ?? 'C:\\ProgramData']]);

/** The folders in watchedParents with their modified times. */
const topFolders = (app) =>
  Object.fromEntries(
    watchedParents(app).flatMap(([prefix, dir]) => {
      try {
        return readdirSync(dir, { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => [prefix + entry.name, statSync(join(dir, entry.name)).mtimeMs]);
      } catch {
        return [];
      }
    })
  );

/**
 * Writes synced save files newer than this computer's (the game not running), as VNBox's
 * writeWindowsSaves: the synced time kept, never over a folder or link, never through a link.
 */
function writeSaves(ctx, folder, game, saves) {
  const { platform } = ctx;
  const saveFolders = new Set(game.saveFolders);
  const pending = new Set(game.pending);
  const saveNames = new Set(game.saveNames);
  for (const [name, file] of Object.entries(saves ?? {})) {
    const at = isSafeSaveName(name) && locate(ctx, folder, game, name);
    if (!at || typeof file?.data !== 'string' || !Number.isFinite(file.modified)) continue;
    if (name.startsWith('game/')) saveNames.add(name);
    else if (platform === 'win32') {
      // Only into a folder of this game's, confirmed on /hook: a synced name never adds one.
      const top = topFolder(name);
      if (!top || game.refused?.includes(top)) continue;
      if (!saveFolders.has(top)) {
        pending.add(top);
        continue;
      }
    }
    const target = join(at.dir, ...at.parts);
    const blocked = at.parts.some((_, index) => {
      try {
        const stat = lstatSync(join(at.dir, ...at.parts.slice(0, index + 1)));
        return index < at.parts.length - 1
          ? !stat.isDirectory()
          : !stat.isFile() || Math.floor(stat.mtimeMs) >= file.modified;
      } catch {
        return false;
      }
    });
    if (blocked) continue;
    try {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, Buffer.from(file.data, 'base64'));
      utimesSync(target, new Date(), new Date(file.modified));
    } catch (error) {
      // A folder this computer can't write (a read-only install): skipped, the game still starts.
      ctx.log(`save not written: ${name}: ${error.message}`);
    }
  }
  update(ctx, folder, {
    pending: pending.size ? [...pending] : undefined,
    saveNames: [...saveNames]
  });
}

/**
 * This computer's save files of a game as synced names: on Linux everything in its prefix's user
 * folders and ProgramData (the page keeps isWindowsSaveKey's), on Windows its save folders;
 * from the install folder, files new or changed since it was linked and those already synced.
 */
function listSaves(ctx, folder, game) {
  const roots =
    ctx.platform === 'win32'
      ? (game.saveFolders ?? []).flatMap((top) => {
          const at = locate(ctx, folder, game, top);
          return at ? [[`${top}/`, join(at.dir, ...at.parts)]] : [];
        })
      : saveRoots(ctx, folder, game).filter(([prefix]) => prefix !== 'game/');
  const known = new Set(game.saveNames);
  const manifest = game.manifest ?? {};
  // Named as synced, so a folder outside the save rules (browser profiles, Microsoft's) never goes up.
  return [
    ...roots.flatMap(([prefix, dir]) =>
      walkFiles(dir).map((file) => ({
        ...file,
        name: prefix + file.path,
        full: join(dir, file.path)
      }))
    ),
    ...walkFiles(game.installDir)
      .map((file) => ({
        ...file,
        name: `game/${file.path}`,
        full: join(game.installDir, file.path)
      }))
      .filter(
        (file) => known.has(file.name) || manifest[file.path] !== `${file.size}:${file.modified}`
      )
  ].filter((file) => isSafeSaveName(file.name));
}

/** The user folders Wine links into the real home become plain folders: saves stay in the prefix. */
function plainUserFolders(user) {
  for (const name of existsSync(user) ? readdirSync(user) : []) {
    const path = join(user, name);
    if (lstatSync(path).isSymbolicLink()) {
      rmSync(path);
      mkdirSync(path);
    }
  }
}

/**
 * A new prefix for a game: Wine's first start without the Mono/Gecko prompts, the user folders
 * Wine links into the real home made plain folders (saves stay in the prefix), and the Japanese
 * fonts (winetricks fakejapanese) with the font files linked to one shared copy.
 */
async function makePrefix(ctx, prefix, env) {
  const { fontDir } = ctx;
  mkdirSync(prefix, { recursive: true });
  status(ctx, 'Setting up Wine for this game (first start only, about a minute)…');
  await run('wine', ['wineboot', '-i'], { env }, ctx.log);
  await run('wineserver', ['-w'], { env }, ctx.log);
  plainUserFolders(join(prefix, 'drive_c/users', userInfo().username));
  if ((await wineStatus()).winetricks) {
    status(ctx, 'Adding Japanese fonts…');
    await run('winetricks', ['-q', 'fakejapanese'], { env }, ctx.log);
    const fonts = join(prefix, 'drive_c/windows/Fonts');
    mkdirSync(fontDir, { recursive: true });
    for (const name of readdirSync(fonts)) {
      const path = join(fonts, name);
      const shared = join(fontDir, name);
      const stat = lstatSync(path);
      // Wine's own fonts are links already; winetricks copies its fonts into every prefix.
      if (!stat.isFile() || stat.size < 1_000_000) continue;
      if (!existsSync(shared)) renameSync(path, shared);
      else rmSync(path);
      symlinkSync(shared, path);
    }
  }
  writeFileSync(join(prefix, '.chimi-ready'), '');
}

/** Wine's env for a game: its own prefix (or, without one, the user's default prefix). */
const wineEnv = (prefix) => ({
  ...process.env,
  ...(prefix ? { WINEPREFIX: prefix, WINEARCH: 'win64' } : {}),
  WINEDEBUG: '-all',
  // No menu builder: a prefix's file types and installers' shortcuts would go into the real home.
  WINEDLLOVERRIDES: 'mscoree,mshtml=;winemenubuilder.exe=d',
  LANG: 'ja_JP.UTF-8',
  LC_ALL: 'ja_JP.UTF-8',
  TZ: 'Asia/Tokyo'
});

const noWine = {
  status: 'error',
  message: 'Wine isn’t installed: install it to play this game here.'
};

const readText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
};

/**
 * The helper's folder for Proton: a packaged app's files are in the AppImage's mount, which
 * Steam's container may not show, so a copy in the app's own folder (as Yomitan's in main.js).
 */
function protonHookDir({ app, hookDir }) {
  if (!app.isPackaged) return hookDir;
  const dir = join(app.getPath('userData'), 'hook');
  const stamp = join(dir, 'app-version.txt');
  if (readText(stamp) !== app.getVersion()) {
    rmSync(dir, { recursive: true, force: true });
    cpSync(hookDir, dir, { recursive: true });
    // Last, so an interrupted copy is redone.
    writeFileSync(stamp, app.getVersion());
  }
  return dir;
}

/**
 * A game's Proton prefix, made or upgraded when it's new or its build changed: `proton run` sets
 * it up before starting anything (here Wine's own wineboot, which ends at once), then the user
 * folder links become folders and the Japanese fonts Proton lacks get replacements.
 */
async function makeProtonPrefix(ctx, { build, data, env }) {
  const ready = join(data, '.chimi-ready');
  const stamp = `${build.path}\n${readText(join(build.path, 'version')) ?? ''}`;
  if (readText(ready) === stamp) return;
  mkdirSync(data, { recursive: true });
  status(
    ctx,
    existsSync(ready)
      ? `Updating this game’s prefix for ${build.name}…`
      : `Setting up ${build.name} for this game (first start only, about a minute)…`
  );
  await run(...protonCommand(build, 'run', ['wineboot', '--init']), { env }, ctx.log);
  if (!existsSync(join(data, 'pfx/drive_c')))
    throw new Error(`${build.name} couldn’t set up this game’s prefix.`);
  plainUserFolders(join(data, 'pfx/drive_c/users', protonUser));
  const fonts = join(data, 'chimi-fonts.reg');
  writeFileSync(fonts, fontReplacements);
  await run(
    ...protonCommand(build, 'runinprefix', ['reg.exe', 'import', winePath(fonts)]),
    { env },
    ctx.log
  );
  writeFileSync(ready, stamp);
}

/**
 * Which runner a game starts with on Linux: its own setting, else the app's (`runner` in the
 * store: 'auto', 'wine' or `{ proton: <build's folder> }`). Automatic is the system's Wine when
 * there is one, else the newest Proton that can run. `{ kind }`, or the error to show.
 */
async function pickRunner(ctx, game) {
  const want = game?.runner ?? ctx.store.runner ?? 'auto';
  const wine = typeof want === 'string' && (await wineStatus()).version;
  if (want === 'wine' || wine) return wine ? { kind: 'wine' } : noWine;
  const builds = findProton();
  const build = want === 'auto' ? builds[0] : builds.find((found) => found.path === want?.proton);
  const error = (message) => ({ status: 'error', message });
  if (!build)
    return error(
      want === 'auto'
        ? 'Neither Wine nor Proton was found: install Wine, or a Proton in Steam (Library → Tools).'
        : 'The chosen Proton build isn’t installed any more: pick another in Settings → Desktop games.'
    );
  if (!build.runtime)
    return error(`${build.name} runs in “${build.needs}”: install it in Steam (Library → Tools).`);
  return { kind: 'proton', build };
}

/** Settings' list: the Proton builds found, the app's runner setting and what it starts games with. */
async function runners(ctx) {
  const picked = await pickRunner(ctx);
  return {
    proton: findProton().map(({ name, path, needs }) => ({ name, path, needs })),
    runner: ctx.store.runner ?? 'auto',
    runs: picked.status
      ? { error: picked.message }
      : { kind: picked.kind, name: picked.build?.name }
  };
}

/** One setup of a prefix at a time: a start, a settings program and an installer wait for the same. */
const setups = new Map();
function setUpOnce(dir, make) {
  if (!setups.has(dir))
    setups.set(
      dir,
      make().finally(() => setups.delete(dir))
    );
  return setups.get(dir);
}

/**
 * How a game runs on Linux, or the error to show: its `env`, the helper's folder, `argv(args)` =
 * [command, args] starting a Windows program, whether its prefix is `ready`, and `prepare()`
 * making it.
 */
async function linuxRunner(ctx, folder, game) {
  const picked = await pickRunner(ctx, game);
  if (picked.status) return picked;
  if (picked.kind === 'wine') {
    const prefix = join(ctx.prefixes, folder);
    const env = wineEnv(prefix);
    const ready = () => existsSync(join(prefix, '.chimi-ready'));
    return {
      kind: 'wine',
      dir: prefix,
      env,
      hookDir: ctx.hookDir,
      name: 'Wine',
      argv: (args) => ['wine', args],
      ready: ready(),
      prepare: async () => ready() || (await setUpOnce(prefix, () => makePrefix(ctx, prefix, env)))
    };
  }
  const { build } = picked;
  const data = join(ctx.protonData, folder);
  const hookDir = protonHookDir(ctx);
  const env = protonEnv(build, data, [game.installDir, hookDir, data]);
  return {
    kind: 'proton',
    dir: data,
    env,
    hookDir,
    name: build.name,
    argv: (args) => protonCommand(build, 'runinprefix', args),
    ready: existsSync(join(data, '.chimi-ready')),
    prepare: () => setUpOnce(data, () => makeProtonPrefix(ctx, { build, data, env }))
  };
}

/**
 * A game that last ran with the other runner: its saves there are copied into this runner's
 * prefix before it starts, by writeSaves' rules (never over a newer file, never through a link,
 * safe names only), so switching strands none.
 */
function carrySaves(ctx, folder, kind) {
  const game = ctx.store.games[folder];
  if ((game.ranWith ?? 'wine') === kind) return;
  // shortcut: the files pass through memory as synced saves do; copy file to file if a game
  // turns up keeping hundreds of MB in its save folders.
  const saves = Object.fromEntries(
    listSaves(ctx, folder, game)
      .filter((file) => !file.name.startsWith('game/'))
      .map((file) => [
        file.name,
        { modified: file.modified, data: readFileSync(file.full).toString('base64') }
      ])
  );
  // ranWith only after the copy: a throw (a save it can't read) tries again next start; a save it
  // can't write is logged and skipped by writeSaves.
  writeSaves(ctx, folder, { ...ctx.store.games[folder], ranWith: kind }, saves);
  update(ctx, folder, { ranWith: kind });
}

/**
 * Wine grabs the pointer for a fullscreen game at its first click (always, under gamescope), and
 * the overlay's text gets no pointer from then on. So a game whose overlay isn't Off runs with
 * `GrabPointer=N` in its prefix (it can't confine the cursor then), and gets Wine's default back
 * once it's Off. A marker in the prefix says which is set: `reg` runs only when that changes.
 * Returns whether the grab is off.
 */
async function pointerGrab(runner, game, log) {
  const marker = join(runner.dir, '.chimi-nograb');
  const off = gameOverlayOf(game).mode !== 'off';
  if (off === existsSync(marker)) return off;
  const key = 'HKCU\\Software\\Wine\\X11 Driver';
  const [command, args] = runner.argv(
    off
      ? ['reg.exe', 'add', key, '/v', 'GrabPointer', '/d', 'N', '/f']
      : ['reg.exe', 'delete', key, '/v', 'GrabPointer', '/f']
  );
  // A failed reg leaves the marker as it was: tried again at the next start.
  if ((await run(command, args, { env: runner.env }, log)) === undefined) return !off;
  if (off) writeFileSync(marker, '');
  else rmSync(marker);
  return off;
}

async function startLinux(ctx, folder, gameExe, saves) {
  const { media } = ctx;
  const game = ctx.store.games[folder];
  const runner = await linuxRunner(ctx, folder, game);
  if (runner.status) return runner;
  await runner.prepare();
  ctx.session.grabOff = await pointerGrab(runner, game, ctx.log);
  carrySaves(ctx, folder, runner.kind);
  writeSaves(ctx, folder, ctx.store.games[folder], saves);
  const work = scriptWork(ctx, folder);
  const audio = await media.start(runner.env);
  send(ctx, { type: 'audio', mode: audio.mode });
  const [command, args] = runner.argv([
    winePath(join(runner.hookDir, 'chimihook.exe')),
    ...(game.launchOnly ? ['--no-hook'] : []),
    ...(work ? ['--script', winePath(work)] : []),
    winePath(gameExe)
  ]);
  ctx.log(`runner: ${runner.name}; sound: ${audio.mode}`);
  return spawn(command, args, { cwd: game.installDir, env: { ...runner.env, ...audio.env } });
}

/** Starts a game; `saves`: the synced vnsaves.json entries, written in before it starts. */
async function launch(ctx, event, folder, saves) {
  const { platform, hookDir, media, app } = ctx;
  if (platform !== 'win32' && platform !== 'linux') return { status: 'unsupported' };
  if (!existsSync(join(hookDir, 'chimihook.exe'))) return { status: 'unsupported' };
  if (ctx.session?.running) return { status: 'running', title: ctx.session.title };
  const game = Object.hasOwn(ctx.store.games, folder) ? ctx.store.games[folder] : undefined;
  if (!game) return { status: 'missing' };
  const gameExe = join(game.installDir, game.exe);
  if (!existsSync(gameExe)) return { status: 'gone', path: game.installDir };

  // Links from before save sync: saves made until now count as the game's own files.
  if (!game.manifest) update(ctx, folder, { manifest: manifestOf(game.installDir) });

  ctx.session = {
    folder,
    title: game.title,
    sender: event.sender,
    messages: [],
    running: true,
    launchOnly: !!game.launchOnly
  };
  const current = ctx.session;
  watchSender(ctx, event.sender);
  syncOverlay(ctx);
  let child;
  try {
    if (platform === 'win32') {
      writeSaves(ctx, folder, ctx.store.games[folder], saves);
      // shortcut: a folder's time changes when entries are added, not when a file in it is
      // rewritten, so a game whose save folder exists before its first run here is missed;
      // upgrade to watching file times if games turn up like that.
      if (!ctx.store.games[folder].saveFolders?.length && !game.watched)
        current.watch = topFolders(app);
    }
    const work = platform === 'win32' ? scriptWork(ctx, folder) : undefined;
    child =
      platform === 'win32'
        ? spawn(
            join(hookDir, 'chimihook.exe'),
            [
              '--locale',
              ...(game.launchOnly ? ['--no-hook'] : []),
              ...(work ? ['--script', work] : []),
              ...(await media.start()).args,
              gameExe
            ],
            {
              cwd: game.installDir,
              windowsHide: true
            }
          )
        : await startLinux(ctx, folder, gameExe, saves);
  } catch (error) {
    ctx.log(`launch failed: ${error.stack}`);
    current.running = false;
    syncOverlay(ctx);
    return { status: 'error', message: error.message };
  }
  if (!child.pid && child.status) {
    ctx.log(`launch: ${child.message ?? child.status}`);
    current.running = false;
    syncOverlay(ctx);
    return child;
  }
  watchHelper(ctx, current, child);
  return { status: 'started' };
}

/** The helper's messages go to the session's page; its end stops the recording and the overlay. */
function watchHelper(ctx, current, child) {
  const { media, overlay, scaler, app, log } = ctx;
  const { folder } = current;
  log(`started: ${child.spawnargs.join(' ')}`);
  let rest = '';
  let exited = false;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      // LunaHost prints a stray non-JSON line or two.
      if (!line.startsWith('{')) continue;
      try {
        const message = JSON.parse(line);
        if (message.type === 'exit') {
          exited = true;
          current.running = false;
        }
        // Text lines get the number and arrival time /hook asks for their Anki media by.
        if (message.type === 'text') Object.assign(message, media.stamp());
        // Never a text line: those are the game's.
        if (message.type === 'audio' || message.type === 'error') log(`chimihook: ${line}`);
        if (message.type === 'script' && message.state !== 'reading') {
          keepScript(ctx, folder, message.state)
            .catch((error) => log(`packed script: ${error.message}`))
            .then((ok) => send(ctx, { type: 'script', state: ok ? 'done' : 'none' }, current));
          continue;
        }
        if (message.type === 'window') {
          current.window = message;
          media.window(message);
          if (ctx.session === current) {
            // The game's saved size, from its first window on.
            if (!current.scaled) {
              current.scaled = true;
              if (!ctx.noX11) {
                scaler.setSharp(ctx.store.scalePicture !== 'smooth');
                scaler.set(ctx.store.games[folder]?.scale);
              }
            }
            overlay.window(scaler.window(message));
          }
        } else if (
          [
            'text',
            'thread',
            'inject',
            'hookcode',
            'connect',
            'disconnect',
            'error',
            'audio',
            'script',
            'exit'
          ].includes(message.type)
        )
          send(ctx, message, current);
      } catch {
        // A cut line: skipped
      }
    }
  });
  child.stderr.on('data', (chunk) => log(`chimihook: ${chunk}`));
  const ended = () => {
    current.running = false;
    // Not a later game's recording.
    if (ctx.session === current) {
      media.stop();
      syncOverlay(ctx);
    }
    // Forgotten while it ran: no record to add folders to, and none made again.
    if (current.watch && ctx.store.games[folder]) {
      const before = current.watch;
      const pending = Object.entries(topFolders(app))
        .filter(
          ([name, time]) =>
            !(time <= before[name]) &&
            isSafeSaveName(`${name}/x`) &&
            !ctx.store.games[folder].refused?.includes(name)
        )
        .map(([name]) => name);
      const all = [...new Set([...(ctx.store.games[folder].pending ?? []), ...pending])];
      update(ctx, folder, { pending: all.length ? all : undefined });
    }
  };
  child.on('error', (error) => {
    log(`chimihook failed: ${error.message}`);
    // A spawn that failed never fires 'exit'. Its exit goes first, so /hook keeps showing the error.
    if (!child.pid) {
      exited = true;
      ended();
      send(ctx, { type: 'exit' }, current);
    }
    send(ctx, { type: 'error', message: error.message }, current);
  });
  // 'exit', not 'close': Wine's own processes (wineserver, services) can keep stdout open.
  child.on('exit', (code, signal) => {
    log(`game exited: ${code ?? signal}`);
    ended();
    // The last lines may still be in the pipe.
    setTimeout(() => !exited && send(ctx, { type: 'exit' }, current), 1000);
  });
  // Hook codes go in on stdin (games-hook-code); a helper gone before a write is no crash.
  child.stdin?.on('error', () => {});
  current.child = child;
}

/**
 * The processes with a window (Linux: in the game's prefix when it has one, else Wine's default),
 * for Attach; kept so the page picks one by its index and never names a process itself.
 */
async function listWindows(ctx, folder) {
  const { platform, hookDir } = ctx;
  if ((platform !== 'win32' && platform !== 'linux') || !existsSync(join(hookDir, 'chimihook.exe')))
    return { status: 'unsupported' };
  if (!Object.hasOwn(ctx.store.games, folder)) return { status: 'missing' };
  const runner =
    platform === 'linux' ? await linuxRunner(ctx, folder, ctx.store.games[folder]) : {};
  if (runner.status) return runner;
  // Proton has no default prefix: a game Steam itself started is in Steam's, not the app's.
  if (runner.kind === 'proton' && !runner.ready)
    return {
      status: 'error',
      message: 'With Proton, only a game started from here can be attached to: start it here once.'
    };
  const env = runner.kind === 'wine' && !runner.ready ? wineEnv() : runner.env;
  const exe = join(runner.hookDir ?? hookDir, 'chimihook.exe');
  const argv = runner.argv;
  const out =
    platform === 'win32'
      ? await run(exe, ['--list'], { timeout: 15_000, windowsHide: true })
      : await run(...argv([winePath(exe), '--list']), { env, timeout: 60_000 });
  let list;
  try {
    list = JSON.parse(out.split('\n').find((line) => line.startsWith('{"type":"windows"'))).list;
  } catch {
    return { status: 'error', message: 'The running programs couldn’t be listed.' };
  }
  ctx.windows = { folder, env, list, exe, argv };
  return {
    status: 'ok',
    windows: list.map(({ title, exe: path }) => ({ title, exe: path.split(/[\\/]/).pop() }))
  };
}

/** Hooks the game picked from listWindows (by index): a session of `folder`'s, as if started here. */
async function attach(ctx, event, folder, index) {
  const { platform, media } = ctx;
  const picked = ctx.windows?.folder === folder ? ctx.windows.list[index] : undefined;
  if (!Number.isInteger(index) || !picked)
    return { status: 'error', message: 'That list has expired: open it again.' };
  if (ctx.session?.running) return { status: 'running', title: ctx.session.title };
  const game = Object.hasOwn(ctx.store.games, folder) ? ctx.store.games[folder] : undefined;
  if (!game) return { status: 'missing' };
  const { env, exe, argv } = ctx.windows;
  ctx.windows = undefined;
  ctx.session = { folder, title: game.title, sender: event.sender, messages: [], running: true };
  const current = ctx.session;
  watchSender(ctx, event.sender);
  syncOverlay(ctx);
  const pid = String(picked.pid);
  let child;
  try {
    // Linux: already playing on the default sound output, so the whole system's sound.
    const audio = await media.start(env, { ownStreams: false });
    if (platform !== 'win32') send(ctx, { type: 'audio', mode: audio.mode });
    if (platform !== 'win32') ctx.log(`sound: ${audio.mode}`);
    child =
      platform === 'win32'
        ? spawn(exe, [...audio.args, '--attach', pid], { windowsHide: true })
        : spawn(...argv([winePath(exe), '--attach', pid]), { env });
  } catch (error) {
    current.running = false;
    syncOverlay(ctx);
    return { status: 'error', message: error.message };
  }
  watchHelper(ctx, current, child);
  return { status: 'started' };
}

/** Whether a linked game's program is where it was: not after a move, or with its drive unplugged. */
const isInstalled = ({ installDir, exe }) => {
  try {
    return statSync(join(installDir, exe)).isFile();
  } catch {
    return false;
  }
};

const isFolderKey = (folder) => typeof folder === 'string' && /^[\w-]{1,100}$/.test(folder);

/** The drive C: of a game's prefixes (Wine's, Proton's) on Linux, those there are */
const drivesC = (ctx, folder) =>
  ctx.platform === 'linux' && isFolderKey(folder)
    ? [join(ctx.prefixes, folder, 'drive_c'), join(ctx.protonData, folder, 'pfx/drive_c')].filter(
        (path) => existsSync(path)
      )
    : [];

/** Where a server game's files go on this computer: a folder of its name in a picked one. */
async function download({ BrowserWindow, dialog, downloads }, event, title) {
  const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const result = await dialog.showOpenDialog(window, {
    title: `Where should the files of ${String(title).slice(0, 200)} go?`,
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths[0]) return undefined;
  const dir = downloadDir(result.filePaths[0], title);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  downloads.set(id, dir);
  return { id, dir, discs: process.platform === 'linux' };
}

/** A download's "Disc <n>" folder goes into the CD-ROM drive (D:) of the game's prefix. */
function changeDisc(ctx, id, disc, folder) {
  const dir = ctx.downloads.get(id);
  if (!dir || !Number.isInteger(disc)) return;
  const path = join(dir, `Disc ${disc}`);
  if (!existsSync(path)) return;
  for (const drive of drivesC(ctx, folder)) insertDisc(join(drive, '../dosdevices'), path);
}

/** Starts a program that goes on by itself: resolves once it runs. */
const spawned = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: 'ignore' });
    child.once('spawn', resolve);
    child.once('error', reject);
  });

/** A game's own settings programs, by name */
const configPattern = /(config|configure|settings?|設定|コンフィグ)[^/]*\.exe$/i;

const configsOf = (game) =>
  listPrograms(game.installDir).programs.filter((path) => configPattern.test(path));

/** Opens a linked game's settings program, one of `configsOf`'s, where the game runs. */
async function openConfig(ctx, folder, exe) {
  const error = (message) => ({ status: 'error', message });
  const game = Object.hasOwn(ctx.store.games, folder) ? ctx.store.games[folder] : undefined;
  if (!game || !configsOf(game).includes(exe))
    return error('That program isn’t in the game’s folder any more.');
  const file = join(game.installDir, exe);
  try {
    if (ctx.platform === 'win32') {
      const failed = await ctx.shell.openPath(file);
      return failed ? error(failed) : { status: 'ok' };
    }
    if (ctx.platform !== 'linux') return error('Games don’t run on this system.');
    const runner = await linuxRunner(ctx, folder, game);
    if (runner.status) return runner;
    await runner.prepare();
    await spawned(...runner.argv([winePath(file)]), { cwd: dirname(file), env: runner.env });
    return { status: 'ok' };
  } catch (failed) {
    ctx.log(`settings program failed: ${failed.stack}`);
    return error(failed.message);
  }
}

/**
 * Opens an installer (or updater) of a download: on Windows as a double click would, on Linux in
 * the prefix the game will play in, its disc in D:. Resolves once it has started.
 */
async function install(ctx, id, path, folder) {
  const error = (message) => ({ status: 'error', message });
  const dir = ctx.downloads.get(id);
  const file = dir && downloadPath(dir, path);
  if (!file || !isFolderKey(folder) || !/\.exe$/i.test(file) || !existsSync(file))
    return error('That installer isn’t in the downloaded files any more.');
  try {
    if (ctx.platform === 'win32') {
      const failed = await ctx.shell.openPath(file);
      return failed ? error(failed) : { status: 'ok' };
    }
    if (ctx.platform !== 'linux') return error('Games don’t run on this system.');
    const runner = await linuxRunner(ctx, folder, { ...ctx.store.games[folder], installDir: dir });
    if (runner.status) return runner;
    await runner.prepare();
    const disc = /^Disc (\d+)\/(.+)$/.exec(path);
    if (disc) {
      changeDisc(ctx, id, +disc[1], folder);
      const [command, args] = runner.argv([
        'reg.exe',
        'add',
        'HKLM\\Software\\Wine\\Drives',
        '/v',
        'd:',
        '/d',
        'cdrom',
        '/f'
      ]);
      await run(command, args, { env: runner.env }, ctx.log);
    }
    const [command, args] = runner.argv([
      disc
        ? `D:\\${relative(join(dir, `Disc ${disc[1]}`), file).replaceAll('/', '\\')}`
        : winePath(file)
    ]);
    ctx.log(`installer: ${path} with ${runner.name}`);
    await spawned(command, args, { cwd: dirname(file), env: runner.env });
    return { status: 'ok' };
  } catch (failed) {
    ctx.log(`installer failed: ${failed.stack}`);
    return error(failed.message);
  }
}

/** `installed`: the game's folder key, to find what its installer left in its prefix (Linux). */
async function pick(ctx, event, { title = '', exe = '', gone, installed } = {}) {
  const { BrowserWindow, dialog } = ctx;
  const window = BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const name = String(title).slice(0, 200);
  const drives = drivesC(ctx, installed);
  const found = drives.flatMap((drive) =>
    installedFolders(drive, (program) => toolPattern.test(program))
  );
  const result =
    found.length === 1
      ? { filePaths: found }
      : await dialog.showOpenDialog(window, {
          ...(drives[0] && { defaultPath: drives[0] }),
          title: gone
            ? `${name} isn’t at ${gone} any more. Where is it now?`
            : `Where is ${name || 'the game'} installed on this computer?`,
          properties: ['openDirectory']
        });
  if (result.canceled || !result.filePaths[0]) return { status: 'cancelled' };
  const dir = result.filePaths[0];
  const { programs, match } = listPrograms(dir, String(exe));
  const id = addPick(ctx, dir, programs);
  const shown = match >= 0 ? join(dir, dirname(programs[match])) : dir;
  return {
    status: 'picked',
    id,
    dir,
    folderName: basename(dir),
    programs,
    match,
    nameDiffers: !!name && nameDiffers(basename(shown), name)
  };
}

/** A pick waiting for `link`: its id. */
function addPick({ picks }, dir, programs) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  picks.set(id, { dir, programs });
  return id;
}

/**
 * The games in a folder the user picks, each a pick for `link`: its likeliest program (the largest
 * that is no tool), and the linked game it is (`linked`), or was before it moved (`moved`: a folder
 * of the same name with the same program, its own gone).
 */
async function scan(ctx, event) {
  const window = ctx.BrowserWindow.fromWebContents(event.sender) ?? undefined;
  const result = await ctx.dialog.showOpenDialog(window, {
    title: 'Which folder are your games in?',
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths[0]) return { status: 'cancelled' };
  const root = result.filePaths[0];
  const isTool = (path) => toolPattern.test(basename(path)) || configPattern.test(path);
  const known = Object.values(ctx.store.games);
  const gone = known.filter((game) => !isInstalled(game));
  try {
    const games = gameFolders(root, isTool).map((dir) => {
      const name = basename(dir);
      const linked = known.find((game) =>
        join(game.installDir, game.exe).startsWith(join(dir, sep))
      );
      const was = gone.find(
        (game) => basename(game.installDir) === name && listPrograms(dir, game.exe).match >= 0
      );
      const { programs } = listPrograms(dir, (linked ?? was)?.exe);
      const size = (path) => statSync(join(dir, path)).size;
      const [largest] = programs.filter((path) => !isTool(path)).sort((a, b) => size(b) - size(a));
      return {
        id: addPick(ctx, dir, programs),
        path: relative(root, dir) || name,
        name,
        programs,
        program: linked || was ? 0 : Math.max(programs.indexOf(largest), 0),
        linked: linked?.title,
        moved: was?.title
      };
    });
    const installed = known.filter(isInstalled).map((game) => game.title);
    games.sort((a, b) => a.path.localeCompare(b.path, 'ja', { numeric: true }));
    return { status: 'scanned', dir: root, games, installed };
  } catch (error) {
    return { status: 'error', message: error.message };
  }
}

/** Keeps a picked folder and the program chosen in it (by its index) for a game's record. */
function link(ctx, event, id, index, folder, title) {
  const { picks, store } = ctx;
  const picked = picks.get(id);
  const exe = picked?.programs[index];
  if (!exe || !isFolderKey(folder))
    return { status: 'error', message: 'That folder pick has expired: choose it again.' };
  picks.delete(id);
  ctx.store = {
    ...store,
    games: {
      ...store.games,
      [folder]: {
        // Save folders and synced names stay with the game when it moves.
        ...store.games[folder],
        title: String(title).slice(0, 200),
        installDir: picked.dir,
        exe,
        linkedAt: Date.now(),
        manifest: manifestOf(picked.dir)
      }
    }
  };
  save(ctx);
  return { status: 'ok', exe };
}

// Start Anki with games (Settings → Desktop games, `startAnki` in the store): before a game starts,
// a local AnkiConnect that doesn't answer gets Anki started as the app's own child, never through a
// shell, from fixed places only. The game starts after Anki answers, so its window maps last and
// stays in front. Anki is never stopped by the app (it may hold unsynced reviews).

/** The AnkiConnect address when it is this computer (a loopback name or address), else undefined. */
export function localAnkiUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const host = parsed.hostname;
  const local = host === 'localhost' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
  return local && /^https?:$/.test(parsed.protocol) ? parsed.href : undefined;
}

const flatpakAnki = 'net.ankiweb.Anki';

/**
 * Where Anki is looked for, in order, and the first found: Linux `anki` on PATH (absolute entries
 * only, never the current folder), else Flatpak's; Windows and macOS their standard installs.
 */
export function ankiCommand({ platform, env, home, isFile, exists = isFile }) {
  const program = (path) => (path ? { command: path, args: [] } : undefined);
  if (platform === 'linux') {
    const dirs = (env.PATH ?? '').split(':').filter((dir) => dir.startsWith('/'));
    const looked = ['anki on PATH', `Flatpak ${flatpakAnki}`];
    const onPath = dirs.map((dir) => join(dir, 'anki')).find(isFile);
    if (onPath) return { found: program(onPath), looked };
    const flatpak = dirs.map((dir) => join(dir, 'flatpak')).find(isFile);
    const installed = [home ? join(home, '.local/share/flatpak') : '', '/var/lib/flatpak']
      .filter(Boolean)
      .some((dir) => exists(join(dir, 'app', flatpakAnki)));
    const found =
      flatpak && installed ? { command: flatpak, args: ['run', flatpakAnki] } : undefined;
    return { found, looked };
  }
  const looked =
    platform === 'win32'
      ? [env.LOCALAPPDATA && `${env.LOCALAPPDATA}\\Programs`, env.ProgramFiles]
          .filter((dir) => /^[A-Z]:\\/i.test(dir ?? ''))
          .map((dir) => `${dir}\\Anki\\anki.exe`)
      : platform === 'darwin'
        ? ['/Applications', join(home, 'Applications')].map((dir) =>
            join(dir, 'Anki.app/Contents/MacOS/anki')
          )
        : [];
  return { found: program(looked.find(isFile)), looked };
}

/** Anki as the Settings row shows it: on, the address is local, and what would start. */
function ankiInfo(ctx, url) {
  const { found, looked } = ankiCommand({
    platform: ctx.platform,
    env: process.env,
    home: homedir(),
    isFile: (path) => {
      try {
        accessSync(path, constants.X_OK);
        return statSync(path).isFile();
      } catch {
        return false;
      }
    },
    exists: existsSync
  });
  return {
    on: ctx.store.startAnki === true,
    local: !!localAnkiUrl(url),
    command: found && [found.command, ...found.args].join(' '),
    found,
    looked
  };
}

/* global fetch, AbortSignal */
/** Any answer counts: with an API key set, AnkiConnect still answers (with an error). */
const ankiAnswers = (url) =>
  fetch(url, {
    method: 'POST',
    body: JSON.stringify({ action: 'version', version: 6 }),
    signal: AbortSignal.timeout(2000)
  }).then(
    () => true,
    () => false
  );

/** How long a started Anki gets to answer before the game starts anyway. */
const ankiWaitMs = 30_000;

/** Starts Anki when on, local and not answering; the game waits for it (see above). */
async function startAnki(ctx, url) {
  const info = ankiInfo(ctx, url);
  if (!info.on) return { status: 'off' };
  if (!info.local) return { status: 'remote' };
  const target = localAnkiUrl(url);
  if (await ankiAnswers(target)) return { status: 'running' };
  if (!info.found) return { status: 'missing', looked: info.looked };
  let failed;
  // Detached: a signal to the app's process group doesn't take Anki along; still its descendant.
  const child = spawn(info.found.command, info.found.args, { detached: true, stdio: 'ignore' });
  child.on('error', (error) => (failed = error));
  child.unref();
  for (let waited = 0; waited < ankiWaitMs; waited += 1000) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    if (failed) return { status: 'error', message: failed.message };
    if (await ankiAnswers(target)) return { status: 'started' };
  }
  return { status: 'timeout', seconds: ankiWaitMs / 1000 };
}

/**
 * Registers the games IPC. `hookDir` holds chimihook and LunaHook; `isApp(event)` says whether
 * the sender is one of the app's own pages.
 */
export function registerGames({
  app,
  dialog,
  shell,
  ipcMain,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  screen,
  hookDir,
  overlayUrl,
  preload,
  prepare,
  isApp,
  log
}) {
  const storeFile = join(app.getPath('userData'), 'native-games.json');
  const platform = process.platform;
  // Wayland gives no window positions: main.js starts the app on X11 (XWayland) while it's on.
  const noX11 =
    platform === 'linux' &&
    (process.env.XDG_SESSION_TYPE === 'wayland' || !!process.env.WAYLAND_DISPLAY) &&
    app.commandLine.getSwitchValue('ozone-platform') !== 'x11';
  /** What the functions above share: this app's folders, the store and the running game. */
  const ctx = {
    app,
    dialog,
    shell,
    BrowserWindow,
    hookDir,
    platform,
    storeFile,
    prefixes: join(app.getPath('userData'), 'wine-prefixes'),
    /** Proton's compat-data folders, one per game (its prefix is `pfx` inside). */
    protonData: join(app.getPath('userData'), 'proton-prefixes'),
    fontDir: join(app.getPath('userData'), 'wine-fonts'),
    store: loadStore(storeFile),
    /** Folders picked and waiting for the page's confirmation, by id. */
    picks: new Map(),
    /** Server games' files being kept on this computer: their folders, by id (game-setup.js) */
    downloads: new Map(),
    /** The game running now: one at a time. Its messages are kept for /hook to replay. */
    session: undefined,
    /** Its sound and screenshots, for Anki (game-media.js). */
    // Native Wayland captures only through the portal, which asks to share the screen at every
    // shot (and can't pick the game's X window): no screenshots there, they work with the overlay on.
    media: gameMedia({ desktopCapturer: noX11 ? undefined : desktopCapturer, platform }),
    /** The text overlay over the game (overlay.js), while it runs, /hook is open and it's on. */
    overlay: gameOverlay({
      BrowserWindow,
      screen,
      url: overlayUrl,
      keepShift: (on) => {
        const stdin = ctx.session?.child?.stdin;
        if (stdin?.writable) stdin.write(`shift ${on ? 1 : 0}\n`);
      },
      preload,
      prepare,
      platform
    }),
    /** The game shown bigger or filling its screen (scaler.js), from /hook's Size buttons. */
    scaler: gameScaler({
      BrowserWindow,
      screen,
      platform,
      page: join(import.meta.dirname, 'scaled.html'),
      preload: join(import.meta.dirname, 'scaled-preload.cjs'),
      prepare,
      sourceId: () => ctx.media.sourceId(),
      onShown: () => ctx.overlay.raise(),
      // chimihook's cursor answers in the game (chimicursor.c).
      onView: (on) => {
        const stdin = ctx.session?.child?.stdin;
        if (stdin?.writable) stdin.write(`view ${on ? 1 : 0}\n`);
      }
    }),
    /** Global shortcuts while a game runs (hotkeys.js) */
    hotkeys: gameHotkeys({ globalShortcut, BrowserWindow }),
    noX11,
    /** A line in the log file (main.js) */
    log
  };
  // Before per-game modes the overlay was on or off for every game: on becomes Band for each.
  if (
    ctx.store.overlay?.on === true &&
    !Object.values(ctx.store.games).some((game) => game.overlayMode)
  )
    ctx.store = {
      ...ctx.store,
      games: Object.fromEntries(
        Object.entries(ctx.store.games).map(([folder, game]) => [
          folder,
          { ...game, overlayMode: 'band' }
        ])
      )
    };
  const { media, overlay } = ctx;
  app.on('will-quit', () => {
    media.stop();
    ctx.hotkeys.sync();
  });

  const handle = (channel, fn) =>
    ipcMain.handle(channel, (event, ...args) => {
      if (!isApp(event)) throw new Error('Not the app');
      return fn(event, ...args);
    });

  handle('games-launch', (event, folder, saves) => launch(ctx, event, folder, saves));
  // The page merges these into vnsaves.json: first names, times and sizes (and, on Windows, the
  // folders the game's first run wrote, to confirm), then the contents of the names it keeps.
  handle('games-saves', (event, folder, names) => {
    const { store, session } = ctx;
    const game = Object.hasOwn(store.games, folder) ? store.games[folder] : undefined;
    if (!game || (session?.running && session.folder === folder)) return undefined;
    const files = listSaves(ctx, folder, game);
    if (!Array.isArray(names)) {
      return {
        files: files.map(({ name, modified, size }) => ({ name, modified, size })),
        pending: game.pending?.length ? game.pending : undefined
      };
    }
    const wanted = new Set(names);
    return Object.fromEntries(
      files
        .filter((file) => wanted.has(file.name))
        .map((file) => [
          file.name,
          { modified: file.modified, data: readFileSync(file.full).toString('base64') }
        ])
    );
  });
  // Windows: of the folders the first run wrote, `keep` (a list) are this game's saves and the rest
  // aren't; asked once.
  handle('games-save-folders', (event, folder, keep) => {
    const { store } = ctx;
    const game = Object.hasOwn(store.games, folder) ? store.games[folder] : undefined;
    if (!game) return;
    const pending = game.pending ?? [];
    const kept = pending.filter((top) => Array.isArray(keep) && keep.includes(top));
    update(ctx, folder, {
      saveFolders: [...new Set([...(game.saveFolders ?? []), ...kept])],
      refused: [...(game.refused ?? []), ...pending.filter((top) => !kept.includes(top))],
      pending: undefined,
      watched: true
    });
  });
  // /hook shows a line (its screenshot is taken), and a note mined from one wants its media.
  handle('games-mark', (event, seq) => Number.isInteger(seq) && media.mark(seq));
  handle('games-media', (event, seq, want) =>
    Number.isInteger(seq)
      ? media.media(seq, { picture: !!want?.picture, audio: !!want?.audio })
      : { mode: media.mode }
  );
  const downloadOf = (id) => {
    const dir = ctx.downloads.get(id);
    if (!dir) throw new Error('That download has expired: start it again.');
    return dir;
  };
  handle('games-download', (event, title) => download(ctx, event, title));
  handle('games-downloaded', (event, id, path) => downloadedSize(downloadOf(id), path));
  handle('games-write', (event, id, path, offset, bytes) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || !(bytes instanceof Uint8Array))
      throw new Error('Not a part of a file');
    writeDownload(downloadOf(id), path, offset, bytes);
  });
  handle('games-install', (event, id, path, folder) => install(ctx, id, path, folder));
  handle('games-disc', (event, id, disc, folder) => changeDisc(ctx, id, disc, folder));
  handle('games-pick', (event, options) => pick(ctx, event, options));
  handle('games-scan', (event) => scan(ctx, event));
  handle('games-missing', () =>
    Object.values(ctx.store.games)
      .filter((game) => !isInstalled(game))
      .map((game) => game.title)
  );
  handle('games-configs', (event, folder) =>
    Object.hasOwn(ctx.store.games, folder) ? configsOf(ctx.store.games[folder]) : []
  );
  handle('games-open-config', (event, folder, exe) => openConfig(ctx, folder, exe));
  handle('games-link', (event, id, index, folder, title) =>
    link(ctx, event, id, index, folder, title)
  );
  handle('games-forget', (event, folder) => {
    const games = { ...ctx.store.games };
    delete games[folder];
    const { work, kept } = scriptPlaces(ctx, folder);
    for (const path of [work, kept]) rmSync(path, { recursive: true, force: true });
    ctx.store = { ...ctx.store, games };
    save(ctx);
  });
  // The game's own script for /hook, read anew each time (or as chimiscript kept it, while the
  // game's files are the same): a patched game is never out of date.
  handle('games-script', async (event, folder) => {
    const game = Object.hasOwn(ctx.store.games, folder) ? ctx.store.games[folder] : undefined;
    if (!game) return undefined;
    const started = Date.now();
    const script = keptScript(ctx, folder) ?? (await scanScript(game.installDir));
    log(`script: ${script ? `${script.files.length} files` : 'none'}, ${Date.now() - started} ms`);
    return script;
  });
  handle('games-list', async () => ({
    platform,
    appImage: process.env.APPIMAGE,
    hook: existsSync(join(hookDir, 'chimihook.exe')),
    wine: platform === 'linux' ? await wineStatus() : undefined,
    ...(platform === 'linux' ? await runners(ctx) : {}),
    running: ctx.session?.running ? ctx.session.folder : undefined,
    games: Object.entries(ctx.store.games).map(([folder, game]) => {
      const present = isInstalled(game);
      const { title, installDir, exe, linkedAt, runner } = game;
      const overlay = gameOverlayOf(game);
      return { folder, title, installDir, exe, linkedAt, present, runner, overlay };
    })
  }));
  // Linux: what starts the games (Settings → Desktop games), for all (`folder` null) or one game
  // (null `runner`: as the others). A Proton build is named by its folder, and only one found.
  handle('games-runner', (event, folder, runner) => {
    const build =
      typeof runner?.proton === 'string' &&
      findProton().some((found) => found.path === runner.proton);
    if (!build && runner !== 'auto' && runner !== 'wine' && (runner != null || folder == null))
      return;
    const value = build ? { proton: runner.proton } : (runner ?? undefined);
    if (folder == null) {
      ctx.store = { ...ctx.store, runner: value };
      save(ctx);
    } else if (Object.hasOwn(ctx.store.games, folder)) update(ctx, folder, { runner: value });
  });
  handle('games-session', (event, folder) => {
    const { session } = ctx;
    if (!session) return undefined;
    // This game's /hook (re)opened: lines go to it from now on. Another game's page gets none.
    if (session.folder === folder) {
      session.sender = event.sender;
      watchSender(ctx, event.sender);
      syncOverlay(ctx);
    }
    return { folder: session.folder, running: session.running, messages: session.messages };
  });
  // Per game, never synced: start it without LunaHook (the reader's own hook sends the lines).
  handle('games-options', (event, folder, changes) => {
    if (!Object.hasOwn(ctx.store.games, folder)) return undefined;
    if (typeof changes?.launchOnly === 'boolean')
      update(ctx, folder, { launchOnly: changes.launchOnly || undefined });
    if (typeof changes?.readScript === 'boolean')
      update(ctx, folder, { readScript: changes.readScript || undefined });
    const { launchOnly, readScript } = ctx.store.games[folder];
    return { launchOnly: !!launchOnly, readScript: !!readScript };
  });
  // Start Anki with games: per computer, never synced (Settings → Desktop games reads and sets it;
  // `url`: the reader's AnkiConnect address). /hook asks for the start before launching a game.
  handle('games-anki', (event, changes, url) => {
    if (typeof changes?.on === 'boolean') {
      ctx.store = { ...ctx.store, startAnki: changes.on || undefined };
      save(ctx);
    }
    const { on, local, command, looked } = ankiInfo(ctx, url);
    return { on, local, command, looked };
  });
  handle('games-start-anki', (event, url) => {
    // Two pages starting games at once: one Anki.
    ctx.ankiStart ??= startAnki(ctx, url).finally(() => (ctx.ankiStart = undefined));
    return ctx.ankiStart;
  });
  // A hook code typed on /hook, checked here: it becomes one line of the helper's stdin.
  handle('games-hook-code', (event, code) => {
    const { session } = ctx;
    if (!isHookCode(code)) return { status: 'error', message: 'That isn’t an H-code or R-code.' };
    if (!session?.running || session.launchOnly || !session.child?.stdin?.writable)
      return { status: 'error', message: 'The game isn’t running with the built-in hook.' };
    session.child.stdin.write(`insert ${code}\n`);
    return { status: 'ok' };
  });
  // Launch only: a line from the reader's own hook gets a number for its Anki media too.
  handle('games-stamp', () =>
    ctx.session?.running && ctx.session.launchOnly ? media.stamp() : undefined
  );
  handle('games-windows', (event, folder) => listWindows(ctx, folder));
  handle('games-attach', (event, folder, index) => attach(ctx, event, folder, index));

  // The overlay: its settings (/hook, Settings → Desktop games), Adjust mode (/hook), and from the
  // overlay page itself its rects and adjusted area.
  // `mode` is one game's (`changes.folder`, else the running game's).
  handle('overlay-settings', (event, changes) => {
    const folder = typeof changes?.folder === 'string' ? changes.folder : ctx.session?.folder;
    if (changes && typeof changes === 'object') {
      let { games } = ctx.store;
      if (games[folder] && changes.mode !== undefined)
        games = {
          ...games,
          [folder]: { ...games[folder], overlayMode: overlayMode(changes.mode) }
        };
      const { fontSize, opacity } = { ...overlaySettings(ctx.store.overlay), ...changes };
      // `on`: some game uses the overlay, which main.js reads at start (X11 on a Wayland session).
      const on = Object.values(games).some((game) => gameOverlayOf(game).mode !== 'off');
      ctx.store = { ...ctx.store, games, overlay: overlaySettings({ on, fontSize, opacity }) };
      save(ctx);
      syncOverlay(ctx);
    }
    // On Wayland it starts with the next start of the app; Wine's pointer grab (pointerGrab) is
    // set when the game starts.
    const state = overlayFor(ctx, folder);
    const { session } = ctx;
    return {
      ...state,
      restart: noX11 && overlaySettings(ctx.store.overlay).on,
      nextStart:
        !!session?.running &&
        session.folder === folder &&
        session.grabOff !== undefined &&
        session.grabOff !== (state.mode !== 'off')
    };
  });
  handle('overlay-edit', (event, on) => overlay.edit(on));
  // The running game's size (/hook): 1, a step of scaleSteps or 'fill', kept per game. Needs the
  // helper (its stdin takes the view's pointer) and window capture (not native Wayland).
  // `picture`: 'sharp' (the default) or 'smooth', for every game (scaled.js).
  handle('games-scale', (event, value, picture) => {
    const { session, scaler } = ctx;
    if (picture === 'sharp' || picture === 'smooth') {
      ctx.store = { ...ctx.store, scalePicture: picture === 'sharp' ? undefined : picture };
      save(ctx);
      scaler.setSharp(picture === 'sharp');
    }
    const shown = ctx.store.scalePicture === 'smooth' ? 'smooth' : 'sharp';
    const available = !!session?.running && !noX11 && !!session.child?.stdin?.writable;
    if (!available) return { available, scale: 1, picture: shown };
    if (value !== undefined) {
      const scale = gameScale(value);
      if (ctx.store.games[session.folder])
        update(ctx, session.folder, { scale: scale === 1 ? undefined : scale });
      scaler.set(scale);
      // /hook has the focus now: the view shows once the game is in front.
      if (scale !== 1) session.child.stdin.write('front\n');
      if (session.window) overlay.window(scaler.window(session.window));
    }
    return { available, scale: scaler.scale, picture: shown };
  });
  // The scaled view's pointer, in the game's pixels: one line of the helper's stdin.
  const pointerKinds = ['move', 'ldown', 'lup', 'rdown', 'rup', 'wheel'];
  ipcMain.on('scaled-input', (event, kind, x, y, delta = 0) => {
    const stdin = ctx.session?.child?.stdin;
    const numbers = [x, y, delta].map((value) => Math.round(Number(value)));
    if (event.sender !== ctx.scaler.webContents || !pointerKinds.includes(kind)) return;
    if (numbers.every(Number.isFinite) && stdin?.writable)
      stdin.write(`mouse ${kind} ${numbers.join(' ')}\n`);
  });
  // The shortcuts (Settings → Desktop games): `failed` names those another program holds now.
  handle('games-hotkeys', (event, changes) => {
    const failed = [];
    if (changes && typeof changes === 'object') {
      ctx.store = { ...ctx.store, hotkeys: hotkeySettings({ ...ctx.store.hotkeys, ...changes }) };
      save(ctx);
      failed.push(...ctx.hotkeys.sync(ctx.session, hotkeySettings(ctx.store.hotkeys)));
    }
    return { ...hotkeySettings(ctx.store.hotkeys), failed };
  });
  const fromOverlay = (event) => event.sender === overlay.webContents;
  handle(
    'overlay-rects',
    (event, rects, solid, reading) => fromOverlay(event) && overlay.rects(rects, solid, reading)
  );
  handle('overlay-area', (event, area) => fromOverlay(event) && overlay.area(area));
  // The game's window now, for the overlay page's screen read (Invisible).
  handle('overlay-frame', (event) => (fromOverlay(event) ? media.frame() : undefined));
}
