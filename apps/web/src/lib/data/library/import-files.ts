/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * The library's Import (routes/manage/+page.svelte): files, game folders, Windows and installed
 * games, and under the Calibre source the server's import queue. The page keeps the progress bar
 * and passes it in as `page`.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
import SeriesSuggestionsDialog from '$lib/components/library/series-suggestions-dialog.svelte';
import MessageDialog from '$lib/components/message-dialog.svelte';
import NativeGameDialog from '$lib/components/vn/native-game-dialog.svelte';
import WindowsGameDialog from '$lib/components/vn/windows-game-dialog.svelte';
import { currentAccount, hasPermission } from '$lib/data/account/account';
import { dialogManager } from '$lib/data/dialog-manager';
import { addImportsToHome } from '$lib/data/library/library-home';
import { saveSeriesOverrides, seriesForTitle } from '$lib/data/library/series-overrides';
import { logger } from '$lib/data/logger';
import { importMokuroFiles } from '$lib/data/manga/mokuro';
import {
  isFinished,
  uploadToCalibre,
  waitForImportJobs,
  type CalibreImportJob
} from '$lib/data/remote/calibre-import';
import { GDriveStorageHandler } from '$lib/data/storage/handler/gdrive-handler';
import { ServerStorageHandler } from '$lib/data/storage/handler/server-handler';
import { getStorageHandler } from '$lib/data/storage/storage-handler-factory';
import { asksBeforeVnUpload, StorageKey } from '$lib/data/storage/storage-types';
import { storageSource$ } from '$lib/data/storage/storage-view';
import {
  cacheStorageData$,
  database,
  fileCountData$,
  readingGoalsMergeMode$,
  replicationSaveBehavior$,
  statisticsMergeMode$
} from '$lib/data/store';
import {
  vnsKeptOnDevice,
  vnUploadQuestion,
  vnFolders,
  vnZipFiles,
  zipVnFolder,
  type VnUpload
} from '$lib/data/vn/vn-upload';
import { isVn, vnInfo } from '$lib/data/vn/vn';
import { desktopGames } from '$lib/data/vn/native-games';
import { pickedGame } from '$lib/data/vn/windows-install';
import { formatList, formatOf } from '$lib/functions/file-loaders/formats';
import type { LoadData } from '$lib/functions/file-loaders/types';
import { importData } from '$lib/functions/replication/replicator';
import { replicationProgress$ } from '$lib/functions/replication/replication-progress';
import { pluralize } from '$lib/functions/utils';

/** The library page's progress bar and book list, which the import runs under. */
export interface ImportPage {
  operationAllowed(): boolean;
  initializeReplicationProgressData(): void;
  resetProgress(): void;
  showError(title: string, message: string, fallbackMessage: string): void;
  /** The Cancel button's title. */
  setCancelTooltip(tooltip: string): void;
  /** Read after initializeReplicationProgressData, which makes a new one. */
  cancelSignal(): AbortSignal;
  bookCards(): BookCardProps[] | undefined;
}

export async function onFilesChange(page: ImportPage, fileList: FileList | File[]) {
  if (!page.operationAllowed()) {
    return;
  }

  page.setCancelTooltip(`Cancels the current Import\nAlready imported data will not be deleted`);

  page.initializeReplicationProgressData();

  // Unpacked game folders become one visual novel each, like a ZIP of them.
  const { games, rest } = vnFolders(Array.from(fileList));
  const windowsGame = games.length ? undefined : pickedGame(rest);

  // The desktop app plays games from where they are installed, which only its own dialog can tell.
  if (windowsGame) {
    page.resetProgress();
    if (desktopGames()) openInstalledGame(undefined, page.bookCards());
    else openWindowsGame(undefined, windowsGame);
    return;
  }

  const toCalibre = storageSource$.getValue() === StorageKey.CALIBRE;
  const files = rest.filter((f) => ['book', 'manga'].includes(formatOf(f.name)?.kind ?? ''));
  // A .mokuro beside its CBZ is that manga's text (mokuro.ts); Calibre takes it on the book's page.
  const mokuroFiles = toCalibre ? [] : rest.filter((f) => formatOf(f.name)?.kind === 'mokuro');
  // Only files picked or dropped on their own: a folder's other files (covers, .opf) are expected.
  const skipped: SkippedFile[] = rest
    .filter((f) => !files.includes(f) && !mokuroFiles.includes(f))
    .filter((f) => !f.webkitRelativePath?.includes('/'))
    .map(({ name }) => ({
      name,
      reason:
        formatOf(name)?.kind === 'mokuro'
          ? 'add manga text on the manga’s page'
          : 'unsupported format'
    }));
  const errorTitle = 'Bookimport failed';

  if (!files.length && !games.length) {
    page.resetProgress();

    page.showError(
      errorTitle,
      `File(s) must be ${formatList(['book', 'manga'])}${skippedText(skipped)}`,
      ''
    );
    return;
  }

  if (toCalibre) {
    await addFilesToCalibre(
      page,
      [...files, ...(await Promise.all(games.map(zipVnFolder)))],
      skipped
    );
    return;
  }

  const importedTitles: string[] = [];
  const keepOnDevice = asksBeforeVnUpload(storageSource$.getValue())
    ? await vnsKeptOnDevice(
        storageSource$.getValue(),
        [...(await vnZipFiles(files)), ...games].map(({ name, size }) => ({ name, size })),
        askVnUpload
      )
    : undefined;

  const error = await importData(
    document,
    getStorageHandler(
      window,
      storageSource$.getValue(),
      '',
      storageSource$.getValue() === StorageKey.BROWSER,
      cacheStorageData$.getValue(),
      replicationSaveBehavior$.getValue(),
      statisticsMergeMode$.getValue(),
      readingGoalsMergeMode$.getValue()
    ),
    [...files, ...games],
    page.cancelSignal(),
    fileCountData$.getValue(),
    importedTitles,
    keepOnDevice
  ).catch((catchedError) => catchedError.message);
  const textError = mokuroFiles.length ? await importMokuroFiles(mokuroFiles, importedTitles) : '';

  addImportsToHome(importedTitles);
  page.resetProgress();

  if (error) {
    page.showError(errorTitle, error, 'Error(s) occurred during bookimport');
  } else if (textError || skipped.length) {
    // One dialog: a second would replace the first.
    const message = [
      textError,
      skipped.length ? `Some files were skipped${skippedText(skipped)}` : ''
    ]
      .filter(Boolean)
      .join('\n\n');

    page.showError(textError ? errorTitle : 'Some files were skipped', message, message);
  }
}

