/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Ways it fails: a version read as a VNDB id, a title lost with its [brand] or (format), a match on
// a name that only looks alike (which would put another game's cover on it for everyone), a guess
// (a version or "1" left out) that takes a sequel; one game's copies as as many cards, or a copy
// someone started, or another game, hidden. Filling in what older details lack: a reader's pick
// (its cover, its title) changed, removed details brought back, AniList's or complete ones asked
// about, or the same game asked about at every library load.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  gameGuesses,
  gameQueries,
  matchServerGames,
  pickMatch,
  vndbId
} from '$lib/data/library/game-match';
import { fakeApi } from '$lib/data/test-utils/fake-api';
import { loadBookMetadata, type MetadataCandidate } from '$lib/data/library/book-metadata';
import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { gameCopies, mergeCopies } from '$lib/data/library/game-copies';

const entry = (title: string, ...names: string[]) => ({ title, names }) as MetadataCandidate;

describe('vndbId', () => {
  it.each([
    ['[Ryuugames] RY-r3950', 'r3950'],
    ['[Ryuugames]RY-v23199', 'v23199'],
    ['[Ryuugames] RY-r86440.part1', 'r86440'],
    ['r56068', 'r56068'],
    ['[Ryuugames] RY-2396980_V1.1.128).part1', undefined],
    ['gss2.02', undefined],
    ['Blade(v1.1.128)', undefined]
  ])('%s: %s', (name, id) => expect(vndbId(name)).toBe(id));
});

describe('gameQueries', () => {
  it.each([
    ['[090724] 紅殻町博物誌 (mdf+mds)', '紅殻町博物誌'],
    [
      '(18禁ゲーム)[130329][raiL-soft]星継駅蒐集箱 -アステライトシュウシュウバコ- (iso+png+rr)',
      '星継駅蒐集箱'
    ],
    ['CROSS†CHANNEL～FINAL COMPLETE～', 'CROSS†CHANNEL'],
    ['Gore Screaming Show - fhc BRASIL - DarkEagle Forum', 'Gore Screaming Show'],
    ['[07th Expansion] ひぐらしのなく頃に　本編＋解＋礼　前編', 'ひぐらしのなく頃に'],
    ['[Ryuugames] RY-r68322  Disc-05『マブラヴ』 (iso+mds)', 'マブラヴ']
  ])('%s asks for %s', (name, query) => expect(gameQueries(name)).toContain(query));
});

describe('gameGuesses', () => {
  it.each([
    ['gss2.02', ['gss']],
    ['Blade v1.1.128', ['Blade']],
    ['ランス1', ['ランス']],
    // Their own games on VNDB: never the first one
    ['Rance 4.2', []],
    ['ランス10', []],
    ['WHITE ALBUM2', []]
  ])('%s: %j', (name, guesses) => expect(gameGuesses(name)).toEqual(guesses));
});

describe('mergeCopies', () => {
  const card = (id: number, url: string, more = {}) =>
    ({ id, title: `folder ${id}`, vn: true, vndbUrl: url, ...more }) as BookCardProps;
  const muramasa = 'https://vndb.org/v2016';
  const ids = (cards: BookCardProps[]) => cards.map(({ id }) => id);

  it('shows one card for the folders of one game, in its place', () => {
    const cards = [card(1, 'https://vndb.org/v66'), card(2, muramasa), card(3, muramasa)];

    expect(ids(mergeCopies([...cards, card(4, muramasa), card(5, '')]))).toEqual([1, 2, 5]);
    expect(ids(gameCopies(cards[1], cards))).toEqual([2, 3]);
    expect(gameCopies(cards[0], cards)).toEqual([]);
  });

  it('keeps every copy someone started, and those only', () => {
    const cards = [
      card(1, muramasa),
      card(2, muramasa, { progress: 0.2 }),
      card(3, muramasa, { lastBookOpen: 5 })
    ];

    expect(ids(mergeCopies(cards))).toEqual([2, 3]);
  });

  it('leaves books and games without details alone', () => {
    const cards = [card(1, '', { vn: false }), card(2, ''), card(3, '')];

    expect(mergeCopies(cards)).toEqual(cards);
  });
});

