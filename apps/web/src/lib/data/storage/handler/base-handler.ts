/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import {
  currentDbVersion,
  type BooksDbBookData,
  type BooksDbBookmarkData,
  type BooksDbStatistic,
  type BooksDbReadingGoal,
  type BooksDbAudioBook,
  type BooksDbSubtitleData
} from '$lib/data/database/books-db/versions/books-db';
import type { Section } from '$lib/data/database/books-db/versions/v4/books-db-v4';
import { storageRootName } from '$lib/data/env';
import { MergeMode } from '$lib/data/merge-mode';
import {
  InternalStorageSources,
  StorageDataType,
  StorageKey
} from '$lib/data/storage/storage-types';
import { throwIfAborted } from '$lib/functions/replication/replication-error';
import { ReplicationSaveBehavior } from '$lib/functions/replication/replication-options';
import { isDeletedStatistic } from '$lib/functions/statistic-util';
import {
  replicationProgress$,
  reportBytes,
  type ReplicationContext,
  type ReplicationDeleteResult
} from '$lib/functions/replication/replication-progress';
import pLimit from 'p-limit';
import { isVn } from '$lib/data/vn/vn';
import { database } from '$lib/data/store';
import {
  BlobReader,
  BlobWriter,
  TextReader,
  TextWriter,
  ZipReader,
  ZipWriter,
  type Entry
} from '@zip.js/zip.js';
import { assertMemberSize } from '$lib/functions/file-loaders/htmlz/extract-htmlz';

export const exporterVersion = 1;

export enum FilePrefix {
  AUDIO_BOOK = 'audioBook_',
  SUBTITLE = 'subtitles_'
}

export interface ExternalFile {
  id: string;
  name: string;
}

// In their own module so the root layout (sync-files.ts) doesn't load this one and zip.js.
export {
  SyncConflictError,
  type SyncedFile,
  type SyncFileOptions,
  type SyncFileStore
} from '$lib/data/storage/sync-file-store';

export abstract class BaseStorageHandler {
  abstract updateSettings(
    window: Window,
    isForBrowser: boolean,
    saveBehavior: string,
    statisticsMergeMode: MergeMode,
    readingGoalsMergeMode: MergeMode,
    cacheStorageData: boolean,
    askForStorageUnlock: boolean,
    storageSourceName: string
  ): void;

  abstract getBookList(): Promise<BookCardProps[]>;

  abstract clearData(clearAll?: boolean): void;

  abstract prepareBookForReading(): Promise<number>;

  abstract updateLastRead(book: BooksDbBookData): Promise<void>;

  /**
   * The newest modified time of one kind of data for the current book (or of the reading goals),
   * undefined when there is none or the save behaviour overwrites anyway. The replicator compares
   * it with isUpToDate of the target. For book data it is lastBookModified.
   */
  async getRecentModified(kind: StorageDataType): Promise<number | undefined> {
    const prefix = BaseStorageHandler.recentCheckPrefix[kind];
    const name = await this.getFilenameForRecentCheck(prefix);

    if (!name) return undefined;

    return kind === StorageDataType.DATA
      ? BaseStorageHandler.getBookMetadata(name).lastBookModified
      : +name.split('_')[3].replace(/\.json$/, '');
  }

  /** Whether this handler already holds data of the kind at least as new as `modified`. */
  isUpToDate(kind: StorageDataType, modified: number | undefined): Promise<boolean> {
    // A name in today's format carrying `modified`, for the file-name checks below.
    const name =
      modified === undefined
        ? undefined
        : kind === StorageDataType.DATA
          ? `bookdata_${exporterVersion}_${currentDbVersion}_0_${modified}_0.zip`
          : `${BaseStorageHandler.recentCheckPrefix[kind]}${exporterVersion}_${currentDbVersion}_${modified}_0.json`;

    switch (kind) {
      case StorageDataType.DATA:
        return this.isBookPresentAndUpToDate(name);
      case StorageDataType.PROGRESS:
        return this.isProgressPresentAndUpToDate(name);
      case StorageDataType.STATISTICS:
        return this.areStatisticsPresentAndUpToDate(name);
      case StorageDataType.READING_GOALS:
        return this.areReadingGoalsPresentAndUpToDate(name);
      case StorageDataType.AUDIOBOOK:
        return this.isAudioBookPresentAndUpToDate(name);
      default:
        return this.isSubtitleDataPresentAndUpToDate(name);
    }
  }

