/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of a whole folder of games added at once (games.js scan, scan-games-dialog.svelte),
// of games moved on the disk, and of a game's own settings program, in the real app. Only the OS
// folder dialog is answered by the test. Linux; the settings program runs in the real Wine (a new
// prefix, about a minute). Not in CI (needs a display, Wine and mingw).
//
//   cd apps/desktop && pnpm run fetch && pnpm run build:web
//   xvfb-run -a node e2e/scan-games.e2e.mjs        (OUT=<dir> for the screenshots)
//
// It fails when: a game is missed, listed twice, or named after its bin folder or with its [brand];
// a runtime's or installer's folder is offered; the settings tool is proposed as the game; a book of
// the same title is overwritten; a game another device added gets a second record, or loses its text
// hook; an unticked game is added; a second scan offers what is there already; a game whose folder
// moved isn't marked in the library, is added again instead of found, or keeps its mark after; its
// settings program isn't offered, doesn't open in the game's folder, or, opened while the first start
// still makes the prefix, makes it a second time; the page has errors.

/* global indexedDB, localStorage, window -- used inside page.evaluate */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openGame } from './hook-page.mjs';

const desktop = join(import.meta.dirname, '..');
// Playwright is the web app's (browser tests); no copy of it here.
const { _electron } = createRequire(join(desktop, '../web/package.json'))('playwright');
const root = mkdtempSync(join(tmpdir(), 'chimi-scan-'));
const out = process.env.OUT ?? join(tmpdir(), 'chimi-scan-games-e2e');
const games = join(root, 'games');

const step = (text) => console.log(`- ${text}`);
const same = (what, got, wanted) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted))
    throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};
const sameRows = (what, got, wanted) =>
  same(what, Object.entries(got).sort(), Object.entries(wanted).sort());

// Never on the desktop of whoever runs it (E2E_VISIBLE=1 to watch).
const running = execFileSync('ps', ['-eo', 'args']).toString();
if (!running.includes(`Xvfb ${process.env.DISPLAY} `) && !process.env.E2E_VISIBLE)
  throw new Error('Run it with xvfb-run -a');
mkdirSync(out, { recursive: true });
mkdirSync(join(root, 'home'), { recursive: true });
for (const [path, size] of [
  ['[ブランド] 空の境界線 (DL版)/a-tool.exe', 10],
  ['[ブランド] 空の境界線 (DL版)/sora.exe', 1000],
  ['[ブランド] 空の境界線 (DL版)/setup.exe', 5000],
  ['Brand/海のゲーム/bin/umi.exe', 100],
  ['Brand/山のゲーム/yama.exe', 100],
  ['同じ名前/same.exe', 100],
  ['別の端末/other.exe', 100],
  ['いらない/no.exe', 100],
  ['Runtimes/vcredist_x86.exe', 100]
]) {
  mkdirSync(dirname(join(games, path)), { recursive: true });
  writeFileSync(join(games, path), 'x'.repeat(size));
}
// A settings program: says where it was started.
writeFileSync(
  join(root, 'config.c'),
  '#include <stdio.h>\nint main(void) { FILE *f = fopen("opened.txt", "w"); fputs("yes", f); return fclose(f); }\n'
);
execFileSync('i686-w64-mingw32-gcc', [
  '-o',
  join(games, 'Brand/山のゲーム/Config.exe'),
  join(root, 'config.c')
]);

const app = await _electron.launch({
  executablePath: join(desktop, 'node_modules/electron/dist/electron'),
  args: ['--no-sandbox', '--ozone-platform=x11', desktop],
  env: {
    ...process.env,
    // xvfb-run changes only DISPLAY: a Wayland desktop's own variables would open it all there.
    WAYLAND_DISPLAY: undefined,
    XDG_SESSION_TYPE: 'x11',
    XDG_CONFIG_HOME: join(root, 'config'),
    HOME: join(root, 'home'),
    XDG_CACHE_HOME: process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache')
  }
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
page.setDefaultTimeout(20_000);

const books = () =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('books');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('data').objectStore('data').getAll();
          all.onsuccess = () =>
            resolve(all.result.map(({ id, title, elementHtml }) => ({ id, title, elementHtml })));
        };
      })
  );
const linked = async () => {
  const { games: list } = await page.evaluate(() => window.chimiDesktop.games.list());
  return Object.fromEntries(
    list.map((game) => [game.title, join(game.installDir, game.exe).replace(`${games}/`, '')])
  );
};
const library = async () => {
  await page.evaluate(() => localStorage.setItem('libraryTab', 'store'));
  await page.reload();
  await page.locator('.library-card-title').first().waitFor();
};
const missing = () => page.locator('.cover-card-main', { hasText: 'Folder missing' }).count();
const scan = async () => {
  await page.getByRole('button', { name: 'Import' }).click();
  await page.getByRole('button', { name: /Installed game/ }).click();
  await page.getByRole('button', { name: 'Scan a folder of games…' }).click();
  await page.locator('.sg-list, .sg-none').first().waitFor();
};
const rows = async () =>
  Object.fromEntries(
    await Promise.all(
      (await page.locator('.sg-row').all()).map(async (row) => [
        await row.getByLabel('Title').inputValue(),
        [
          await row.getByLabel('Program').inputValue(),
          (await row.locator('.sg-note').innerText()).trim()
        ]
      ])
    )
  );
const row = (title) => page.locator(`.sg-row[data-title="${title}"]`);

