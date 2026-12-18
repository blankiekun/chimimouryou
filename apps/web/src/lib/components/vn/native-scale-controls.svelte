<script lang="ts">
  /**
   * The running game's size (desktop app, /hook): as is, 125–200 %, or Full screen (pseudo
   * fullscreen: the game stays windowed behind a live, bigger picture of it; desktop scaler.js).
   * Kept per game. Hidden while no game runs with the helper or on native Wayland (no capture).
   */
  import { desktopGames, type GameScale } from '$lib/data/vn/native-games';
  import { onMount } from 'svelte';

  const games = desktopGames();
  let available = $state(false);
  let scale = $state<GameScale>(1);
  const sizes: { value: GameScale; label: string }[] = [
    { value: 1, label: '100%' },
    { value: 1.25, label: '125%' },
    { value: 1.5, label: '150%' },
    { value: 1.75, label: '175%' },
    { value: 2, label: '200%' },
    { value: 'fill', label: 'Full screen' }
  ];

  onMount(() => {
    games?.scale().then((state) => ({ available, scale } = state));
  });

  async function change(value: GameScale) {
    ({ available, scale } = (await games?.scale(value)) ?? { available: false, scale: 1 });
  }
</script>

{#if available}
  <div class="scale-field">
    <span aria-hidden="true">Game size</span>
    <div class="app-segmented" role="radiogroup" aria-label="Game size">
      {#each sizes as { value, label } (value)}
        <button
          type="button"
          role="radio"
          class="app-segment"
          class:app-segment-selected={scale === value}
          aria-checked={scale === value}
          onclick={() => change(value)}
        >
          {label}
        </button>
      {/each}
    </div>
  </div>
  {#if scale !== 1}
    <p class="scale-note" role="status">
      A live copy of the game, bigger; it hides while another window is in front. Games that read
      the cursor themselves may not follow clicks on it.
    </p>
  {/if}
{/if}

<style>
  .scale-field {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }

  .scale-note {
    margin: 0.5rem 0;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }
</style>
