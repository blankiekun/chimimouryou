<script lang="ts">
  /**
   * /hook's place in the game's own script (lib/data/vn/vn-script.ts): whether it is known, a
   * search to say it by hand, and, once known, marking the file up to there as read before.
   * No file names, counts of places or script text: they can give away what is to come.
   */
  import type { ScriptFollower, ScriptPlace } from '$lib/data/vn/vn-script';

  interface Props {
    follower: ScriptFollower;
    place: ScriptPlace;
    ongoto: (at: number) => void;
    onearlier: () => void;
  }

  let { follower, place, ongoto, onearlier }: Props = $props();
  let open = $state(false);
  let query = $state('');
  let marked = $state<string>();
  const found = $derived(open ? follower.search(query) : undefined);
  const labels = {
    next: 'Right after what I’ve read',
    read: 'In what I’ve read',
    unread: 'Somewhere I haven’t read'
  };
</script>

<div class="vp">
  <p role="status">
    {place.state === 'exact'
      ? 'Your place in the script is known.'
      : 'Finding your place in the script: the next lines will tell.'}
  </p>
  <div class="vp-actions">
    <button
      type="button"
      class="app-button app-button-quiet"
      aria-expanded={open}
      onclick={() => (open = !open)}
    >
      Find my place…
    </button>
    {#if place.state === 'exact' && marked !== place.file}
      <button
        type="button"
        class="app-button app-button-quiet"
        onclick={() => {
          onearlier();
          marked = place.file;
        }}
      >
        I’ve read this part up to here
      </button>
    {/if}
  </div>
  {#if open}
    <label>
      Words from the line on screen
      <input class="app-input" lang="ja" bind:value={query} />
    </label>
    {#if found?.length}
      <ul aria-label="Where this line is">
        {#each found as { to, state } (to)}
          <li>
            <button
              type="button"
              class="vp-row"
              onclick={() => {
                ongoto(to);
                open = false;
                query = '';
              }}
            >
              {labels[state]}
            </button>
          </li>
        {/each}
      </ul>
    {:else if query.trim()}
      <p class="vp-note" role="status">
        {found ? 'Not in the script.' : 'Type a little more of the line.'}
      </p>
    {/if}
  {/if}
</div>

<style>
  .vp {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.5rem;
    font-size: var(--type-small);
  }

  .vp-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .vp ul {
    max-height: 16rem;
    overflow-y: auto;
  }

  .vp-row {
    width: 100%;
    padding: 0.5rem 0;
    border-bottom: 1px solid var(--border-color);
    text-align: start;
  }

  .vp-note {
    color: var(--app-muted-fg);
  }
</style>
