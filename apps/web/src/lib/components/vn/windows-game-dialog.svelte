<script lang="ts">
  /**
   * Import → Windows game: a game folder is copied into this browser (windows-game.ts) and
   * added to the library as a visual novel that VNBox plays. Pick the folder (or a ZIP of it:
   * phones can't pick folders, zipGameFiles), the program to
   * run and, optionally, a dc00 text hook script; then the copy runs with its progress here.
   * "This game is already in my library" copies the folder for a game whose record synced from
   * another device but whose files aren't here: its record (program, hook, cover) is kept.
   * A disc image, or a folder (or ZIP) holding an installer or disc images, is installed instead
   * (windows-install.ts): the installer runs in a player frame here, then the program it
   * installed is picked.
   */
  import { database } from '$lib/data/store';
  import { isMobile$ } from '$lib/functions/utils';
  import type { VnInfo } from '$lib/data/vn/vn';
  import SectionHead from '$lib/components/section-head.svelte';
  import { dialogManager } from '$lib/data/dialog-manager';
  import { formatBytes } from '$lib/data/vn/vn-upload';
  import { deleteSaves, listSaves, vnSaveAreas } from '$lib/data/vn/vn-save-store';
  import {
    copyWindowsGame,
    deleteWindowsGame,
    folderInputFiles,
    hasWindowsGame,
    approveHook,
    hookScripts,
    hookSuggestion,
    missingWindowsGames,
    readHandle,
    readHead,
    roomFor,
    updaterPattern,
    searchHookScripts,
    windowsGameBlocker,
    windowsGameBlockerText,
    windowsGameBook,
    windowsGameFolder,
    windowsPrograms,
    vnboxZipsSize,
    zipGameFiles
  } from '$lib/data/vn/windows-game';
  import {
    asFiles,
    serverGame,
    serverGameFiles,
    uploadServerGame
  } from '$lib/data/vn/server-games';
  import KeepOnServer from '$lib/components/vn/keep-on-server.svelte';
  import VnboxDiscs from '$lib/components/vn/vnbox-discs.svelte';
  import { t$ } from '$lib/i18n';
  import type { HookScript } from '$lib/data/vn/windows-game';
  import { installed$, installWay } from '$lib/data/standalone/install-app';
  import {
    besideMsi,
    copyDiscs,
    copyProtection,
    discDrive,
    discFilePattern,
    discPath,
    discPaths,
    discSetup,
    discsOf,
    folderDiscs,
    folderSetup,
    installDir,
    installOrder,
    installedPrograms,
    prefixSnapshot,
    installerKind,
    installerNames,
    installUrl,
    keepLargeFiles,
    listDisc,
    moveInstalledGame,
    msiArgs,
    setupFolder,
    silentArgs,
    unpackDiscs,
    unpackFolder,
    type Disc,
    type InstalledProgram,
    type InstallerKind
  } from '$lib/data/vn/windows-install';
  import type { LoadData } from '$lib/functions/file-loaders/types';

  interface Props {
    /** Adds the game's book record to the library (the manage page's storage source) */
    save?: (book: LoadData) => Promise<void>;
    /** Title of a game in the library to add the files for (/v, files missing) */
    existing?: string;
    /** Title of a game whose files are on the server (server-games.ts): installs those */
    server?: string;
    /** A game's files dropped on the library (pickedGame) */
    dropped?: { name: string; files: Record<string, File> };
    /** Lists the library again: the game's files went to the server */
    refresh?: () => void;
    /** Called once an existing game's files are copied */
    added?: () => void;
  }

  let { save, existing, server, dropped, refresh, added }: Props = $props();

  const blocker = windowsGameBlocker();
  /** Safari on iPhone/iPad in a tab: its 7-day cleanup would delete the copied game. */
  const iosTab =
    installWay(navigator.userAgent, navigator.maxTouchPoints, false, installed$.getValue()) ===
    'ios';
  /** Programs listed before "More": most folders have one game and a few tools */
  const shownPrograms = 6;

  let files = $state<Record<string, File>>({});
  let folderName = $state('');
  let title = $state('');
  let exe = $state('');
  let hook = $state<{ name: string; text: string }>();
  let scripts = $state<HookScript[]>([]);
  let query = $state('');
  /** The reader's pick once they touch the list ('' none, CHOSEN their file, else a bundled file) */
  let picked = $state<string>();
  let copied = $state<{ done: number; total: number }>();
  let error = $state('');
  let showAll = $state(false);
  let abort: AbortController | undefined;
  let folderInput: HTMLInputElement | undefined = $state();
  /** Games in this browser's library whose files aren't here */
  let missing = $state<{ title: string; info: VnInfo }[]>([]);
  /** The picked one ('' = a new game) */
  let target = $state('');
  const record = $derived(missing.find((game) => game.title === target));
  /** The folder lacks the program the record runs */
  const wrongFolder = $derived(!!record && !!folderName && !files[record.info.exe!]);

  /** Install mode: disc images, or the folder's installer */
  let discs = $state<Disc[]>([]);
  /** The discs' programs (disc 1), autorun's first, and copy protection found on them */
  let discPrograms = $state<{ path: string; size: number }[]>([]);
  /** autorun.inf's program (a disc's, or the folder's installer that folderSetup found) */
  let autorun = $state<{ program: string; args: string }>();
  /** The discs came out of a ZIP: they're in OPFS vnbox/_unpack (unpackDiscs) */
  let staged = false;
  /** Counts folder picks, so a slow read of an earlier one is dropped */
  let picks = 0;

  /** Frees a ZIP's unpacked discs once another pick replaces them. */
  function dropStaged() {
    if (staged) deleteWindowsGame(unpackFolder).catch(() => undefined);
    staged = false;
  }
  let protection = $state<string[]>([]);
  /** The folder holds an installer to run, not the game */
  let install = $state(false);
  let installer = $state('');
  let kind = $state<InstallerKind>();
  let silent = $state(true);
  /** 'copied': the game is in its folder, and an update can run before it is added */
  let phase = $state<'pick' | 'installing' | 'finding' | 'installed' | 'copied'>('pick');
  /** All the picked files, by path: what goes to the server, and the updaters beside the discs */
  let source = $state.raw<Record<string, File>>({});
  const updaters = $derived(
    windowsPrograms(source).filter((path) => updaterPattern.test(path) && path !== exe)
  );
  /** Where the game's program is, as an updater asks for it */
  const gameDir = $derived(
    `${installDir(windowsGameFolder(title.trim()))}\\${exe.replaceAll('/', '\\')}`.replace(
      /\\[^\\]*$/,
      ''
    )
  );
  /** The updater that is running, and those that ran */
  let updating = $state('');
  let updated = $state<string[]>([]);
  let keep = $state(false);
  let sent = $state(false);
  let sending = $state(false);
  let frameUrl = $state<string>();
  let frame: HTMLIFrameElement | undefined = $state();
  let installBefore = new Map<string, number>();
  // A new game's install, freed on Cancel: its OPFS folder (discs, installer copy) and, when it
  // held nothing before, the files the installer wrote into VNBox's game-folder layer.
  let discard: { folder: string; layer: boolean } | undefined;
  /** Discard install was clicked once: the next click stops the install and deletes it */
  let discarding = $state(false);
  /** Finish was clicked once during a silent install: the next click finishes anyway */
  let finishEarly = $state(false);
  let found = $state<InstalledProgram[]>([]);
  let foundPick = $state(0);
  let moving = $state(false);
  let discInput: HTMLInputElement | undefined = $state();
  let zipInput: HTMLInputElement | undefined = $state();
  const installing = $derived(!!discs.length || install);
  const installers = $derived(
    discs.length
      ? discPrograms
      : windowsPrograms(files)
          .sort(
            (a, b) =>
              Number(b === autorun?.program) - Number(a === autorun?.program) ||
              Number(/setup|install/i.test(b)) - Number(/setup|install/i.test(a))
          )
          .map((path) => ({ path, size: files[path].size }))
  );
  const folderSize = $derived(
    discs.length
      ? discs.reduce((sum, disc) => sum + disc.files.reduce((n, file) => n + file.size, 0), 0)
      : Object.values(files).reduce((sum, file) => sum + file.size, 0)
  );

  const programs = $derived(windowsPrograms(files));
  const size = $derived(Object.values(files).reduce((sum, file) => sum + file.size, 0));
  const count = $derived(Object.keys(files).length);
  const busy = $derived(!!copied);
  const suggested = $derived(
    hookSuggestion(scripts, {
      exe: phase === 'installed' ? (found[foundPick]?.path ?? '') : exe,
      names: [title, folderName],
      files: phase === 'installed' ? found.map((program) => program.path) : Object.keys(files)
    })
  );
  const choice = $derived(picked ?? suggested ?? '');
  /** The suggestion, the current pick and the search results, each once */
  const hits = $derived(
    new Set(query.trim() ? searchHookScripts(scripts, query).map((script) => script.file) : [])
  );
  const listed = $derived(
    scripts.filter(
      (script) => script.file === suggested || script.file === choice || hits.has(script.file)
    )
  );
  const CHOSEN = '#chosen';

  hookScripts().then((found) => (scripts = found));

  async function findMissing() {
    missing = await missingWindowsGames(await (await database.db).getAll('data'));
    target = existing ?? '';
  }

  /** The server's files are being listed */
  let reading = $state(false);

  if (!blocker)
    findMissing().then(() =>
      dropped ? useFolder(dropped.name, dropped.files) : useServerGame(server ?? existing)
    );

  /** The server's files of this game as the picked ones: its discs, else its folder. */
  async function useServerGame(name: string | undefined) {
    reading = !!name;
    try {
      const book = name && (await serverGame(name));

      if (!book) return;

      const listed = await serverGameFiles(book);
      const found = asFiles(listed);
      const known = missing.find((game) => game.title === name);

      if (known && found[known.info.exe!]) {
        await useFolder(book.title, found);
        install = false;
        target = book.title;
        return;
      }
      // /v only adds files to the record; installing makes a new one.
      if (!server) {
        error = "The server has this game's installer. Install it from the game's library page.";
        return;
      }

      await useFolder(book.title, found);
      title = book.title;
      picked = known?.info.hookFile;
    } catch (listError: any) {
      error = `Could not read the server's files: ${listError.message}`;
    } finally {
      reading = false;
    }
  }

  /** A folder's (or ZIP's) files: a game, an installer (folderSetup) or disc images. */
  async function useFolder(name: string, picked: Record<string, File>, zipped = false) {
    const only = folderDiscs(picked);
    const images = only.length
      ? only
      : discPaths(Object.entries(picked).map(([path, { size }]) => ({ path, size })));
    const pick = ++picks;

    error = '';
    if (images.length) {
      abort = new AbortController();
      try {
        // Only the ZIP's start can be read: its images go into OPFS first (copyDiscs moves them).
        const size = images.reduce((sum, path) => sum + picked[path].size, 0);

        if (zipped) await roomFor(size + vnboxZipsSize);
        const found = zipped
          ? await unpackDiscs(
              picked,
              images,
              (done, total) => (copied = { done, total }),
              abort.signal
            )
          : images.map((path) => picked[path]);

        copied = undefined;
        await useDiscs(found, zipped);
        source = picked;
        // The folder is named by the reader, its discs by their makers (CARNIVAL_ORANGE).
        title = name;
      } catch (unpackError: any) {
        copied = undefined;
        if (unpackError?.name !== 'AbortError') error = unpackError.message;
      }
      return;
    }

    files = picked;
    source = picked;
    folderName = name;
    title = name;
    discs = [];
    dropStaged();
    autorun = undefined;
    exe = windowsPrograms(picked)[0] ?? '';
    install = false;
    if (!exe) {
      error = 'This folder has no Windows program (.exe). Choose the folder the game runs from.';
      return;
    }

    const setup = await folderSetup(picked);

    if (pick !== picks || !setup) return;
    autorun = { program: setup.installer, args: setup.args };
    install = true;
    await chooseInstaller(setup.installer);
  }

  async function discsPicked(list: FileList | null) {
    await useDiscs(Array.from(list ?? []).filter((file) => discFilePattern.test(file.name)));
  }

  async function useDiscs(picked: File[], unpacked = false) {
    if (!picked.length) return;
    error = '';
    if (!unpacked) dropStaged();
    staged = unpacked;
    discs = await discsOf(picked);
    source = Object.fromEntries(picked.map((file) => [file.name, file]));
    files = {};
    install = false;
    protection = [];
    discPrograms = [];
    autorun = undefined;
    folderName = discs.map((disc) => disc.main.name).join(', ');

    const listings = await Promise.all(discs.map((disc) => listDisc(disc).catch(() => undefined)));

    discs = installOrder(listings).map((index) => discs[index]);
    title = discs[0].main.name.replace(/\.[^.]*$/, '');
    await readDisc();
  }

  /** Installs from another disc of the picked ones: a folder can hold several games' discs. */
  async function installFrom(disc: Disc) {
    discs = [disc, ...discs.filter((other) => other !== disc)];
    await readDisc();
  }

  /** The first disc's programs, its installer picked. */
  async function readDisc() {
    error = '';
    discPrograms = [];
    protection = [];
    try {
      const listing = await listDisc(discs[0]);

      if (!listing) {
        error =
          'This image has no ISO 9660 file system VNBox can read (UDF-only DVDs and audio CDs are not supported).';
        return;
      }
      if (listing.label) title = listing.label;

      protection = copyProtection(listing.files.map((file) => file.path));
      ({ autorun, programs: discPrograms } = await discSetup(listing));
      if (!discPrograms.length) error = 'This disc has no Windows program (.exe) to install from.';
      else await chooseInstaller(discPrograms[0].path, listing);
    } catch (readError: any) {
      error = `Could not read the image: ${readError.message}`;
    }
  }

  let listing: Awaited<ReturnType<typeof listDisc>>;

  /** The installer's folder's files (the disc's or the picked folder's) */
  const installerPaths = () =>
    discs.length ? (listing?.files.map((file) => file.path) ?? []) : Object.keys(files);

  /**
   * Picks the installer and reads which kind it is (its first 4 MB); one that only starts
   * msiexec on the package beside it runs msiexec itself ('msi').
   */
  async function chooseInstaller(path: string, discListing = listing) {
    listing = discListing;
    installer = path;
    kind = undefined;

    const head = 4 << 20;
    const disc = discs.length && listing?.files.find((file) => file.path === path);
    const bytes = disc
      ? await listing!.read(disc, head)
      : files[path] && (await readHead(files[path], head));
    const found = bytes && installerKind(bytes);
    const msi = (!found || found === 'installshield') && besideMsi(path, installerPaths());

    if (bytes && installer === path) kind = msi ? 'msi' : found;
  }

  async function chooseFolder() {
    const picker = (window as any).showDirectoryPicker;

    // Chrome and Edge: the folder's handle. Elsewhere: the folder as files (webkitdirectory).
    if (!picker) {
      folderInput?.click();
      return;
    }

    try {
      const dir: FileSystemDirectoryHandle = await picker({ id: 'windows-game', mode: 'read' });

      await useFolder(dir.name, await readHandle(dir));
    } catch (pickError: any) {
      if (pickError?.name !== 'AbortError')
        error = `Could not read the folder: ${pickError.message}`;
    }
  }

  function folderPicked(list: FileList | null) {
    const { name, files: picked } = folderInputFiles(list);

    if (name) useFolder(name, picked);
    // Browsers that ignore webkitdirectory (some on phones) hand back loose files.
    else if (list?.length)
      error = 'This browser picked files, not a folder. Choose a ZIP of the game folder instead.';
  }

  /** A ZIP of the game folder: phones can't pick folders. */
  async function zipPicked(list: FileList | null) {
    const zip = list?.[0];

    if (!zip) return;
    error = '';
    try {
      const { name, files: picked } = await zipGameFiles(zip);

      await useFolder(name, picked, true);
    } catch (zipError: any) {
      error = `Could not read the ZIP: ${zipError.message}`;
    }
  }

  async function hookPicked(list: FileList | null) {
    const file = list?.[0];

    if (!file) return;

    hook = { name: file.name, text: await file.text() };
    await approveHook(hook.text);
    picked = CHOSEN;
  }

  async function startInstall() {
    const name = title.trim();

    if (!name || !installer) return;

    error = '';
    abort = new AbortController();

    try {
      await sendToServer();
      if (title.trim() !== name) return startInstall();
      // Room for the copy (unpacked discs are moved), about as much again for what the
      // installer writes, and VNBox's zips.
      await roomFor(folderSize * (staged ? 1 : 2) + vnboxZipsSize);

      const folder = windowsGameFolder(name);
      const progress = (done: number, total: number) => (copied = { done, total });

      if (!(await hasWindowsGame(folder))) {
        const [layer] = vnSaveAreas(name, { encoding: 'sjis', files: [], engine: 'vnbox', folder });

        discard = { folder, layer: !(await listSaves(layer)).length };
      }
      copied = { done: 0, total: folderSize };
      if (discs.length) await copyDiscs(discs, folder, progress, abort.signal, staged);
      if (staged) await deleteWindowsGame(unpackFolder).catch(() => undefined);
      // The game's folder (VNBox mounts it as C:\files\<folder>, the install target) holds the
      // installer folder's copy while it runs.
      await copyWindowsGame(
        folder,
        discs.length
          ? {}
          : Object.fromEntries(
              Object.entries(files).map(([path, file]) => [`${setupFolder}/${path}`, file])
            ),
        progress,
        abort.signal
      );
      copied = undefined;
      await runInstaller();
    } catch (installError: any) {
      if (installError?.name !== 'AbortError') error = installError.message;
      copied = undefined;
    }
  }

  /** The picked files to the server first: the install can take long, and its title goes by theirs. */
  async function sendToServer() {
    if (!keep || sent) return;
    sending = true;
    try {
      title = await uploadServerGame(
        title.trim(),
        source,
        (done, total) => (copied = { done, total }),
        abort!.signal
      );
      sent = true;
    } finally {
      sending = false;
      copied = undefined;
    }
  }

  /** An update's own program, run where the installer ran: it finds the game by the registry. */
  async function runUpdater(path: string) {
    const folder = windowsGameFolder(title.trim());
    // A picked folder's updaters were copied with the game; a disc's are beside it.
    const ready = !installing;
    const inside = path.slice(0, path.lastIndexOf('/') + 1);

    error = '';
    abort = new AbortController();
    try {
      if (!ready) {
        await copyWindowsGame(
          folder,
          Object.fromEntries(
            Object.entries(source)
              .filter(([other]) => other === path || (inside && other.startsWith(inside)))
              .map(([other, file]) => [`${setupFolder}/${other}`, file])
          ),
          (done, total) => (copied = { done, total }),
          abort.signal
        );
      }
      copied = undefined;

      const program = `${installDir(folder)}\\${ready ? '' : `${setupFolder}\\`}${path.replaceAll('/', '\\')}`;

      updating = path;
      phase = 'installing';
      frameUrl = installUrl(
        folder,
        program,
        '',
        program.slice(0, program.lastIndexOf('\\') + 1),
        discs.map((disc) => discPath(disc, folder))
      );
    } catch (updateError: any) {
      copied = undefined;
      if (updateError?.name !== 'AbortError') error = updateError.message;
    }
  }

  async function runInstaller() {
    const folder = windowsGameFolder(title.trim());
    const dir = installDir(folder);
    const windows = installer.replaceAll('/', '\\');
    const program = discs.length
      ? `${discDrive}:\\${windows}`
      : `${dir}\\${setupFolder}\\${windows}`;
    const workingDir = program.slice(0, program.lastIndexOf('\\') + 1);
    const msi = silent && kind === 'msi' && besideMsi(installer, installerPaths());
    const quiet = silent && kind && kind !== 'msi' ? silentArgs(kind, dir) : '';
    const own = autorun?.program.toLowerCase() === installer.toLowerCase() ? autorun.args : '';

    installBefore = await prefixSnapshot(title.trim(), folder);
    finishEarly = false;
    phase = 'installing';
    frameUrl = installUrl(
      folder,
      msi ? 'msiexec' : program,
      msi
        ? msiArgs(`${workingDir}${msi.slice(msi.lastIndexOf('/') + 1)}`, dir)
        : [own, quiet].filter(Boolean).join(' '),
      workingDir,
      discs.map((disc) => discPath(disc, folder))
    );
  }

  /** The installer exited (VNBox: no process left) or the reader says it's done. */
  async function installerDone() {
    if (phase !== 'installing') return;
    phase = 'finding';
    error = '';
    try {
      if (frame?.contentWindow)
        await keepLargeFiles(
          frame.contentWindow,
          title.trim(),
          windowsGameFolder(title.trim()),
          (done, total) => (copied = { done, total })
        );
    } catch (keepError: any) {
      // The files are still in the frame: Finish tries again.
      error = keepError.message;
      phase = 'installing';
      return;
    } finally {
      copied = undefined;
    }
    frameUrl = undefined;
    if (updating) {
      updated = [...updated, updating];
      updating = '';
      phase = 'copied';
      return;
    }
    try {
      const folder = windowsGameFolder(title.trim());

      found = await installedPrograms(title.trim(), folder, installBefore);
      foundPick = 0;
      phase = 'installed';
    } catch (findError: any) {
      error = `Could not look for the installed game: ${findError.message}`;
      phase = 'installed';
    }
  }

  function frameMessage(event: MessageEvent) {
    if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
    if (event.data?.type === 'vnbox-exit') installerDone();
    // Saves: large files, which installerDone keeps itself.
    if (event.data?.type === 'vnbox-error' && event.data.source !== 'saves')
      error = `VNBox: ${event.data.message}`;
  }

  function frameLoaded() {
    (frame?.contentWindow as any)
      ?.startGame?.({ textLines: () => [], onText: () => undefined })
      ?.catch?.((startError: Error) => (error = `The player did not start: ${startError.message}`));
  }

  async function addInstalled() {
    const program = found[foundPick];
    const name = title.trim();

    if (!program || !name) return;

    error = '';
    moving = true;
    try {
      exe = await moveInstalledGame(
        windowsGameFolder(name),
        program,
        (done, total) => (copied = { done, total })
      );

      if (updaters.length) {
        phase = 'copied';
        return;
      }
      await saveGame();
      discard = undefined;
      dialogManager.dialogs$.next([]);
    } catch (moveError: any) {
      error = moveError.message;
    } finally {
      moving = false;
      copied = undefined;
    }
  }

  function close() {
    abort?.abort();
    if (sent) refresh?.();
    dialogManager.dialogs$.next([]);
    if (discard) freeInstall(discard);
    dropStaged();
  }

  async function freeInstall({ folder, layer }: { folder: string; layer: boolean }) {
    discard = undefined;
    frameUrl = undefined;
    await deleteWindowsGame(folder).catch(() => undefined);
    if (layer) {
      const [area] = vnSaveAreas(title.trim(), {
        encoding: 'sjis',
        files: [],
        engine: 'vnbox',
        folder
      });

      await deleteSaves(area, await listSaves(area), '').catch(() => undefined);
    }
  }

  /** A silent installer shows nothing: finishing before it exits leaves the game half-installed. */
  function finishClicked() {
    if (silent && kind && !updating && !finishEarly) finishEarly = true;
    else installerDone();
  }

  async function add() {
    const name = record ? record.title : title.trim();

    if (!name || (record ? wrongFolder : !exe)) return;

    error = '';
    abort = new AbortController();

    try {
      if (!record) {
        await sendToServer();
        if (title.trim() !== name) return add();
      }
      await roomFor(size + vnboxZipsSize);
      if (!record && updaters.length && !(await hasWindowsGame(windowsGameFolder(name))))
        discard = { folder: windowsGameFolder(name), layer: true };
      copied = { done: 0, total: size };
      await copyWindowsGame(
        record ? record.info.folder! : windowsGameFolder(name),
        files,
        (done, total) => (copied = { done, total }),
        abort.signal
      );
      if (record) added?.();
      else if (updaters.length) {
        copied = undefined;
        phase = 'copied';
        return;
      } else await saveGame();
      dialogManager.dialogs$.next([]);
    } catch (addError: any) {
      if (addError?.name !== 'AbortError') error = addError.message;
      copied = undefined;
    }
  }

  const saveGame = async () =>
    save?.(
      windowsGameBook(
        title.trim(),
        exe,
        choice === CHOSEN ? hook?.text : undefined,
        undefined,
        choice === CHOSEN ? undefined : choice || undefined,
        discs.map((disc) => discPath(disc, windowsGameFolder(title.trim())))
      )
    );

  /** After the updates: what they wrote moves into the game's folder, as an install's does. */
  async function addCopied() {
    const folder = windowsGameFolder(title.trim());
    const [area] = vnSaveAreas(title.trim(), {
      encoding: 'sjis',
      files: [],
      engine: 'vnbox',
      folder
    });

    error = '';
    moving = true;
    try {
      if (updated.length)
        await moveInstalledGame(
          folder,
          { area, path: exe, size: 0, shortcut: false },
          (done, total) => (copied = { done, total })
        );
      await saveGame();
      discard = undefined;
      dialogManager.dialogs$.next([]);
    } catch (moveError: any) {
      error = moveError.message;
    } finally {
      moving = false;
      copied = undefined;
    }
  }
