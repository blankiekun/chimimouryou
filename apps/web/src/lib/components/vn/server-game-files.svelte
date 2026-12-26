<script lang="ts">
  /**
   * The book page of a Windows game kept on the server (server-games.ts): installs it in this
   * browser, saves its files to a folder, or downloads them (one by one, or a folder as a ZIP).
   */
  import ButtonToggleGroup from '$lib/components/button-toggle-group/button-toggle-group.svelte';
  import type { CalibreBook } from '$lib/data/remote/calibre';
  import { serverBase } from '$lib/data/remote/server-connect';
  import { desktopGames } from '$lib/data/vn/native-games';
  import {
    downloadServerGame,
    installable,
    isGameFolder,
    saveServerGame,
    serverGameFiles,
    type ServerGameFile
  } from '$lib/data/vn/server-games';
  import { formatBytes } from '$lib/data/vn/vn-upload';
  import { hasWindowsGame, windowsGameBlocker, windowsGameFolder } from '$lib/data/vn/windows-game';
  import { t$ } from '$lib/i18n';
  import { onDestroy } from 'svelte';

  interface Props {
    book: CalibreBook;
    /** The game has a record in this browser already */
    added: boolean;
    oninstall: () => void;
  }

  let { book, added, oninstall }: Props = $props();

  /** More are an installed game's own: the folder or ZIP is the way to get those */
  const listedFiles = 12;
  const picker = (window as any).showDirectoryPicker as
    ((options: object) => Promise<FileSystemDirectoryHandle>) | undefined;

  let files = $state.raw<ServerGameFile[]>();
  let installed = $state(false);
  let error = $state('');
  let saving = $state<{ done: number; total: number }>();
  let saved = $state(false);
  let abort: AbortController | undefined;

  const games = desktopGames();
  /** Desktop app: the files on this computer, and what to open from them */
  let setup = $state<{ id: string; dir: string; discs: number; programs: string[] }>();
  let program = $state('');
  let disc = $state(1);
  let opening = $state(false);

  const size = $derived(files?.reduce((sum, file) => sum + file.size, 0) ?? 0);
  const canInstall = $derived(
    !!files && installable(files) && !installed && !windowsGameBlocker() && !games
  );

  async function load() {
    try {
      installed = await hasWindowsGame(windowsGameFolder(book.title));
      files = await serverGameFiles(book);
    } catch (listError: any) {
      error = $t$('book.gameFilesFailed', { message: listError.message });
    }
  }

  load();
  onDestroy(() => abort?.abort());

  async function download() {
    error = '';
    try {
      const target = await games!.download(book.title);

      if (!target) return;
      setup = undefined;
      abort = new AbortController();
      saving = { done: 0, total: size };

      const { discs, programs } = await downloadServerGame(
        games!,
        target.id,
        files!,
        (done, total) => (saving = { done, total }),
        abort.signal
      );

      setup = { id: target.id, dir: target.dir, discs: target.discs ? discs : 0, programs };
      program = programs[0] ?? '';
    } catch (downloadError: any) {
      if (downloadError?.name !== 'AbortError') error = downloadError.message;
    } finally {
      saving = undefined;
    }
  }

  async function open() {
    error = '';
    opening = true;
    try {
      const result = await games!.install(setup!.id, program, windowsGameFolder(book.title));

      if (result.status === 'error') error = result.message;
      disc = +(program.match(/^Disc (\d+)\//)?.[1] ?? disc);
    } catch (openError: any) {
      error = openError.message;
    } finally {
      opening = false;
    }
  }

  async function save() {
    error = '';
    saved = false;
    try {
      const target = await picker!({ id: 'server-game', mode: 'readwrite' });

      abort = new AbortController();
      saving = { done: 0, total: size };
      await saveServerGame(
        target,
        book.title,
        files!,
        (done, total) => (saving = { done, total }),
        abort.signal
      );
      saved = true;
    } catch (saveError: any) {
      if (saveError?.name !== 'AbortError') error = saveError.message;
    } finally {
      saving = undefined;
    }
  }
</script>

<section class="server-game" aria-labelledby="server-game-title">
  <h2 id="server-game-title" class="server-game-title">{$t$('book.gameFiles')}</h2>
  {#if files}
    <p class="server-game-note">
      {$t$('book.gameFilesCount', { count: files.length, size: formatBytes(size) })}
    </p>
    <div class="server-game-row">
      {#if canInstall}
        <button
          type="button"
          class="app-button app-button-primary"
          disabled={!!saving}
          onclick={oninstall}
        >
          {$t$('book.gameInstall')}
        </button>
      {/if}
      {#if games && !added && installable(files)}
        <button
          type="button"
          class="app-button app-button-primary"
          disabled={!!saving}
          onclick={download}
        >
          {$t$('book.gameSetup')}
        </button>
      {/if}
      {#if games && !added}
        <button type="button" class="app-button" disabled={!!saving} onclick={oninstall}>
          {$t$('book.gameLink')}
        </button>
      {/if}
      {#if picker}
        <button type="button" class="app-button" disabled={!!saving} onclick={save}>
          {$t$('book.gameSave')}
        </button>
      {/if}
      <!-- A connected app signs in with a token, which a plain link can't send. -->
      {#if serverBase}
        {#if !picker}
          <a class="app-button" href="{serverBase}/manage" target="_blank" rel="noreferrer">
            {$t$('book.gameOpenServer')}
          </a>
        {/if}
      {:else if isGameFolder(book)}
        <a class="app-button" href="/api/v1/books/{book.bookId}/files.zip" download>
          {$t$('book.gameZip')}
        </a>
      {/if}
    </div>
    {#if canInstall}
      <p class="server-game-note">{$t$('book.gameInstallHint')}</p>
    {/if}
    {#if games && !added && installable(files) && !setup}
      <p class="server-game-note">{$t$('book.gameSetupHint')}</p>
    {/if}
    {#if setup}
      <p class="server-game-note" role="status">
        {$t$(setup.programs.length ? 'book.gameSetupReady' : 'book.gameSetupNone', {
          dir: setup.dir
        })}
      </p>
      {#if setup.programs.length}
        <div class="server-game-row">
          <select
            class="app-input"
            aria-label={$t$('book.gameSetupProgram')}
            bind:value={program}
            disabled={opening}
          >
            {#each setup.programs as path (path)}<option value={path}>{path}</option>{/each}
          </select>
          <button type="button" class="app-button" disabled={opening} onclick={open}>
            {$t$('book.gameSetupOpen')}
          </button>
        </div>
      {/if}
      {#if opening}
        <p class="server-game-note" role="status">{$t$('book.gameSetupOpening')}</p>
      {/if}
      {#if setup.discs > 1}
        <div class="server-game-row" role="group" aria-label={$t$('book.gameSetupDiscs')}>
          <ButtonToggleGroup
            options={Array.from({ length: setup.discs }, (_, index) => ({
              id: index + 1,
              text: $t$('book.gameSetupDisc', { number: index + 1 })
            }))}
            bind:selectedOptionId={
              () => disc,
              (next) => {
                disc = next;
                games!.disc(setup!.id, next, windowsGameFolder(book.title));
              }
            }
          />
        </div>
      {/if}
    {/if}
    {#if saving}
      <p class="server-game-note" role="status">
        {$t$('book.gameSaving', {
          done: formatBytes(saving.done),
          total: formatBytes(saving.total)
        })}
        <button type="button" class="app-button app-button-quiet" onclick={() => abort?.abort()}>
          {$t$('book.gameStop')}
        </button>
      </p>
    {:else if saved}
      <p class="server-game-note" role="status">{$t$('book.gameSaved')}</p>
    {/if}
    {#if !installable(files)}
      <p class="server-game-note">{$t$('book.gameArchive')}</p>
    {/if}
    {#if !serverBase && files.length <= listedFiles}
      <ul class="server-game-files">
        {#each files as file (file.path)}
          <li>
            <a href={file.url} download lang="ja">{file.path}</a>
            <span class="server-game-note">{formatBytes(file.size)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  {:else if !error}
    <p class="server-game-note" role="status">{$t$('book.gameFilesLoading')}</p>
  {/if}
  {#if error}
    <p class="text-danger" role="alert">{error}</p>
  {/if}
</section>

<style>
  .server-game {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  .server-game-title {
    font-size: var(--type-h2);
    font-weight: 700;
  }

  .server-game-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .server-game-note {
    color: var(--app-muted-fg);
    font-size: var(--type-small);
    font-variant-numeric: tabular-nums;
  }

  .server-game-files {
    margin: 0;
    padding: 0;
    border-top: 2px solid var(--font-color);
    list-style: none;
  }

  .server-game-files li {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    padding: 0.6rem 0;
    border-bottom: 1px solid var(--border-color);
  }

  .server-game-files a {
    min-width: 0;
    overflow-wrap: anywhere;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
</style>
