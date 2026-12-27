/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Where a visual novel's text comes from and what the /v page does with it. Two engines send
 * text: CONscripter (static/vn/player.html) at every click wait with the page's bytes and
 * character boxes, and VNBox (static/vn/vnbox.html) with each line its text hook sends. Each
 * frame takes `textLines` (its raw text → overlay lines, which it shows and keeps for Anki)
 * and `onText` in startGame's options; `vnTextSource` gives both, turning the raw text into
 * the one contract the page counts: (text, skipped, readBefore).
 */

import type {
  BooksDbBookData,
  BooksDbStatistic
} from '$lib/data/database/books-db/versions/books-db';
import { logger } from '$lib/data/logger';
import { MergeMode } from '$lib/data/merge-mode';
import { noteReading } from '$lib/data/social/social';
import type { BaseStorageHandler } from '$lib/data/storage/handler/base-handler';
import { StorageDataType, StorageKey } from '$lib/data/storage/storage-types';
import { autoReplication$, database, statisticsMergeMode$ } from '$lib/data/store';
import { context } from '$lib/data/sync/media-sync';
import { recordKanjiText } from '$lib/data/words/kanji-seen';
import {
  AutoReplicationType,
  ReplicationSaveBehavior
} from '$lib/functions/replication/replication-options';
import { replicateData } from '$lib/functions/replication/replicator';
import { isPluginEnabled } from '$lib/plugins';
import {
  getDefaultStatistic,
  updateStatistic
} from '$lib/components/book-reader/book-reading-tracker/book-reading-tracker';
import { countTextCharacters } from '$lib/functions/get-character-count';
import { getDateKey, splitAtDayStart } from '$lib/functions/statistic-util';
import { vnLines } from '$lib/data/stats/day-counters';
import {
  decodeText,
  loadVnRead,
  newText,
  saveVnRead,
  vnBookmark,
  overlayLines,
  vnboxLines,
  type VnInfo,
  type VnOverlayLine,
  type VnRead
} from '$lib/data/vn/vn';

const copyRows = (rows: Iterable<BooksDbStatistic>) =>
  new Map([...rows].map((row) => [row.dateKey, { ...row }]));
const savedKey = (row: BooksDbStatistic) => `${row.dateKey} ${row.lastStatisticModified}`;

/** Text shown by the game: skipped text counts nothing; readBefore = the engine had it as read */
export type OnVnText = (text: string, skipped: boolean, readBefore: boolean) => void;

export interface VnTextSource {
  /** The player page, in static/vn/ */
  player: 'player.html' | 'vnbox.html';
  /** startGame options: the frame's raw text as overlay lines */
  textLines: (...raw: any[]) => VnOverlayLine[];
  /** startGame options: the frame's raw text, handed on as OnVnText */
  onText: (...raw: any[]) => void;
}

export function vnTextSource(info: VnInfo, onText: OnVnText): VnTextSource {
  if (info.engine === 'vnbox') {
    // A hook sends each line once, as the game shows it; only a held Ctrl says it was skipped.
    return {
      player: 'vnbox.html',
      textLines: (line: string, width: number, height: number) =>
        vnboxLines(line, { width, height }),
      onText: (line: string, skipped?: boolean) => onText(line, !!skipped, false)
    };
  }

  return {
    player: 'player.html',
    textLines: (bytes: Uint8Array, boxes: Int32Array) => overlayLines(bytes, boxes, info.encoding),
    onText: (bytes: Uint8Array, skipped: number, _boxes: Int32Array, readBefore: number) =>
      onText(decodeText(bytes, info.encoding), !!skipped, readBefore === 1)
  };
}

/** Time without a new text or any input counted as reading at most, so breaks don't count. */
export const maxSecondsPerPage = 120;

/** Lines of a line source this close together (ms), this many in a row: the game's skip mode. */
const skipGap = 300;
const skipRun = 8;

interface CountOptions {
  statistics: boolean;
  startDayHours: number;
}

/**
 * A game's reading while it is played: characters read (progress), the day's statistics and
 * the text read since the last save (for "Kanji met"), from the texts the engine shows. The time
 * on a text comes with the next one, and only if the text's characters counted: a reread or
 * skipped one adds neither, so the speed stays right.
 */
