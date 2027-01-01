/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// End-to-end check of shelves (shelves.ts) and the library tools (library-tools.ts) in a browser
// library, on a desktop and a phone, and the tools in a server's, with AniList and the decision model answered here. Screenshots
// are the artifact. Not in CI (a dev server, Chromium).
//
//   cd apps/web && VITE_EDITION=standalone pnpm exec vite dev --port 5183 &
//   BASE_URL=http://localhost:5183 node scripts/library-tools.e2e.mjs   (OUT=<dir> for the shots)
//
// It fails when: a shelf made for a selection misses a book, or takes one not selected; a series
// can't go on a shelf at once; a shelf is gone after a reload; renaming or deleting one loses its
// books (or the books themselves), or Undo doesn't bring it back; the duplicates list shows another
// volume or the manga; details go to a book whose name doesn't match, or replace its cover or ones
// picked by hand; volumes of one series each ask AniList; a book is tagged without its whole text, with its furigana
// in it, or not at all for want of a description; a manga without mokuro text is sent, or one with it
// isn't; one book the model can't take stops the others, or isn't named; a tool set to a shelf works on
// other titles;
// the API key is in a URL; a tag below the threshold, or an answer the model refused, is saved; the
// connection chosen isn't the one asked, or a model that only chats can't tag or adds its own tags; tags
// can't be searched, or are gone after a reload; a control doesn't fit a phone; the page has errors.
// In a server's library: a reader who is no admin is offered the tools; tags replace a row's details
// or the other way round; details someone removed come back; a visual novel is tagged; a book read for
// its tags stays in the browser. The same for a Drive library's book that isn't on this device (the dev
// server needs VITE_GDRIVE_CLIENT_ID=e2e VITE_GDRIVE_CLIENT_SECRET=e2e).

/* global Buffer, console, indexedDB, innerWidth, localStorage, process, document -- Node, and the page inside page.evaluate */
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { chromium, devices } from 'playwright';
import { fakeApi } from '../src/lib/data/test-utils/fake-api.ts';

const base = process.env.BASE_URL ?? 'http://localhost:5183';
const out = process.env.OUT ?? join(tmpdir(), 'chimi-library-tools-e2e');

mkdirSync(out, { recursive: true });

