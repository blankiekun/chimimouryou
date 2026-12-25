<script lang="ts">
  import AppHeader from '$lib/components/app-header/app-header.svelte';
  import AnkiWatcher from '$lib/components/dictionary/anki-watcher.svelte';
  import { lineAudio, lineAudioWhy, stopLineAudio } from '$lib/data/vn/line-audio';
  import LookupPopup from '$lib/components/dictionary/lookup-popup.svelte';
  import PointBox from '$lib/components/point-box.svelte';
  import {
    ankiConnectUrl$,
    ankiSentenceField$,
    ankiVnAudio$,
    ankiVnScreenshot$,
    noteSentence,
    useForLastNote,
    vnLineFor,
    type AnkiMedia,
    type AnkiNote
  } from '$lib/data/dictionary/anki';
  import { formatDuration, localNetworkDenied } from '$lib/data/discord/discord';
  import { pagePath } from '$lib/data/env';
  import { addImmersionTime } from '$lib/data/stats/immersion-log';
  import { vnLines } from '$lib/data/stats/day-counters';
  import { logger } from '$lib/data/logger';
  import { readingActivity } from '$lib/data/reader/reader-hooks';
  import { startDayHoursForTracker$, statisticsEnabled$ } from '$lib/data/store';
  import { bookContent } from '$lib/data/book-content';
  import type { BooksDbBookData } from '$lib/data/database/books-db/versions/books-db';
  import { noteReading } from '$lib/data/social/social';
  import { StorageDataType, StorageKey } from '$lib/data/storage/storage-types';
  import { context, externalHandler, handler } from '$lib/data/sync/media-sync';
  import { loadVnReading, VnReadingSaver, vnSyncs } from '$lib/data/vn/vn-text';
  import { replicateData } from '$lib/functions/replication/replicator';
  import { isPluginEnabled } from '$lib/plugins';
  import {
    charsPerHour,
    clock,
    editLine,
    hookCleanup$,
    hookAutoPause$,
    hookAutoPauseSeconds$,
    hookFlash$,
    hookFontSize$,
    hookNotes$,
    hookPresets,
    HookSocket,
    hookReverse$,
    hookSocketUrl$,
    hookSocketUrl2$,
    hookTitle$,
    keepSession,
    keptSession,
    lineCount,
    loadLines,
    maxLines,
    maxNotes,
    maxUndo,
    parseHookMessage,
    removeLines,
    saveLines,
    undoLines,
    type HookLine,
    type HookStatus,
    type HookUndo,
    type PomodoroTimer
  } from '$lib/data/vn/texthooker';
  import ReaderSheet from '$lib/components/book-reader/reader-sheet.svelte';
  import HookLines from '$lib/components/vn/hook-lines.svelte';
  import HookSettings from '$lib/components/vn/hook-settings.svelte';
  import NativeGameDialog from '$lib/components/vn/native-game-dialog.svelte';
  import NativeThreads from '$lib/components/vn/native-threads.svelte';
  import NativeOverlayControls from '$lib/components/vn/native-overlay-controls.svelte';
  import NativeScaleControls from '$lib/components/vn/native-scale-controls.svelte';
  import NativeStartOptions from '$lib/components/vn/native-start-options.svelte';
  import { dialogManager } from '$lib/data/dialog-manager';
  import { page } from '$lib/data/page-store';
  import { database } from '$lib/data/store';
  import { hookCleaner, type HookCleanup } from '$lib/data/vn/hook-cleanup';
  import {
    autoThread,
    desktopGames,
    isSavedThread,
    nativeSavesToPull,
    NativeThreads as Threads,
    postOverlayNotice,
    pushNativeSaves,
    rememberNativeGame,
    rememberedNativeGame,
    type NativeHook,
    type NativeMessage,
    type NativeThread
  } from '$lib/data/vn/native-games';
  import { isVn, vnInfo, type LengthFrom } from '$lib/data/vn/vn';
  import { findVnLength, saveVnLength } from '$lib/data/vn/vn-length';
  import { saveVnHook, syncVnHook } from '$lib/data/vn/vn-hook-sync';
  import PomodoroBox from '$lib/components/vn/pomodoro-box.svelte';
  import VnLength from '$lib/components/vn/vn-length.svelte';
  import VnPlace from '$lib/components/vn/vn-place.svelte';
  import {
    ScriptFollower,
    VnScript,
    mergeRanges,
    type ScriptPlace,
    type ScriptRange
  } from '$lib/data/vn/vn-script';
  import MessageDialog from '$lib/components/message-dialog.svelte';
  import { goto } from '$app/navigation';
  import { VnSaveSync } from '$lib/data/vn/vn-save-store';
  import { rankThreads } from '$lib/data/vn/windows-game';
  import { AutoReplicationType } from '$lib/functions/replication/replication-options';
  import { formatPageTitle } from '$lib/functions/format-page-title';
  import { t$, type MessageKey } from '$lib/i18n';
  import { onDestroy, onMount, tick, untrack } from 'svelte';

  /**
   * The texthooker: game text from Textractor, LunaTranslator or agent over a WebSocket on this
   * computer, or pasted, as a list for Yomitan and the built-in lookups. Characters and time go
   * to the book's progress and statistics when the title is a library VN (as on /v), else to the
   * immersion log; the lines stay in this browser.
   * `?native=<book id>` (desktop app): the library's Windows game played natively, its lines from
   * the app's built-in hook (native-games.ts) on the thread picked here instead of a WebSocket.
   * Select mode, undo, notes, presets, Pause and the stats strip follow texthooker-ui (MIT).
   */

  const statusLabels: Record<HookStatus, MessageKey> = {
    connecting: 'hook.status.connecting',
    connected: 'hook.status.connected',
    closed: 'hook.status.closed',
    blocked: 'hook.status.blocked',
    invalid: 'hook.status.invalid',
    off: 'hook.status.off'
  };
  let url = $state(hookSocketUrl$.getValue());
  let title = $state(hookTitle$.getValue());
  let status = $state<HookStatus>('off');
  let status2 = $state<HookStatus>('off');
  const keptLines = loadLines();
  let lines = $state<HookLine[]>(keptLines);
  /** The last line counted: deletes, edits and undo change `lines`, never this, so nothing counts twice. */
  let lastCounted = $state<Pick<HookLine, 'text' | 'at'> | undefined>(keptLines.at(-1));
  let sessionCharacters = $state(0);
  let sessionSeconds = $state(0);
  /** The newest line's characters: its reading time only comes with the next line */
  let untimedCharacters = $state(0);
  const speed = $derived(charsPerHour(sessionCharacters - untimedCharacters, sessionSeconds));
  /** Counted lines this session ({linesRead} for a title not in the library) */
  let sessionLines = 0;
  let list = $state<HTMLOListElement>();
  let lookupPopup = $state<LookupPopup>();
  /** Paused: lines still show, but add nothing to the log or the session */
  let paused = $state(false);
  /** Lines from before this (the page opened, Pause ended) add no time: nobody was reading. */
  let since = $state(Date.now());
  let now = $state(Date.now());
  let pomodoro = $state<PomodoroBox>();
  let pomodoroTimer = $state<PomodoroTimer>({ phase: 'off', left: 0, focusesDone: 0 });
  /** Whose session this is, once the kept one is back: the game played natively, or the WebSocket's */
  let sessionOf: string | undefined;
  let stats = $state<HTMLElement>();
  let strip = $state<HTMLElement>();
  /** Connected, the address form folds to one line; Change opens it again. */
  let changing = $state(false);
  let connectedUrl = $state('');
  const toolName = $derived(
    hookPresets.find((preset) => preset.url === connectedUrl)?.label ?? connectedUrl
  );
  let undo = $state<HookUndo[]>([]);
  let flashId = $state<string>();
  let showSettings = $state(false);
  let showNotes = $state(false);
  /** The last lines as sent, before cleanup: the cleanup's preview and suggestion */
  let raw = $state<string[]>([]);
  let lineSeq = 0;

  const socket = new HookSocket(
    (data) => fromSocket(data, 'ws1'),
    (next) => {
      status = next;
      if (next === 'connected') changing = false;
    },
    localNetworkDenied
  );
  const socket2 = new HookSocket(
    (data) => fromSocket(data, 'ws2'),
    (next) => (status2 = next),
    localNetworkDenied
  );
  let socketCleanup = $state<HookCleanup>(hookCleanup$.getValue());
  let socketClean = hookCleaner(hookCleanup$.getValue());
  const cleanupSubscription = hookCleanup$.subscribe((next) => {
    socketCleanup = next;
    socketClean = hookCleaner(next);
  });

  const idleSeconds = $derived($hookAutoPause$ ? $hookAutoPauseSeconds$ : Infinity);
  /** Seconds on the last line, 0 when its time isn't counted */
  const secondsOnLine = (at: number) =>
    !paused && lastCounted && lastCounted.at >= since
      ? Math.max(0, (at - lastCounted.at) / 1000)
      : 0;
  const onLine = $derived(secondsOnLine(now));
  /** The running gap since the last line, capped like lineCount: shown, logged with the next line */
  const timer = $derived(sessionSeconds + Math.min(idleSeconds, onLine));
  const autoPaused = $derived(onLine >= idleSeconds);

  const gameTitle = () => title.trim() || 'Texthooker';
  /** The library's titles, offered for the WebSocket session's game: one picked, the session counts toward that book. */
  let libraryTitles = $state<string[]>([]);
  const linked = $derived(libraryTitles.includes(title.trim()));
  /** A counted line while its title's link is being looked up, with the hook's own count. */
  type HeldLine = {
    text: string;
    at: number;
    seconds: number;
    characters: number;
    /** Flew past in the game's skip mode */
    skipped: boolean;
  };
  /**
   * One title's link: a library VN's lines count in its progress and statistics (`saver`, as on
   * /v), any other title's in the immersion log. Until `done`, its lines wait in `held`.
   */
  type BookLink = {
    name: string;
    held: HeldLine[];
    saver?: VnReadingSaver;
    /** Follows the lines in the game's own script, when its files here hold one (desktop app) */
    follower?: ScriptFollower;
    /** Lines from before the script was read */
    unplaced: string[];
    scriptDone?: boolean;
    started: boolean;
    done: boolean;
  };
  /** The current title's link; lines from before a title change stay with the old one. */
  let current: BookLink | undefined;
  /** The linked book's place: characters read of its length (0: not known, so no percentage) */
  let place = $state<{ read: number; total: number }>();
  /** The current title's place in its script; the script itself is too big to be reactive */
  let scriptPlace = $state<ScriptPlace>();
  let follower = $state.raw<ScriptFollower>();
  let lengthFrom = $state<LengthFrom>();
  /** The part of the script the length is of, when that is the choice */
  let scriptPart = $state.raw<ScriptRange>();
  let placedLines = 0;
  /**
   * The linked game's script when its files here don't show it: not asked for, wanted at the next
   * start, being read by the game, or not to be had that way
   */
  let packedScript = $state<'packed' | 'wanted' | 'reading' | 'none'>();
  let findingLength = $state(false);
  let lengthNote = $state('');

  function showPlace() {
    const saver = current?.saver;

    place = saver && { read: saver.progress, total: saver.book.characters };
    scriptPlace = current?.follower?.place;
    follower = current?.follower;
    lengthFrom = saver && vnInfo(saver.book).lengthFrom;
    scriptPart = current && partOf(current);
  }

  /** Reads the game's script from its files, then places what was read so far in it. */
  async function openScript(link: BookLink) {
    const { saver } = link;
    const folder = saver && vnInfo(saver.book).folder;

    if (!saver || !folder || !games) return;

    const found = await games.script(folder);

    if (!found) {
      const options = await games.options(folder);

      // Without the hook there are no lines to place.
      if (link === current && options && !options.launchOnly)
        packedScript ??= options.readScript ? 'wanted' : 'packed';
      return;
    }
    if (link === current) packedScript = undefined;

    const script = new VnScript(found);
    const { read } = saver.reading;
    const kept = read.script?.id === script.id ? read.script : undefined;

    link.follower = new ScriptFollower(
      script,
      mergeRanges(kept?.read ?? script.recover(read.pages)),
      kept?.at
    );
    link.unplaced.splice(0).forEach((text) => followLine(link, text));
    keepPlace(link);
    await saveScriptLength(link);
  }

  function followLine(link: BookLink, text: string) {
    if (!link.follower) {
      link.unplaced.push(text);
      return;
    }
    if (!link.follower.add(text)) return;
    placedLines += 1;
    keepPlace(link);
    // Settles as more is read; the first lines may still be few.
    if (placedLines % 20 === 0) saveScriptLength(link).catch((error) => logger.warn(error.message));
  }

  /** What was read of the script goes with the book's reading; progress never goes back. */
  function keepPlace({ saver, follower }: BookLink) {
    if (!saver || !follower) return;

    const { reading } = saver;

    const { script } = reading.read;

    if (script?.read !== follower.read || script.at !== follower.at) {
      const { id } = follower.script;
      const { read, at } = follower;
      // Offsets are only good for the script they were made with.
      const part = script?.id === id ? script.part : undefined;

      reading.read.script = { id, read, at, part };
      countPart({ saver, follower });
      reading.read.characters = Math.max(reading.read.characters, follower.characters);
      reading.dirty = true;
      saver.changed();
    }
    showPlace();
  }

  async function wantScript(readScript: boolean) {
    const folder = current?.saver && vnInfo(current.saver.book).folder;

    if (!folder || !games) return;
    packedScript = (await games.options(folder, { readScript }))?.readScript ? 'wanted' : 'packed';
  }

  function goToPlace(at: number) {
    current?.follower?.goTo(at);
    showPlace();
  }

  /** The part of the script the length is of: all of it until the player says where it is. */
  function partOf({ saver, follower }: Pick<BookLink, 'saver' | 'follower'>) {
    if (!saver || !follower || vnInfo(saver.book).lengthFrom !== 'part') return undefined;

    const part = saver.reading.read.script?.part;

    return [part?.from ?? 0, part?.to ?? follower.script.text.length] as ScriptRange;
  }

  /** Progress in the part is the place in it; a place outside it or unknown changes nothing. */
  function countPart({ saver, follower }: Pick<BookLink, 'saver' | 'follower'>) {
    const range = partOf({ saver, follower });
    const script = saver?.reading.read.script;

    if (!saver || !follower || !range || !script) return;

    const [from, to] = range;
    const read = follower.readOf(range) ?? script.part?.read ?? 0;

    saver.reading.read.script = { ...script, part: { from, to, read } };
    saver.partRead = read;
  }

  /** The script's own length (or its part's), unless the player chose Jiten's count. */
  async function saveScriptLength(link: BookLink) {
    const { saver, follower } = link;

    if (!saver || !follower || vnInfo(saver.book).lengthFrom === 'jiten') return;

    const length = follower.lengthOf(partOf(link));

    if (!length || length === saver.book.characters) return;
    saver.book = (await saveVnLength(saver.book.title, length)) ?? saver.book;
    showPlace();
  }

  /** The player's choice of what the length counts; `part` also moves its start and end. */
  async function chooseLength(from: LengthFrom | undefined, part?: ScriptRange) {
    const link = current;
    const { saver, follower } = link ?? {};

    if (!link || !saver || !follower || findingLength) return;
    findingLength = true;
    lengthNote = '';
    try {
      let length = from === 'jiten' ? undefined : follower.lengthOf(part);

      if (from === 'jiten') {
        const found = await findVnLength(saver.book);

        lengthNote = jitenNote(found);
        if (!found) return;
        length = found.characters;
      } else if (!length) {
        lengthNote = 'The length follows once about 20 lines were placed in the script.';
      }

      const { read } = saver.reading;

      if (from === 'part' && read.script) {
        const [start, end] = part ?? [
          read.script.part?.from ?? 0,
          read.script.part?.to ?? follower.script.text.length
        ];

        length = follower.lengthOf([start, end]);
        saver.partRead = follower.readOf([start, end]) ?? 0;
        read.script = { ...read.script, part: { from: start, to: end, read: saver.partRead } };
      } else saver.partRead = undefined;
      saver.book =
        (await saveVnLength(saver.book.title, length || 0, { from, read: saver.progress })) ??
        saver.book;
      saver.reading.dirty = true;
      saver.changed();
      if (link === current) showPlace();
    } catch (error: any) {
      lengthNote =
        from === 'jiten'
          ? `Jiten couldn’t be asked: ${error.message}`
          : `The length couldn’t be saved: ${error.message}`;
    } finally {
      findingLength = false;
    }
  }

  const jitenNote = (found?: { title: string }) =>
    found
      ? `Length from Jiten: ${found.title}. Wrong game? Pick it under Find details on its library page.`
      : 'Jiten has no single match for this title. Pick the game under Find details on its library page.';

  /** Jiten's count for the linked game, on the player's click. */
  async function findLength() {
    const saver = current?.saver;

    if (!saver || findingLength) return;
    findingLength = true;
    lengthNote = '';
    try {
      const found = await findVnLength(saver.book);
      const book = found && (await saveVnLength(saver.book.title, found.characters));

      if (book) saver.book = book;
      lengthNote = jitenNote(found);
      showPlace();
    } catch (error: any) {
      lengthNote = `Jiten couldn’t be asked: ${error.message}`;
    } finally {
      findingLength = false;
    }
  }

  $effect(() => {
    const link: BookLink = {
      name: title.trim(),
      held: [],
      unplaced: [],
      started: false,
      done: false
    };
    const previous = current;

    current = link;
    place = undefined;
    scriptPlace = undefined;
    placedLines = 0;
    packedScript = undefined;
    lengthNote = '';
    if (previous?.done) leaveLink(previous);
    // Native play's title is known at launch; a typed one is looked up once typing stops.
    const timer = setTimeout(() => resolveLink(link), untrack(() => nativeId) ? 0 : 500);

    return () => {
      if (link.started) return;
      clearTimeout(timer);
      // Superseded before its lookup: only lines it holds need one.
      if (link.held.length) resolveLink(link);
      else link.done = true;
    };
  });

  /** Looks the title up, then counts the lines it held, in order. */
  async function resolveLink(link: BookLink) {
    link.started = true;
    try {
      const book = link.name ? await database.getDataByTitle(link.name) : undefined;

      if (book && bookContent(book).kind === 'vn') link.saver = await openSaver(book);
    } catch (error: any) {
      logger.warn(error.message);
    }
    link.done = true;
    link.held.splice(0).forEach((line) => countLine(link, line));
    if (link !== current) leaveLink(link);
    else {
      reportActivity();
      openScript(link)
        .catch((error) => logger.warn(`Couldn't read the game's script: ${error.message}`))
        .finally(() => {
          link.unplaced = [];
          link.scriptDone = true;
        });
    }
  }

  /** Counts a line toward the link's book, or in the immersion log under its title. */
  function countLine(link: BookLink, { text, at, seconds, characters, skipped }: HeldLine) {
    const { saver } = link;

    if (saver) {
      // The gap is the hook's (pauses, idle time and page opening known), as the strip counts it.
      saver.reading.lastTextTime = at - seconds * 1000;
      const added = saver.reading.add(
        text,
        skipped,
        false,
        {
          statistics: $statisticsEnabled$,
          startDayHours: $startDayHoursForTracker$,
          // The hook's gap is already capped by auto-pause, or meant to be whole.
          maxSeconds: Infinity
        },
        at
      );

      if (added) saver.changed();
      if (link.follower || !link.scriptDone) followLine(link, text);
    } else {
      if (characters) vnLines.add($startDayHoursForTracker$, at);
      if (!$statisticsEnabled$) return;
      addImmersionTime('hook', 'vn', link.name || 'Texthooker', seconds, characters).catch(
        (error) => logger.warn(`Couldn't save to the immersion log: ${error.message}`)
      );
    }
  }

  /** The book's reading as /v opens it: progress and statistics synced down first. */
  async function openSaver(book: BooksDbBookData) {
    const local = handler(StorageKey.BROWSER);
    const external = await externalHandler(book).catch(() => undefined);

    local.startContext(context(book));
    external?.startContext(context(book));
    // Another device's day must be here before this one overwrites it, as /v does on opening.
    if (vnSyncs(external, AutoReplicationType.Down)) {
      const error = await replicateData(
        external!,
        local,
        false,
        [context(book)],
        [StorageDataType.PROGRESS, StorageDataType.STATISTICS]
      ).catch((err: any) => err.message);

      if (error) logger.warn(`Visual novel sync failed: ${error}`);
    }

    const saver = new VnReadingSaver(book, await loadVnReading(book, true), local, external);

    // Until the script is read (seconds), progress stays the part's.
    if (vnInfo(book).lengthFrom === 'part') saver.partRead = saver.reading.read.script?.part?.read;

    return saver;
  }

  /** A link no longer current (title changed, page closed): saved, synced and "left", as on /v. */
  function leaveLink({ saver }: BookLink) {
    if (!saver) return;
    saver.save(true).catch((error) => logger.warn(error.message));
    if (isPluginEnabled('social')) {
      noteReading(saver.book.title, saver.progress, saver.book.characters, true, 'vn');
    }
  }

  // Set on mount: the address can't be read while prerendering.
  let nativeId = $state<number>();
  const games = desktopGames();
  let nativeHook = $state<NativeHook>();
  let nativeStatus = $state('Starting the game…');
  let nativeRunning = $state(false);
  let ranked = $state<{ thread: NativeThread; score: number }[]>([]);
  /** The hook was picked by autoThread this session (shown with Undo); undone, it isn't again. */
  let autoPicked = $state(false);
  let autoDeclined = false;
  let threads = new Threads();
  let rankTimer: ReturnType<typeof setTimeout> | undefined;
  let cleanup = $state<HookCleanup>({});
  let clean = hookCleaner({});
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  let stopListening: (() => void) | undefined;
  /** The page was left: a start still waiting launches and connects nothing */
  let destroyed = false;
  /** The game's folder (main's key), once its record is read */
  let nativeFolder = $state<string>();
  /** Started without LunaHook: lines come over the WebSocket; undefined while not linked here */
  let launchOnly = $state<boolean>();
  let reinsertTimer: ReturnType<typeof setTimeout> | undefined;
  /** vnsaves.json, shared with VNBox: pulled before the game starts, pushed when it closes. */
  let saveSync: VnSaveSync | undefined;
  let saveNote = $state<string>();
  /** Windows: folders the game's first run wrote, to confirm as its saves */
  let pendingFolders = $state<string[]>();
  let keptFolders = $state<string[]>([]);
  /** What the mine shortcut did last */
  let mineNote = $state<string>();
  /** Start Anki with games: why Anki isn't there (not found, or AnkiConnect never answered) */
  let ankiNote = $state<string>();
  /** Where Anki clips' sound comes from, said under the status */
  let audioNote = $state<string>();
  const audioNotes = {
    game: 'Anki clips record this game’s sound.',
    process: 'Anki clips record this game’s sound.',
    system: 'Anki clips record the whole computer’s sound: this game’s alone isn’t available here.',
    none: 'Anki clips have no sound: on Linux they need PulseAudio or PipeWire (pactl and parec).'
  };

  /** Starts the game (or rejoins the one running), asking for its folder when it isn't linked. */
  async function startNative() {
    const book = await database.getData(nativeId!);

    if (destroyed) return;
    if (!book || !games) {
      nativeStatus = 'This game isn’t in this library.';
      return;
    }
    // The game's hook and cleanup as last saved on any device.
    const info = await syncVnHook(book);

    if (destroyed) return;
    title = book.title;
    saveSync = new VnSaveSync(book.title, info, book.storageSource, () => {});
    rememberNativeGame(info.folder!, book.id);
    nativeFolder = info.folder;
    launchOnly = (await games.options(info.folder!))?.launchOnly;
    if (destroyed) return;
    nativeHook = info.nativeHook;
    cleanup = info.hookCleanup ?? {};
    clean = hookCleaner(cleanup);

    const session = await games.session(info.folder!);

    if (destroyed) return;

    // Another game is running: this page must not listen, or its lines and exit count here.
    if (session?.running && session.folder !== info.folder) {
      stopListening?.();
      stopListening = undefined;
    } else stopListening ??= games.onHook(onNative);

    if (session && session.folder === info.folder && session.running) {
      nativeRunning = true;
      nativeStatus = 'Playing.';
      if (launchOnly) connect();
      reportActivity();
      session.messages.forEach((message) => onNative(message, true));
      return;
    }
    threads = new Threads();
    ranked = [];
    nativeStatus = 'Starting the game…';
    // The last run may have closed with no /hook open to push its saves.
    await pushSaves();
    if (destroyed) return;

    const pull = await nativeSavesToPull(saveSync);

    if (destroyed) return;

    // Start Anki with games: before the game, so the game's window comes up last, in front.
    const ankiWait = setTimeout(() => (nativeStatus = 'Starting Anki…'), 500);
    const anki = await games.startAnki($ankiConnectUrl$).finally(() => clearTimeout(ankiWait));
    ankiNote =
      anki.status === 'missing'
        ? `Anki wasn’t started: it isn’t installed where the app looks (${anki.looked.join(', ')}).`
        : anki.status === 'timeout'
          ? `Anki was started, but AnkiConnect didn’t answer within ${anki.seconds} s: mining won’t work until it does. Is the AnkiConnect add-on installed?`
          : anki.status === 'error'
            ? `Anki couldn’t start: ${anki.message}`
            : undefined;
    if (destroyed) return;
    nativeStatus = 'Starting the game…';

    const result = await games.launch(info.folder!, pull);

    if (destroyed) return;

    // It ended while saves were pulled: this launch started, and needs the lines.
    if (result.status === 'started') stopListening ??= games.onHook(onNative);

    if (result.status === 'started') {
      nativeRunning = true;
      nativeStatus = launchOnly
        ? 'Playing: lines come from your own text hook.'
        : 'Starting the game…';
      if (launchOnly) connect();
      reportActivity();
    } else if (result.status === 'missing' || result.status === 'gone') {
      nativeStatus = 'Waiting for the game’s folder.';
      dialogManager.dialogs$.next([
        {
          component: NativeGameDialog as any,
          props: {
            title: book.title,
            folder: info.folder,
            exe: info.exe,
            gone: result.status === 'gone' ? result.path : undefined,
            done: startNative
          },
          disableCloseOnClick: true
        }
      ]);
    } else {
      nativeStatus =
        result.status === 'running'
          ? `${result.title} is running: close it first.`
          : result.status === 'error'
            ? result.message
            : 'This build of the app can’t play games natively.';
    }
  }

  /**
   * `?game=<folder>` (the desktop app's `--game=`, from a Steam shortcut): main knows a game by its
   * record's folder, the page by the record's id. That record's page, else the library with why.
   */
  async function openGame(folder: string) {
    const remembered = rememberedNativeGame(folder);
    const known = remembered ? await database.getData(remembered) : undefined;

    if (known && isVn(known) && vnInfo(known).folder === folder) {
      location.replace(`${pagePath}/hook?native=${known.id}`);
      return;
    }

    const db = await database.db;

    for (
      let cursor = await db.transaction('data').store.openCursor();
      cursor;
      cursor = await cursor.continue()
    ) {
      const book = cursor.value;

      if (isVn(book) && vnInfo(book).folder === folder) {
        location.replace(`${pagePath}/hook?native=${book.id}`);
        return;
      }
    }
    await goto(`${pagePath}/manage`, { replaceState: true });
    dialogManager.dialogs$.next([
      {
        component: MessageDialog,
        props: {
          title: 'Game not found',
          message: `No game in this library matches the launch option --game=${folder}. Copy it again from Settings → Desktop games.`
        }
      }
    ]);
  }

  /** Hooks a game already running (picked from main's list) as this record's. */
  async function attachNative(index: number) {
    if (!games || !nativeFolder) return;
    threads = new Threads();
    ranked = [];
    stopListening ??= games.onHook(onNative);
    const result = await games.attach(nativeFolder, index);

    if (destroyed) return;

    if (result.status === 'started') {
      nativeRunning = true;
      nativeStatus = 'Attaching the text hook…';
      reportActivity();
    } else {
      nativeStatus =
        result.status === 'running'
          ? `${result.title} is running: close it first.`
          : result.status === 'error'
            ? result.message
            : 'Link the game’s folder first: Start the game.';
    }
  }

  /** A hook code typed on /hook; main checks it. Resolves to an error message, if any. */
  async function insertCode(code: string) {
    const result = await games!.insertHook(code);

    return result.status === 'error' ? result.message : undefined;
  }

  /** The saved hook again when none of its threads came up: a hook code typed for this game. */
  function reinsertHook() {
    const hook = nativeHook;

    if (nativeRunning && hook && ![...threads.threads.values()].some((t) => isSavedThread(t, hook)))
      games?.insertHook(hook.hookcode);
  }

  /** A message from the built-in hook; `replayed` ones (from before this page) add no stats. */
  function onNative(message: NativeMessage, replayed = false) {
    if (message.type === 'status') nativeStatus = message.text;
    else if (message.type === 'error') nativeStatus = message.message;
    else if (message.type === 'audio') audioNote = audioNotes[message.mode];
    else if (message.type === 'hookcode' && !message.ok)
      nativeStatus = `LunaHook didn’t take the hook code ${message.code}.`;
    else if (message.type === 'inject') {
      nativeStatus = message.ok ? 'Playing.' : 'The text hook couldn’t attach to the game.';
      // Auto hooks come up at once; a saved hook code that didn't is inserted again.
      clearTimeout(reinsertTimer);
      if (message.ok && !replayed) reinsertTimer = setTimeout(reinsertHook, 5000);
    } else if (message.type === 'script') {
      packedScript = message.state === 'done' ? undefined : message.state;
      if (message.state === 'done' && current?.done && !current.follower)
        openScript(current).catch((error) =>
          logger.warn(`Couldn't read the game's script: ${error.message}`)
        );
    } else if (message.type === 'exit') {
      if (packedScript === 'reading') packedScript = 'none';
      nativeRunning = false;
      nativeStatus = 'The game has closed.';
      if (launchOnly) disconnect();
      readingActivity();
      if (!replayed) pushSaves();
    } else if (message.type === 'text') {
      const thread = threads.add(message.thread, message.sentence, Date.now(), nativeHook);

      // A hook can fire per character: rank at most 4 times a second, as vnbox.js's hookChanged.
      rankTimer ??= setTimeout(() => {
        rankTimer = undefined;
        ranked = rankThreads([...threads.threads.values()], cleanup) as typeof ranked;

        const auto = !nativeHook && !autoDeclined ? autoThread(ranked) : undefined;

        if (auto) {
          pickThread(auto);
          autoPicked = true;
          // The lines it was picked by were read too: shown and counted now.
          if (!replayed)
            auto.recent.forEach(({ text }) => {
              keepRaw(text);
              addLine(clean(text, auto.hookcode).trim());
            });
        }
      }, 250);
      if (!replayed && isSavedThread(thread, nativeHook)) {
        keepRaw(message.sentence);
        addLine(clean(message.sentence, thread.hookcode).trim(), message.seq);
      }
    }
  }

  /**
   * For a note added to Anki while playing natively: the screenshot and sound of the line its
   * sentence was mined from, kept by the app since the game started. Notes from elsewhere are left
   * alone.
   */
  async function ankiMedia(note: AnkiNote): Promise<AnkiMedia> {
    const index = vnLineFor(
      noteSentence(note),
      lines.map((line) => line.text)
    );

    if (lines[index]?.seq === undefined || !games) {
      throw new Error(
        `card left alone, its ${$ankiSentenceField$.trim()} field isn't a line of this game's recent text`
      );
    }
    return lineMedia(lines[index]);
  }

  async function lineMedia({ seq, text }: HookLine): Promise<AnkiMedia> {
    if (seq === undefined || !games) return {};

    const found = await games.media(seq, { picture: $ankiVnScreenshot$, audio: $ankiVnAudio$ });
    const sound = found.audio && {
      ...found.audio,
      samples: new Int16Array(found.audio.pcm.slice().buffer)
    };

    const audio = await lineAudio(sound, text);

    mineNote = undefined;
    if ($ankiVnAudio$ && !audio) {
      const peak = sound ? sound.samples.reduce((top, v) => Math.max(top, Math.abs(v)), 0) : 0;

      mineNote = sound
        ? `No clip on the card: ${(sound.samples.length / sound.rate).toFixed(1)} s recorded, loudest ${peak} of 32767, ${lineAudioWhy}`
        : 'No clip on the card: no sound was recorded for this line';
    }
    return {
      picture: found.picture && new Blob([found.picture], { type: 'image/jpeg' }),
      audio
    };
  }

  /** The mine shortcut (pressed in the game): the newest line on the last Anki card, as the Backlog's "Use for last card". */
  async function mineNewest() {
    const line = lines.at(-1);
    let text: string;

    try {
      if (!line) throw new Error('no line yet');

      const filled = await useForLastNote(line.text, () => lineMedia(line));

      if (filled.length) return;
      text = `Nothing added: the last card has no ${$ankiSentenceField$.trim()} field, and its media fields are missing or filled`;
    } catch (error: any) {
      text = `Anki: ${error.message}`;
    }
    mineNote = text;
    notify(text, true);
  }

  /** The game is in front: says it outside the page too (gamescope may show no notification). */
  function notify(text: string, silent: boolean) {
    postOverlayNotice(text);
    try {
      new Notification('chimimouryou', { body: text, silent });
    } catch {
      // No notifications here: the page shows it
    }
  }

  async function pushSaves() {
    if (!games || !saveSync?.info.folder) return;
    try {
      const pushed = await pushNativeSaves(games, saveSync.info.folder, saveSync);

      saveNote = pushed.note;
      pendingFolders = pushed.pending;
      keptFolders = [...(pushed.pending ?? [])];
    } catch (error: any) {
      logger.warn(`Visual novel save sync failed: ${error.message}`);
    }
  }

  async function confirmFolders(keep: string[]) {
    pendingFolders = undefined;
    await games?.saveFolders(saveSync!.info.folder!, keep);
    if (keep.length) await pushSaves();
  }

  /** Lines come from this thread's hook from now on; saved on the record for every device. */
  function pickThread(thread: NativeThread) {
    autoPicked = false;
    return saveHook({ hookcode: thread.hookcode, name: thread.label ?? thread.hookcode });
  }

  /** The automatic pick undone: back to asking, for the rest of this session. */
  function undoAutoPick() {
    autoPicked = false;
    autoDeclined = true;
    return saveHook(undefined);
  }

  async function saveHook(hook: NativeHook | undefined) {
    nativeHook = hook;
    await saveVnHook(nativeId!, { nativeHook: hook });
  }

  /** A natively played game's cleanup: applied at once, saved on its record half a second later. */
  function setNativeCleanup(next: HookCleanup) {
    cleanup = next;
    clean = hookCleaner(next);
    ranked = rankThreads([...threads.threads.values()], next) as typeof ranked;
    clearTimeout(cleanupTimer);
    cleanupTimer = setTimeout(() => saveVnHook(nativeId!, { hookCleanup: next }), 500);
  }

  function connect() {
    hookSocketUrl$.next(url);
    connectedUrl = url;
    socket.connect(url);
    if (hookSocketUrl2$.getValue()) socket2.connect(hookSocketUrl2$.getValue());
    else socket2.disconnect();
  }

  function disconnect() {
    socket.disconnect();
    socket2.disconnect();
  }

  function keepRaw(text: string) {
    raw = [...raw, text].slice(-20);
  }

  async function fromSocket(data: unknown, thread: string) {
    const text = parseHookMessage(data);

    if (!text) return;
    keepRaw(text);
    // A game launched without the built-in hook: main numbers the line for its Anki media.
    const seq = nativeRunning && launchOnly ? (await games?.stamp())?.seq : undefined;

    // A game started without the built-in hook sends over the WebSocket: its own cleanup.
    addLine((nativeId ? clean : socketClean)(text, thread).trim(), seq);
  }

  /** The stats strip lights up: a line came in while paused and wasn't counted. */
  function flashPaused() {
    const tint = stats && getComputedStyle(stats).getPropertyValue('--app-spot-tint').trim();

    // The phone strip or the session box: whichever is shown.
    [stats, strip].forEach((element) =>
      element?.animate(
        [{ backgroundColor: tint || 'transparent' }, { backgroundColor: 'transparent' }],
        {
          duration: 700,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)'
        }
      )
    );
  }

  function togglePause() {
    paused = !paused;
    if (!paused) since = Date.now();
  }

  /** The page is left or reloaded: the session waits for the next visit. */
  function leaveSession() {
    if (!sessionOf) return;
    keepSession(sessionOf, {
      characters: sessionCharacters,
      seconds: sessionSeconds,
      untimed: untimedCharacters,
      lines: sessionLines,
      paused,
      last: lastCounted && { text: lastCounted.text, at: lastCounted.at },
      onLine: secondsOnLine(Date.now()),
      undo,
      pomodoro: pomodoroTimer
    });
  }

  function resumeSession(game: string) {
    const kept = keptSession(game);

    sessionOf = game;
    if (!kept) return;
    sessionCharacters = kept.characters;
    sessionSeconds = kept.seconds;
    untimedCharacters = kept.untimed;
    sessionLines = kept.lines;
    paused = kept.paused;
    undo = kept.undo;
    pomodoroTimer = kept.pomodoro;
    now = Date.now();
    if (!kept.last) return;
    lastCounted = kept.last;
    // The line's time goes on from where it was: the time away isn't reading.
    if (kept.onLine) {
      since = now - kept.onLine * 1000;
      lastCounted = { ...kept.last, at: since };
    }
  }

  /** The session's figures from 0; what was logged and the pomodoro stay. */
  function newSession() {
    sessionCharacters = 0;
    sessionSeconds = 0;
    untimedCharacters = 0;
    sessionLines = 0;
    since = Date.now();
    reportActivity();
  }

  function addLine(text: string, seq?: number) {
    if (!text) return;
    pomodoro?.check();

    const at = Date.now();
    const count = lineCount(text, lastCounted, at, idleSeconds, since);

    if (count.repeat) return;

    const reverse = $hookReverse$;
    const atEdge =
      !list ||
      (reverse ? list.scrollTop < 80 : list.scrollHeight - list.scrollTop - list.clientHeight < 80);
    const line = { id: `${at}-${lineSeq++}`, text, at, seq };

    lines = [...lines, line].slice(-maxLines);
    lastCounted = line;
    if (seq !== undefined) games?.mark(seq);
    saveLines(lines);
    flashId = $hookFlash$ ? line.id : undefined;
    if (atEdge) {
      // The line itself, not just the list's end: the list's bottom can sit below the page's fold.
      tick().then(() =>
        list?.querySelector(`[data-id="${line.id}"]`)?.scrollIntoView({ block: 'nearest' })
      );
    }
    if (paused) {
      flashPaused();
      return;
    }

    // The game's skip mode: read before, not now. Hooks send what comes without a pause as one
    // text, and no page is this long.
    // shortcut: a skip of only a few lines counts as reading; tell by the game's skip key if it matters.
    const skipped = !!current?.follower && count.characters > 600;

    if (skipped) count.characters = 0;
    sessionCharacters += count.characters;
    untimedCharacters = count.characters;
    sessionSeconds += count.seconds;
    if (count.characters) sessionLines += 1;
    // Each line at once: a closed tab loses nothing.
    const held = { text, at, seconds: count.seconds, characters: count.characters, skipped };

    if (current && !current.done) current.held.push(held);
    else if (current) countLine(current, held);
    reportActivity();
  }

  /** What is open, for the plugins (Discord status): a running native game stays without lines. */
  function reportActivity() {
    showPlace();
    readingActivity({
      kind: 'vn',
      title: gameTitle(),
      position: current?.saver ? current.saver.progress : sessionCharacters,
      characters: current?.saver?.book.characters,
      lines: current?.saver ? current.saver.reading.seen.size : sessionLines,
      playing: nativeRunning || undefined
    });
  }

  function pushUndo(entry: HookUndo) {
    undo = [...undo, entry].slice(-maxUndo);
  }

  // Edits, deletes and undo change only the list: what a line logged stays logged.
  function removeSelected(ids: Set<string>) {
    const result = removeLines(lines, ids);

    lines = result.lines;
    saveLines(lines);
    pushUndo(result.undo);
  }

  function editSelected(id: string, text: string) {
    const result = editLine(lines, id, text);

    if (!result) return;
    lines = result.lines;
    saveLines(lines);
    pushUndo(result.undo);
  }

  function undoLast() {
    const entry = undo.at(-1);

    if (!entry) return;
    undo = undo.slice(0, -1);
    lines = undoLines(lines, entry);
    saveLines(lines);
  }

  /**
   * When the middle button was last pressed or released (event time). Pointer events, not mouse:
   * Yomitan cancels the middle pointerdown, which drops mousedown, and Chromium pastes on release.
   */
  let middleAt = -Infinity;

  function onPaste(event: ClipboardEvent) {
    const target = event.target as HTMLElement | null;

    if (target?.closest('input, textarea, [contenteditable="true"]')) return;
    // A middle click on Linux pastes whatever text is selected (Firefox fires paste anywhere): not a line.
    if (event.timeStamp - middleAt < 1000) return;
    addLine(event.clipboardData?.getData('text/plain').trim() ?? '');
  }

  async function pasteButton() {
    try {
      addLine((await navigator.clipboard.readText()).trim());
    } catch {
      // Clipboard reading refused: Ctrl+V on the page still works
    }
  }

  function clearLines() {
    lines = [];
    undo = [];
    saveLines([]);
  }

  function saveTitle() {
    hookTitle$.next(title.trim());
  }

  onMount(() => {
    const game = games && $page.url.searchParams.get('game');

    if (game) {
      openGame(game).catch((error) => logger.warn(`Opening a game failed: ${error.message}`));
      return;
    }
    nativeId = (games && Number($page.url.searchParams.get('native'))) || undefined;
    const stopHotkeys = nativeId
      ? games?.onHotkey((action) => action === 'mine' && mineNewest())
      : undefined;

    resumeSession(nativeId ? `native-${nativeId}` : 'socket');
    if (nativeId) startNative().catch((error) => (nativeStatus = error.message));
    else {
      connect();
      database
        .getTitles()
        .then((titles) => (libraryTitles = titles))
        .catch(() => {});
    }
    if (list) list.scrollTop = $hookReverse$ ? 0 : list.scrollHeight;

    const ticker = setInterval(() => (now = Date.now()), 1000);

    return () => {
      clearInterval(ticker);
      stopHotkeys?.();
    };
  });

  onDestroy(() => {
    destroyed = true;
    leaveSession();
    stopListening?.();
    cleanupSubscription.unsubscribe();
    disconnect();
    readingActivity();
    const link = current;

    // One still being looked up leaves itself once done.
    current = undefined;
    if (link?.done) leaveLink(link);
    stopLineAudio();
    clearTimeout(rankTimer);
    clearTimeout(reinsertTimer);
  });