export class VnReading {
  seen: Set<string>;
  previousText = '';
  unsavedText = '';
  changedDays = new Set<string>();
  dirty = false;
  /** What the last text added */
  added = { characters: 0, seconds: 0 };
  /** Whether the text on screen counted, so its time does too; undefined before the first one */
  timed: boolean | undefined;
  /** When the text on screen came, later by any idle time since; undefined while paused */
  private since: number | undefined;
  private paused = false;
  private activeAt = 0;
  private lastTextAt = -Infinity;
  /** New lines in a row that came too fast to read */
  private fast = 0;
  /** Each day's row as this page last loaded or saved it: another one there is someone else's */
  private stored: Map<string, BooksDbStatistic>;
  /** Each day's row as the sync target last had it: this page's reading is measured from it */
  private synced: Map<string, BooksDbStatistic>;
  /** The rows saved here since then, by day and time: one of them there isn't another device's */
  private saved = new Map<string, BooksDbStatistic>();

  /** perLine: the texts are lines (/hook, VNBox), not CONscripter's whole page resent (newText) */
  constructor(
    public read: VnRead,
    public statistics: Map<string, BooksDbStatistic>,
    public perLine = false
  ) {
    this.seen = new Set(read.pages);
    this.stored = copyRows(statistics.values());
    this.synced = copyRows(statistics.values());
  }

  /**
   * Counts a text; true when there is something to save. `seconds`: the time since the text
   * before, when the caller keeps the clock (/hook).
   */
  add(
    text: string,
    skipped: boolean,
    readBefore: boolean,
    options: CountOptions & { seconds?: number },
    now = Date.now()
  ) {
    const resent = this.isResent(text);
    // The text before counted: its time is this gap.
    const seconds = Math.round(
      this.timed === false ? 0 : (options.seconds ?? (this.timed ? this.elapsed(now) : 0))
    );
    let characters = 0;

    if (!skipped && !this.isFast(text, resent, now)) {
      const added = newText(this.previousText, text, this.seen, readBefore, this.perLine);

      characters = countTextCharacters(added);
      if (!resent) this.timed = !!added;

      if (characters) {
        vnLines.add(options.startDayHours, now);
        this.read.characters += characters;
        this.unsavedText += added;
        this.dirty = true;
      }
    } else if (!resent) this.timed = false;

    this.count(seconds, characters, options, now);
    this.added = { characters, seconds };
    this.previousText = text;
    this.lastTextAt = now;
    this.since = this.paused ? undefined : now;

    return this.dirty;
  }

  /** The reader did something (pointer, key, lookup): still on this text, however long it takes. */
  active(now = Date.now()) {
    if (this.since === undefined) return;

    const idle = now - Math.max(this.since, this.activeAt) - maxSecondsPerPage * 1000;

    if (idle > 0) this.since += idle;
    this.activeAt = now;
  }

  /** The page is hidden or left, or counting is off: the time so far counts, the time away doesn't. */
  pause(options: CountOptions, now = Date.now()) {
    if (this.timed) this.count(Math.round(this.elapsed(now)), 0, options, now);
    this.paused = true;
    this.since = undefined;
  }

  resume(now = Date.now()) {
    this.paused = false;
    this.since = now;
  }

  /** Time on the text on screen, counted by the caller's clock (/hook). */
  addTime(seconds: number, options: CountOptions, now = Date.now()) {
    this.count(seconds, 0, options, now);
  }

  /** Seconds on the text on screen, breaks left out */
  private elapsed(now: number) {
    this.active(now);

    return this.since === undefined ? 0 : (now - this.since) / 1000;
  }

  private isResent(text: string) {
    const key = (value: string) => (this.perLine ? value.replace(/\s/gu, '') : value);

    return key(text) === key(this.previousText);
  }

  /**
   * A line source's own skip mode: nothing says so, but nobody reads that fast. A line typed out
   * in pieces isn't one, nor a name sent with its line.
   * shortcut: the first lines of a skip count as read; take them back if it matters.
   */
  private isFast(text: string, resent: boolean, now: number) {
    if (!this.perLine) return false;

    const piece =
      resent || (!!this.previousText.trim() && text.startsWith(this.previousText.trimEnd()));

    if (now - this.lastTextAt >= skipGap) this.fast = 0;
    else if (!piece) this.fast += 1;

    return this.fast >= skipRun;
  }