const same = (what, got, wanted) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted))
    throw new Error(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(wanted)}`);
};

const books = ['旅の魔女 1', '旅の魔女 2', '旅の魔女　１【電子版】', '旅の魔女１', '知らない本'];

const seed = (page) =>
  page.evaluate(
    (titles) =>
      new Promise((resolve, reject) => {
        const cover =
          'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC';

        localStorage.setItem('storageChosen', '1');
        localStorage.setItem('libraryTab', 'store');
        localStorage.setItem(
          'aiConnections',
          JSON.stringify([
            { id: 'c1', name: 'OpenRouter', provider: 'openrouter', kind: 'text', modified: 1 },
            { id: 'c2', name: 'My Claude', provider: 'anthropic', kind: 'text', modified: 1 }
          ])
        );
        localStorage.setItem(
          'aiConnectionKeys',
          JSON.stringify({
            c1: { key: 'sk-e2e', provider: 'openrouter', base: 'https://openrouter.ai/api/v1' },
            c2: { key: 'sk-claude', provider: 'anthropic', base: 'https://api.anthropic.com/v1' }
          })
        );

        const open = indexedDB.open('books');

        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('data', 'readwrite');

          titles.forEach((title, index) =>
            tx.objectStore('data').put({
              id: index + 1,
              title,
              // The fourth is the manga
              elementHtml:
                index === 3
                  ? '<!--ttu-manga-->[]'
                  : `<div><p>${title}の本文。<ruby>森<rt>もり</rt></ruby>へ。</p></div>`,
              characters: 100,
              styleSheet: '',
              blobs: {},
              // The second has none
              coverImage: index === 1 ? '' : cover,
              hasThumb: true,
              sections: [],
              lastBookModified: index + 1,
              lastBookOpen: 0
            })
          );
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      }),
    books
  );

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*'
};
const answer = (route, json, status = 200) =>
  route.request().method() === 'OPTIONS'
    ? route.fulfill({ status: 204, headers: cors })
    : route.fulfill({ status, json, headers: cors });

/** AniList and the decision model; `asked` collects what they are sent. */
async function mockApis(context, asked) {
  await context.route('https://graphql.anilist.co/**', (route) => {
    const body = route.request().postDataJSON();
    const { search, formats } = body?.variables ?? {};

    if (search) asked.anilist.push(`${search} ${formats[0]}`);
    // For the unknown book AniList answers other ones, as it does.
    const names = search?.includes('魔女') ? [search] : ['別の本', '違う本'];

    return answer(route, {
      data: {
        Page: {
          media: names.map((native, index) => ({
            siteUrl: `https://anilist.co/manga/${index + 1}`,
            title: { native, romaji: '', english: '' },
            synonyms: [],
            description: 'A witch travels from country to country.',
            coverImage: { extraLarge: 'https://s4.anilist.co/file/series.jpg' },
            genres: ['Adventure'],
            averageScore: 80,
            startDate: { year: 2016 }
          }))
        }
      }
    });
  });
  await context.route('https://api.anthropic.com/**', (route) => {
    const request = route.request();

    if (request.method() === 'POST') {
      asked.chat.push({ headers: request.headers(), body: request.postDataJSON() });
    }
    return answer(route, {
      choices: [
        { message: { content: '```json\n{"tags": ["high fantasy", "ISEKAI", "Invented"]}\n```' } }
      ]
    });
  });
  await context.route('https://openrouter.ai/**', (route) => {
    const request = route.request();
    const body = request.postDataJSON();

    if (body?.questions) {
      asked.model.push({ url: request.url(), auth: request.headers().authorization, body });
      if (asked.refuse && body.state.includes(asked.refuse)) {
        return answer(route, { error: { message: 'maximum context length' } }, 400);
      }
    }
    return answer(route, {
      answers: Object.fromEntries(
        Object.entries(body?.questions ?? {}).map(([id, { instructions }]) => [
          id,
          instructions.includes('Mystery')
            ? { type: 'refusal' }
            : { type: 'noul', noul: instructions.includes('Fantasy') ? 0.97 : 0.3 }
        ])
      )
    });
  });
}