export interface SkippedFile {
  name: string;
  reason: string;
}

/** ": a.pdf, b.docx (unsupported format) and 3 more", or nothing: the first 10 names by reason. */
export function skippedText(skipped: SkippedFile[]) {
  if (!skipped.length) {
    return '';
  }

  const shown = skipped.slice(0, 10);
  const reasons = [...new Set(shown.map((file) => file.reason))];
  const more = skipped.length - shown.length;

  return `: ${reasons
    .map(
      (reason) =>
        `${shown
          .filter((file) => file.reason === reason)
          .map((file) => file.name)
          .join(', ')} (${reason})`
    )
    .join('; ')}${more ? ` and ${more} more` : ''}`;
}

/**
 * Import → Windows game: the dialog copies the folder, this adds the game to the library.
 * `server`: the title of a game on the server to install instead (server-games.ts); `dropped`: a
 * game's files already picked (pickedGame).
 */
export function openWindowsGame(
  server?: string,
  dropped?: { name: string; files: Record<string, File> }
) {
  dialogManager.dialogs$.next([
    {
      component: WindowsGameDialog as any,
      props: { save: saveWindowsGame, server, dropped, refresh: refreshLibrary },
      disableCloseOnClick: true
    }
  ]);
}

/**
 * Import → Installed game (desktop app): a game installed here, played natively.
 * `title`: the server game it is, so both are one entry. `cards`: the library, to scan a folder
 * of games against.
 */
export function openInstalledGame(title?: string, cards?: BookCardProps[]) {
  dialogManager.dialogs$.next([
    {
      component: NativeGameDialog as any,
      props: { save: saveWindowsGame, title, cards, refresh: refreshLibrary },
      disableCloseOnClick: true
    }
  ]);
}

/** A game's files went to the server: lists it. */
const refreshLibrary = () =>
  database.dataListChanged$.next(getStorageHandler(window, storageSource$.getValue(), ''));

/**
 * A Windows game is only ever in this browser: under a cloud or Calibre source it is kept on
 * this device like a visual novel kept off the cloud (BaseStorageHandler.keepOnDevice).
 * Refuses a title another book or visual novel has: saving would replace that one.
 */
async function saveWindowsGame(...books: LoadData[]) {
  if (!books.length) return;

  const handler = getStorageHandler(window, storageSource$.getValue(), '');

  for (const { title } of books) {
    const stored = await database.getDataByTitle(title);

    if (stored?.elementHtml && !(isVn(stored) && vnInfo(stored).engine === 'vnbox')) {
      throw new Error(`“${title}” is already another title in your library: change the name.`);
    }
  }
  for (const book of books) {
    if (handler instanceof GDriveStorageHandler || handler instanceof ServerStorageHandler) {
      await handler.keepOnDevice(book);
    } else {
      await getStorageHandler(
        window,
        StorageKey.BROWSER,
        undefined,
        true,
        cacheStorageData$.getValue(),
        replicationSaveBehavior$.getValue()
      ).saveBook(book, false, false);
    }
  }

  addImportsToHome(books.map((book) => book.title));
  database.dataListChanged$.next(handler);
}

/** Asks whether visual novels go up to Google Drive; true = upload (vn-upload.ts). */
export function askVnUpload(games: VnUpload[]) {
  return new Promise<boolean>((resolve) => {
    dialogManager.dialogs$.next([
      {
        component: ConfirmDialog,
        props: {
          ...vnUploadQuestion(games),
          confirmLabel: 'Upload',
          cancelLabel: 'Keep on this device',
          resolver: (wasCanceled: boolean) => resolve(!wasCanceled)
        },
        disableCloseOnClick: true
      }
    ]);
  });
}