try {
  same(
    'its screen',
    await app.evaluate(({ app: electron }) => [
      process.env.DISPLAY,
      process.env.WAYLAND_DISPLAY ?? '',
      electron.commandLine.getSwitchValue('ozone-platform')
    ]),
    [process.env.DISPLAY, '', 'x11']
  );
  await page.waitForLoadState('load');
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [picked] });
  }, games);
  await page.evaluate(() => localStorage.setItem('storageChosen', '1'));
  await page.goto(`${new URL(page.url()).origin}/manage`);
  await page.waitForLoadState('networkidle');
  const vn = `<!--ttu-vn-->${JSON.stringify({ encoding: 'sjis', files: [], engine: 'vnbox', folder: 'gother', exe: 'other.exe', nativeHook: { hookcode: 'HOOK', name: 'n' } })}`;
  await page.evaluate(
    (record) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('books');
        open.onsuccess = () => {
          const tx = open.result.transaction('data', 'readwrite');
          [
            ['同じ名前', '<div>本文</div>', 2],
            ['別の端末', record, 0]
          ].forEach(([title, elementHtml, characters], index) =>
            tx.objectStore('data').put({
              id: index + 1,
              title,
              elementHtml,
              characters,
              styleSheet: '',
              blobs: {},
              coverImage: '',
              hasThumb: true,
              sections: [],
              lastBookModified: 1,
              lastBookOpen: 0
            })
          );
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        };
      }),
    vn
  );
  await library();

  step('a scan lists each game once, with its name, its program and what will happen');
  await scan();
  sameRows('the list', await rows(), {
    山のゲーム: ['yama.exe', 'New'],
    海のゲーム: ['bin/umi.exe', 'New'],
    いらない: ['no.exe', 'New'],
    別の端末: ['other.exe', 'In your library'],
    同じ名前: ['same.exe', 'Another title in your library has this name'],
    空の境界線: ['sora.exe', 'New']
  });
  await page.screenshot({ path: join(out, 'scan.png') });

  step('the ticked games are added; a book of the same title and a synced game are kept');
  same('the refused one', await row('同じ名前').getByRole('checkbox').isChecked(), false);
  await row('いらない').getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: 'Add 4 games' }).click();
  await page.locator('.sg').waitFor({ state: 'detached' });
  const stored = await books();
  same(
    'the library',
    stored.map(({ title }) => title).sort(),
    ['別の端末', '同じ名前', '山のゲーム', '海のゲーム', '空の境界線'].sort()
  );
  same('the book', stored.find(({ title }) => title === '同じ名前').elementHtml, '<div>本文</div>');
  same('the synced game', stored.find(({ title }) => title === '別の端末').elementHtml, vn);
  sameRows('the links', await linked(), {
    別の端末: '別の端末/other.exe',
    山のゲーム: 'Brand/山のゲーム/yama.exe',
    海のゲーム: 'Brand/海のゲーム/bin/umi.exe',
    空の境界線: '[ブランド] 空の境界線 (DL版)/sora.exe'
  });

  step('moved games are marked, and the next scan finds them instead of adding them again');
  renameSync(join(games, 'Brand'), join(games, 'Moved'));
  await library();
  await page.getByText('Folder missing').first().waitFor();
  same('marked', await missing(), 2);
  await page.screenshot({ path: join(out, 'missing.png') });
  await scan();
  sameRows('the second list', await rows(), {
    山のゲーム: ['yama.exe', 'In your library, moved here'],
    海のゲーム: ['bin/umi.exe', 'In your library, moved here'],
    いらない: ['no.exe', 'New'],
    同じ名前: ['same.exe', 'Another title in your library has this name']
  });
  await row('いらない').getByRole('checkbox').uncheck();
  await page.getByRole('button', { name: 'Add 2 games' }).click();
  await page.locator('.sg').waitFor({ state: 'detached' });
  await page.getByText('Folder missing').first().waitFor({ state: 'detached' });
  same('books after moving', (await books()).length, 5);
  same('the moved link', (await linked())['山のゲーム'], 'Moved/山のゲーム/yama.exe');

  step('the game’s settings program opens in its folder');
  const { id } = (await books()).find(({ title }) => title === '空の境界線');
  // The made-up game itself ends at once; its settings are offered while it isn't running.
  const mountain = (await books()).find(({ title }) => title === '山のゲーム').id;
  await page.goto(`${new URL(page.url()).origin}/hook?native=${mountain}`);
  await openGame(page);
  await page.getByRole('button', { name: 'Open Config.exe' }).click({ timeout: 120_000 });
  const opened = join(games, 'Moved/山のゲーム/opened.txt');
  for (let tries = 0; !existsSync(opened); tries += 1) {
    if (tries > 240) throw new Error('the settings program didn’t run in the game’s folder');
    await page.waitForTimeout(500);
  }
  same('it ran', readFileSync(opened, 'utf8'), 'yes');
  const { log } = await page.evaluate(() => window.chimiDesktop.games.diagnostics());
  same('prefixes made', log.filter((line) => line.includes('wineboot -i')).length, 1);
  await page.screenshot({ path: join(out, 'config.png') });
  await page.goto(`${new URL(page.url()).origin}/hook?native=${id}`);
  await openGame(page);
  await page.getByRole('button', { name: /Attach to running game/ }).waitFor();
  same(
    'settings of a game without any',
    await page.getByRole('button', { name: /^Open .*exe$/ }).count(),
    0
  );

  same('page errors', errors, []);
  console.log(`Passed; screenshots in ${out}`);
} catch (error) {
  await page.screenshot({ path: join(out, 'failed.png') }).catch(() => {});
  console.log(errors.join('\n'));
  throw error;
} finally {
  await app.close();
  rmSync(root, { recursive: true, force: true });
}