  private count(seconds: number, characters: number, options: CountOptions, now: number) {
    if (!options.statistics || (!characters && seconds < 1)) return;

    splitAtDayStart(seconds, options.startDayHours, now).forEach((part) => {
      const day = getDateKey(options.startDayHours, new Date(part.at));
      const stat = this.statistics.get(day) ?? getDefaultStatistic(this.read.title, day);

      this.statistics.set(
        day,
        updateStatistic(stat, part.seconds, part.at === now ? characters : 0, now)
      );
      this.changedDays.add(day);
    });
    this.dirty = true;
  }

  /**
   * This browser's rows, before saving over them: a day changed by another tab, a pull or a
   * correction on the statistics page keeps that, plus what was read here since the last save.
   */
  takeStored(rows: BooksDbStatistic[]) {
    rows.forEach((row) => {
      const base = this.stored.get(row.dateKey);

      if (
        row.readingTime === (base?.readingTime ?? 0) &&
        row.charactersRead === (base?.charactersRead ?? 0)
      )
        return;

      this.rebase(row, base);
      this.stored.set(row.dateKey, { ...row });
    });
  }

  /** The sync target's rows, before an upload over them; true when another device's were newer. */
  takeSynced(rows: BooksDbStatistic[]) {
    return rows.filter((row) => {
      const base = this.synced.get(row.dateKey);
      const own = this.saved.get(savedKey(row));

      if (own) {
        this.synced.set(row.dateKey, own);
        this.saved.forEach((old, key) => {
          if (old.dateKey === row.dateKey && old.lastStatisticModified < own.lastStatisticModified)
            this.saved.delete(key);
        });
        return false;
      }
      if (row.lastStatisticModified <= (base?.lastStatisticModified ?? 0)) return false;

      this.rebase(row, base);
      return true;
    }).length;
  }

  /** The day becomes `row` plus what was read here beyond `base`. */
  private rebase(row: BooksDbStatistic, base: BooksDbStatistic | undefined) {
    const current = this.statistics.get(row.dateKey);
    const day = { ...row };

    if (current?.completedBook) {
      day.completedBook = 1;
      day.completedData = current.completedData;
    }

    this.statistics.set(
      row.dateKey,
      updateStatistic(
        day,
        (current?.readingTime ?? 0) - (base?.readingTime ?? 0),
        (current?.charactersRead ?? 0) - (base?.charactersRead ?? 0),
        Math.max(current?.lastStatisticModified ?? 0, row.lastStatisticModified + 1)
      )
    );
    this.synced.set(row.dateKey, { ...row });
    this.changedDays.add(row.dateKey);
    this.dirty = true;
  }

  /** The rows as they landed in this browser's database. */
  savedDays(days: BooksDbStatistic[]) {
    days.forEach((row) => {
      this.stored.set(row.dateKey, row);
      this.saved.set(savedKey(row), row);
    });
  }

  /** What changed since the last call, to save; undefined when nothing did. */
  takeChanges() {
    if (!this.dirty) return undefined;

    const changes = {
      read: { ...this.read, pages: [...this.seen] },
      text: this.unsavedText,
      // Copies: what is saved must not change under the save.
      days: [...this.changedDays].map((day) => ({ ...this.statistics.get(day)! }))
    };

    this.dirty = false;
    this.unsavedText = '';
    this.changedDays = new Set();

    return changes;
  }

  /** Changes taken but not saved (the save failed): the next takeChanges has them again. */
  putBack({ text, days }: NonNullable<ReturnType<VnReading['takeChanges']>>) {
    this.unsavedText = text + this.unsavedText;
    days.forEach(({ dateKey }) => this.changedDays.add(dateKey));
    this.dirty = true;
  }

  today(startDayHours: number, now = new Date()) {
    return this.statistics.get(getDateKey(startDayHours, now))?.charactersRead ?? 0;
  }
}

/** A game's reading as saved on this browser: the read count raised to another device's bookmark. */
export async function loadVnReading(book: BooksDbBookData, perLine = false) {
  const read = await loadVnRead(book.title);
  // Another device may be further along: keep the larger position.
  const bookmark = await database.getBookmark(book.id);

  read.characters = Math.max(read.characters, bookmark?.exploredCharCount || 0);

  return new VnReading(
    read,
    new Map((await database.getStatisticsForBook(book.title)).map((stat) => [stat.dateKey, stat])),
    perLine
  );
}