  /**
   * Today's file-name checks behind the defaults of getRecentModified and isUpToDate; a handler
   * that overrides both (ServerStorageHandler) needs none of them.
   */
  protected getFilenameForRecentCheck(_fileIdentifier: string): Promise<string | undefined> {
    return Promise.resolve(undefined);
  }

  protected isBookPresentAndUpToDate(_referenceFilename: string | undefined) {
    return Promise.resolve(false);
  }

  protected isProgressPresentAndUpToDate(_referenceFilename: string | undefined) {
    return Promise.resolve(false);
  }

  protected areStatisticsPresentAndUpToDate(_referenceFilename: string | undefined) {
    return Promise.resolve(false);
  }

  protected areReadingGoalsPresentAndUpToDate(_referenceFilename: string | undefined) {
    return Promise.resolve(false);
  }

  protected isAudioBookPresentAndUpToDate(_referenceFilename: string | undefined) {
    return Promise.resolve(false);
  }

  protected isSubtitleDataPresentAndUpToDate(_referenceFilename: string | undefined) {
    return Promise.resolve(false);
  }

  abstract getBook(): Promise<Omit<BooksDbBookData, 'id'> | File | undefined>;

  abstract getProgress(): Promise<BooksDbBookmarkData | File | undefined>;

  abstract getStatistics(): Promise<{
    statistics: BooksDbStatistic[] | undefined;
    lastStatisticModified: number;
  }>;

  abstract getCover(): Promise<Blob | undefined>;

  abstract getReadingGoals(): Promise<{
    readingGoals: BooksDbReadingGoal[] | undefined;
    lastGoalModified: number;
  }>;

  abstract getAudioBook(): Promise<BooksDbAudioBook | File | undefined>;

  abstract getSubtitleData(): Promise<BooksDbSubtitleData | File | undefined>;

  abstract saveBook(
    data: Omit<BooksDbBookData, 'id'> | File,
    skipTimestampFallback?: boolean,
    removeStorageContext?: boolean,
    cancelSignal?: AbortSignal
  ): Promise<number>;

  abstract saveProgress(data: BooksDbBookmarkData | File): Promise<void>;

  /** The server and Drive take the place in one request; elsewhere the normal sync sends it. */
  async sendProgressNow(_title: string, _progress: BooksDbBookmarkData): Promise<void> {}

  /** The next read of the current book asks the source, not what it answered before. */
  listFresh() {
    this.clearData(false);
  }

  /** The source's rows, a deleted day as its flagged row: what the reading tracker measures from. */
  async statisticsWithDeleted(): Promise<BooksDbStatistic[] | undefined> {
    return (await this.getStatistics()).statistics;
  }

  abstract saveStatistics(
    data: BooksDbStatistic[],
    lastStatisticModified: number,
    raiseDaysOnlyHere?: boolean
  ): Promise<void>;

  abstract saveCover(data: Blob | undefined): Promise<void>;

  abstract saveReadingGoals(data: BooksDbReadingGoal[], lastGoalModified: number): Promise<void>;

  abstract saveAudioBook(data: BooksDbAudioBook | File): Promise<void>;

  abstract saveSubtitleData(data: BooksDbSubtitleData | File): Promise<void>;

  abstract deleteBookData(
    booksToDelete: string[],
    cancelSignal: AbortSignal,
    keepLocalStatistics: boolean
  ): Promise<ReplicationDeleteResult>;

  static rootName = storageRootName;

  static readingGoalsFilePrefix = 'ttu-user-goals_';

  private static recentCheckPrefix: Record<StorageDataType, string> = {
    [StorageDataType.DATA]: 'bookdata_',
    [StorageDataType.PROGRESS]: 'progress_',
    [StorageDataType.STATISTICS]: 'statistics_',
    [StorageDataType.READING_GOALS]: BaseStorageHandler.readingGoalsFilePrefix,
    [StorageDataType.AUDIOBOOK]: FilePrefix.AUDIO_BOOK,
    [StorageDataType.SUBTITLE]: FilePrefix.SUBTITLE
  };

