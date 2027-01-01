/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { duplicateGroups } from './library-tools';

// Written before the code. Someone deletes books from this list, so the ways it could fail are: two
// volumes of a series shown as copies; a novel and its manga shown as copies; the same book missed
// over its width, spaces, edition label or volume style; a game's copies under other names missed;
// books without a copy listed.
const card = (title: string, more: Partial<BookCardProps> = {}) =>
  ({ title, ...more }) as BookCardProps;
const groups = (...cards: BookCardProps[]) =>
  duplicateGroups(cards).map((group) => group.map(({ title }) => title));

describe('duplicateGroups', () => {
  it('finds one book under differently written titles', () => {
    const copies = ['魔女の旅々 1', '魔女の旅々　１【電子版】', '[白石定規] 魔女の旅々 第1巻'];

    expect(groups(...copies.map((title) => card(title)), card('こころ'))).toEqual([copies]);
  });

  it('keeps volumes, and a novel and its manga, apart', () => {
    expect(
      groups(
        card('魔女の旅々 1'),
        card('魔女の旅々 2'),
        card('魔女の旅々'),
        card('魔女の旅々１', { manga: true }),
        card('神様 上'),
        card('神様 下')
      )
    ).toEqual([]);
  });

  it("finds a game's copies by their VNDB page", () => {
    const vndbUrl = 'https://vndb.org/v2';

    expect(
      groups(card('殻ノ少女', { vn: true, vndbUrl }), card('v2', { vn: true, vndbUrl }))
    ).toEqual([['殻ノ少女', 'v2']]);
  });
});
