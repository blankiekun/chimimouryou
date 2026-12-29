<script lang="ts">
  /**
   * Desktop app only: the games in a folder the user picks (games.js `scan`), added together. A
   * title already in the library is linked to that game, so a moved game or one added on another
   * device gets no second record; a title of anything else is refused. From the "Add an installed
   * game" dialog.
   */
  import type { BookCardProps } from '$lib/components/book-card/book-card-props';
  import { dialogManager } from '$lib/data/dialog-manager';
  import { matchKey } from '$lib/data/discord/discord-covers';
  import { gameQueries } from '$lib/data/library/game-match';
  import { loadCalibreCatalog } from '$lib/data/remote/calibre';
  import { database } from '$lib/data/store';
  import { desktopGames, refreshMissingGames, type ScannedGame } from '$lib/data/vn/native-games';
  import { isVn, vnInfo } from '$lib/data/vn/vn';
  import { windowsGameBook, windowsGameFolder } from '$lib/data/vn/windows-game';
  import type { LoadData } from '$lib/functions/file-loaders/types';
  import { t$, type MessageKey } from '$lib/i18n';

  interface Props {
    cards: BookCardProps[];
    save: (...books: LoadData[]) => Promise<void>;
  }

  type State = 'new' | 'library' | 'moved' | 'elsewhere' | 'taken';

  interface Row {
    game: ScannedGame;
    title: string;
    program: number;
    state: State;
    /** The record's key; `record`: it is in the library already */
    folder: string;
    record: boolean;
    on: boolean;
  }

  const notes: Record<State, MessageKey> = {
    new: 'vn.scanNew',
    library: 'vn.scanInLibrary',
    moved: 'vn.scanMoved',
    elsewhere: 'vn.scanElsewhere',
    taken: 'vn.scanTaken'
  };

  let { cards, save }: Props = $props();
  const games = desktopGames()!;
  let rows = $state<Row[]>();
  let dir = $state('');
  let known = $state(0);
  let installed: string[] = [];
  let busy = $state(false);
  let error = $state('');

  const chosen = $derived((rows ?? []).filter((row) => row.on && row.state !== 'taken'));
  const twice = $derived(new Set(chosen.map((row) => row.folder)).size < chosen.length);
  const ready = $derived(chosen.length > 0 && !twice && chosen.every((row) => row.title.trim()));

  /** The library's title for a folder's name, else that name without its [brand] and (format) */
  // shortcut: only a card's own and shown title; add its romaji and English names if folders named
  // that way often come up as new.
  function titleOf({ name, moved, linked }: ScannedGame) {
    const [query = name] = gameQueries(name);
    const keys = [matchKey(name), matchKey(query)];
    const card = cards.find(
      ({ vn, title, displayTitle }) =>
        vn && [title, displayTitle ?? ''].some((text) => text && keys.includes(matchKey(text)))
    );

    return moved ?? linked ?? card?.title ?? query;
  }

  async function lookUp(title: string, game: ScannedGame) {
    const card = cards.find((found) => found.title === title);
    const stored = await database.getDataByTitle(title);
    const info = stored?.elementHtml && isVn(stored) ? vnInfo(stored) : undefined;
    const isGame = info?.engine === 'vnbox';
    // A server game is in the library, but has no record to play until it is added here.
    const serverGame =
      card?.calibreId !== undefined &&
      (await loadCalibreCatalog()).some((book) => book.title === title && book.format === 'GAME');
    const taken = stored?.elementHtml
      ? !isGame
      : !!card && (!card.vn || (card.calibreId !== undefined && !serverGame));
    const state: State = taken
      ? 'taken'
      : !card && !stored
        ? 'new'
        : game.moved === title
          ? 'moved'
          : installed.includes(title) && game.linked !== title
            ? 'elsewhere'
            : 'library';

    return {
      state,
      folder: (isGame && info?.folder) || windowsGameFolder(title),
      record: isGame || (!!card && !serverGame)
    };
  }

  async function rename(row: Row) {
    const was = row.state;

    Object.assign(row, await lookUp(row.title.trim(), row.game));
    // Refused by its old name only, or by the new one.
    if (was === 'taken' || row.state === 'taken') row.on = row.state !== 'taken';
  }

  async function scan() {
    busy = true;
    error = '';
    try {
      const result = await games.scan();

      if (result.status === 'error') throw new Error(result.message);
      if (result.status !== 'scanned') return;
      ({ dir, installed } = result);

      const titles = new Set(cards.map((card) => card.title));
      // Linked to a game that was deleted from the library since: offered again.
      const found = result.games.filter(({ linked }) => !linked || !titles.has(linked));

      known = result.games.length - found.length;
      rows = await Promise.all(
        found.map(async (game) => {
          const title = titleOf(game);
          const is = await lookUp(title, game);

          return {
            game,
            title,
            program: game.program,
            ...is,
            on: !['elsewhere', 'taken'].includes(is.state)
          };
        })
      );
    } catch (scanError: any) {
      error = scanError.message;
    } finally {
      busy = false;
    }
  }

  async function add() {
    busy = true;
    error = '';

    const failed: string[] = [];

    try {
      // As the titles are now: Add can be pressed before a changed title was looked up.
      for (const row of chosen) Object.assign(row, await lookUp(row.title.trim(), row.game));

      const adding = [...chosen];

      if (twice || !adding.length) return;

      // The records first: a game linked without one would be in no library.
      await save(
        ...adding
          .filter((row) => !row.record)
          .map((row) =>
            windowsGameBook(row.title.trim(), row.game.programs[row.program], undefined, undefined)
          )
      );
      for (const { game, program, folder, title } of adding) {
        const result = await games.link(game.id, program, folder, title.trim());

        if (result.status !== 'ok') failed.push(`${title}: ${result.message}`);
      }
      await refreshMissingGames();
      if (failed.length) throw new Error(failed.join('\n'));
      dialogManager.dialogs$.next([]);
    } catch (addError: any) {
      error = addError.message;
    } finally {
      busy = false;
    }
  }

  scan();