</script>

{#snippet hookStep(number: number)}
  <div class="wg-step">
    <SectionHead {number} title="Text hook" level="h3" count="Optional" />
    <p class="wg-note">
      Without a dc00 script the game plays, but no text reaches lookups, statistics or Anki.
      <a
        class="app-button-quiet wg-link"
        href="https://github.com/0xDC00/scripts"
        target="_blank"
        rel="noreferrer"
      >
        Find a script
      </a>
    </p>
    {#if scripts.length}
      <input
        class="app-input"
        type="search"
        placeholder="Search {scripts.length} scripts"
        aria-label="Search hook scripts"
        bind:value={query}
        disabled={busy}
      />
    {/if}
    <ul class="wg-programs">
      <li>
        <label class="wg-program">
          <input
            type="radio"
            name="wg-hook"
            checked={choice === ''}
            disabled={busy}
            onchange={() => (picked = '')}
          />
          <span>No script</span>
        </label>
      </li>
      {#each listed as script (script.file)}
        <li>
          <label class="wg-program">
            <input
              type="radio"
              name="wg-hook"
              checked={choice === script.file}
              disabled={busy}
              onchange={() => (picked = script.file)}
            />
            <span lang="ja">{script.name}</span>
            {#if script.file === suggested}<span class="wg-dim">Suggested</span>{/if}
          </label>
        </li>
      {/each}
      {#if hook}
        <li>
          <label class="wg-program">
            <input
              type="radio"
              name="wg-hook"
              checked={choice === CHOSEN}
              disabled={busy}
              onchange={() => (picked = CHOSEN)}
            />
            <span>{hook.name}</span>
            <span class="wg-dim">Your file</span>
          </label>
        </li>
      {/if}
    </ul>
    <div class="wg-row">
      <label class="app-button" class:wg-disabled={busy}>
        <input
          hidden
          type="file"
          accept=".js,text/javascript"
          disabled={busy}
          onchange={(event) => hookPicked(event.currentTarget.files)}
        />
        {hook ? 'Choose another file' : 'Choose file…'}
      </label>
      <span class="wg-dim">Your own file can't use require()</span>
    </div>
  </div>
{/snippet}

{#snippet updateStep(number: number)}
  {#if updaters.length}
    <div class="wg-step">
      <SectionHead {number} title="Updates" level="h3" count="Optional" />
      <p class="wg-note">
        Found beside the game. If one asks where the game is, choose
        <code>{gameDir}</code>.
      </p>
      <ul class="wg-programs">
        {#each updaters as path (path)}
          <li class="wg-program">
            <span lang="ja">{path}</span>
            <button
              type="button"
              class="app-button"
              disabled={busy || moving}
              onclick={() => runUpdater(path)}
            >
              {updated.includes(path) ? 'Run again' : 'Run'}
            </button>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
{/snippet}

{#snippet copyProgress()}
  {#if copied}
    <div class="wg-progress" role="status">
      <span class="wg-track">
        <span class="wg-fill" style:width="{copied.total ? (100 * copied.done) / copied.total : 0}%"
        ></span>
      </span>
      <span class="wg-dim">
        {#if sending}
          {$t$('vn.sending', { done: formatBytes(copied.done), total: formatBytes(copied.total) })}
        {:else}
          Copying {formatBytes(copied.done)} of {formatBytes(copied.total)}
        {/if}
      </span>
    </div>
  {/if}
{/snippet}

{#snippet discardButtons()}
  <button
    type="button"
    class="app-button app-button-danger"
    onclick={() => (discarding ? close() : (discarding = true))}
  >
    {discarding ? 'Delete the install for good' : 'Discard install'}
  </button>
  {#if discarding}
    <button type="button" class="app-button app-button-quiet" onclick={() => (discarding = false)}>
      Keep installing
    </button>
  {/if}
{/snippet}

<svelte:window onmessage={frameMessage} />

<section class="wg" class:wg-wide={phase === 'installing'} aria-labelledby="wg-title">
  <h2 id="wg-title" class="wg-title">Add a Windows game</h2>
  <p class="wg-lead">
    {#if server}
      Copied from your server into this browser and run here, offline.
    {:else}
      Copied into this browser and run here, offline.
    {/if}
  </p>

  {#if !blocker && iosTab}
    <p class="wg-note">
      Add chimimouryou to your Home Screen first (Share, then Add to Home Screen): Safari deletes a
      site's data after 7 days without a visit, games included. The Home Screen app keeps them and
      plays without the browser bars.
    </p>
  {/if}
  {#if blocker}
    <p class="wg-note" role="status">{windowsGameBlockerText[blocker]}</p>
    <footer class="wg-actions">
      <button type="button" class="app-button" onclick={close}>Close</button>
    </footer>
  {:else if phase === 'installing' || phase === 'finding'}
    <div class="wg-step">
      <SectionHead number={2} title="Installing" level="h3" />
      <p class="wg-note">
        {#if phase === 'finding'}
          Storing what it wrote and looking for the game…
        {:else if updating}
          Click through <span lang="ja">{updating}</span> below. If it asks where the game is,
          choose <code>{gameDir}</code>. This step ends when it closes.
        {:else if silent && kind}
          {installerNames[kind]} installs without its windows, but a setup it starts (such as DirectX)
          may still open one below: click through it. This step ends when the installer closes.
        {:else}
          Click through the installer below. Its own choice of folder is fine, or any other folder
          on drive C: the game is found there and moved into place afterwards. This step ends when
          it closes.
        {/if}
      </p>
      {#if frameUrl}
        <iframe
          bind:this={frame}
          class="wg-frame"
          src={frameUrl}
          title="Installer"
          onload={frameLoaded}
        ></iframe>
        {#if discs.length > 1}
          <VnboxDiscs count={discs.length} {frame} />
          <p class="wg-note">Change the disc here when the installer asks for the next one.</p>
        {/if}
      {/if}
    </div>
    {@render copyProgress()}
    {#if finishEarly && phase === 'installing'}
      <p class="wg-error" role="alert">
        The installer may still be copying files. Finishing now can leave the game half-installed:
        wait until it closes by itself unless it has been idle for several minutes.
      </p>
    {/if}
    {#if error}
      <p class="wg-error" role="alert">{error}</p>
    {/if}
    <footer class="wg-actions">
      {@render discardButtons()}
      <button
        type="button"
        class="app-button app-button-primary"
        disabled={phase === 'finding'}
        onclick={finishClicked}
      >
        {finishEarly ? 'Finish anyway' : 'The installer is done'}
      </button>
    </footer>
  {:else if phase === 'installed'}
    <div class="wg-step">
      <SectionHead number={3} title="Program" level="h3" count={found.length} />
      {#if found.length}
        <ul class="wg-programs">
          {#each found as program, index (program.area.db + program.path)}
            <li>
              <label class="wg-program">
                <input
                  type="radio"
                  name="wg-found"
                  value={index}
                  bind:group={foundPick}
                  disabled={moving}
                />
                <span lang="ja">{program.path}</span>
                {#if program.shortcut}<span class="wg-dim">Shortcut</span>{/if}
                <span class="wg-dim">{formatBytes(program.size)}</span>
              </label>
            </li>
          {/each}
        </ul>
        <p class="wg-note">
          The game's files move into its folder here{discs.length
            ? '; the disc stays in the drive for games that check it'
            : ''}.
        </p>
      {:else}
        <p class="wg-note">
          The installer left no program on drive C.{silent && kind
            ? ' It may need its windows: run it again and click through it.'
            : ''}
        </p>
        <div class="wg-row">
          <button
            type="button"
            class="app-button"
            onclick={() => {
              silent = false;
              runInstaller().catch((runError: Error) => (error = runError.message));
            }}
          >
            Run the installer again
          </button>
        </div>
      {/if}
    </div>
    {#if found.length}
      {@render hookStep(4)}
    {/if}
    {#if error}
      <p class="wg-error" role="alert">{error}</p>
    {/if}
    {@render copyProgress()}
    <footer class="wg-actions">
      {@render discardButtons()}
      <button
        type="button"
        class="app-button app-button-primary"
        disabled={moving || busy || !found.length}
        onclick={addInstalled}
      >
        Add game
      </button>
    </footer>
  {:else if phase === 'copied'}
    {@render updateStep(installing ? 5 : 4)}
    {#if error}
      <p class="wg-error" role="alert">{error}</p>
    {/if}
    {@render copyProgress()}
    <footer class="wg-actions">
      {@render discardButtons()}
      <button
        type="button"
        class="app-button app-button-primary"
        disabled={moving || busy}
        onclick={addCopied}
      >
        Add game
      </button>
    </footer>
  {:else}
    <div class="wg-step">
      <SectionHead number={1} title="Game folder" level="h3" />
      {#if reading}
        <p class="wg-note" role="status">Looking at the files on the server…</p>
      {/if}
      <div class="wg-row">
        {#if !$isMobile$ || 'showDirectoryPicker' in window}
          <button type="button" class="app-button" disabled={busy} onclick={chooseFolder}>
            {folderName && !discs.length ? 'Change folder' : 'Choose folder'}
          </button>
        {/if}
        <button
          type="button"
          class="app-button"
          disabled={busy || !!target}
          onclick={() => discInput?.click()}
        >
          Choose disc image…
        </button>
        <button type="button" class="app-button" disabled={busy} onclick={() => zipInput?.click()}>
          Choose ZIP of the folder…
        </button>
        {#if folderName}
          <span class="wg-meta" lang="ja">
            {folderName}<span class="wg-dim">
              · {formatBytes(folderSize)}{discs.length
                ? ` · ${discs.length} ${discs.length === 1 ? 'disc' : 'discs'}`
                : ` · ${count} files`}
            </span>
          </span>
        {/if}
      </div>
      <input
        hidden
        type="file"
        multiple
        accept=".iso,.cue,.bin,.mds,.mdf,.img,.wav"
        bind:this={discInput}
        onchange={(event) => discsPicked(event.currentTarget.files)}
      />
      {#if folderName && !discs.length && !target && programs.length}
        <label class="wg-program">
          <input type="checkbox" bind:checked={install} disabled={busy} />
          <span>This folder holds an installer: install the game from it</span>
        </label>
      {/if}
      <input
        hidden
        type="file"
        webkitdirectory
        bind:this={folderInput}
        onchange={(event) => folderPicked(event.currentTarget.files)}
      />
      <!-- No accept: Android's picker greys out ZIPs whose provider reports another type. -->
      <input
        hidden
        type="file"
        bind:this={zipInput}
        onchange={(event) => zipPicked(event.currentTarget.files)}
      />
      {#if missing.length}
        <label class="wg-field">
          <span class="wg-label">This game is already in my library</span>
          <select class="app-input" lang="ja" bind:value={target} disabled={busy}>
            <option value="">No, it's a new game</option>
            {#each missing as game (game.title)}
              <option value={game.title}>{game.title}</option>
            {/each}
          </select>
        </label>
      {/if}
      {#if record}
        {#if wrongFolder}
          <p class="wg-error" role="alert" lang="ja">
            This folder has no {record.info.exe}, the program this game runs. Choose the folder it
            runs from.
          </p>
        {/if}
      {:else if folderName}
        <label class="wg-field">
          <span class="wg-label">Title</span>
          <!-- The server's title is what ties the game to its files on the next device. -->
          <input
            class="app-input"
            lang="ja"
            bind:value={title}
            disabled={busy || !!server || sent}
          />
        </label>
        {#if !server}
          <KeepOnServer bind:checked={keep} disabled={busy || sent} />
        {/if}
      {/if}
      {#if discs.length > 1}
        <label class="wg-field">
          <span class="wg-label">Install from</span>
          <select
            class="app-input"
            lang="ja"
            disabled={busy}
            value={0}
            onchange={(event) => installFrom(discs[+event.currentTarget.value])}
          >
            {#each discs as disc, index (disc.main)}
              <option value={index}>{disc.main.name}</option>
            {/each}
          </select>
        </label>
      {/if}
    </div>

    {#if installing && installers.length && !record}
      <div class="wg-step">
        <SectionHead number={2} title="Installer" level="h3" count={installers.length} />
        {#if protection.length}
          <p class="wg-error" role="alert">
            This disc has {protection.join(' and ')} files. Copy protection doesn't run in VNBox, so the
            game may not start once it is installed.
          </p>
        {/if}
        <ul class="wg-programs">
          {#each showAll ? installers : installers.slice(0, shownPrograms) as program (program.path)}
            <li>
              <label class="wg-program">
                <input
                  type="radio"
                  name="wg-installer"
                  checked={installer === program.path}
                  disabled={busy}
                  onchange={() => chooseInstaller(program.path)}
                />
                <span lang="ja">{program.path}</span>
                {#if discs.length && program.path.toLowerCase() === autorun?.program.toLowerCase()}
                  <span class="wg-dim">Autorun</span>
                {/if}
                <span class="wg-dim">{formatBytes(program.size)}</span>
              </label>
            </li>
          {/each}
        </ul>
        {#if !showAll && installers.length > shownPrograms}
          <button type="button" class="app-button-quiet wg-more" onclick={() => (showAll = true)}>
            Show all {installers.length}
          </button>
        {/if}
        {#if kind}
          <label class="wg-program">
            <input type="checkbox" bind:checked={silent} disabled={busy} />
            <span>Install without the installer's windows ({installerNames[kind]})</span>
          </label>
        {/if}
      </div>
    {:else if programs.length && !record}
      <div class="wg-step">
        <SectionHead number={2} title="Program" level="h3" count={programs.length} />
        <ul class="wg-programs">
          {#each showAll ? programs : programs.slice(0, shownPrograms) as program (program)}
            <li>
              <label class="wg-program">
                <input
                  type="radio"
                  name="wg-exe"
                  value={program}
                  bind:group={exe}
                  disabled={busy}
                />
                <span lang="ja">{program}</span>
                <span class="wg-dim">{formatBytes(files[program].size)}</span>
              </label>
            </li>
          {/each}
        </ul>
        {#if !showAll && programs.length > shownPrograms}
          <button type="button" class="app-button-quiet wg-more" onclick={() => (showAll = true)}>
            Show all {programs.length}
          </button>
        {/if}
      </div>

      {@render hookStep(3)}
    {/if}

    {#if error}
      <p class="wg-error" role="alert">{error}</p>
    {/if}

    {@render copyProgress()}

    <footer class="wg-actions">
      <button type="button" class="app-button" onclick={close}>Cancel</button>
      {#if installing && !record}
        <button
          type="button"
          class="app-button app-button-primary"
          disabled={busy || !installer || !title.trim()}
          onclick={startInstall}
        >
          Install
        </button>
      {:else}
        <button
          type="button"
          class="app-button app-button-primary"
          disabled={busy || !folderName || (record ? wrongFolder : !exe || !title.trim())}
          onclick={add}
        >
          {record ? 'Add files' : 'Add game'}
        </button>
      {/if}
    </footer>
  {/if}
</section>

<style>
  .wg {
    display: flex;
    width: min(36rem, 80vw);
    max-height: 85vh;
    flex-direction: column;
    gap: 1.5rem;
    overflow-y: auto;
    padding: 1.5rem;
    border-top: 2px solid var(--font-color);
    border-radius: 2px;
    background: var(--surface-strong-color);
    color: var(--font-color);
    font-size: var(--type-body);
  }

  .wg-wide {
    width: min(56rem, 95vw);
  }

  .wg-frame {
    width: 100%;
    aspect-ratio: 4 / 3;
    border: 1px solid var(--border-color);
    border-radius: 2px;
  }

  .wg-title {
    font-size: var(--type-h2);
    font-weight: 700;
    line-height: 1.3;
  }

  .wg-lead {
    margin-top: -1rem;
    color: var(--app-muted-fg);
  }

  .wg-step {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .wg-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .wg-meta {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .wg-dim {
    color: var(--app-muted-fg);
    font-size: var(--type-small);
    font-variant-numeric: tabular-nums;
  }

  .wg-field {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }

  .wg-label {
    font-size: var(--type-label);
    font-weight: 700;
  }

  .wg-programs {
    margin: 0;
    padding: 0;
    border-top: 2px solid var(--font-color);
    list-style: none;
  }

  .wg-programs li {
    border-bottom: 1px solid var(--border-color);
  }

  .wg-program {
    display: flex;
    min-height: var(--app-control-height, 2.5rem);
    align-items: center;
    gap: 0.75rem;
    cursor: pointer;
  }

  .wg-program input {
    flex: none;
    accent-color: var(--accent-color);
  }

  .wg-program span:first-of-type {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .wg-more {
    align-self: flex-start;
  }

  .wg-note {
    color: var(--app-muted-fg);
    font-size: var(--type-small);
    line-height: 1.7;
  }

  .wg-link {
    display: inline;
    height: auto;
    padding: 0;
  }

  .wg-disabled {
    opacity: 0.5;
    pointer-events: none;
  }

  .wg-error {
    color: var(--app-danger-color);
    font-size: var(--type-small);
  }

  .wg-progress {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }

  .wg-track {
    position: relative;
    height: 3px;
    background: var(--app-progress-track);
  }

  .wg-fill {
    position: absolute;
    inset: 0 auto 0 0;
    background: var(--accent-color);
  }

  .wg-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.5rem;
  }
</style>