async function run(name, options) {
  const browser = await chromium.launch();
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const errors = [];
  const asked = { anilist: [], model: [], chat: [] };
  const step = (text) => console.log(`- ${name}: ${text}`);
  const shot = (what) => page.screenshot({ path: join(out, `${name}-${what}.png`) });

  context.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(error.message));

  await mockApis(context, asked);

  const sheet = page.locator('.library-sidebar-toggle');
  const filters = async () => {
    if (await sheet.isVisible()) await sheet.click();
  };
  const row = (label) => page.locator('.library-filter-row', { hasText: label });
  const titles = async () =>
    (
      await page
        .locator('.library-card .cover-card-main')
        .evaluateAll((all) => all.map((card) => card.getAttribute('title')))
    ).sort();
  const ready = () => page.locator('.library-card-title').first().waitFor();
  const reload = async () => {
    await page.reload();
    await ready();
  };
  const fits = async (what, locator) => {
    const box = await locator.boundingBox();
    const width = await page.evaluate(() => innerWidth);

    same(`${what} fits the screen`, box.x >= 0 && box.x + box.width <= width, true);
  };
  const tools = async () => {
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('heading', { name: 'Library tools' }).waitFor();
  };
  const dialog = page.locator('.shelf-dialog');
  const addShelf = async (shelf) => {
    await dialog.getByLabel('New shelf').fill(shelf);
    await dialog.getByRole('button', { name: 'Add', exact: true }).click();
    await dialog.getByRole('checkbox', { name: shelf, checked: true }).waitFor();
    same(
      'the shelf dialog holds its content',
      await dialog.evaluate((el) => {
        const [inner, panel] = [el, el.closest('section')].map((x) => x.getBoundingClientRect());

        return inner.right <= panel.right;
      }),
      true
    );
  };
  const done = async () => {
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await dialog.waitFor({ state: 'detached' });
  };

  try {
    await page.goto(`${base}/manage`);
    await page.waitForLoadState('networkidle');
    await seed(page);
    await reload();

    step('a shelf for a selection');
    for (const title of [books[0], books[4]])
      await page.locator(`.cover-card-main[title="${title}"]`).click({
        button: (await page.locator('.library-select-bar').count()) ? 'left' : 'right'
      });
    await page.locator('.library-select-bar').getByRole('button', { name: 'Shelves' }).click();
    await addShelf('お気に入り');
    await fits('the shelf dialog', dialog);
    await shot('shelf-dialog');
    await done();
    await reload();
    await filters();
    await row('お気に入り').click();
    same('the shelf', await titles(), [books[0], books[4]].sort());
    await shot('shelf');

    step('rename, delete, Undo');
    await page.getByRole('button', { name: 'Rename' }).click();
    await page.getByLabel('Shelf name').fill('冬に読む');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await page.getByRole('heading', { name: '冬に読む' }).waitFor();
    same('the renamed shelf', await titles(), [books[0], books[4]].sort());
    await page.getByRole('button', { name: 'Delete shelf' }).click();
    await page.getByRole('heading', { name: '冬に読む' }).waitFor({ state: 'detached' });
    same('the library without the shelf', (await titles()).length, books.length);
    await page.getByRole('button', { name: 'Undo' }).click();
    await filters();
    await row('冬に読む').click();
    same('the shelf back', await titles(), [books[0], books[4]].sort());
    await filters();
    await row('All books').click();

    step('a whole series on a shelf, and a book page that says so');
    await page.getByRole('radio', { name: 'Series' }).click();
    await page.locator('.series-card').first().click();
    await page.locator('.series-header').getByRole('button', { name: 'Shelves' }).click();
    await addShelf('シリーズ');
    await done();
    const series = await titles();
    same('a series of more than one', series.length > 1, true);
    await filters();
    await row('シリーズ').last().click();
    same('the series on its shelf', await titles(), series);
    await page.locator(`.cover-card-main[title="${books[0]}"]`).click();
    await page.locator('.details').waitFor();
    await page.locator('.details-facts', { hasText: 'シリーズ・冬に読む' }).waitFor();
    await page.locator('.details-bar button').first().click();
    await filters();
    await row('All books').click();

    step('duplicates');
    await tools();
    await shot('tools');
    await page.getByRole('button', { name: 'Show 2 titles' }).click();
    await ready();
    same('the duplicates', await titles(), [books[0], books[2]].sort());
    await shot('duplicates');
    await page.getByRole('button', { name: 'show all' }).click();

    step('details');
    await tools();
    await page.getByRole('button', { name: 'Find details for 5 titles' }).click();
    await page.getByText('Found 4, no match for 1.').waitFor({ timeout: 30_000 });
    same('AniList asks', asked.anilist.sort(), [
      '旅の魔女 MANGA',
      '旅の魔女 NOVEL',
      '知らない本 NOVEL'
    ]);

    step('tags on one shelf');
    const scope = page.getByLabel('Use on');
    const sent = () => asked.model.splice(0).map(({ body }) => body.state);

    await scope.selectOption({ label: '冬に読む' });
    await page.getByRole('button', { name: 'Tag 2 titles' }).click();
    await page.getByText('Tagged 2 titles.').waitFor();
    same('the key stays out of the URL', asked.model[0].url.includes('sk-e2e'), false);
    same('the key is sent', asked.model[0].auth, 'Bearer sk-e2e');
    same('a question a tag', Object.keys(asked.model[0].body.questions).length, 50);

    const shelf = sent().sort();

    same('one request a title on the shelf', shelf.length, 2);
    same(
      'each with its whole text, without furigana',
      [books[0], books[4]].every((title) =>
        shelf.some((state) => state.includes(`${title}の本文。森へ。`))
      ),
      true
    );
    same(
      'the description with it, where there is one',
      shelf.filter((state) => state.includes('A witch travels from country to country.')).length,
      1
    );

    step('tags on the rest: one too long, a manga without text');
    asked.refuse = `${books[1]}の本文`;
    await scope.selectOption({ label: 'All titles' });
    await page.getByRole('button', { name: 'Tag 3 titles' }).click();
    await page.getByText('Tagged 1 title.').waitFor();
    await page.getByText('Not tagged (2)').click();
    await page.getByText('maximum context length').waitFor();
    await page.getByText(/No text.*mokuro/).waitFor();
    await shot('tools-not-tagged');
    same('the manga without text is not sent', sent().length, 2);

    asked.refuse = '';
    await page.evaluate(
      (title) =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('ttu-annotations');

          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const tx = open.result.transaction('mokuro', 'readwrite');

            tx.objectStore('mokuro').put({
              title,
              pages: [{ name: '1.png', width: 1, height: 1, blocks: [{ lines: ['魔女', 'だ！'] }] }]
            });
            tx.oncomplete = () => resolve(open.result.close());
            tx.onerror = () => reject(tx.error);
          };
        }),
      books[3]
    );
    await page.getByRole('button', { name: 'Tag 2 titles' }).click();
    await page.getByText('Tagged 2 titles.').waitFor();
    same(
      'the manga with its bubbles',
      sent().filter((state) => state.includes('魔女だ！')).length,
      1
    );
    await shot('tools-done');

    step('tags from another connection, a chat model');
    await scope.selectOption({ label: '冬に読む' });
    await page.getByLabel('Connection').selectOption({ label: 'My Claude' });
    await page.getByLabel('Also tag the 2 already tagged').check();
    await page.getByRole('button', { name: 'Tag 2 titles' }).click();
    await page.getByText('Tagged 2 titles.').waitFor();
    same('the other service is not asked', sent().length, 0);
    same(
      'the chat model gets each whole text and the list',
      asked.chat.map(
        ({ body }) =>
          /の本文。森へ。/.test(body.messages[1].content) &&
          body.messages[1].content.includes('High Fantasy, ')
      ),
      [true, true]
    );
    same('with its own key', asked.chat[0].headers['x-api-key'], 'sk-claude');
    await shot('tools-connection');
    await page.locator('.tools-back').click();
    await reload();
    await page.locator('.library-filter-search-input').fill('fantasy');
    same('the tag found by search', await titles(), [...books].sort());
    await page.locator('.library-filter-search-input').fill('isekai');
    same(
      "the chat model's tags, in the list's spelling",
      await titles(),
      [books[0], books[4]].sort()
    );
    await page.locator('.library-filter-search-input').fill('invented');
    same('a tag that is not in the list', await titles(), []);
    await page.locator('.library-filter-search-input').fill('romance');
    same('a tag below the threshold', await titles(), []);
    await page.locator('.library-filter-search-input').fill('mystery');
    same('a refused tag', await titles(), []);
    await page.locator('.library-filter-search-input').fill('');
    same(
      'the one cover taken from AniList',
      await page.evaluate(() => document.querySelectorAll('img[src*="s4.anilist.co"]').length),
      1
    );

    step('the book page shows both, and clears the tags');
    await page.locator(`.cover-card-main[title="${books[1]}"]`).click();
    await page.getByText('A witch travels from country to country.').waitFor();
    await page.locator('.details-facts', { hasText: 'Fantasy' }).waitFor();
    await shot('book-page');
    await page.getByRole('button', { name: 'Clear tags' }).click();
    await page.locator('.details-facts', { hasText: 'Fantasy' }).waitFor({ state: 'detached' });
    await page.getByText('A witch travels from country to country.').waitFor();

    same('page errors', errors, []);
  } catch (error) {
    await shot('failed');
    throw new Error(`${name}: ${error.message}\n${errors.join('\n')}`, { cause: error });
  } finally {
    await browser.close();
  }
}

