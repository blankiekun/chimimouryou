/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Ways it fails: a version read as a VNDB id, a title lost with its [brand] or (format), a match on
// a name that only looks alike (which would put another game's cover on it for everyone).
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { gameQueries, pickMatch, vndbId } from '$lib/data/library/game-match';
import type { MetadataCandidate } from '$lib/data/library/book-metadata';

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

describe('pickMatch', () => {
  it('takes the same name, whatever its width, case and punctuation', () => {
    const found = entry('WHITE ALBUM2');

    expect(pickMatch('White Album 2', [entry('White Album'), found])).toBe(found);
  });

  it('takes a longer name only when it is the one result of a long query', () => {
    const django = entry('続・殺戮のジャンゴ', 'Zoku Satsuriku no Django -Jigoku no Shoukinkubi-');

    expect(pickMatch('Zoku Satsuriku no Django', [django])).toBe(django);
    expect(pickMatch('Zoku Satsuriku no Django', [django, entry('Other')])).toBeUndefined();
    expect(pickMatch('Upd', [entry('Firmware Update')])).toBeUndefined();
    expect(pickMatch('CROSS†CHANNEL~FINAL COMPLETE', [entry('CROSS†CHANNEL')])).toBeUndefined();
  });
});
