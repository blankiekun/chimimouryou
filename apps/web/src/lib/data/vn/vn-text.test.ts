/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { database } from '$lib/data/store';
import * as kanjiSeen from '$lib/data/words/kanji-seen';
import { MergeMode } from '$lib/data/merge-mode';
import { StorageKey } from '$lib/data/storage/storage-types';
import { getDefaultStatistic } from '$lib/components/book-reader/book-reading-tracker/book-reading-tracker';
import { ReplicationSaveBehavior } from '$lib/functions/replication/replication-options';
import { loadVnReading, VnReading, VnReadingSaver, vnTextSource } from '$lib/data/vn/vn-text';
import { vnboxLines } from '$lib/data/vn/vn';

const replicate = vi.hoisted(() => vi.fn());

vi.mock('$lib/functions/replication/replicator', () => ({ replicateData: replicate }));

const options = { statistics: true, startDayHours: 0 };
const sjis = (text: string) => new Uint8Array(new TextEncoder().encode(text));

describe('vnTextSource', () => {
  it('turns a CONscripter page (bytes, boxes, read flags) into text and overlay lines', () => {
    const onText = vi.fn();
    const source = vnTextSource({ encoding: 'utf8', files: [] }, onText);
    const bytes = sjis('猫だ');

    expect(source.player).toBe('player.html');
    source.onText(bytes, 1, new Int32Array(), 1);
    expect(onText).toHaveBeenCalledWith('猫だ', true, true);
    expect(source.textLines(bytes, [0, 10, 20, 24, 3, 34, 20, 24])).toEqual([
      { text: '猫だ', x: 10, y: 20, size: 24, pitch: 24 }
    ]);
  });

  it('hands on a VNBox hook line as read, or skipped while Ctrl is held', () => {
    const onText = vi.fn();
    const source = vnTextSource({ encoding: 'sjis', files: [], engine: 'vnbox' }, onText);

    expect(source.player).toBe('vnbox.html');
    source.onText('「こんにちは」');
    expect(onText).toHaveBeenLastCalledWith('「こんにちは」', false, false);
    source.onText('「こんにちは」', true);
    expect(onText).toHaveBeenLastCalledWith('「こんにちは」', true, false);
    expect(source.textLines('あ', 640, 480)).toEqual(vnboxLines('あ', { width: 640, height: 480 }));
  });
});

describe('vnboxLines', () => {
  it('splits long lines into rows of 30 characters at the bottom of the screen', () => {
    const rows = vnboxLines(`${'あ'.repeat(35)}\nい`);

    expect(rows.map((row) => row.text)).toEqual(['あ'.repeat(30), 'あ'.repeat(5), 'い']);
    expect(rows[1].y).toBeGreaterThan(rows[0].y);
    expect(rows[0].x).toBe(40);
  });
});

