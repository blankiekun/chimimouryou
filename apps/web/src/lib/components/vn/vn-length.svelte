<script lang="ts">
  /**
   * /hook's choice of what a game's length and progress count, when its script is there
   * (lib/data/vn/vn-script.ts): the whole script, Jiten's count, or the script between two places
   * the player sets (one route, one chapter). Not upstream.
   */
  import type { LengthFrom } from '$lib/data/vn/vn';
  import type { ScriptFollower, ScriptPlace, ScriptRange } from '$lib/data/vn/vn-script';

  interface Props {
    follower: ScriptFollower;
    place: ScriptPlace;
    from: LengthFrom | undefined;
    part: ScriptRange | undefined;
    busy: boolean;
    onchoose: (from: LengthFrom | undefined, part?: ScriptRange) => Promise<void>;
  }

  let { follower, place, from, part, busy, onchoose }: Props = $props();
  let query = $state('');
  let note = $state('');
  const found = $derived(part && query.trim() ? follower.search(query) : undefined);
  const size = $derived(follower.script.text.length);
  const labels = {
    next: 'Right after what I’ve read',
    read: 'In what I’ve read',
    unread: 'Somewhere I haven’t read'
  };

  async function choose(event: Event & { currentTarget: HTMLSelectElement }) {
    const select = event.currentTarget;

    note = '';
    await onchoose((select.value || undefined) as LengthFrom | undefined);
    // Jiten may have no match: the choice stays as it was.
    select.value = from ?? '';
  }

  function setPart(start: number, end: number) {
    if (start >= end) {
      note = 'The start has to come before the end in the script.';
      return;
    }
    note = '';
    query = '';
    onchoose('part', [start, end]);
  }
</script>

<div class="vl">
  <label>
    Count length and progress from
    <select class="app-input" value={from ?? ''} disabled={busy} onchange={choose}>
      <option value="">The game’s script</option>
      <option value="jiten">Jiten’s character count</option>
      <option value="part">Part of the script</option>
    </select>
  </label>
  {#if part}
    {@const [start, end] = part}
    <p class="vl-note">Progress is your place between the two, so an earlier save moves it back.</p>
    <div class="vl-row">
      <span>Start: {start ? 'the line you set' : 'the script’s beginning'}</span>
      {#if place.state === 'exact'}
        <button
          type="button"
          class="app-button app-button-quiet"
          disabled={busy}
          onclick={() => setPart(follower.at ?? 0, end)}
        >
          Start where I am
        </button>
      {/if}
      {#if start}
        <button
          type="button"
          class="app-button app-button-quiet"
          disabled={busy}
          onclick={() => setPart(0, end)}
        >
          Clear start
        </button>
      {/if}
    </div>
    <div class="vl-row">
      <span>End: {end < size ? 'the line you set' : 'the script’s end'}</span>
      {#if place.state === 'exact'}
        <button
          type="button"
          class="app-button app-button-quiet"
          disabled={busy}
          onclick={() => setPart(start, follower.at ?? size)}
        >
          End where I am
        </button>
      {/if}
      {#if end < size}
        <button
          type="button"
          class="app-button app-button-quiet"
          disabled={busy}
          onclick={() => setPart(start, size)}
        >
          Clear end
        </button>
      {/if}
    </div>
    <label>
      Or words from the line it starts or ends with
      <input class="app-input" lang="ja" bind:value={query} />
    </label>
    {#if found?.length}
      <ul aria-label="Places with these words">
        {#each found as line (line.to)}
          <li class="vl-row">
            <span>{labels[line.state]}</span>
            <button
              type="button"
              class="app-button app-button-quiet"
              disabled={busy}
              onclick={() => setPart(line.from, end)}
            >
              Start here
            </button>
            <button
              type="button"
              class="app-button app-button-quiet"
              disabled={busy}
              onclick={() => setPart(start, line.to)}
            >
              End here
            </button>
          </li>
        {/each}
      </ul>
    {:else if query.trim()}
      <p class="vl-note" role="status">
        {found ? 'Not in the script.' : 'Type a little more of the line.'}
      </p>
    {/if}
    {#if note}<p class="vl-note" role="alert">{note}</p>{/if}
  {/if}
</div>

<style>
  .vl {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.75rem;
    font-size: var(--type-small);
  }

  .vl .app-input {
    width: 100%;
  }

  .vl-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .vl ul {
    max-height: 16rem;
    overflow-y: auto;
  }

  .vl-note {
    color: var(--app-muted-fg);
  }
</style>
