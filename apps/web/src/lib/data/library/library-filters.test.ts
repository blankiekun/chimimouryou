/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Ways search fails: the title a card shows (VNDB's) isn't found, only its folder name; a romaji or
// English title, or a game's developer, finds nothing; a name typed without its punctuation, accents
// or width finds nothing; ト finds ド; a book found in the list whose series isn't offered; a search of
// spaces hides everything.
import 'fake-indexeddb/auto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { applyMetadata, parseBookMetadata } from '$lib/data/library/book-metadata';
import { matchingSeries } from '$lib/data/library/library-home';
import { loadUiLanguage, translate, type MessageKey } from '$lib/i18n';
import {
  allBooksFilter,
  filterBookCards,
  libraryFilterLabel,
  seriesFilterKey
} from './library-filters';

beforeAll(() => loadUiLanguage('ja'));

describe('libraryFilterLabel', () => {
  const ja = (key: MessageKey) => translate('ja', key);

  it('translates filters by their stored key and keeps series names', () => {
    expect(libraryFilterLabel('level-3', ja)).toBe('レベル5〜6');
    expect(libraryFilterLabel('unread', ja)).toBe('未読');
    expect(libraryFilterLabel('gone', (key) => translate('en', key))).toBe('All books');
    expect(libraryFilterLabel(seriesFilterKey('薬屋のひとりごと'), ja)).toBe('薬屋のひとりごと');
  });
});

describe('library search', () => {
  const details = parseBookMetadata({
    subahibi_dl: {
      source: 'vndb',
      url: 'https://vndb.org/v3144',
      title: '素晴らしき日々 ～不連続存在～',
      titleRomaji: 'Subarashiki Hibi ~Furenzoku Sonzai~',
      titleEnglish: 'Wonderful Everyday',
      developers: [{ name: 'KeroQ', original: 'ケロQ' }],
      modified: 1
    },
    'Vol 1': {
      source: 'anilist',
      url: 'https://anilist.co/manga/1',
      title: 'ドラゴン',
      titleRomaji: 'Dragón/night',
      modified: 1
    }
  });
  const cards = [
    { title: 'subahibi_dl', vn: true, authors: '' },
    { title: 'Vol 1', authors: '著者', series: 'S', seriesIndex: 1 },
    { title: 'Vol 2', authors: '著者', series: 'S', seriesIndex: 2 },
    { title: 'トラ' }
  ].map((card) => applyMetadata(card as BookCardProps, details));
  const found = (term: string) =>
    filterBookCards(cards, allBooksFilter.key, term).map(({ title }) => title);

  it.each([
    ['subahibi', ['subahibi_dl']],
    ['素晴らしき日々', ['subahibi_dl']],
    ['不連続存在', ['subahibi_dl']],
    ['furenzoku sonzai', ['subahibi_dl']],
    ['wonderful everyday', ['subahibi_dl']],
    ['ｋｅｒｏｑ', ['subahibi_dl']],
    ['ケロq', ['subahibi_dl']],
    ['ﾄﾞﾗｺﾞﾝ', ['Vol 1']],
    ['dragon night', ['Vol 1']],
    ['トラ', ['トラ']],
    ['著者', ['Vol 1', 'Vol 2']],
    ['clannad', []],
    ['  ', ['subahibi_dl', 'Vol 1', 'Vol 2', 'トラ']]
  ])('%s finds %j', (term, titles) => expect(found(term)).toEqual(titles));

  it('offers the whole series of a book found by another title', () => {
    expect(matchingSeries(cards, 'dragon').map(({ books }) => books.length)).toEqual([2]);
    expect(matchingSeries(cards, ' ')).toEqual([]);
  });

  it("names a game's developer as its author, and never replaces a book's", () => {
    expect(cards.map(({ authors }) => authors)).toEqual(['KeroQ', '著者', '著者', undefined]);
  });
});