const zip = async (files) => {
  const writer = new ZipWriter(new Uint8ArrayWriter());

  for (const [name, text] of Object.entries(files)) await writer.add(name, new TextReader(text));

  return Buffer.from(await writer.close());
};
const epub = (body) =>
  zip({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml':
      '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
    'book.opf':
      '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">e2e</dc:identifier><dc:title>x</dc:title><dc:language>ja</dc:language></metadata><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>',
    'c.xhtml': `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${body}</body></html>`
  });
const storedBooks = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('books');

        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const count = open.result.transaction('data').objectStore('data').count();

          count.onsuccess = () => resolve(count.result);
        };
      })
  );

/** The tools on a server's library: an admin's, kept in its rows; nobody else is offered them. */
async function runServer(admin) {
  const name = admin ? 'admin' : 'reader';
  const server = 'https://server.example';
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const errors = [];
  const asked = { anilist: [], model: [], chat: [] };
  const api = fakeApi();

  context.setDefaultTimeout(15_000);
  page.on('pageerror', (error) => errors.push(error.message));
  // A novel, a manga with mokuro text and a visual novel
  ['旅の魔女 1', '旅の魔女 2', '魔女の家 1'].forEach((title, index) =>
    api.addBook({
      vn: index === 2,
      id: index + 1,
      calibreId: index + 11,
      title,
      authors: '',
      format: ['EPUB', 'CBZ', 'VN'][index],
      file: ['novel.epub', 'manga.cbz', 'game'][index],
      added: 1,
      size: 1
    })
  );
  // Someone removed the third's details: nobody wants them back.
  api.setRow('metadata', { book: 3, modified: 1, data: {} });
  await mockApis(context, asked);
  await context.route(`${server}/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());

    if (request.method() === 'OPTIONS') return answer(route, {});
    if (pathname === '/account/api/me')
      return answer(route, { user: { id: 'u1', username: 'reader', admin } });
    if (pathname.startsWith('/api/v1/')) {
      const response = await api.fetch(request.url(), {
        method: request.method(),
        body: request.postData() ?? undefined
      });

      return answer(route, await response.json(), response.status);
    }
    if (pathname === '/calibre/library/novel.epub')
      return route.fulfill({
        body: await epub('<p>長い<ruby>旅<rt>たび</rt></ruby>の本文。</p>'),
        headers: cors
      });
    if (pathname === '/calibre/mokuro/12.json')
      return answer(route, {
        pages: [{ name: '1.png', width: 1, height: 1, blocks: [{ lines: ['魔女', 'だ！'] }] }]
      });
    if (pathname.endsWith('/status'))
      return answer(route, { job: null, dictionary: true, results: 0, workers: 1 });
    return answer(route, {}, 404);
  });
  await context.addInitScript((url) => {
    localStorage.setItem('storageChosen', '1');
    localStorage.setItem('libraryTab', 'store');
    localStorage.setItem('serverBase', url);
    localStorage.setItem('serverToken', 'token');
    localStorage.setItem('lastStorageSource', 'calibre');
    localStorage.setItem('readerDataOwner', 'u1');
    localStorage.setItem(
      'aiConnections',
      '[{"id":"c1","name":"OpenRouter","provider":"openrouter","kind":"text","modified":1}]'
    );
    localStorage.setItem(
      'aiConnectionKeys',
      '{"c1":{"key":"sk-e2e","provider":"openrouter","base":"https://openrouter.ai/api/v1"}}'
    );
  }, server);

  try {
    console.log(`- ${name}: a server's library`);
    await page.goto(`${base}/manage`);
    await page.locator('.library-card-title').first().waitFor();
    await page.getByRole('button', { name: 'Select', exact: true }).waitFor();

    const tools = page.getByRole('button', { name: 'Tools', exact: true });

    if (!admin) {
      same('a reader is not offered the tools', await tools.count(), 0);
      return;
    }

    await tools.click();
    await page.getByRole('button', { name: 'Find details for 2 titles' }).click();
    await page.getByText('Found 2, no match for 0.').waitFor({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Tag 2 titles' }).click();
    await page.getByText('Tagged 2 titles.').waitFor();
    await page.screenshot({ path: join(out, `${name}-tools.png`), fullPage: true });
    same(
      'the novel and the manga are sent whole',
      ['長い旅の本文。', '魔女だ！'].map(
        (text) => asked.model.filter(({ body }) => body.state.includes(text)).length
      ),
      [1, 1]
    );
    same('the books read are not kept', await storedBooks(page), 0);
    const fantasy = ['High Fantasy', 'Urban Fantasy', 'Dark Fantasy'];

    same(
      'the rows hold details and tags, the removed one neither',
      api
        .rowsOf('metadata')
        .sort((a, b) => a.book - b.book)
        .map(({ data }) => [data.description, data.tags]),
      [
        ['A witch travels from country to country.', fantasy],
        ['A witch travels from country to country.', fantasy],
        [undefined, undefined]
      ]
    );
    await page.locator('.tools-back').click();
    await page.locator('.library-filter-search-input').fill('fantasy');
    await page.locator('.library-card', { hasText: '魔女の家' }).waitFor({ state: 'detached' });
    same('the tag found by search', await page.locator('.library-card').count(), 2);
    same('page errors', errors, []);
  } catch (error) {
    await page.screenshot({ path: join(out, `${name}-failed.png`) });
    throw new Error(`${name}: ${error.message}\n${errors.join('\n')}`, { cause: error });
  } finally {
    await browser.close();
  }
}

/** A Drive library's book, never opened here. */
async function runDrive() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  const asked = { anilist: [], model: [], chat: [] };
  const title = 'ドライブの本';
  const book = await zip({
    'staticdata.json': JSON.stringify({ title, elementHtml: '<div><p>雲の上の本文。</p></div>' })
  });

  context.setDefaultTimeout(15_000);
  await mockApis(context, asked);
  await context.route(/^https:\/\/(www|oauth2)\.googleapis\.com\//, (route) => {
    const url = new URL(route.request().url());
    const query = url.searchParams.get('q') ?? '';

    if (url.hostname.startsWith('oauth2'))
      return answer(route, { access_token: 'e2e', expires_in: 3600, scope: 'drive.file' });
    if (url.pathname.endsWith('/files/b')) return route.fulfill({ body: book, headers: cors });
    if (query.includes('name = "ttu-reader-data"'))
      return answer(route, { files: [{ id: 'root', name: 'ttu-reader-data' }] });
    if (query.includes("'root' in parents"))
      return answer(route, {
        files: /mimeType ?= ?'application\/vnd.google-apps.folder'/.test(query)
          ? [{ id: 't', name: title }]
          : []
      });
    return answer(route, {
      files: query.includes("'t' in parents")
        ? [{ id: 'b', name: 'bookdata_1_6_7_1700000000000_0.zip', parents: ['t'] }]
        : []
    });
  });
  await context.addInitScript(() => {
    localStorage.setItem('storageChosen', '1');
    localStorage.setItem('libraryTab', 'store');
    localStorage.setItem('oauthRefreshToken:ttu-gdrive-default', 'e2e');
    localStorage.setItem('lastStorageSource', 'gdrive');
    localStorage.setItem(
      'aiConnections',
      '[{"id":"c1","name":"OpenRouter","provider":"openrouter","kind":"text","modified":1}]'
    );
    localStorage.setItem(
      'aiConnectionKeys',
      '{"c1":{"key":"sk-e2e","provider":"openrouter","base":"https://openrouter.ai/api/v1"}}'
    );
  });

  try {
    console.log("- drive: a book that isn't on this device");
    await page.goto(`${base}/manage`);
    await page.locator('.library-card-title').first().waitFor();
    await page.getByRole('button', { name: 'Tools', exact: true }).click();
    await page.getByRole('button', { name: 'Tag 1 title' }).click();
    await page.getByText('Tagged 1 title.').waitFor();
    same('sent whole', asked.model[0].body.state.includes('雲の上の本文。'), true);
    same('the book read is not kept', await storedBooks(page), 0);
  } catch (error) {
    await page.screenshot({ path: join(out, 'drive-failed.png') });
    throw new Error(`drive: ${error.message}`, { cause: error });
  } finally {
    await browser.close();
  }
}

await Promise.all([
  run('desktop', { viewport: { width: 1280, height: 900 } }),
  run('phone', { ...devices['Pixel 7'] }),
  runServer(true),
  runServer(false),
  runDrive()
]);
console.log(`Passed; screenshots in ${out}`);