  storageType: StorageKey;

  protected window: Window;

  protected storageSourceName: string = InternalStorageSources.INTERNAL_DEFAULT;

  protected isForBrowser = false;

  protected cacheStorageData = false;

  protected saveBehavior = ReplicationSaveBehavior.NewOnly;

  protected statisticsMergeMode = MergeMode.MERGE;

  protected readingGoalsMergeMode = MergeMode.MERGE;

  protected askForStorageUnlock = true;

  protected currentContext: ReplicationContext = { title: '' };

  protected cancelSignal: AbortSignal | undefined;

  protected currentLastProgressValue = 0;

  protected currentProgressBase = 0;

  protected sanitizedTitle = '';

  protected dataListFetched = false;

  protected rootFileListFetched = false;

  protected titleToBookCard = new Map<string, BookCardProps>();

  protected rootFiles = new Map<string, ExternalFile>();

  protected validRootFiles = [BaseStorageHandler.readingGoalsFilePrefix];

  constructor(window: Window, storageType: StorageKey) {
    this.window = window;
    this.storageType = storageType;
  }

  static getBookCharacters(characterAmount: number, sections: Section[]) {
    if (characterAmount) {
      return characterAmount;
    }

    const lastSection = [...sections]
      .reverse()
      .find((section) => section.startCharacter !== undefined && section.characters !== undefined);

    let characters = 0;

    if (lastSection?.startCharacter && lastSection.characters) {
      characters = lastSection.startCharacter + lastSection.characters;
    }

    return characters;
  }

  static reportProgress(progressToAdd = 1) {
    replicationProgress$.next({ progressToAdd });
  }

  static completeStep() {
    replicationProgress$.next({ completeStep: true });
  }

  isCacheDisabled() {
    return !this.cacheStorageData;
  }

  getCurrentStorageSource() {
    return this.storageSourceName;
  }

  startContext(context: ReplicationContext, cancelSignal?: AbortSignal) {
    this.currentContext = context;
    this.cancelSignal = cancelSignal;
    this.currentLastProgressValue = 0;
    this.currentProgressBase = 0;
    this.sanitizedTitle = BaseStorageHandler.sanitizeForFilename(this.currentContext.title);
  }

  static getStatisticsMetadata(filename: string) {
    const parts = filename.split('_').map((part) => part.replace(/\.json$/, ''));

    return {
      exporterVersion: +parts[1],
      dbVersion: +parts[2],
      lastStatisticModified: +parts[3],
      charactersRead: +parts[4],
      readingTime: +parts[5],
      minReadingSpeed: +parts[6],
      altMinReadingSpeed: +parts[7],
      lastReadingSpeed: +parts[8],
      maxReadingSpeed: +parts[9],
      averageReadingTime: +parts[10],
      averageWeightedRedingTime: +parts[11],
      averageCharactersRead: +parts[12],
      averageWeightedCharatersRead: +parts[13],
      averageReadingSpeed: +parts[14],
      averageWeightedReadingSpeed: +parts[15],
      finishDate: parts[16] || 'na'
    };
  }