describe('VnReading', () => {
  const start = new Date(2026, 9, 26, 12).getTime();
  const lines = () => new VnReading({ title: 'g', pages: [], characters: 0 }, new Map(), true);
  const today = (game: VnReading) => game.statistics.get('2026-10-26');
  const reading = () => new VnReading({ title: 'g', pages: [], characters: 0 }, new Map());

  it('counts what each page adds, with the time since the last text, none before the first', () => {
    const game = reading();

    expect(game.add('猫が', false, false, options, start + 5000)).toBe(true);
    game.add('猫が好き', false, false, options, start + 9000);

    const changes = game.takeChanges()!;

    expect(changes.read.characters).toBe(4);
    expect(changes.text).toBe('猫が好き');
    expect(changes.days).toHaveLength(1);
    expect(changes.days[0]).toMatchObject({ charactersRead: 4, readingTime: 4 });
    expect(game.takeChanges()).toBeUndefined();
  });

  it('counts skipped, reread and read-before text as nothing', () => {
    const game = reading();

    game.add('猫', false, false, options, start + 1000);
    game.add('犬', true, false, options, start + 2000);
    game.add('猫', false, false, options, start + 3000);
    game.add('鳥', false, true, options, start + 4000);

    expect(game.read.characters).toBe(1);
  });

  it('counts the repeated lines of a line source in full', () => {
    const game = new VnReading({ title: 'g', pages: [], characters: 0 }, new Map(), true);

    game.add('はい。', false, false, options, start + 1000);
    game.add('うん', false, false, options, start + 2000);
    game.add('はい。', false, false, options, start + 3000);

    expect(game.read.characters).toBe(2 + 2 + 2);
  });

  it('counts a long line of a line source seen before as nothing (reread, skip mode)', () => {
    const game = new VnReading({ title: 'g', pages: [], characters: 0 }, new Map(), true);
    const long = '吾輩は猫である名前はまだ無い';

    game.add(long, false, false, options, start + 1000);
    game.add('うん', false, false, options, start + 2000);
    game.add(long, false, false, options, start + 3000);

    expect(game.read.characters).toBe(long.length + 2);
  });

  it('caps a break and keeps statistics out when they are off', () => {
    const game = reading();

    game.add('猫', false, false, { ...options, statistics: false }, start + 3600_000);

    expect(game.takeChanges()!.days).toEqual([]);

    game.add('犬', false, false, options, start + 2 * 3600_000);
    expect(game.takeChanges()!.days[0].readingTime).toBe(120);
  });

  it('adds no time for a line whose characters did not count (reread, skipped)', () => {
    const game = reading();

    game.add('猫', false, false, options, start);
    game.add('犬', false, false, options, start + 5000);
    game.add('猫', false, false, options, start + 10_000);
    game.add('犬', false, false, options, start + 20_000);
    game.add('鳥', true, false, options, start + 30_000);
    game.add('魚', false, false, options, start + 40_000);

    expect(today(game)).toMatchObject({ charactersRead: 3, readingTime: 10 });
  });

  it('keeps the time of a line sent again', () => {
    const game = lines();

    game.add('吾輩は猫である。', false, false, options, start);
    game.add('吾輩は猫である。', false, false, options, start + 5000);
    game.add('名前はまだ無い。', false, false, options, start + 9000);

    expect(today(game)?.readingTime).toBe(9);
  });

  it('counts the time on a line past the cap while the reader is active, not a break in it', () => {
    const game = reading();

    game.add('猫', false, false, options, start);
    game.active(start + 100_000);
    game.active(start + 200_000);
    // Away for an hour: 120 s of it at most.
    game.active(start + 3800_000);
    game.add('犬', false, false, options, start + 3810_000);

    expect(today(game)?.readingTime).toBe(200 + 120 + 10);
  });

  it('counts the last line up to the pause (hidden, closed) and nothing while away', () => {
    const game = reading();

    game.add('猫', false, false, options, start);
    game.pause(options, start + 20_000);
    game.pause(options, start + 30_000);
    expect(today(game)?.readingTime).toBe(20);

    game.resume(start + 90_000);
    game.add('犬', false, false, options, start + 95_000);
    expect(today(game)?.readingTime).toBe(25);
  });

  it('adds no time for a pause and return before the first line', () => {
    const game = reading();

    game.pause(options, start);
    game.resume(start + 1000);
    game.add('猫', false, false, options, start + 60_000);

    expect(today(game)?.readingTime).toBe(0);
  });

  it('puts the time before the start of the day on the day before', () => {
    const game = reading();
    const midnight = new Date(2026, 9, 27).getTime();

    game.add('猫', false, false, options, midnight - 60_000);
    game.add('犬', false, false, options, midnight + 30_000);

    expect(today(game)?.readingTime).toBe(60);
    expect(game.statistics.get('2026-10-27')).toMatchObject({ charactersRead: 1, readingTime: 30 });
  });

  it("counts a speaker's name sent as its own line once", () => {
    const game = lines();

    ['紅緒', '「おはよう」', '紅緒', '「はい」', '紅緒', '「はい」'].forEach((text, index) =>
      game.add(text, false, false, options, start + index * 5000)
    );

    expect(game.read.characters).toBe(2 + 4 + 2 + 2);
  });

  it("stops counting a game's skip mode, and counts its lines once really read", () => {
    const game = lines();
    const line = (index: number) => `これは${index}番目の長い台詞である。`;

    for (let index = 100; index < 200; index += 1) {
      game.add(line(index), false, false, options, start + index * 50);
    }
    const skipped = game.read.characters;

    expect(skipped).toBeLessThan(10 * 16);
    game.add(line(199), false, false, options, start + 60_000);
    game.add(line(150), false, false, options, start + 65_000);
    expect(game.read.characters).toBe(skipped + 16);
  });

  it('counts a line typed out one character at a time in full', () => {
    const game = lines();
    const line = '吾輩は猫である名前はまだ無い。';

    for (let length = 1; length <= line.length; length += 1) {
      game.add(line.slice(0, length), false, false, options, start + length * 30);
    }

    expect(game.read.characters).toBe(14);
  });
});

