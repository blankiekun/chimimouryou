/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Ways it fails: a version read as a VNDB id, a title lost with its [brand] or (format), a match on
// a name that only looks alike (which would put another game's cover on it for everyone), a guess
// (a version or "1" left out) that takes a sequel; one game's copies as as many cards, or a copy
// someone started, or another game, hidden.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { gameGuesses, gameQueries, pickMatch, vndbId } from '$lib/data/library/game-match';
import type { MetadataCandidate } from '$lib/data/library/book-metadata';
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
