<script lang="ts">
  import { deleteShelf, renameShelf } from '$lib/data/library/shelves';
  import { t$ } from '$lib/i18n';

  /** Store → one shelf (routes/manage): its name, Rename and Delete (the shelf, not its books). */

  interface Props {
    shelf: string;
    onrenamed: (name: string) => void;
    ondeleted: () => void;
  }

  let { shelf, onrenamed, ondeleted }: Props = $props();

  let name = $state<string>();

  function save(event: SubmitEvent) {
    event.preventDefault();

    const next = name?.trim();

    name = undefined;
    if (!next || next === shelf) return;
    renameShelf(shelf, next);
    onrenamed(next);
  }
</script>

<div class="shelf-header">
  {#if name === undefined}
    <h1 lang="ja">{shelf}</h1>
    <span class="shelf-header-actions">
      <button type="button" class="app-button app-button-quiet" onclick={() => (name = shelf)}>
        {$t$('shelf.rename')}
      </button>
      <button
        type="button"
        class="app-button app-button-quiet"
        onclick={() => {
          deleteShelf(shelf);
          ondeleted();
        }}
      >
        {$t$('shelf.delete')}
      </button>
    </span>
  {:else}
    <form onsubmit={save}>
      <input
        class="app-input"
        type="text"
        maxlength="100"
        aria-label={$t$('shelf.name')}
        bind:value={name}
      />
      <button type="submit" class="app-button">{$t$('shelf.save')}</button>
      <button type="button" class="app-button app-button-quiet" onclick={() => (name = undefined)}>
        {$t$('library.cancel')}
      </button>
    </form>
  {/if}
</div>

<style>
  .shelf-header,
  .shelf-header form {
    display: flex;
    min-width: 0;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.25rem;
  }

  .shelf-header {
    justify-content: space-between;
    margin-bottom: 1.5rem;
  }

  h1 {
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: var(--type-h1);
    font-weight: 700;
    line-height: 1.3;
  }

  .shelf-header-actions {
    display: flex;
    gap: 1.25rem;
  }
</style>