  static getStatisticsFileName(statistics: BooksDbStatistic[], lastStatisticModified: number) {
    let readingTime = 0;
    let charactersRead = 0;
    let minReadingSpeed = 0;
    let altMinReadingSpeed = 0;
    let maxReadingSpeed = 0;
    let weightedSum = 0;
    let validReadingDays = 0;
    let finishDate = 'na';

    for (let index = 0, { length } = statistics; index < length; index += 1) {
      const statistic = statistics[index];

      // An empty row would reset the speed minimums below.
      if (isDeletedStatistic(statistic)) continue;

      readingTime += statistic.readingTime;
      charactersRead += statistic.charactersRead;
      minReadingSpeed = minReadingSpeed
        ? Math.min(minReadingSpeed, statistic.minReadingSpeed)
        : statistic.minReadingSpeed;
      altMinReadingSpeed = altMinReadingSpeed
        ? Math.min(altMinReadingSpeed, statistic.altMinReadingSpeed)
        : statistic.altMinReadingSpeed;
      maxReadingSpeed = Math.max(maxReadingSpeed, statistic.lastReadingSpeed);
      weightedSum += statistic.readingTime * statistic.charactersRead;

      if (statistic.readingTime) {
        validReadingDays += 1;
      }

      if (statistic.completedData) {
        if (finishDate === 'na') {
          finishDate = statistic.dateKey;
        } else {
          finishDate =
            statistic.completedData.dateKey > finishDate
              ? statistic.completedData.dateKey
              : finishDate;
        }
      }
    }

    const averageReadingTime = validReadingDays ? Math.ceil(readingTime / validReadingDays) : 0;
    const averageWeightedReadingTime = charactersRead ? Math.ceil(weightedSum / charactersRead) : 0;
    const averageCharactersRead = validReadingDays
      ? Math.ceil(charactersRead / validReadingDays)
      : 0;
    const averageWeightedCharactersRead = readingTime ? Math.ceil(weightedSum / readingTime) : 0;
    const lastReadingSpeed = readingTime ? Math.ceil((3600 * charactersRead) / readingTime) : 0;
    const averageReadingSpeed = averageReadingTime
      ? Math.ceil((3600 * averageCharactersRead) / averageReadingTime)
      : 0;
    const averageWeightedReadingSpeed = averageWeightedReadingTime
      ? Math.ceil((3600 * averageWeightedCharactersRead) / averageWeightedReadingTime)
      : 0;

    return `statistics_${exporterVersion}_${currentDbVersion}_${lastStatisticModified}_${charactersRead}_${readingTime}_${minReadingSpeed}_${altMinReadingSpeed}_${lastReadingSpeed}_${maxReadingSpeed}_${averageReadingTime}_${averageWeightedReadingTime}_${averageCharactersRead}_${averageWeightedCharactersRead}_${averageReadingSpeed}_${averageWeightedReadingSpeed}_${finishDate}.json`;
  }

  static getReadingGoalsFileName(lastGoalModified: number) {
    return `${BaseStorageHandler.readingGoalsFilePrefix}${exporterVersion}_${currentDbVersion}_${lastGoalModified}.json`;
  }

  static getImageMimeTypeFromExtension(value: string) {
    const extension = value.split('.').pop()?.toLowerCase() || '';

    switch (extension) {
      case 'svg':
        return `image/svg+xml`;
      case 'png':
      case 'gif':
      case 'bmp':
      case 'webp':
        return `image/${extension}`;
      default:
        return 'image/jpeg';
    }
  }

  protected static checkIsPresentAndUpToDate<T>(
    functionToCall: (_: string) => any,
    keyToCheck: keyof T,
    referenceFilename: string,
    name?: string
  ) {
    let isPresentAndUpToDate = false;

    if (name) {
      const lastModifiedValue = functionToCall(referenceFilename)[keyToCheck];
      const existingLastModifiedValue = functionToCall(name)[keyToCheck];

      isPresentAndUpToDate = !!(
        existingLastModifiedValue &&
        lastModifiedValue &&
        existingLastModifiedValue >= lastModifiedValue
      );
    }

    BaseStorageHandler.completeStep();

    return isPresentAndUpToDate;
  }

  protected addBookCard(title: string, dataToAdd: Record<string, any>) {
    const bookCard: BookCardProps = {
      ...(this.titleToBookCard.get(title) || {
        id: BaseStorageHandler.getDummyId(),
        title,
        imagePath: '',
        characters: 0,
        lastBookModified: 0,
        lastBookOpen: 0,
        progress: 0,
        lastBookmarkModified: 0,
        isPlaceholder: false
      }),
      ...dataToAdd
    };

    this.titleToBookCard.set(title, bookCard);
  }

  /**
   * Saves a visual novel in this browser only, for this source: listed with its books, opened
   * from here, never uploaded (the reader chose "Keep on this device"; a Windows game).
   */
  async keepOnDevice(data: Omit<BooksDbBookData, 'id'>) {
    const { getStorageHandler } = await import('$lib/data/storage/storage-handler-factory');
    const id = await getStorageHandler(
      this.window,
      StorageKey.BROWSER,
      undefined,
      true,
      this.cacheStorageData,
      this.saveBehavior
    ).saveBook({ ...data, storageSource: this.storageSourceName }, false, false, this.cancelSignal);

    this.addDeviceVnCard(data);

    return id;
  }

