<script lang="ts">
  /**
   * Visual novel player (not part of upstream): the engine runs in a same-origin frame,
   * CONscripter for ONScripter games (static/vn/player.html) or VNBox for Windows games
   * (static/vn/vnbox.html, windows-game.ts); its text hook sends the text the game shows,
   * which the frame lays invisibly over the game for Yomitan and counts for progress and
   * statistics (vn-text.ts); the lines it keeps fill the Backlog beside the game (optional). Saves of
   * ONScripter games on a synced source sync through vnsaves.json in the game's folder
   * (sync-files.ts); so do Windows games' save files (vn-save-store.ts: pulled before the game
   * starts, pushed when the tab is hidden or the game closes).
   */
  import { noteReading } from '$lib/data/social/social';
  import { readingActivity } from '$lib/data/reader/reader-hooks';
  import { isPluginEnabled } from '$lib/plugins';
  import { onDestroy, onMount, tick } from 'svelte';
  import { bookContent, damagedBookText } from '$lib/data/book-content';
  import { goto } from '$app/navigation';
  import { Capacitor } from '@capacitor/core';
  import { page } from '$lib/data/page-store';
  import ReaderSheet from '$lib/components/book-reader/reader-sheet.svelte';
  import ReaderMoreList from '$lib/components/book-reader/reader-more-list.svelte';
  import { fullscreenManager } from '$lib/data/fullscreen-manager';
  import { database, startDayHoursForTracker$, statisticsEnabled$ } from '$lib/data/store';
  import { context, externalHandler, handler, watchReturn } from '$lib/data/sync/media-sync';
  import { pagePath } from '$lib/data/env';
  import { desktopGames } from '$lib/data/vn/native-games';
  import { clearVnStarting, markVnStarting } from '$lib/data/vn/vn-start-guard';
  import { logger } from '$lib/data/logger';
  import {
    encodePath,
    fromBase64,
    hashPage,
    newerSaveEngine,
    vnCacheName,
    vnKeepDeclined,
    declineVnKeep,
    parseVnPage,
    vnBookmark,
    vnInfo,
    type VnLine,
    type VnInfo,
    type VnSaves
  } from '$lib/data/vn/vn';
  import {
    loadVnReading,
    VnReadingSaver,
    vnSyncs,
    vnTextSource,
    type VnReading
  } from '$lib/data/vn/vn-text';
  import {
    fittedTuning,
    hasWindowsGame,
    loadVnboxTuning,
    saveVnboxTuning,
    vnboxPlayerUrl,
    approveHook,
    hookApproved,
    vnboxErrorText,
    vnboxSavesText,
    windowsGameBlocker,
    windowsGameBlockerText
  } from '$lib/data/vn/windows-game';
  import type { BooksDbBookData } from '$lib/data/database/books-db/versions/books-db';
  import type { BaseStorageHandler } from '$lib/data/storage/handler/base-handler';
  import type { BrowserStorageHandler } from '$lib/data/storage/handler/browser-handler';
  import { StorageDataType, StorageKey } from '$lib/data/storage/storage-types';
  import { AutoReplicationType } from '$lib/functions/replication/replication-options';
  import { replicateData } from '$lib/functions/replication/replicator';
  import { vnFolderSize } from '$lib/functions/file-loaders/vn/load-vn';
  import { formatPageTitle } from '$lib/functions/format-page-title';
  import AnkiWatcher from '$lib/components/dictionary/anki-watcher.svelte';
  import { lineAudio, newestLineAudio, stopLineAudio } from '$lib/data/vn/line-audio';
  import VnboxTuning from '$lib/components/vn/vnbox-tuning.svelte';
  import VnboxDiscs from '$lib/components/vn/vnbox-discs.svelte';
  import VnBacklog from '$lib/components/vn/vn-backlog.svelte';
  import VnSavesSheet from '$lib/components/vn/vn-saves.svelte';
  import VnBar from '$lib/components/vn/vn-bar.svelte';
  import VnRail from '$lib/components/vn/vn-rail.svelte';
  import { VnSaveSync, vnSaveAreas } from '$lib/data/vn/vn-save-store';
  import { syncVnHook } from '$lib/data/vn/vn-hook-sync';
  import { dialogManager } from '$lib/data/dialog-manager';
  import WindowsGameDialog from '$lib/components/vn/windows-game-dialog.svelte';
  import VnboxHooks from '$lib/components/vn/vnbox-hooks.svelte';
  import { hookCleaner, type HookCleanup } from '$lib/data/vn/hook-cleanup';
  import { readVnScreen, screenTextOff$, stopVnOcr } from '$lib/data/vn/vn-ocr';
  import LookupPopup from '$lib/components/dictionary/lookup-popup.svelte';
  import {
    builtInLookups$,
    profileOptions,
    yomitanOptions$
  } from '$lib/data/dictionary/dictionary';
  import { scanModifierKeys } from '$lib/functions/dictionary/scan';
  import {
    ankiEnabled$,
    ankiSentenceField$,
    ankiVnAudio$,
    ankiVnScreenshot$,
    noteSentence,
    vnLineFor,
    type AnkiNote
  } from '$lib/data/dictionary/anki';
  import { serverConnected, serverFetch } from '$lib/data/remote/server-connect';
  import { writableBooleanLocalStorageSubject } from '$lib/data/internal/writable-boolean-local-storage-subject';
  import { padStep, watchGamepads, type PadAction } from '$lib/data/vn/vn-gamepad';
  import { vnLandscape } from '$lib/data/vn/vn-landscape';

  /** The Backlog sidebar beside the game (not on portrait phones); hovering the game's own text works without it. */
  const showText$ = writableBooleanLocalStorageSubject()('vnTextPanel', false);
  /** Furigana drawn by the game; off, the readings are still in the overlay. */
  const furigana$ = writableBooleanLocalStorageSubject()('vnFurigana', true);
  /** The whole text at once instead of the game's text speed. */
  const instantText$ = writableBooleanLocalStorageSubject()('vnInstantText', false);
  /** The touch rail's big Menu, Skip and Full screen buttons (landscape); folded, its handle. */
  const railOpen$ = writableBooleanLocalStorageSubject()('vnRailOpen', true);

  let book: BooksDbBookData | undefined;
  let frame: HTMLIFrameElement | undefined;
  let frameLoaded = false;
  let lookupPopup: LookupPopup | undefined;
  let lines: VnLine[] = [];
  let ended = false;
  let reading: VnReading | undefined;
  // Counting starts at the first line, so a title screen adds nothing (VnReading's clock).
  let statsPaused = false;
  /** The game's text source and frame (CONscripter or VNBox) */
  $: info = book && vnInfo(book);
  $: source = info && vnTextSource(info, onText);
  $: windows = info?.engine === 'vnbox';
  /** The desktop app plays Windows games natively too (native-games.ts, /hook?native=) */
  const native = !!desktopGames();
  const playNatively = () => goto(`${pagePath}/hook?native=${book!.id}`);
  /** Why a Windows game can't start here: a phone, an older browser, or no game files */
  let blocked: string | undefined;
  /** A Windows game's text hook script, as a URL VNBox can fetch */
  let hookUrl: string | undefined;
  /** A saved hook script this browser hasn't agreed to run: the game waits for the reader's answer. */
  let unapprovedHook: string | undefined;
  /** A Windows game's VNBox settings from the Tuning sheet; a new value restarts the game. */
  let tuning = '';
  let showTuning = false;
  /** The Backlog sheet (portrait phones; elsewhere it opens the sidebar) */
  let showBacklog = false;
  let backlogSide: HTMLElement | undefined;
  let showHooks = false;
  /** The Saves sheet; the game is stopped while it is open. */
  let showSaves = false;
  /** A Windows game's text cleanup, run on hooked lines in vnbox.js (`clean`) */
  let hookCleanup: HookCleanup = {};
  $: cleanLine = hookCleaner(hookCleanup);
  /** The frame waits for load(): a Windows game's address depends on it. */
  let loaded = false;
  $: playerUrl =
    loaded && info && source && !blocked && !unapprovedHook
      ? windows
        ? vnboxPlayerUrl(info, hookUrl, tuning)
        : `${pagePath}/vn/${source.player}`
      : undefined;
  /** CONscripter version of this build, stamped on uploaded saves. */
  let engineVersion: string | undefined;
  /** Set when synced saves were written by a newer engine than this one. */
  let newerEngine: string | undefined;
  let local: BrowserStorageHandler;
  let external: BaseStorageHandler | undefined;
  let saver: VnReadingSaver | undefined;
  let started = false;
  /** vnsaves.json sync of this game's saves (vn-save-store.ts), from load() */
  let saveSync: VnSaveSync | undefined;
  /** Why a Windows game's saves don't sync */
  let savesNote: string | undefined;
  /** The "Screen text stopped" notice was dismissed; the Hooks sheet still says it. */
  let screenTextOffSeen = false;
  /** VNBox can't store saves right now; it clears when a retry works */
  let savesFailing: string | undefined;
  /** This game's files are missing here: the import dialog can add them to this record. */
  let missingFiles = false;
  /** This browser can't turn the phone: the reader is asked to (vn-landscape.ts). */
  let turnNote = false;
  let landscape: ReturnType<typeof vnLandscape> | undefined;

  // The player holds taps on its text for the built-in dictionary only while it is on, and keeps
  // the scan modifier over its text from the game (vnbox.js): the built-in one's, else Yomitan's
  // default Shift (the extension's settings can't be read).
  $: if (frameLoaded && frame?.contentWindow) {
    (frame.contentWindow as any).textTap = $builtInLookups$ ? textTap : null;
    (frame.contentWindow as any).scanKeys =
      $builtInLookups$ && $yomitanOptions$
        ? scanModifierKeys(profileOptions($yomitanOptions$).scanning.inputs)
        : ['Shift'];
  }

  /** A tap on the game's text (frame coordinates): true when it found a word. */
  function textTap(x: number, y: number) {
    const box = frame?.getBoundingClientRect();
    return !!box && !!lookupPopup?.tapAt(x + box.left, y + box.top);
  }
  /** A server game over 10 MB asks before its files are kept in the browser. */
  let keepAsk: { size: string; answer: (keep: boolean) => void } | undefined;
  let showMore = false;
  /** Bumped to load the player frame again (Tuning's restart) */
  let restarts = 0;
  /** The engine's skip mode, as it reports it (consMode) */
  let skipping = false;
  /** For the progress line: characters read, and today */
  let readCharacters = 0;
  let todayCharacters = 0;

  $: percent = book?.characters ? Math.min(100, (readCharacters / book.characters) * 100) : 0;
  $: place = book?.characters
    ? `Visual novel · ${readCharacters.toLocaleString('en')} / ${book.characters.toLocaleString('en')} chars · ${Math.floor(percent)}%${todayCharacters ? ` · +${todayCharacters.toLocaleString('en')} today` : ''}`
    : `Visual novel${readCharacters ? ` · ${readCharacters.toLocaleString('en')} chars${todayCharacters ? ` · +${todayCharacters.toLocaleString('en')} today` : ''}` : ''}`;
  // One reader side panel: the Backlog (More, gamepad Y) is the sidebar wherever it shows.
  $: if (showBacklog && !matchMedia('(orientation: portrait) and (max-width: 767px)').matches) {
    showBacklog = false;
    showText$.next(true);
    tick().then(() => backlogSide?.focus());
  }
  $: moreList = [
    fullscreenManager.fullscreenEnabled && {
      label: 'Full screen',
      onclick: () => {
        showMore = false;
        toggleFullscreen();
      }
    },
    windows &&
      !blocked && {
        label: 'Tuning',
        onclick: () => {
          showMore = false;
          showTuning = true;
        }
      },
    windows &&
      !blocked && {
        label: 'Hooks',
        onclick: () => {
          showMore = false;
          showHooks = true;
        }
      },
    !blocked && {
      label: 'Backlog',
      onclick: () => {
        showMore = false;
        showBacklog = true;
      }
    },
    windows && native && { label: 'Play natively', onclick: playNatively },
    { label: 'Saves (stops the game)', onclick: openSaves },
    { label: 'Statistics', onclick: openStatistics }
  ].filter(Boolean) as { label: string; onclick: () => void }[];
  // What is open, for the plugins (Discord status).
  $: if (book && readCharacters >= 0) {
    readingActivity({
      kind: 'vn',
      title: book.title,
      position: readCharacters,
      characters: book.characters,
      lines: reading?.seen.size
    });
  }

  $: if (started) engineSet('Ruby', $furigana$ ? 1 : 0);
  $: if (started) engineSet('TextSpeed', $instantText$ ? 0 : -1);

  function engineSet(name: string, value: number) {
    (frame?.contentWindow as any)?.engineSet(name, value);
  }

  const syncs = (direction: AutoReplicationType) => vnSyncs(external, direction);

  async function load(id: number) {
    local = handler(StorageKey.BROWSER) as BrowserStorageHandler;
    local.startContext({ id, title: '' });

    const data = await local.getBook();

    if (!data) {
      goto(`${pagePath}/manage`);
      return;
    }
    if (bookContent(data).kind !== 'vn') {
      blocked = damagedBookText;
      return;
    }

    book = data;
    saveSync = new VnSaveSync(
      data.title,
      vnInfo(data),
      data.storageSource,
      (note) => (savesNote = note)
    );
    hookCleanup = vnInfo(data).hookCleanup ?? {};
    // The cleanup as last saved on any device, once its sync file answers.
    syncVnHook(data).then((info) => (hookCleanup = info.hookCleanup ?? {}));
    local.startContext(context(book!));
    data.lastBookOpen = Date.now();
    await local.updateLastRead(data);

    try {
      external = await externalHandler(data);

      if (external) {
        external.startContext(context(book!));

        if (syncs(AutoReplicationType.Down)) {
          const error = await replicateData(
            external,
            local,
            false,
            [context(book!)],
            [StorageDataType.PROGRESS, StorageDataType.STATISTICS]
          );

          if (error) throw new Error(error);
        }

        await external.updateLastRead(data);
      }
    } catch (error: any) {
      // Playing works offline from the browser copy; progress syncs on the next save.
      logger.warn(`Visual novel sync failed: ${error.message}`);
    }

    reading = await loadVnReading(data, vnInfo(data).engine === 'vnbox');
    saver = new VnReadingSaver(data, reading, local, external);
    updateProgress();

    const bookmark = await database.getBookmark(data.id);

    // A game of unknown length (Windows) counts as being read once opened, hooked or not.
    if (!data.characters && !bookmark?.progress) {
      await database.putBookmark(vnBookmark(data.id, reading.read.characters, 0));
    }

    const game = vnInfo(data);

    if (game.engine === 'vnbox') {
      // The OPFS game copy and VNBox's saves must not be evicted.
      navigator.storage?.persist?.();
      // The desktop app ships no VNBox (its player would wait on "Downloading…" for good): native only.
      const blocker = native ? undefined : windowsGameBlocker();

      missingFiles = !native && !blocker && !(await hasWindowsGame(game.folder!));
      blocked = native
        ? 'The desktop app plays Windows games natively, from where they are installed on this computer.'
        : blocker
          ? windowsGameBlockerText[blocker]
          : missingFiles
            ? "This game's files aren't in this browser: it was added on another device. Add its folder, or a ZIP of it on a phone, to play it here; its saves come along when they sync."
            : undefined;
      // Its record (program, hook; no files) goes up with each start, so other devices list
      // the game and open it here to ask for the files instead of failing.
      if ((!missingFiles || native) && external) {
        external
          .saveBook(data, false)
          .catch((error) => logger.warn(`Visual novel sync failed: ${error.message}`));
      }
      tuning = loadVnboxTuning(game.folder!);
      if (!native && !blocker) await useSavedHook(game);
    }
    loaded = true;
    // Opening it plays it: /hook starts it in Wine, its error shows beside its Start the game button.
    if (native && game.engine === 'vnbox') {
      await goto(`${pagePath}/hook?native=${data.id}`, { replaceState: true }).catch((error) => {
        blocked = `The game couldn't start natively: ${error.message}`;
      });
    }
  }

  function useHook(script?: string) {
    if (hookUrl) URL.revokeObjectURL(hookUrl);
    hookUrl = script
      ? URL.createObjectURL(new Blob([script], { type: 'text/javascript' }))
      : undefined;
  }

  /** The game's saved hook, once approved here. A restart calls it too: the Hooks sheet saves to the database only, and a sync can bring a new script. */
  async function useSavedHook({ hook }: VnInfo) {
    const approved = !hook || (await hookApproved(hook));
    useHook(approved ? hook : undefined);
    unapprovedHook = approved ? undefined : hook;
  }

  async function runUnapprovedHook() {
    const script = unapprovedHook!;

    await approveHook(script);
    useHook(script);
    unapprovedHook = undefined;
  }

  function updateProgress() {
    if (!reading) return;
    readCharacters = reading.read.characters;
    todayCharacters = reading.today($startDayHoursForTracker$);
  }

  /** /v with a Windows game's files missing: the import dialog copies them in for this record. */
  function addGameFolder() {
    dialogManager.dialogs$.next([
      {
        component: WindowsGameDialog as any,
        props: {
          existing: book!.title,
          added: () => {
            missingFiles = false;
            blocked = undefined;
          }
        },
        disableCloseOnClick: true
      }
    ]);
  }

  /**
   * Games served by URL over 10 MB can be kept in the browser (Cache API, HTTPS only). The game
   * never waits for the question: it starts uncached, and "Keep files" applies from the next launch.
   */
  async function gameCache(base: string | undefined) {
    if (!base || !('caches' in window)) return undefined;

    const name = vnCacheName(book!.title);

    if (await caches.has(name)) return name;
    if (!keepAsk && !vnKeepDeclined(book!.title)) {
      askKeep(base, book!.title, name).catch((error) => logger.warn(error.message));
    }
    return undefined;
  }

  async function askKeep(base: string, title: string, name: string) {
    const size = await vnFolderSize(base).catch(() => 0);

    if (size <= 10 * 1024 * 1024) return;

    const keep = await new Promise<boolean>((answer) => {
      keepAsk = {
        size:
          size >= 1024 ** 3
            ? `${(size / 1024 ** 3).toFixed(1)} GB`
            : `${Math.round(size / 1024 ** 2)} MB`,
        answer
      };
    });

    keepAsk = undefined;

    if (!keep) {
      declineVnKeep(title);
      return;
    }

    // The next launch finds the cache and fills it as the game fetches its files.
    await caches.open(name);
    navigator.storage?.persist?.();
  }

  async function start() {
    if (!book || !info || !source || !reading || !frame?.contentWindow) return;

    const player = frame.contentWindow as any;

    if (windows) {
      await saveSync!.pullWindows();
      // A new frame holds no Ctrl.
      skipping = false;
      startClock();
      markVnStarting(book.id);
      await player.startGame({
        keepLines: $ankiEnabled$ && $ankiVnScreenshot$,
        recordLines: $ankiEnabled$ && $ankiVnAudio$,
        textLines: source.textLines,
        onText: source.onText,
        onScreen: fitScreen,
        clean: (line: string, thread: string) => cleanLine(line, thread),
        readScreen: readVnScreen,
        // The Hooks sheet may have changed them since the page loaded the book.
        ...((game) => ({
          screenText: game.textFrom === 'screen',
          placeText: game.placeText !== false
        }))(vnInfo((await database.getData(book.id)) ?? book))
      });
      started = true;
      return;
    }

    // A delete from the Saves sheet reaches vnsaves.json first, or the game would bring it back.
    await saveSync!.queue;
    const saves = await saveSync!.fetch().catch((error): VnSaves => {
      // Offline: play with this browser's saves.
      logger.warn(`Visual novel save sync failed: ${error.message}`);
      return {};
    });
    engineVersion = await fetch(`${pagePath}/vn/conscripter-version.txt`, { cache: 'no-store' })
      .then((response) => (response.ok ? response.text() : undefined))
      .then((text) => text?.trim())
      .catch(() => undefined);
    newerEngine = engineVersion && newerSaveEngine(saves, engineVersion);
    const cacheName = await gameCache(info.base);

    startClock();
    await player.startGame({
      // Server folder games are fetched by URL; imported ones are blobs.
      files: info.base
        ? Object.fromEntries(info.files.map((path) => [path, `${info.base}${encodePath(path)}`]))
        : await database.getBlobs(book),
      cacheName,
      // A connected server's game files need its token, which a URL can't carry.
      fetchFile: serverConnected ? serverFetch : undefined,
      keepLines: $ankiEnabled$ && $ankiVnScreenshot$,
      recordLines: $ankiEnabled$ && $ankiVnAudio$,
      encoding: info.encoding,
      saveDir: `/save/${hashPage(book.title)}`,
      saves: Object.fromEntries(
        Object.entries(saves).flatMap(([name, file]) => {
          // One bad entry in the synced file must not stop the game starting.
          if (typeof file?.data !== 'string' || typeof file.modified !== 'number') return [];
          try {
            return [[name, { modified: file.modified, bytes: fromBase64(file.data) }]];
          } catch {
            return [];
          }
        })
      ),
      onText: source.onText,
      textLines: source.textLines,
      onSave: (files: Parameters<VnSaveSync['upload']>[0]) =>
        saveSync!.upload(files, engineVersion),
      onMode: (auto: boolean, skip: boolean) => (skipping = skip),
      onExit: () => {
        ended = true;
        pauseClock();
        save(true).catch((error) => logger.warn(error.message));
      }
    });
    started = true;
  }

  /**
   * For a note added to Anki while playing: the screen and sound of the line its sentence was
   * mined from, kept by the player as it was shown, or of the backlog it was mined from. Notes
   * from elsewhere are left alone.
   */
  async function ankiMedia(note: AnkiNote) {
    const player = frame?.contentWindow as any;
    const sentence = noteSentence(note);
    const kept = player?.ankiTexts ? vnLineFor(sentence, player.ankiTexts()) : -1;
    const shown = player?.ankiShownTexts ? vnLineFor(sentence, player.ankiShownTexts()) : -1;

    if (kept < 0 && shown < 0) {
      throw new Error(
        `card left alone, its ${$ankiSentenceField$.trim()} field isn't a line of this game's recent text or backlog`
      );
    }

    const media = await player.ankiMedia(kept, shown, {
      picture: $ankiVnScreenshot$,
      audio: $ankiVnAudio$
    });

    return {
      picture: media.picture,
      audio: await lineAudio(
        media.audio,
        kept >= 0 ? player.ankiTexts()[kept] : sentence,
        newestLineAudio(player, kept)
      )
    };
  }

  const countOptions = () => ({
    statistics: $statisticsEnabled$,
    startDayHours: $startDayHoursForTracker$
  });

  /** The time on the line on screen counts up to now; what comes until resumeClock doesn't. */
  function pauseClock() {
    reading?.pause(countOptions());
    updateProgress();
  }

  function resumeClock() {
    if (!statsPaused && document.visibilityState === 'visible') reading?.resume();
  }

  /** The game starts (again): time counts from its first line on. */
  function startClock() {
    pauseClock();
    reading!.timed = undefined;
    resumeClock();
  }

  /** Input here or in the game: a long lookup is still reading. */
  const onInput = () => reading?.active();

  function onText(text: string, skipped: boolean, readBefore: boolean) {
    if (!reading) return;

    lines = parseVnPage(text);

    const dirty = reading.add(text, skipped || statsPaused, readBefore, countOptions());

    updateProgress();

    if (dirty) saver?.changed();
  }

  /** force: leaving, hiding or restarting the game, which always syncs. */
  async function save(force = false) {
    await saver?.save(force);
  }

  let sentLeaving = false;

  /** What leaving the game sends: its saves, then the "left" status. Once, whichever way out ran. */
  function sendLeaving() {
    if (sentLeaving) return;
    sentLeaving = true;
    if (started) saveSync?.pushWindows();
    readingActivity();
    if (book && reading && isPluginEnabled('social')) {
      noteReading(book.title, reading.read.characters, book.characters, true, 'vn');
    }
  }

  /**
   * Before navigating: on isolated servers it's a full page load (needsFullLoad), no onDestroy.
   * A hung server doesn't hold the reader here: after 10 s we go, and the sends go on behind (a full
   * page load cuts them; what didn't arrive is sent with the next sync or game exit).
   */
  async function finishBeforeNavigating() {
    pauseClock();

    const finished = save(true)
      .catch((error) => logger.warn(error.message))
      .then(() => {
        sendLeaving();
        return saveSync?.queue;
      });

    await Promise.race([finished, new Promise((resolve) => setTimeout(resolve, 10_000))]);
  }

  async function leave() {
    await finishBeforeNavigating();
    await database.deleteLastItem();
    goto(`${pagePath}/manage`);
  }

  function toggleStats() {
    statsPaused = !statsPaused;
    if (statsPaused) pauseClock();
    else resumeClock();
  }

  function toggleSkip() {
    skipping = !skipping;
    engineSet('Skip', skipping ? 1 : 0);
  }

  /** Saves the Tuning sheet's settings and starts the game again with them. */
  async function applyTuning(next: string) {
    showTuning = false;
    pauseClock();
    await save(true).catch((error) => logger.warn(error.message));
    saveVnboxTuning(info!.folder!, next);
    await useSavedHook(vnInfo((await database.getData(book!.id)) ?? book!));
    tuning = next;
    frameLoaded = false;
    started = false;
    restarts += 1;
  }

  /** Stops the game for the Saves sheet; closing the sheet starts it again. */
  async function openSaves() {
    showMore = false;
    saveSync?.pushWindows();
    pauseClock();
    await save(true).catch((error) => logger.warn(error.message));
    frameLoaded = false;
    started = false;
    showSaves = true;
  }

  async function closeSaves() {
    await useSavedHook(vnInfo((await database.getData(book!.id)) ?? book!));
    showSaves = false;
    restarts += 1;
  }

  /** A Windows game's screen took a new size: a game Wine cut off restarts once to keep its own. */
  function fitScreen(width: number, height: number) {
    // VNBox shows its screen: the game started.
    clearVnStarting();
    // Until the restarted frame has started: the old one's sizes are stale.
    const fitted = started && fittedTuning(loadVnboxTuning(info!.folder!), width, height);

    if (!fitted) return;
    if (fitted.restart) applyTuning(fitted.tuning);
    else saveVnboxTuning(info!.folder!, fitted.tuning);
  }

  function openMenu() {
    (frame?.contentWindow as any)?.openMenu();
  }

  $: skipTitle = windows ? 'Skip text (holds Ctrl in the game)' : 'Skip text';
  /**
   * Toggles in the bar, and on portrait phones in a row under it. Menu and Skip only on touch
   * screens (in the rail when landscape); Furigana and Instant text are CONscripter's.
   */
  $: chips = [
    ...(windows
      ? []
      : [
          {
            label: 'Furigana',
            title: 'Furigana in the game (from the next text)',
            on: $furigana$,
            click: () => furigana$.next(!$furigana$)
          },
          {
            label: 'Instant text',
            title: 'Show the whole text at once',
            on: $instantText$,
            click: () => instantText$.next(!$instantText$)
          }
        ]),
    {
      label: 'Menu',
      title: "The game's menu (right-click)",
      on: undefined,
      click: openMenu,
      phone: true
    },
    { label: 'Skip', title: skipTitle, on: skipping, click: toggleSkip, phone: true },
    {
      label: 'Stats',
      title: statsPaused
        ? 'Paused: reading time and characters are not counted'
        : 'Counting reading time and characters',
      on: !statsPaused,
      click: toggleStats
    }
  ];

  function toggleFullscreen() {
    (fullscreenManager.fullscreenElement
      ? fullscreenManager.exitFullscreen()
      : fullscreenManager.requestFullscreen(document.documentElement)
    ).catch((error) => logger.warn(`Full screen failed: ${error.message}`));
  }

  /** Gamepad buttons (vn-gamepad.ts): the page's own actions here, the game's in the frame. */
  function padChange(pressed: PadAction[], released: PadAction[]) {
    const player = frame?.contentWindow as any;
    const { sheets, effects } = padStep(
      {
        more: showMore,
        backlog: showBacklog,
        tuning: showTuning,
        hooks: showHooks,
        saves: showSaves
      },
      pressed,
      released,
      { started, blocked: !!blocked }
    );

    ({ more: showMore, backlog: showBacklog, tuning: showTuning, hooks: showHooks } = sheets);
    for (const effect of effects) {
      if (effect === 'skip') toggleSkip();
      else if (effect === 'fullscreen') toggleFullscreen();
      else if (effect === 'closeSaves') closeSaves();
      else player?.padButton?.(effect.button, effect.down);
    }
  }

  async function openStatistics() {
    await finishBeforeNavigating();
    goto(`${pagePath}/statistics`);
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      pauseClock();
      save(true);
      if (started) saveSync?.pushWindows();
    } else resumeClock();
  }

  /**
   * Back after a minute or more: raises the read count to another device's, as at load, so the next
   * save doesn't send a lower one. Only that: a running game's place is the engine's own (its saves
   * come when it starts), and today's statistics are in `reading`, whose saver adds the other device's.
   */
  async function onReturn(away: number) {
    if (away < 60_000 || !book || !reading || !syncs(AutoReplicationType.Down)) return;

    await save(true);
    // The handler's cache would answer with the place it saw when the game opened.
    external!.clearData(false);

    const error = await replicateData(
      external!,
      local,
      false,
      [context(book)],
      [StorageDataType.PROGRESS]
    ).catch((err: any) => err.message);

    if (error) {
      logger.warn(`Visual novel sync on return failed: ${error}`);
      return;
    }

    const bookmark = await database.getBookmark(book.id);

    reading.read.characters = Math.max(reading.read.characters, bookmark?.exploredCharCount || 0);
    updateProgress();
  }

  // VNBox's lazyfs posts its load errors (a full storage quota above all), vnbox.js a VNBox that
  // isn't there (a build without scripts/vnbox/build.sh): without them the player stays black.
  function frameMessage(event: MessageEvent) {
    if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
    if (
      event.data?.type === 'vnbox-error' &&
      (event.data.source === 'lazyfs' || event.data.source === 'player')
    ) {
      blocked = vnboxErrorText(String(event.data.message ?? ''));
    } else if (event.data?.type === 'vnbox-error' && event.data.source === 'saves') {
      savesFailing = vnboxSavesText(String(event.data.message ?? ''));
    } else if (event.data?.type === 'vnbox-saves-ok') {
      savesFailing = undefined;
    }
  }

  onMount(() => {
    load(Number($page.url.searchParams.get('id'))).catch((error) =>
      logger.error(`Error loading visual novel: ${error.message}`)
    );
    landscape = vnLandscape((show) => (turnNote = show));
    const stopWatchingReturn = watchReturn(onReturn);
    // The frame hides the pads from its engine (overlay.js) but can still read them.
    const stopWatchingPads = watchGamepads(
      () => [
        ...(navigator.getGamepads?.() ?? []),
        ...((frame?.contentWindow as any)?.framePads?.() ?? [])
      ],
      {
        change: padChange,
        cursor: (dx, dy, ms) => (frame?.contentWindow as any)?.padMove?.(dx, dy, ms)
      }
    );

    return () => {
      stopWatchingReturn();
      stopWatchingPads();
      landscape?.stop();
    };
  });

  onDestroy(() => {
    pauseClock();
    save(true);
    sendLeaving();
    if (hookUrl) URL.revokeObjectURL(hookUrl);
    stopVnOcr();
    stopLineAudio();
  });