/** Whether the book's progress syncs that way, as in the book reader (Calibre always syncs). */
export function vnSyncs(external: BaseStorageHandler | undefined, direction: AutoReplicationType) {
  const auto = autoReplication$.getValue();

  return (
    !!external &&
    (external.storageType === StorageKey.CALIBRE ||
      auto === direction ||
      auto === AutoReplicationType.All)
  );
}

/**
 * Saves a VnReading's changes (/v and /hook): on this browser 3 s after a text, synced at most
 * once a minute, and at once with `save(true)` (leaving, hiding).
 */
export class VnReadingSaver {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private syncedAt = 0;
  private storing: Promise<void> = Promise.resolve();
  private unsynced = new Set<StorageDataType>();
  /** Characters read of the part of the script the length is of (`lengthFrom: 'part'`) */
  partRead: number | undefined;

  constructor(
    public book: BooksDbBookData,
    public reading: VnReading,
    private local: BaseStorageHandler,
    private external: BaseStorageHandler | undefined
  ) {}

  /** Characters read, of what the book's length counts: the progress shown, saved and shared. */
  get progress() {
    return this.partRead ?? this.reading.read.characters;
  }

  /** A text added something to save. */
  changed() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.save(), 3000);
  }

  async save(force = false) {
    clearTimeout(this.timer);
    await this.store();
    if (!this.unsynced.size || !vnSyncs(this.external, AutoReplicationType.Up)) return;

    const wait = this.syncedAt + 60_000 - Date.now();

    if (!force && wait > 0) {
      // A player who stops reading still syncs within the minute.
      this.timer = setTimeout(() => this.save(), wait);
      return;
    }

    this.syncedAt = Date.now();
    if (this.unsynced.has(StorageDataType.STATISTICS)) await this.takeOtherDevices();

    const types = [...this.unsynced];

    this.unsynced = new Set();

    const error = await replicateData(
      this.local,
      this.external!,
      false,
      [context(this.book)],
      types
    ).catch((err: any) => err.message);

    if (!error) return;
    // Sent again with the next sync.
    types.forEach((type) => this.unsynced.add(type));
    logger.warn(`Visual novel progress sync failed: ${error}`);
  }

  /** Another device's reading of today is added to, not replaced by this page's newer row. */
  private async takeOtherDevices() {
    if (statisticsMergeMode$.getValue() !== MergeMode.MERGE) return;

    try {
      this.external!.startContext(context(this.book));
      this.external!.listFresh();
      if (this.reading.takeSynced((await this.external!.statisticsWithDeleted()) ?? []))
        await this.store();
    } catch (error: any) {
      // The upload reads the same file first, and reports what's wrong.
      logger.warn(`Reading the synced statistics failed: ${error.message}`);
    }
  }

  /** One at a time: a save seen half done would look like someone else's row (takeStored). */
  private store() {
    const store = this.storing.then(() => this.storeChanges());

    this.storing = store.catch(() => {});

    return store;
  }

  private async storeChanges() {
    if (!this.reading.dirty) return;
    this.reading.takeStored(await database.getSyncedStatisticsForBook(this.book.title));

    const changes = this.reading.takeChanges();

    if (!changes) return;
    try {
      await this.saveLocally(changes);
    } catch (error) {
      this.reading.putBack(changes);
      throw error;
    }
  }

  private async saveLocally({
    read,
    text,
    days
  }: NonNullable<ReturnType<VnReading['takeChanges']>>) {
    const { book, progress } = this;

    await saveVnRead(read);
    await database.putBookmark(vnBookmark(book.id, progress, book.characters));
    if (isPluginEnabled('social')) noteReading(book.title, progress, book.characters, false, 'vn');

    this.unsynced.add(StorageDataType.PROGRESS);
    if (days.length) {
      await database.storeStatistics(
        book.title,
        days,
        ReplicationSaveBehavior.Overwrite,
        MergeMode.LOCAL
      );
      this.reading.savedDays(days);
      this.unsynced.add(StorageDataType.STATISTICS);
    }
    // Last: it adds up, so a failed write before it must not have recorded the text already.
    await recordKanjiText(book.title, text, read.characters);
  }
}