  /** Deletes the browser copies of visual novels kept on this device, or they would be listed again. */
  protected async deleteDeviceVns(
    titles: string[],
    cancelSignal: AbortSignal,
    keepStatistics: boolean
  ) {
    const idToTitle = new Map<number, string>();

    for (const title of titles) {
      const book = await database.getDataByTitle(title);

      if (book?.storageSource === this.storageSourceName && isVn(book)) {
        idToTitle.set(book.id, title);
      }
    }

    if (!idToTitle.size) return '';

    return (
      await database.deleteData([...idToTitle.keys()], idToTitle, cancelSignal, keepStatistics)
    ).error;
  }

  protected addDeviceVnCard(book: Omit<BooksDbBookData, 'id'>) {
    this.addBookCard(book.title, {
      imagePath: book.coverImage || this.titleToBookCard.get(book.title)?.imagePath || '',
      characters: BaseStorageHandler.getBookCharacters(book.characters || 0, book.sections || []),
      lastBookModified: book.lastBookModified || 0,
      lastBookOpen: book.lastBookOpen || 0,
      vn: true
    });
  }

  protected async zipBookData(bookdata: Omit<BooksDbBookData, 'id'>, progressBase = 1) {
    const zipWriter = new ZipWriter(new BlobWriter('application/zip'));
    const blobsToZip = [];
    const blobEntries = [...Object.entries(bookdata.blobs)];
    const staticDataToZip: Array<
      Exclude<
        keyof Omit<BooksDbBookData, 'id'>,
        | 'blobs'
        | 'hasThumb'
        | 'coverImage'
        | 'characters'
        | 'lastBookModified'
        | 'lastBookOpen'
        | 'storageSource'
      >
    > = ['title', 'styleSheet', 'elementHtml', 'htmlBackup', 'sections', 'series', 'seriesIndex'];
    const staticData: Record<string, string | number | Section[] | undefined> = {};
    const limiter = pLimit(1);
    const cover = bookdata.coverImage;
    const isBlobCover = cover instanceof Blob;
    const filesInScope = blobEntries.length + staticDataToZip.length + (isBlobCover ? 1 : 0);
    const progressPerStep = progressBase / filesInScope;
    // Visual novels can be GBs of already compressed media: stored, with bytes for the label.
    const vn = isVn(bookdata);
    const total = blobEntries.reduce((sum, [, blob]) => sum + blob.size, 0);
    let done = 0;

    for (let index = 0, { length } = blobEntries; index < length; index += 1) {
      blobsToZip.push(
        limiter(async () => {
          const [name, blob] = blobEntries[index];

          await this.addDataToZip(`blobs/${name}`, blob, zipWriter, progressPerStep, vn).catch(
            (error) => {
              limiter.clearQueue();
              throw error;
            }
          );

          if (vn) reportBytes('packing', (done += blob.size), total);
        })
      );
    }

    await Promise.all(blobsToZip);

    if (isBlobCover) {
      await this.addDataToZip(
        `cover.${await BaseStorageHandler.determineImageExtension(cover)}`,
        cover,
        zipWriter,
        progressPerStep
      );
    }

    for (let index = 0, { length } = staticDataToZip; index < length; index += 1) {
      throwIfAborted(this.cancelSignal);

      const dataProperty = staticDataToZip[index];

      staticData[dataProperty] = bookdata[dataProperty];
    }

    if (Object.keys(staticData).length) {
      await this.addDataToZip(
        'staticdata.json',
        JSON.stringify(staticData),
        zipWriter,
        progressPerStep
      );
    }

    const finalZip = await zipWriter.close();

    return finalZip;
  }

  protected async addDataToZip(
    name: string,
    data: string | Blob,
    writer: ZipWriter<Blob> | undefined,
    progressBase = 1,
    stored = false
  ) {
    throwIfAborted(this.cancelSignal);

    const zipWriter = writer || new ZipWriter(new BlobWriter('application/zip'));

    this.currentLastProgressValue = 0;
    this.currentProgressBase = progressBase;

    if (data instanceof Blob) {
      await zipWriter.add(name, new BlobReader(data), {
        onprogress: (...args) => this.reportFunction(...args),
        ...(stored ? { level: 0 } : {})
      });
    } else if (data) {
      await zipWriter.add(name, new TextReader(data), {
        onprogress: (...args) => this.reportFunction(...args)
      });
    }

    return zipWriter;
  }