</script>

<svelte:window
  on:message={frameMessage}
  on:pointermove={onInput}
  on:pointerdown={onInput}
  on:keydown={onInput}
/>

<svelte:head>
  <title>{formatPageTitle(book?.title ?? '')}</title>
</svelte:head>

<svelte:document on:visibilitychange={onVisibilityChange} />

<div
  class="vn-page fixed inset-0 flex flex-col"
  class:vn-bar-hides={playerUrl && !showSaves && !Capacitor.isNativePlatform()}
>
  <VnBar
    title={book?.title ?? ''}
    {place}
    {chips}
    showText={$showText$}
    {showMore}
    onback={leave}
    ontext={() => showText$.next(!$showText$)}
    onfullscreen={toggleFullscreen}
    onmore={() => (showMore = !showMore)}
  />

  {#if keepAsk}
    <div class="vn-keep">
      <p>
        This game is {keepAsk.size}. Keep its files in this browser so it starts quickly from the
        next launch?
      </p>
      <button class="app-button app-button-quiet" on:click={() => keepAsk?.answer(false)}>
        Not now
      </button>
      <button class="app-button app-button-primary" on:click={() => keepAsk?.answer(true)}>
        Keep files
      </button>
    </div>
  {/if}

  <div class="vn-main">
    {#if playerUrl && !showSaves}
      <VnRail
        railOpen={railOpen$}
        {skipping}
        {skipTitle}
        onmenu={openMenu}
        onskip={toggleSkip}
        onfullscreen={toggleFullscreen}
      />
    {/if}
    <!-- The game's own dark ground: part of the content, not the theme -->
    <div class="vn-game" class:vn-game-blocked={blocked || unapprovedHook || showSaves}>
      {#if newerEngine || savesNote || savesFailing || ended || turnNote || ($screenTextOff$ && !screenTextOffSeen)}
        <div class="vn-notices">
          {#if turnNote}
            <div class="vn-notice">
              <p>Turn your phone sideways.</p>
              <button class="app-button app-button-quiet" on:click={() => (turnNote = false)}>
                Dismiss
              </button>
            </div>
          {/if}
          {#if ended}
            <div class="vn-notice"><p>The game has ended.</p></div>
          {/if}
          {#if newerEngine}
            <div class="vn-notice">
              <p>
                Some saves come from a newer engine ({newerEngine}, here {engineVersion}). If one
                doesn't load, ask an admin to update it.
              </p>
              <button
                class="app-button app-button-quiet"
                on:click={() => (newerEngine = undefined)}
              >
                Dismiss
              </button>
            </div>
          {/if}
          {#if $screenTextOff$ && !screenTextOffSeen}
            <div class="vn-notice" role="status">
              <p>Screen text stopped ({$screenTextOff$}).</p>
              <button class="app-button app-button-quiet" on:click={stopVnOcr}>Try again</button>
              <button
                class="app-button app-button-quiet"
                on:click={() => (screenTextOffSeen = true)}
              >
                Dismiss
              </button>
            </div>
          {/if}
          {#if savesFailing}
            <div class="vn-notice" role="alert">
              <p>{savesFailing}</p>
              <button
                class="app-button app-button-quiet"
                on:click={() => (savesFailing = undefined)}
              >
                Dismiss
              </button>
            </div>
          {/if}
          {#if savesNote}
            <div class="vn-notice">
              <p>{savesNote}</p>
              <button class="app-button app-button-quiet" on:click={() => (savesNote = undefined)}>
                Dismiss
              </button>
            </div>
          {/if}
        </div>
      {/if}
      {#if blocked}
        <div class="vn-blocked" role="status">
          <p class="vn-blocked-title">This game can't start here</p>
          <p>{blocked}</p>
          <div class="flex flex-wrap gap-2">
            {#if windows && native}
              <button class="app-button app-button-primary" on:click={playNatively}>
                Play natively
              </button>
            {/if}
            {#if missingFiles}
              <button class="app-button app-button-primary" on:click={addGameFolder}>
                Add the game files
              </button>
            {/if}
            <button class="app-button" on:click={leave}>Back to the library</button>
          </div>
        </div>
      {:else if unapprovedHook}
        <div class="vn-blocked" role="status">
          <p class="vn-blocked-title">Run this game's text hook script?</p>
          <p>
            It wasn't chosen in this browser. A script like this can read your account and API keys,
            so run it only if you or someone you trust saved it for this game.
          </p>
          <pre
            class="max-h-60 w-full overflow-auto whitespace-pre-wrap text-xs">{unapprovedHook}</pre>
          <div class="flex flex-wrap gap-2">
            <button class="app-button app-button-primary" on:click={runUnapprovedHook}>
              Run the script
            </button>
            <button class="app-button" on:click={() => (unapprovedHook = undefined)}>
              Start without it
            </button>
            <button class="app-button" on:click={leave}>Back to the library</button>
          </div>
        </div>
      {:else if showSaves}
        <div class="vn-blocked" role="status"><p>The game is stopped while Saves is open.</p></div>
      {:else if book && playerUrl}
        <AnkiWatcher media={ankiMedia} />
        {#key restarts}
          <iframe
            bind:this={frame}
            class="h-full w-full border-0"
            src={playerUrl}
            title={book.title}
            allow="autoplay; fullscreen"
            on:load={() => {
              if (frame) lookupPopup?.attachFrame(frame);
              // Before the engine's own listeners, which can stop the events.
              ['pointermove', 'pointerdown', 'keydown'].forEach((type) =>
                frame?.contentWindow?.addEventListener(type, onInput, true)
              );
              if (frame?.contentWindow) landscape?.watchFrame(frame.contentWindow);
              frame?.contentDocument?.documentElement.style.setProperty(
                '--accent-color',
                getComputedStyle(document.documentElement).getPropertyValue('--accent-color')
              );
              frameLoaded = true;
              start().catch((error) => logger.error(`Error starting game: ${error.message}`));
            }}
          />
        {/key}
      {/if}
    </div>

    {#if $showText$ && playerUrl && !showSaves}
      <aside class="vn-backlog-side" aria-label="Backlog" tabindex="-1" bind:this={backlogSide}>
        <VnBacklog
          {frame}
          anki={$ankiEnabled$}
          shown={lines}
          ontap={(x, y) => lookupPopup?.tapAt(x, y)}
        />
      </aside>
    {/if}
  </div>
</div>

<LookupPopup
  bind:this={lookupPopup}
  scope=".vn-text"
  screenshot={() => (frame?.contentWindow as any)?.screenCanvas?.() ?? null}
/>

{#if showMore}
  <ReaderSheet title="More" on:close={() => (showMore = false)}>
    {#if windows && !blocked && (info?.discs?.length ?? 0) > 1}
      <VnboxDiscs count={info?.discs?.length ?? 0} {frame} />
    {/if}
    <ReaderMoreList items={moreList} />
  </ReaderSheet>
{/if}

{#if showTuning}
  <ReaderSheet title="Tuning" on:close={() => (showTuning = false)}>
    <VnboxTuning {tuning} {frame} onapply={applyTuning} />
  </ReaderSheet>
{/if}

{#if showBacklog}
  <ReaderSheet title="Backlog" on:close={() => (showBacklog = false)}>
    <VnBacklog
      {frame}
      anki={$ankiEnabled$}
      shown={lines}
      ontap={(x, y) => lookupPopup?.tapAt(x, y)}
    />
  </ReaderSheet>
{/if}

{#if showSaves && book && info}
  <ReaderSheet title="Saves" on:close={closeSaves}>
    <VnSavesSheet
      areas={vnSaveAreas(book.title, info)}
      title={book.title}
      ondelete={(area, paths) => saveSync?.deleted(area, paths)}
    />
  </ReaderSheet>
{/if}

{#if showHooks && book}
  <ReaderSheet title="Hooks" on:close={() => (showHooks = false)}>
    <VnboxHooks
      {frame}
      bookId={book.id}
      cleanup={hookCleanup}
      oncleanup={(next) => (hookCleanup = next)}
    />
  </ReaderSheet>
{/if}

<style>
  .vn-page {
    background: var(--reader-panel-bg);
    color: var(--reader-panel-fg);
    font-family: var(--app-font-ui);
  }

  /* The rail (vn-rail.svelte) beside the game. */
  @media (pointer: coarse) and (orientation: landscape) {
    /* Full screen gives the bar's height to the game; the rail's Full screen button leaves it. */
    :global(:root:fullscreen) .vn-bar-hides :global(.player-bar) {
      display: none;
    }

    .vn-main {
      position: relative;
    }

    .vn-main :global(.vn-rail-open ~ .vn-game) {
      margin-left: 5rem;
    }

    .vn-main :global(.vn-rail:not(.vn-rail-open) ~ .vn-game) {
      margin-left: 2.25rem;
    }
  }

  .vn-keep {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.5rem 1.25rem;
    border-bottom: 1px solid color-mix(in srgb, var(--reader-panel-fg) 16%, transparent);
    font-size: var(--type-body);
  }

  .vn-keep p {
    flex: 1;
  }

  .vn-main {
    display: flex;
    min-height: 0;
    flex: 1;
  }

  .vn-game {
    position: relative;
    min-width: 0;
    flex: 1;
    padding: 1.5rem 0;
    background: #000;
  }

  /* Over the game's top edge, so they never change its size */
  .vn-notices {
    position: absolute;
    z-index: 1;
    top: 0;
    right: 0;
    left: 0;
  }

  .vn-notice {
    display: flex;
    align-items: center;
    gap: 1.5rem;
    padding: 0.6rem 1.25rem;
    border-bottom: 1px solid color-mix(in srgb, var(--reader-panel-fg) 16%, transparent);
    background: var(--reader-panel-bg);
    color: var(--reader-panel-fg);
    font-size: var(--type-small);
  }

  .vn-notice p {
    flex: 1;
  }

  /* A fixed width: opening it resizes the game once, reading never does */
  .vn-backlog-side {
    width: 22rem;
    flex: none;
    overflow-y: auto;
    padding: 0 1.25rem 1rem;
    border-left: 1px solid color-mix(in srgb, var(--reader-panel-fg) 16%, transparent);
    outline: none;
  }

  /* Portrait phones: the game fills the width; the Backlog is More → Backlog's sheet */
  @media (orientation: portrait) and (max-width: 767px) {
    .vn-backlog-side {
      display: none;
    }
  }

  /* No game to show: the page's own paper instead of the game's dark ground. */
  .vn-game-blocked {
    background: none;
  }

  .vn-blocked {
    display: flex;
    height: 100%;
    max-width: 32rem;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 1rem;
    margin: 0 auto;
    padding: 0 1.25rem;
    color: var(--reader-panel-fg);
    font-size: var(--type-body);
    line-height: 1.7;
  }

  .vn-blocked-title {
    font-size: var(--type-h2);
    line-height: 1.3;
  }

  /* Phones held sideways: the game to the edges, a narrower Backlog */
  @media (orientation: landscape) and (max-height: 500px) {
    .vn-game {
      padding: 0;
    }

    .vn-backlog-side {
      width: min(18rem, 40vw);
      padding: 0 0.75rem 0.75rem;
    }
  }
</style>