describe('pickMatch', () => {
  it('takes the same name, whatever its width, case and punctuation', () => {
    const found = entry('WHITE ALBUM2');

    expect(pickMatch('White Album 2', [entry('White Album'), found])).toBe(found);
  });

  it('takes a longer name only when it is the one result of a long query', () => {
    const django = entry('続・殺戮のジャンゴ', 'Zoku Satsuriku no Django -Jigoku no Shoukinkubi-');

    expect(pickMatch('Zoku Satsuriku no Django', [django])).toBe(django);
    expect(pickMatch('Upd', [entry('Firmware Update')])).toBeUndefined();
    expect(pickMatch('CROSS†CHANNEL~FINAL COMPLETE', [entry('CROSS†CHANNEL')])).toBeUndefined();
  });

  it('takes the only name that goes on with a subtitle, among other results', () => {
    const jewelry = entry('ジュエリー・ハーツ・アカデミア -We will wing wonder world-');
    const other = entry('さくらの雲＊スカアレットの恋');

    expect(pickMatch('ジュエリー・ハーツ・アカデミア', [jewelry, other])).toBe(jewelry);
    expect(
      pickMatch('ジュエリー・ハーツ・アカデミア', [
        jewelry,
        entry('ジュエリー・ハーツ・アカデミア ～Fan Disc～')
      ])
    ).toBeUndefined();
    // Goes on without one: another game
    expect(pickMatch('ジュエリー・ハーツ', [jewelry, other])).toBeUndefined();
  });
});

describe('matchServerGames', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('fills in the developers and titles of details saved without them, once', async () => {
    const api = fakeApi();
    const asked: string[] = [];
    const picked = { source: 'vndb', url: 'https://vndb.org/v1', title: 'Mine', cover: '' };
    const setRow = (book: number, data: object) =>
      api.setRow('metadata', { book, modified: 1, data });

    ['Old', 'Removed', 'Complete', 'Elsewhere', 'Gone'].forEach((title, index) =>
      api.addBook({ id: index + 1, calibreId: -index - 1, title, format: 'GAME', vn: true })
    );
    setRow(1, picked);
    setRow(2, {});
    setRow(3, {
      ...picked,
      url: 'https://vndb.org/v3',
      developers: [],
      related: [],
      explicit: false
    });
    setRow(4, { ...picked, source: 'anilist', url: 'https://anilist.co/manga/4' });
    setRow(5, { ...picked, url: 'https://vndb.org/v5' });

    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!String(url).startsWith('https://api.vndb.org/')) return api.fetch(url, init);

      const [, , id] = JSON.parse(String(init!.body)).filters;

      asked.push(id);
      return Response.json({
        results:
          id === 'v1'
            ? [
                {
                  id,
                  title: 'Romaji',
                  alttitle: '題',
                  image: { url: 'https://t.vndb.org/cv/1.jpg' },
                  developers: [{ name: 'Key', original: null }]
                }
              ]
            : []
      });
    });
    // The library lists the saved details first.
    await loadBookMetadata(true);
    vi.useFakeTimers({ toFake: ['setTimeout'] });

    const run = async () => {
      let running = true;
      const matched = matchServerGames().finally(() => (running = false));

      while (running) await vi.advanceTimersByTimeAsync(2000);
      return matched;
    };

    expect(await run()).toBe(true);
    expect(asked.sort()).toEqual(['v1', 'v5']);

    const rows = api.rowsOf('metadata');

    expect(rows[0].data).toMatchObject({
      ...picked,
      titleRomaji: 'Romaji',
      developers: [{ name: 'Key' }]
    });
    expect(rows.slice(1).every((row) => row.modified === 1)).toBe(true);

    expect(await run()).toBe(false);
    expect(asked).toEqual(['v1', 'v5']);
  });
});