  protected reportFunction(progress: number, total: number) {
    if (this.currentProgressBase) {
      const newProgress = progress / total;
      const progressDelta = newProgress - this.currentLastProgressValue;

      this.currentLastProgressValue = newProgress;

      BaseStorageHandler.reportProgress(progressDelta * this.currentProgressBase);
    }
  }

  protected async readFromZip(
    writer: BlobWriter,
    errorForNoRead: string,
    retrievedData: Entry,
    progressBase: number
  ): Promise<Blob>;
  protected async readFromZip(
    writer: TextWriter,
    errorForNoRead: string,
    retrievedData: Entry,
    progressBase: number
  ): Promise<string>;
  protected async readFromZip(
    writer: BlobWriter | TextWriter,
    errorForNoRead: string,
    retrievedData: Entry,
    progressBase = 1
  ) {
    this.currentLastProgressValue = 0;
    this.currentProgressBase = progressBase;

    // Text only: blobs here are a VN's game files or, in a backup, a whole book's zip, all
    // legitimately huge, and a Blob doesn't have to fit in one string.
    if (writer instanceof TextWriter) {
      assertMemberSize(retrievedData);
    }

    if (retrievedData.directory) {
      throw new Error(errorForNoRead);
    }

    const zipData =
      writer instanceof BlobWriter
        ? await retrievedData.getData(writer, {
            onprogress: (...args) => this.reportFunction(...args)
          })
        : await retrievedData.getData(writer, {
            onprogress: (...args) => this.reportFunction(...args)
          });

    if (!zipData) {
      throw new Error(errorForNoRead);
    }

    return zipData;
  }

  protected async extractBookData(book: Blob, filename: string, progressBase = 1) {
    const bookreader = new ZipReader(new BlobReader(book));
    const bookDataEntries = await bookreader.getEntries();

    if (!bookDataEntries.length) {
      BaseStorageHandler.reportProgress(progressBase);

      return undefined;
    }

    const bookObject: Omit<BooksDbBookData, 'id'> = {
      title: '',
      styleSheet: '',
      elementHtml: '',
      blobs: {} as Record<string, Blob>,
      coverImage: '',
      hasThumb: true,
      characters: 0,
      sections: [],
      lastBookModified: 0,
      lastBookOpen: 0
    };

    const bookObjectTransforms = [];
    const limiter = pLimit(1);
    const progressPerStep = progressBase / bookDataEntries.length;

    for (let index = 0, { length } = bookDataEntries; index < length; index += 1) {
      bookObjectTransforms.push(
        limiter(async () => {
          try {
            throwIfAborted(this.cancelSignal);

            const entry = bookDataEntries[index];

            if (entry.filename === 'staticdata.json') {
              const staticData = JSON.parse(
                await this.readFromZip(
                  new TextWriter(),
                  'Unable to read Static Data',
                  entry,
                  progressPerStep
                )
              ) as Omit<
                BooksDbBookData,
                | 'id'
                | 'blobs'
                | 'hasThumb'
                | 'coverImage'
                | 'lastBookModified'
                | 'lastBookOpen'
                | 'storageSource'
              >;

              if (!staticData.elementHtml) {
                throw new Error(`Invalid bookdata - empty element html`);
              }

              const { characters, lastBookModified, lastBookOpen } =
                BaseStorageHandler.getBookMetadata(filename);

              bookObject.title = staticData.title;
              bookObject.elementHtml = staticData.elementHtml;
              bookObject.styleSheet = staticData.styleSheet || '';
              bookObject.sections = staticData.sections || [];
              bookObject.characters = BaseStorageHandler.getBookCharacters(
                characters || 0,
                bookObject.sections
              );
              bookObject.lastBookModified = lastBookModified;
              bookObject.lastBookOpen = lastBookOpen;

              if (staticData.htmlBackup) {
                bookObject.htmlBackup = staticData.htmlBackup;
              }
              if (typeof staticData.series === 'string') {
                bookObject.series = staticData.series;
              }
              if (typeof staticData.seriesIndex === 'number') {
                bookObject.seriesIndex = staticData.seriesIndex;
              }
            } else if (entry.filename.startsWith('blobs/')) {
              const imagePath = entry.filename.replace('blobs/', '');
              const existingBlobEntries = bookObject.blobs || {};

              existingBlobEntries[imagePath] = await this.readFromZip(
                new BlobWriter(BaseStorageHandler.getImageMimeTypeFromExtension(imagePath)),
                'Unable to read blob data',
                entry,
                progressPerStep
              );
              bookObject.blobs = existingBlobEntries;
            } else if (entry.filename.startsWith('cover.')) {
              bookObject.coverImage = await this.readFromZip(
                new BlobWriter(BaseStorageHandler.getImageMimeTypeFromExtension(entry.filename)),
                'Unable to read cover data',
                entry,
                progressPerStep
              );
            }
          } catch (error) {
            limiter.clearQueue();
            throw error;
          }
        })
      );
    }

    await Promise.all(bookObjectTransforms);

    // A zip without staticdata.json would otherwise replace the local book with a blank one
    if (!bookObject.elementHtml) {
      throw new Error(`Invalid bookdata - missing static data`);
    }

    return bookObject;
  }

