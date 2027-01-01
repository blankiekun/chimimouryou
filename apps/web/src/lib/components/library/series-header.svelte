<script lang="ts">
  import type { BookCardProps } from '$lib/components/book-card/book-card-props';
  import { homeBookTitles$ } from '$lib/data/library/library-home';
  import { toggleSeriesOnHome } from '$lib/data/library/series-on-home';
  import { t$ } from '$lib/i18n';

  /**
   * Store → one series (routes/manage): its name, author and counts, and Add all to Home (Remove all when they are there).
   */

  interface Props {
    series: string;
    /** The series' books in reading order (not empty) */
    cards: BookCardProps[];
    onshelves: () => void;
  }

  let { series, cards, onshelves }: Props = $props();

  const missing = $derived(cards.filter((card) => !$homeBookTitles$.includes(card.title)));
</script>

<div class="series-header">
  <div class="min-w-0">
    <h1 class="series-header-title" lang="ja">{series}</h1>
    <p class="series-header-meta" lang="ja">
      {[
        cards[0].authors !== 'Unknown' ? cards[0].authors : '',
        $t$('store.seriesMeta', {
          count: cards.length,
          started: cards.filter((card) => card.progress > 0).length,
          missing: missing.length
        })
      ]
        .filter(Boolean)
        .join(' · ')}
    </p>
  </div>
  <span class="series-header-actions">
    <button type="button" class="app-button" onclick={onshelves}>{$t$('library.shelves')}</button>
    <button
      type="button"
      class="app-button"
      class:app-button-primary={missing.length}
      onclick={() => toggleSeriesOnHome(series, cards)}
    >
      {missing.length
        ? $t$('store.addAll', { count: missing.length })
        : $t$('store.removeAll', { count: cards.length })}
    </button>
  </span>
</div>

<style>
  .series-header {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1rem 2rem;
    margin-bottom: 1.5rem;
  }

  .series-header-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .series-header-title {
    font-size: var(--type-h1);
    font-weight: 700;
    line-height: 1.3;
  }

  .series-header-meta {
    margin-top: 0.25rem;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }
</style>
