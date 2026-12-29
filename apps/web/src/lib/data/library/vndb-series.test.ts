/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { describe, expect, it } from 'vitest';
import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { laterInSeries } from '$lib/data/ai/lorebook';
import { orderSeries } from '$lib/data/library/library-sort';
import { applySeriesOverride, inferSeries } from '$lib/data/library/series-overrides';
import { withVndbSeries } from './vndb-series';

/*
 * How series from VNDB's sequels can go wrong: games whose titles share nothing aren't put together,
 * or are read in title order; a gap (a sequel the library lacks) splits a series; two copies of one
 * game pass for a series; a series a reader made, or a game they took out of one, is overruled, or a
 * new game doesn't join the reader's; Calibre's series is replaced, or one guessed from title numbers
 * (without the unnumbered first game) isn't; the name is a cut word or a volume's; books change.
 */

const game = (title: string, id: string, released: string, related: string[] = []) =>
  ({
    title,
    vn: true,
    vndbUrl: `https://vndb.org/${id}`,
    released,
    related,
    progress: 0,
    lastBookModified: 0
  }) as unknown as BookCardProps;

/** As the handlers do: guessed from titles, then readers' own, then VNDB's */
function series(cards: BookCardProps[], own: Record<string, string> = {}) {
  const overrides = Object.fromEntries(
    Object.entries(own).map(([title, name]) => [title, { series: name, modified: 1 }])
  );
  const result = withVndbSeries(
    inferSeries(cards).map((card) => applySeriesOverride(card, overrides)),
    overrides
  );

  return Object.fromEntries(result.map((card) => [card.title, card.series]));
}

const shell = [
  game('天ノ少女', 'v4', '2020-12-25', ['v3']),
  game('虚ノ少女', 'v3', '2013-02-08', ['v2', 'v4']),
  game('カルタグラ ～ツキ狂イノ病～', 'v1', '2005-04-28', ['v2']),
  game('殻ノ少女', 'v2', '2008-06-27', ['v1', 'v3'])
];

describe('withVndbSeries', () => {
  it('puts sequels together in release order, named after the first', () => {
    const cards = withVndbSeries(shell, {});

    expect(new Set(cards.map((card) => card.series))).toEqual(new Set(['カルタグラ']));
    expect(orderSeries(cards).map((card) => card.title)).toEqual([
      'カルタグラ ～ツキ狂イノ病～',
      '殻ノ少女',
      '虚ノ少女',
      '天ノ少女'
    ]);
    expect(laterInSeries(cards, '虚ノ少女', []).map((card) => card.title)).toEqual(['天ノ少女']);
  });

  it('joins games linked through one the library lacks', () => {
    expect(series([shell[1], shell[2]])).toEqual({
      虚ノ少女: 'カルタグラ',
      'カルタグラ ～ツキ狂イノ病～': 'カルタグラ'
    });
  });

  it('is no series with copies of one game, or without a link', () => {
    expect(
      series([
        game('殻ノ少女', 'v2', '2008-06-27', ['v1']),
        game('殻ノ少女 DL版', 'v2', '2008-06-27', ['v1']),
        game('別のゲーム', 'v9', '2008-06-27'),
        { title: '普通の本' } as BookCardProps
      ])
    ).toEqual({
      殻ノ少女: undefined,
      '殻ノ少女 DL版': undefined,
      別のゲーム: undefined,
      普通の本: undefined
    });
  });

  it('keeps what readers and Calibre set, and lets the others join it', () => {
    expect(series(shell, { 殻ノ少女: '少女シリーズ', 天ノ少女: '' })).toEqual({
      天ノ少女: undefined,
      虚ノ少女: '少女シリーズ',
      'カルタグラ ～ツキ狂イノ病～': '少女シリーズ',
      殻ノ少女: '少女シリーズ'
    });
    expect(series([{ ...shell[0], series: 'Calibre' }, shell[1]])).toEqual({
      天ノ少女: 'Calibre',
      虚ノ少女: 'Calibre'
    });
    // The rest are one game: nothing to group
    expect(series(shell.slice(0, 2), { 天ノ少女: '' })).toEqual({
      天ノ少女: undefined,
      虚ノ少女: undefined
    });
  });

  it('takes over a series guessed from numbers, with the unnumbered first game', () => {
    expect(
      series([
        game('逆転裁判3', 'v3', '2004-01-23', ['v2']),
        game('逆転裁判', 'v1', '2001-10-12', ['v2']),
        game('逆転裁判2', 'v2', '2002-10-18', ['v1', 'v3'])
      ])
    ).toEqual({ 逆転裁判: '逆転裁判', 逆転裁判2: '逆転裁判', 逆転裁判3: '逆転裁判' });
  });

  it.each([
    [['ネコぱら Vol.1 ソレイユ開店しました！', 'ネコぱら vol.2 姉妹ネコのシュクレ'], 'ネコぱら'],
    [['グリザイア Vol. 5', 'グリザイア Vol. 5.5'], 'グリザイア'],
    [['Rance -光をもとめて-', 'ランスII －反逆の少女たち－'], 'Rance'],
    [['Starless', 'Starlight Memories'], 'Starless'],
    [['White Album', 'White Album 2'], 'White Album']
  ])('names %j %s', ([first, second], name) => {
    expect(
      Object.values(series([game(first, 'v1', '2001', ['v2']), game(second, 'v2', '2002', ['v1'])]))
    ).toEqual([name, name]);
  });
});