  protected async extractAsJSON(entry: Entry, errorMessage: string, progressBase = 0.9) {
    if (!entry) {
      return undefined;
    }

    const jsonData = JSON.parse(
      await this.readFromZip(new TextWriter(), errorMessage, entry, progressBase)
    );

    return jsonData;
  }

  protected setRootFile(filename: string, file: ExternalFile) {
    for (let index = 0, { length } = this.validRootFiles; index < length; index += 1) {
      const validRootFile = this.validRootFiles[index];

      if (filename.startsWith(validRootFile)) {
        this.rootFiles.set(validRootFile, file);
      }
    }
  }

  protected static getDummyId() {
    return Math.floor(Date.now() * Math.random());
  }

  protected static sanitizeForFilename(title: string) {
    return title
      .replace(/[ ]$/, '~ttu-spc~')
      .replace(/[.]$/, '~ttu-dend~')
      .replace(/\*/g, '~ttu-star~')
      .replace(/[/?<>\\:*|%"]/g, (match) => encodeURIComponent(match));
  }

  protected static desanitizeFilename(title: string) {
    return decodeURIComponent(title)
      .replaceAll('~ttu-star~', '*')
      .replaceAll('~ttu-dend~', '.')
      .replaceAll('~ttu-spc~', ' ');
  }

  protected static getBookFileName(
    book: Omit<BooksDbBookData, 'id'> | File,
    existingFilename?: string
  ) {
    if (book instanceof File) {
      return book.name;
    }

    if (existingFilename) {
      const { characters, lastBookModified, lastBookOpen } =
        BaseStorageHandler.getBookMetadata(existingFilename);

      return `bookdata_${exporterVersion}_${currentDbVersion}_${
        characters ||
        BaseStorageHandler.getBookCharacters(book.characters || 0, book.sections || [])
      }_${book.lastBookModified || lastBookModified || 0}_${
        book.lastBookOpen || lastBookOpen || 0
      }.zip`;
    }

    return `bookdata_${exporterVersion}_${currentDbVersion}_${BaseStorageHandler.getBookCharacters(
      book.characters || 0,
      book.sections || []
    )}_${book.lastBookModified || 0}_${book.lastBookOpen || 0}.zip`;
  }

  protected static getProgressFileName(progress: BooksDbBookmarkData | File) {
    return progress instanceof File
      ? progress.name
      : `progress_${exporterVersion}_${currentDbVersion}_${progress.lastBookmarkModified || 0}_${
          progress.progress || 0
        }.json`;
  }

  protected static getAudioBookFileName(audioBook: BooksDbAudioBook | File) {
    return audioBook instanceof File
      ? audioBook.name
      : `${FilePrefix.AUDIO_BOOK}${exporterVersion}_${currentDbVersion}_${audioBook.lastAudioBookModified}_${audioBook.playbackPosition}.json`;
  }

  protected static getSubtitleDataFileName(data: BooksDbSubtitleData | File) {
    return data instanceof File
      ? data.name
      : `${FilePrefix.SUBTITLE}${exporterVersion}_${currentDbVersion}_${data.lastSubtitleDataModified}_${data.subtitleData.subtitles.length}.json`;
  }

  protected static async getCoverFileName(cover: Blob) {
    const type = (await BaseStorageHandler.determineImageExtension(cover)) || 'jpeg';

    return `cover_${exporterVersion}_${currentDbVersion}.${type}`;
  }

  /**
   * The file with this prefix to read: the newest by the time in its name, so a leftover older file
   * (a failed delete, two devices racing) isn't read. Covers have no time.
   */
  static findFile<T extends { name: string }>(files: T[], prefix: string) {
    const matching = files.filter((file) => file.name.startsWith(prefix));
    const timePart = prefix === 'bookdata_' ? 4 : 3;

    if (prefix === 'cover_') return matching[0];

    const time = (file: T) => +file.name.split('_')[timePart] || 0;

    return matching.reduce<T | undefined>(
      (newest, file) => (!newest || time(file) > time(newest) ? file : newest),
      undefined
    );
  }

  protected static getBookMetadata(filename: string) {
    const parts = filename.split('_').map((part) => part.replace(/\.zip$/, ''));

    return {
      exporterVersion: +parts[1],
      dbVersion: +parts[2],
      characters: +parts[3],
      lastBookModified: +parts[4],
      lastBookOpen: +parts[5]
    };
  }

  protected static getProgressMetadata(filename: string) {
    const parts = filename.split('_').map((part) => part.replace(/\.json$/, ''));

    return {
      exporterVersion: +parts[1],
      dbVersion: +parts[2],
      lastBookmarkModified: +parts[3],
      progress: +parts[4]
    };
  }

  protected static getReadingGoalsMetadata(filename: string) {
    const parts = filename.split('_').map((part) => part.replace(/\.json$/, ''));

    return {
      exporterVersion: +parts[1],
      dbVersion: +parts[2],
      lastGoalModified: +parts[3]
    };
  }

  protected static getAudioBookMetadata(filename: string) {
    const parts = filename.split('_').map((part) => part.replace(/\.json$/, ''));

    return {
      exporterVersion: +parts[1],
      dbVersion: +parts[2],
      lastAudioBookModified: +parts[3],
      playbackPosition: +parts[4]
    };
  }

  protected static getSubtitleDataMetadata(filename: string) {
    const parts = filename.split('_').map((part) => part.replace(/\.json$/, ''));

    return {
      exporterVersion: +parts[1],
      dbVersion: +parts[2],
      lastSubtitleDataModified: +parts[3],
      subtitleCount: +parts[4]
    };
  }

  private static async determineImageExtension(cover: Blob) {
    if (cover.type) {
      return cover.type.replace('image/', '') || 'jpeg';
    }

    let buffer: Uint8Array;

    try {
      if (typeof cover.arrayBuffer === 'function') {
        buffer = new Uint8Array(await cover.arrayBuffer());
      } else {
        buffer = await this.readBufferForBlob(cover);
      }

      const magicBytes = buffer.slice(0, 4);

      let hexSignature = '';

      for (let index = 0, { length } = magicBytes; index < length; index += 1) {
        hexSignature += magicBytes[index].toString(16);
      }

      switch (true) {
        case /^89504e47/.test(hexSignature):
          return 'png';
        case /^47494638/.test(hexSignature):
          return 'gif';
        case /^424d/.test(hexSignature):
          return 'bmp';
        case /^52494646/.test(hexSignature):
          return 'webp';
        default:
          return 'jpeg';
      }
    } catch (_error) {
      return 'jpeg';
    }
  }

  private static readBufferForBlob(blob: Blob): Promise<Uint8Array> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.addEventListener('load', () => {
        resolve(new Uint8Array(reader.result as ArrayBuffer));
      });

      reader.addEventListener('error', () => {
        reject(new Error(`Error reading Blob`));
      });

      reader.readAsArrayBuffer(blob);
    });
  }
}