</script>

<svelte:window
  onkeydown={(event) => event.key === 'Escape' && !busy && dialogManager.dialogs$.next([])}
/>

<section class="sg" aria-labelledby="sg-title">
  <h2 id="sg-title" class="sg-title">{$t$('vn.scanTitle')}</h2>
  <p class="sg-dim">{$t$('vn.scanLead')}</p>
  <div class="sg-folder">
    <button type="button" class="app-button" onclick={scan} disabled={busy}>
      {$t$(rows ? 'vn.scanAnother' : 'vn.scanChoose')}
    </button>
    {#if dir}<span class="sg-dim sg-path">{dir}</span>{/if}
  </div>

  {#if rows?.length}
    <ul class="sg-list">
      {#each rows as row (row.game.id)}
        <li class="sg-row" data-title={row.title}>
          <input
            type="checkbox"
            aria-label={$t$('vn.scanAddThis', { title: row.title })}
            bind:checked={row.on}
            disabled={busy || row.state === 'taken'}
          />
          <div class="sg-fields">
            <input
              class="app-input"
              aria-label={$t$('vn.scanGameTitle')}
              lang="ja"
              bind:value={row.title}
              disabled={busy}
              onchange={() => rename(row)}
            />
            <select
              class="app-input"
              aria-label={$t$('vn.scanProgram')}
              value={row.game.programs[row.program]}
              disabled={busy}
              onchange={(event) => (row.program = event.currentTarget.selectedIndex)}
            >
              {#each row.game.programs as program (program)}
                <option value={program}>{program}</option>
              {/each}
            </select>
            <span class="sg-note" class:sg-warn={row.state === 'taken'}>
              {$t$(notes[row.state])}
            </span>
            <span class="sg-dim sg-path" lang="ja">{row.game.path}</span>
          </div>
        </li>
      {/each}
    </ul>
  {:else if rows}
    <p class="sg-none">{$t$(known ? 'vn.scanNothingNew' : 'vn.scanNothing')}</p>
  {/if}
  {#if known && rows?.length}
    <p class="sg-dim">{$t$('vn.scanKnown', { count: known })}</p>
  {/if}
  {#if twice}<p class="sg-warn" role="alert">{$t$('vn.scanTwice')}</p>{/if}
  {#if error}<p class="sg-warn sg-error" role="alert">{error}</p>{/if}

  <footer class="sg-actions">
    <button
      type="button"
      class="app-button"
      disabled={busy}
      onclick={() => dialogManager.dialogs$.next([])}
    >
      {$t$('vn.scanCancel')}
    </button>
    <button
      type="button"
      class="app-button app-button-primary"
      disabled={busy || !ready}
      onclick={add}
    >
      {$t$(chosen.length === 1 ? 'vn.scanAddOne' : 'vn.scanAdd', { count: chosen.length })}
    </button>
  </footer>
</section>

<style>
  .sg {
    display: flex;
    width: min(44rem, 88vw);
    max-height: 85vh;
    flex-direction: column;
    gap: 1rem;
    padding: 1.5rem;
    border-top: 2px solid var(--font-color);
    border-radius: 2px;
    background: var(--surface-strong-color);
    color: var(--font-color);
    font-size: var(--type-body);
  }

  .sg-title {
    font-size: var(--type-h2);
    font-weight: 700;
    line-height: 1.3;
  }

  .sg-folder,
  .sg-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .sg-actions {
    justify-content: flex-end;
  }

  .sg-dim,
  .sg-note {
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }

  .sg-path {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .sg-warn {
    color: var(--app-danger-color);
    font-size: var(--type-small);
  }

  .sg-error {
    white-space: pre-line;
  }

  .sg-list {
    min-height: 8rem;
    margin: 0;
    padding: 0;
    border-top: 2px solid var(--font-color);
    list-style: none;
    overflow-y: auto;
  }

  .sg-row {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding: 0.75rem 0.25rem;
    border-bottom: 1px solid var(--border-color);
  }

  .sg-row > input {
    flex: none;
    margin-top: 0.75rem;
    accent-color: var(--accent-color);
  }

  .sg-fields {
    display: grid;
    min-width: 0;
    flex: 1;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 0.25rem 0.75rem;
  }
</style>
