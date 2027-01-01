<script lang="ts">
  import DialogTemplate from '$lib/components/dialog-template.svelte';
  import { dialogManager } from '$lib/data/dialog-manager';
  import { bookShelves$, setOnShelf, shelfNames, shelvesOf } from '$lib/data/library/shelves';
  import { t$ } from '$lib/i18n';

  /** Puts titles (a selection, a series, a book page's) on the reader's shelves (shelves.ts); each change is kept at once. */

  interface Props {
    titles: string[];
  }

  let { titles }: Props = $props();

  let name = $state('');

  const shelves = $derived(
    shelfNames($bookShelves$).map((shelf) => {
      const count = titles.filter((title) =>
        shelvesOf($bookShelves$, title).includes(shelf)
      ).length;

      return { shelf, all: count === titles.length, some: count > 0 && count < titles.length };
    })
  );

  function add(event: SubmitEvent) {
    event.preventDefault();
    if (name.trim()) setOnShelf(titles, name.trim(), true);
    name = '';
  }
</script>

<DialogTemplate>
  <svelte:fragment slot="header">
    {titles.length === 1
      ? $t$('shelf.titleOne', { title: titles[0] })
      : $t$('shelf.title', { count: titles.length })}
  </svelte:fragment>
  <div slot="content" class="shelf-dialog flex w-[28rem] max-w-full flex-col gap-4">
    {#if shelves.length}
      <ul class="max-h-[40vh] overflow-y-auto border-t-2 border-fg">
        {#each shelves as { shelf, all, some } (shelf)}
          <li>
            <label
              class="flex min-h-[var(--app-control-height)] cursor-pointer items-center gap-3 border-b border-line hover:bg-hover"
            >
              <input
                type="checkbox"
                checked={all}
                indeterminate={some}
                onchange={() => setOnShelf(titles, shelf, !all)}
              />
              <span class="min-w-0 truncate" lang="ja">{shelf}</span>
            </label>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="text-small text-muted">{$t$('shelf.none')}</p>
    {/if}
    <form class="flex gap-2" onsubmit={add}>
      <input
        class="app-input min-w-0 flex-1"
        type="text"
        maxlength="100"
        placeholder={$t$('shelf.new')}
        aria-label={$t$('shelf.new')}
        bind:value={name}
      />
      <button type="submit" class="app-button" disabled={!name.trim()}>{$t$('shelf.add')}</button>
    </form>
  </div>
  <button
    slot="footer"
    type="button"
    class="app-button app-button-primary"
    onclick={() => dialogManager.dialogs$.next([])}
  >
    {$t$('shelf.done')}
  </button>
</DialogTemplate>