</script>

<svelte:head>
  <title>{formatPageTitle($t$('hook.title'))}</title>
</svelte:head>

<svelte:document
  onvisibilitychange={() =>
    document.visibilityState === 'hidden' &&
    current?.saver?.save(true).catch((error) => logger.warn(error.message))}
/>

<svelte:window
  onpagehide={leaveSession}
  onpaste={onPaste}
  onpointerdowncapture={(event) => event.button === 1 && (middleAt = event.timeStamp)}
  onpointerupcapture={(event) => event.button === 1 && (middleAt = event.timeStamp)}
/>

<AppHeader active="profile" />

<div class="app-page-shell">
  <main class="hook">
    <header class="hook-head">
      <div>
        <h1 class="hook-title">{$t$('hook.title')}</h1>
        <p class="hook-subtitle">{$t$('hook.subtitle')}</p>
      </div>
      <div class="hook-head-actions">
        <button type="button" class="app-button" onclick={() => (showNotes = true)}>Notes</button>
        <button type="button" class="app-button" onclick={() => (showSettings = true)}>
          Settings
        </button>
      </div>
    </header>

    <!-- Phones: the session in one row, so the lines start in the first screen. -->
    <div class="hook-strip" bind:this={strip}>
      <dl class="hook-figures">
        <div>
          <dt>Chars</dt>
          <dd>{sessionCharacters.toLocaleString('en-US')}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{clock(timer)}</dd>
        </div>
        <div>
          <dt>Speed</dt>
          <dd>{speed.toLocaleString('en-US')}/h</dd>
        </div>
      </dl>
      <button
        type="button"
        class="app-button"
        class:app-button-primary={paused}
        aria-pressed={paused}
        onclick={togglePause}
      >
        {paused ? 'Resume' : 'Pause'}
      </button>
    </div>
    {#if paused}
      <p class="hook-hint hook-phone-only" role="status">
        Paused: new lines show, but aren’t logged or timed.
      </p>
    {:else if autoPaused}
      <p class="hook-hint hook-phone-only" role="status">
        Auto-paused: time goes on with the next line.
      </p>
    {/if}

    <div class="hook-top">
      <div class="hook-session-box">
        <PointBox
          label={$t$('hook.session')}
          figure={sessionCharacters}
          unit={$t$('dashboard.unit')}
        >
          <div class="hook-stats" bind:this={stats}>
            <dl class="hook-figures">
              <div>
                <dt>Time</dt>
                <dd>{clock(timer)}</dd>
              </div>
              <div>
                <dt>Speed</dt>
                <dd>{speed.toLocaleString('en-US')}/h</dd>
              </div>
              <div>
                <dt>Lines</dt>
                <dd>{lines.length.toLocaleString('en-US')}</dd>
              </div>
            </dl>
            <button
              type="button"
              class="app-button"
              class:app-button-primary={paused}
              aria-pressed={paused}
              onclick={togglePause}
            >
              {paused ? 'Resume' : 'Pause'}
            </button>
          </div>
          {#if paused}
            <p class="hook-hint">Paused: new lines show, but aren’t logged or timed.</p>
          {:else if autoPaused}
            <p class="hook-hint" role="status">Auto-paused: time goes on with the next line.</p>
          {/if}
          <p class="hook-session">
            {formatDuration(sessionSeconds) || $t$('hook.underMinute')} ·
            <a href="{pagePath}/statistics">{$t$('hook.toLog')}</a>
          </p>
          {#if sessionCharacters}
            <button type="button" class="app-button app-button-quiet" onclick={newSession}>
              New session
            </button>
          {/if}
          {#if place}
            <p class="hook-session" role="status">
              {#if place.total}
                {place.read.toLocaleString('en-US')} / {place.total.toLocaleString('en-US')} chars ·
                {Math.min(100, (place.read / place.total) * 100).toFixed(1)}%
              {:else}
                {place.read.toLocaleString('en-US')} chars read, length unknown
                <button
                  type="button"
                  class="app-button app-button-quiet"
                  disabled={findingLength}
                  onclick={findLength}
                >
                  {findingLength ? 'Asking Jiten…' : 'Find length'}
                </button>
              {/if}
            </p>
            {#if lengthNote}<p class="hook-hint" role="status">{lengthNote}</p>{/if}
            {#if scriptPlace && follower}
              <VnPlace {follower} place={scriptPlace} ongoto={goToPlace} />
              <VnLength
                {follower}
                place={scriptPlace}
                from={lengthFrom}
                part={scriptPart}
                busy={findingLength}
                onchoose={chooseLength}
              />
            {:else if packedScript}
              <p class="hook-hint" role="status">
                {#if packedScript === 'packed'}
                  This game’s script is packed. The game can read it out once, for its exact length
                  and your place in it. It may stand still for up to a minute, so save first.
                {:else if packedScript === 'wanted'}
                  The script is read the next time the game starts. Go on to its first lines.
                {:else if packedScript === 'reading'}
                  Reading the script: the game stands still until it’s done.
                {:else}
                  The script couldn’t be read out of this game.
                {/if}
              </p>
              {#if packedScript !== 'reading'}
                <button
                  type="button"
                  class="app-button app-button-quiet"
                  onclick={() => wantScript(packedScript !== 'wanted')}
                >
                  {packedScript === 'wanted' ? 'Don’t read it' : 'Read it at the next start'}
                </button>
              {/if}
            {/if}
          {/if}
          {#if !$statisticsEnabled$}
            <p class="hook-hint">{$t$('hook.statisticsOff')}</p>
          {/if}
        </PointBox>
        <PomodoroBox
          bind:this={pomodoro}
          {now}
          {paused}
          bind:timer={pomodoroTimer}
          onpause={(pause) => {
            if (pause !== paused) togglePause();
          }}
          onnotice={(text) => notify(text, false)}
        />
      </div>

      {#if nativeId}
        <div class="hook-settings">
          <p class="hook-game" lang="ja">{title}</p>
          <div class="hook-actions">
            <span class="hook-status" class:hook-status-on={nativeRunning} role="status">
              {nativeStatus}
            </span>
            {#if !nativeRunning}
              <button type="button" class="app-button" onclick={() => startNative()}>
                Start the game
              </button>
            {/if}
          </div>
          {#if !nativeRunning && nativeFolder}
            <NativeStartOptions folder={nativeFolder} bind:launchOnly onattach={attachNative} />
          {:else if nativeRunning && launchOnly}
            <p class="hook-hint" role="status">
              Your text hook: {$t$(statusLabels[status])} ({url}).
            </p>
          {/if}
          {#if audioNote}
            <p class="hook-hint">{audioNote}</p>
          {/if}
          {#if ankiNote}
            <p class="hook-hint" role="status">{ankiNote}</p>
          {/if}
          {#if mineNote}
            <p class="hook-hint" role="status">{mineNote}</p>
          {/if}
          {#if saveNote}
            <p class="hook-hint" role="status">{saveNote}</p>
          {/if}
          {#if pendingFolders?.length}
            <div class="hook-hint" role="group" aria-label="Save folders">
              <p>The game wrote into these folders. Which hold its saves?</p>
              <ul>
                {#each pendingFolders as folder (folder)}
                  <li>
                    <label>
                      <input type="checkbox" value={folder} bind:group={keptFolders} />
                      {folder.replace(/^wine\/drive_c\/(users\/username\/)?/, '')}
                    </label>
                  </li>
                {/each}
              </ul>
              <button
                type="button"
                class="app-button"
                onclick={() => confirmFolders($state.snapshot(keptFolders))}
              >
                Sync the checked ones
              </button>
              <button type="button" class="app-button" onclick={() => confirmFolders([])}>
                None are saves
              </button>
            </div>
          {/if}
          <!-- Asks for the running game's settings on mount, so again once a game is running. -->
          {#key nativeRunning}
            <NativeOverlayControls />
            <NativeScaleControls />
          {/key}
          {#if !launchOnly}
            <NativeThreads
              {ranked}
              hook={nativeHook}
              auto={autoPicked}
              onpick={pickThread}
              onundo={undoAutoPick}
              oninsert={nativeRunning ? insertCode : undefined}
            />
          {/if}
        </div>
        <AnkiWatcher media={ankiMedia} />
      {:else if status === 'connected' && !changing}
        <div class="hook-actions hook-connected">
          <span class="hook-status-line">
            <span class="hook-status hook-status-on" role="status">
              {$t$(statusLabels[status])}
            </span>
            <span class="hook-tool">{toolName}</span>
          </span>
          <button
            type="button"
            class="app-button app-button-quiet"
            onclick={() => (changing = true)}
          >
            Change
          </button>
          <button type="button" class="app-button app-button-quiet" onclick={disconnect}>
            {$t$('hook.disconnect')}
          </button>
        </div>
      {:else}
        <form
          class="hook-settings"
          onsubmit={(event) => {
            event.preventDefault();
            connect();
          }}
        >
          <label class="hook-field">
            <span>{$t$('hook.game')}</span>
            <input
              class="app-input"
              bind:value={title}
              placeholder="Texthooker"
              onchange={saveTitle}
              lang="ja"
              list="hook-books"
            />
            <datalist id="hook-books">
              {#each libraryTitles as book (book)}
                <option value={book}></option>
              {/each}
            </datalist>
            <span class="hook-hint">
              {linked
                ? 'In your library: time and characters count toward this book.'
                : 'Pick a book from your library, or type any name.'}
            </span>
          </label>
          <label class="hook-field">
            <span>{$t$('hook.address')}</span>
            <input class="app-input" bind:value={url} spellcheck="false" list="hook-presets" />
            <datalist id="hook-presets">
              {#each hookPresets as preset (preset.url)}
                <option value={preset.url}>{preset.label}</option>
              {/each}
            </datalist>
          </label>
          <div class="hook-actions">
            <span class="hook-status" class:hook-status-on={status === 'connected'} role="status">
              {$t$(statusLabels[status])}
            </span>
            {#if changing}
              <button
                type="button"
                class="app-button app-button-quiet"
                onclick={() => {
                  changing = false;
                  url = connectedUrl;
                }}
              >
                Cancel
              </button>
            {:else if status !== 'off' && status !== 'invalid'}
              <!-- Retrying: stops it -->
              <button type="button" class="app-button app-button-quiet" onclick={disconnect}>
                {$t$('hook.disconnect')}
              </button>
            {/if}
            {#if changing || status === 'off' || status === 'invalid' || url !== connectedUrl}
              <button type="submit" class="app-button">{$t$('hook.connect')}</button>
            {/if}
          </div>
        </form>
      {/if}
    </div>

    <HookLines
      {lines}
      fontSize={$hookFontSize$}
      reverse={$hookReverse$}
      {flashId}
      canUndo={undo.length > 0}
      empty={$t$('hook.empty')}
      bind:list
      ontap={(event) => lookupPopup?.tapAt(event.clientX, event.clientY)}
      onremove={removeSelected}
      onedit={editSelected}
      onundo={undoLast}
    >
      {#snippet tools()}
        <button type="button" class="app-button app-button-quiet" onclick={pasteButton}>
          {$t$('hook.paste')}
        </button>
        <button
          type="button"
          class="app-button app-button-quiet"
          onclick={clearLines}
          disabled={!lines.length}
        >
          {$t$('hook.clear')}
        </button>
      {/snippet}
    </HookLines>
  </main>
</div>

<LookupPopup bind:this={lookupPopup} scope=".hook-text" />

{#if showSettings}
  <ReaderSheet title="Settings" on:close={() => (showSettings = false)}>
    <HookSettings
      native={!!nativeId && !launchOnly}
      perGame={!!nativeId}
      cleanup={nativeId ? cleanup : socketCleanup}
      {raw}
      {status2}
      oncleanup={(next) => (nativeId ? setNativeCleanup(next) : hookCleanup$.next(next))}
      onreconnect={() => {
        url = hookSocketUrl$.getValue();
        if (status !== 'off') connect();
      }}
    />
  </ReaderSheet>
{/if}

{#if showNotes}
  <ReaderSheet title="Notes" on:close={() => (showNotes = false)}>
    <textarea
      class="app-input hook-notes"
      aria-label="Notes"
      maxlength={maxNotes}
      value={$hookNotes$}
      oninput={(event) => hookNotes$.next(event.currentTarget.value)}></textarea>
    <p class="hook-hint">Kept in this browser.</p>
  </ReaderSheet>
{/if}

<style>
  .hook {
    display: flex;
    max-width: 60rem;
    flex-direction: column;
    gap: 1.5rem;
    margin: 0 auto;
    padding: 1.5rem 1rem 4rem;
  }

  .hook-head {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 0.75rem 1.5rem;
  }

  .hook-head-actions {
    display: flex;
    gap: 0.5rem;
  }

  .hook-title {
    font-size: var(--type-display);
    font-weight: 400;
    line-height: 1.2;
  }

  .hook-subtitle,
  .hook-hint {
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }

  .hook-top {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.5rem;
  }

  @media (min-width: 800px) {
    .hook-top {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr);
      align-items: start;
    }
  }

  .hook-session-box {
    display: flex;
    flex-direction: column;
    gap: 1.5rem;
  }

  .hook-session {
    margin-top: 0.5rem;
    font-size: var(--type-small);
  }

  .hook-session a {
    color: var(--accent-color);
    text-decoration: underline;
  }

  .hook-settings {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .hook-game {
    font-size: var(--type-h2);
    font-weight: 700;
    overflow-wrap: anywhere;
  }

  .hook-field {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    font-size: var(--type-small);
  }

  .hook-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .hook-status {
    margin-right: auto;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }

  .hook-status-on {
    color: var(--accent-color);
    font-weight: 700;
  }

  .hook-strip {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    margin: 0 -0.5rem;
    padding: 0.5rem;
    border-top: 2px solid var(--accent-color);
    border-bottom: 1px solid var(--border-color);
  }

  .hook-strip .hook-figures {
    gap: 1rem;
  }

  .hook-strip dd {
    font-size: var(--type-body);
    font-weight: 700;
  }

  .hook-status-line {
    display: flex;
    min-width: 0;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.5rem;
    margin-right: auto;
  }

  .hook-status-line .hook-status {
    margin-right: 0;
  }

  .hook-tool {
    min-width: 0;
    overflow-wrap: anywhere;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }

  @media (min-width: 640px) {
    .hook-strip,
    .hook-phone-only {
      display: none;
    }
  }

  @media (max-width: 639px) {
    .hook-session-box,
    .hook-subtitle {
      display: none;
    }

    .hook {
      gap: 1rem;
      padding-top: 1rem;
    }

    .hook-title {
      font-size: var(--type-h1);
    }

    .hook-top {
      gap: 1rem;
    }
  }

  .hook-stats {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    margin: 0.75rem -0.5rem 0;
    padding: 0.5rem;
    border-top: 1px solid var(--border-color);
  }

  .hook-figures {
    display: flex;
    flex: 1;
    gap: 1.25rem;
    margin: 0;
  }

  .hook-figures dt {
    color: var(--app-muted-fg);
    font-size: var(--type-label);
    font-weight: 700;
  }

  .hook-figures dd {
    margin: 0;
    font-size: var(--type-h2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .hook-notes {
    display: block;
    width: 100%;
    height: 50vh;
    margin: 1rem 0 0.5rem;
    line-height: 1.6;
    resize: vertical;
  }
</style>