describe('VnReadingSaver', () => {
  const at = new Date(2026, 9, 26, 12).getTime();
  const row = (title: string, charactersRead: number, readingTime: number, modified: number) => ({
    ...getDefaultStatistic(title, '2026-10-26'),
    charactersRead,
    readingTime,
    lastStatisticModified: modified
  });
  const open = async (id: number, title: string, external?: any) => {
    const book = { id, title, characters: 100 } as any;

    return new VnReadingSaver(book, await loadVnReading(book), {} as any, external);
  };
  const counts = async (title: string) => (await database.getStatisticsForBook(title))[0];

  it('adds to a day another tab or the statistics page changed meanwhile', async () => {
    const saver = await open(3, 'tabs');

    saver.reading.add('猫が好き', false, false, options, at);
    await saver.save();
    await database.storeStatistics(
      'tabs',
      [row('tabs', 5000, 1800, Date.now() + 1000)],
      ReplicationSaveBehavior.NewOnly,
      MergeMode.MERGE
    );
    saver.reading.add('犬も', false, false, options, at + 5000);
    await saver.save();
    saver.reading.add('鳥も', false, false, options, at + 9000);
    await saver.save(true);

    expect(await counts('tabs')).toMatchObject({ charactersRead: 5004, readingTime: 1809 });
  });

  it("adds to another device's day at an upload, each side's reading once", async () => {
    let synced = [row('devices', 5000, 1800, Date.now() + 60_000)];
    const external = {
      storageType: StorageKey.CALIBRE,
      startContext: () => {},
      listFresh: () => {},
      statisticsWithDeleted: async () => synced
    };

    replicate.mockImplementation(async () => {
      synced = await database.getSyncedStatisticsForBook('devices');
      return '';
    });
    const saver = await open(4, 'devices', external);

    saver.reading.add('猫が好き', false, false, options, at);
    await saver.save(true);
    expect(synced[0]).toMatchObject({ charactersRead: 5004, readingTime: 1800 });

    // This tab's own row comes back: nothing to add.
    saver.reading.add('犬も', false, false, options, at + 5000);
    await saver.save(true);
    expect(synced[0]).toMatchObject({ charactersRead: 5006, readingTime: 1805 });

    // Landed, but reported as failed.
    replicate.mockImplementationOnce(async () => {
      synced = await database.getSyncedStatisticsForBook('devices');
      return 'offline';
    });
    saver.reading.add('鳥も', false, false, options, at + 9000);
    await saver.save(true);
    saver.reading.add('魚も', false, false, options, at + 12_000);
    await saver.save(true);
    expect(synced[0]).toMatchObject({ charactersRead: 5010, readingTime: 1812 });
  });

  it('keeps every line when saves overlap', async () => {
    const saver = await open(5, 'overlap');

    saver.reading.add('猫が好き', false, false, options, at);
    const first = saver.save();

    saver.reading.add('犬も', false, false, options, at + 5000);
    await Promise.all([first, saver.save(true), saver.save(true)]);

    expect(await counts('overlap')).toMatchObject({ charactersRead: 6, readingTime: 5 });
  });

  it('saves what a failed save took with the next one', async () => {
    const start = new Date(2026, 9, 26, 12).getTime();
    const game = new VnReading({ title: 'g', pages: [], characters: 0 }, new Map());
    const saver = new VnReadingSaver(
      { id: 1, title: 'g', characters: 100 } as any,
      game,
      undefined as any,
      undefined
    );

    game.add('猫が好き', false, false, options, start + 5000);
    vi.spyOn(database, 'putBookmark').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await expect(saver.save(true)).rejects.toThrow('QuotaExceededError');
    await saver.save(true);

    expect(await database.getStatisticsForBook('g')).toMatchObject([{ charactersRead: 4 }]);
    expect((await database.getBookmark(1))?.exploredCharCount).toBe(4);
  });

  it('records the kanji text once when a write before it fails', async () => {
    const start = new Date(2026, 9, 26, 12).getTime();
    const game = new VnReading({ title: 'k', pages: [], characters: 0 }, new Map());
    const saver = new VnReadingSaver(
      { id: 2, title: 'k', characters: 100 } as any,
      game,
      undefined as any,
      undefined
    );
    const record = vi.spyOn(kanjiSeen, 'recordKanjiText');

    game.add('猫が好き', false, false, options, start + 5000);
    vi.spyOn(database, 'storeStatistics').mockRejectedValueOnce(new Error('QuotaExceededError'));
    await expect(saver.save(true)).rejects.toThrow('QuotaExceededError');
    await saver.save(true);

    expect(record.mock.calls.filter(([title]) => title === 'k')).toEqual([['k', '猫が好き', 4]]);
  });
});