/** The selected visual novels' sizes, from this browser's copies */
export async function vnSizes(titles: string[]) {
  return Promise.all(
    titles.map(async (name) => {
      const data = await database.getDataByTitle(name);

      return {
        name,
        size: Object.values(data ? await database.getBlobs(data) : {}).reduce(
          (sum, blob) => sum + blob.size,
          0
        )
      };
    })
  );
}

/**
 * Not part of upstream: under the Calibre source, imported files are added to the Calibre
 * library by the server's import queue (data/remote/calibre-import.ts), which skips books
 * already there. The library is refreshed once they are in the catalog.
 */
async function addFilesToCalibre(page: ImportPage, files: File[], skipped: SkippedFile[]) {
  if (!hasPermission(currentAccount(), 'import')) {
    page.resetProgress();
    page.showError(
      'Adding to Calibre failed',
      currentAccount()
        ? 'This account may not add books to Calibre. Ask an admin for the "Add books" permission.'
        : 'Sign in (Settings → Account, on the HTTPS address) to add books to Calibre',
      ''
    );
    return;
  }

  page.setCancelTooltip('Stops uploading\nBooks already uploaded are still added to Calibre');
  replicationProgress$.next({ progressBase: 1, maxProgress: files.length * 2 });

  const ids: string[] = [];
  const failures: string[] = [];
  let jobs: CalibreImportJob[] = [];

  for (const file of files) {
    if (page.cancelSignal().aborted) {
      break;
    }

    try {
      ids.push((await uploadToCalibre(file, page.cancelSignal())).id);
    } catch (error: any) {
      if (error.name === 'AbortError') {
        break;
      }
      failures.push(error.message);
      // The import service isn't running: the other files would only repeat it.
      if (error.status === 502) {
        break;
      }
    }

    replicationProgress$.next({ progressToAdd: 1 });
  }

  if (ids.length) {
    let finished = 0;

    try {
      jobs = await waitForImportJobs(ids, (current) => {
        const now = current.filter(isFinished).length;

        replicationProgress$.next({ progressToAdd: now - finished });
        finished = now;
      });
    } catch (error: any) {
      failures.push(error.message);
    }
  }

  page.resetProgress();

  const added = jobs.filter((job) => job.state === 'added');
  const duplicates = jobs.filter((job) => job.state === 'duplicate');

  jobs
    .filter((job) => job.state === 'failed')
    .forEach((job) => failures.push(`${job.name}: ${job.error}`));

  let books = page.bookCards() ?? [];

  if (added.length) {
    const handler = getStorageHandler(window, storageSource$.getValue(), '');

    handler.clearData();

    try {
      books = await handler.getBookList();
    } catch (error: any) {
      failures.push(error.message);
    }
    database.dataListChanged$.next(handler);
  }

  const addedCards = added.flatMap((job) => {
    // Games unpacked into the visual novel folder have no Calibre id.
    const card =
      job.calibreId !== undefined && books.find((book) => book.calibreId === job.calibreId);

    return card ? [card] : [];
  });
  const newTitles = addedCards.filter((card) => !card.series).map((card) => card.title);

  addImportsToHome(addedCards.map((card) => card.title));

  await offerSeriesForImports(page, books, newTitles);

  if (failures.length || duplicates.length || skipped.length) {
    const summary = [
      added.length ? `Added ${pluralize(added.length, 'book')}.` : '',
      skipped.length ? `Skipped${skippedText(skipped)}.` : '',
      duplicates.length
        ? `Already in Calibre: ${duplicates.map((job) => job.name).join(', ')}.`
        : '',
      failures.length ? `Failed: ${failures.join(', ')}` : ''
    ]
      .filter(Boolean)
      .join(' ');

    logger.warn(summary);
    dialogManager.dialogs$.next([
      { component: MessageDialog, props: { title: 'Adding to Calibre', message: summary } }
    ]);
  }
}

/** Asks to add each imported book to the existing series its title names, if any. */
async function offerSeriesForImports(
  page: ImportPage,
  libraryBooks: BookCardProps[],
  titles: string[]
) {
  const suggestions = titles
    .map((title) => ({ title, series: seriesForTitle(libraryBooks, title) }))
    .filter((suggestion) => suggestion.series);

  if (!suggestions.length) {
    return;
  }

  // One dialog for the whole import, not one per book.
  const changes = await new Promise<Record<string, string>>((resolver) => {
    dialogManager.dialogs$.next([
      {
        component: SeriesSuggestionsDialog,
        props: { suggestions, resolver },
        disableCloseOnClick: true
      }
    ]);
  });

  if (!Object.keys(changes).length) {
    return;
  }

  try {
    await saveSeriesOverrides(changes);
    database.dataListChanged$.next(getStorageHandler(window, storageSource$.getValue(), ''));
  } catch (error: any) {
    page.showError('Adding to series failed', error.message, '');
  }
}
