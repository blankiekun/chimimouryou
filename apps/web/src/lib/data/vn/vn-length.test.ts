/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { lengthMatch } from './vn-length';

// How a wrong length could get on a game: a sequel, a fan disc or a namesake taken for it. And how
// a right one is missed: the installed edition's name on the title.
const deck = (title: string, characters = 1000, titleEnglish = '') => ({
  source: 'jiten' as const,
  url: 'https://jiten.moe/decks/media/1/detail',
  title,
  titleRomaji: '',
  titleEnglish,
  description: '',
  cover: '',
  genres: [],
  released: '',
  score: null,
  characters
});

describe('lengthMatch', () => {
  it('takes the same title, whatever its width, spacing and punctuation', () => {
    expect(lengthMatch('ＡＢＣ　～星の歌～', [deck('他の話'), deck('ABC 星の歌')])?.title).toBe(
      'ABC 星の歌'
    );
    expect(lengthMatch('Star Song', [deck('星の歌', 1000, 'Star Song')])?.title).toBe('星の歌');
  });

  it('takes the plain title for an edition of it', () => {
    for (const edition of ['星の歌 COMPLETE', '星の歌 フルボイス版', '星の歌 -HD Remaster-'])
      expect(lengthMatch(edition, [deck('星の歌')])?.title).toBe('星の歌');
  });

  it('takes no sequel, fan disc, namesake or deck without a count', () => {
    expect(lengthMatch('星の歌2', [deck('星の歌')])).toBeUndefined();
    expect(lengthMatch('星の歌', [deck('星の歌2'), deck('星の歌 ファンディスク')])).toBeUndefined();
    expect(lengthMatch('星の歌', [deck('星の歌'), deck('星の歌', 2000)])).toBeUndefined();
    expect(lengthMatch('星の歌', [{ ...deck('星の歌'), characters: undefined }])).toBeUndefined();
  });
});
