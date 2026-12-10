<script lang="ts">
  import { faXmark } from '@fortawesome/free-solid-svg-icons';
  import BookCardList from '$lib/components/book-card/book-card-list.svelte';
  import type { BookCardProps } from '$lib/components/book-card/book-card-props';
  import ContinueReadingShelf from '$lib/components/library/continue-reading-shelf.svelte';
  import LearnerDashboard from '$lib/components/words/learner-dashboard.svelte';
  import SeriesGrid from '$lib/components/library/series-grid.svelte';
  import {
    allBooksFilter,
    filterBookCards,
    getLibraryFilter,
    libraryFilterSections,
    seriesFilterKey
  } from '$lib/data/library/library-filters';
  import { orderSeries } from '$lib/data/library/library-sort';
  import PlacementOffer from '$lib/components/placement/placement-offer.svelte';
  import SectionHead from '$lib/components/section-head.svelte';
  import AnalysisToolsOffer from '$lib/components/analysis/analysis-tools-offer.svelte';
  import InstallHint from '$lib/components/standalone/install-hint.svelte';
  import { standalone } from '$lib/data/env';
  import {
    continueReading,
    homeBookTitles$,
    homeRemovedTitles$,
    homeView$,
    libraryTab$,
    removeFromHome,
    seriesGroups
  } from '$lib/data/library/library-home';
  import { StorageKey } from '$lib/data/storage/storage-types';
  import { storageSource$ } from '$lib/data/storage/storage-view';
  import { inputFile } from '$lib/functions/file-dom/input-file';
  import { acceptFor } from '$lib/functions/file-loaders/formats';
  import { t$ } from '$lib/i18n';
  import Fa from 'svelte-fa';

  /**
   * The library's Home tab (routes/manage): the learner dashboard (not on phones: Profile has it),
   * the first-run start, Continue reading and My books (everything added to Home, as a grid with
   * search, Books | Series and types), numbered in order. Friends live in Community (home-social.svelte).
   */

  interface Props {
    bookCards: BookCardProps[];
    currentBookId: number | undefined;
    /** The selection while select mode is on */
    selectedBookIds: ReadonlySet<number> | undefined;
    /** A cover was clicked: the book's page, or in select mode a toggle */
    oncoverclick: (id: number) => void;
    /** A Resume button: open the book */
    onbookread: (id: number) => void;
    /** A long press: select the book */
    onbookselect: (id: number) => void;
    /** Select mode on */
    onselect: () => void;
    /** Files picked in the first-run start */
    onfiles: (files: FileList | File[]) => void;
  }

  let {
    bookCards,
    currentBookId,
    selectedBookIds,
    oncoverclick,
    onbookread,
    onbookselect,
    onselect,
    onfiles
  }: Props = $props();

  const continueCards = $derived(continueReading(bookCards, $homeRemovedTitles$));
  const homeCards = $derived.by(() => {
    const byTitle = new Map(bookCards.map((card) => [card.title, card]));

    return $homeBookTitles$
      .map((title) => byTitle.get(title))
      .filter((card): card is BookCardProps => !!card);
  });

  let searchTerm = $state('');
  let chosenFilter = $state(allBooksFilter.key);

  const types = $derived(
    libraryFilterSections
      .find((section) => section.key === 'type')!
      .filters.filter((type) => homeCards.some((card) => type.test(card, 0)))
  );
  // Back to all once the last book of the chosen type or series is off Home.
  const filter = $derived(
    homeCards.some((card) => getLibraryFilter(chosenFilter).test(card, 0))
      ? chosenFilter
      : allBooksFilter.key
  );
  const series = $derived(filter.startsWith('series:') ? filter.slice('series:'.length) : '');
  // Visual novels aren't grouped in series
  const showSeries = $derived($homeView$ === 'series' && filter !== 'vn');
  const visibleCards = $derived.by(() => {
    const cards = filterBookCards(homeCards, filter, searchTerm);

    return series ? orderSeries(cards) : cards;
  });

  function setView(view: 'books' | 'series') {
    if (series) chosenFilter = allBooksFilter.key;
    $homeView$ = view;
  }

  function openSeries(name: string) {
    chosenFilter = seriesFilterKey(name);
    searchTerm = '';
    $homeView$ = 'books';
  }
  const firstRun = $derived(!continueCards.length && !homeCards.length);
  const myBooksNumber = $derived(1 + Number(firstRun) + Number(!!continueCards.length));
</script>

<div class="home">
  <LearnerDashboard
    books={standalone || $storageSource$ === StorageKey.CALIBRE ? bookCards : undefined}
  />
  <PlacementOffer />
  {#if firstRun}
    <section class="home-start" aria-label={$t$('home.startReading')}>
      <SectionHead number={1} title={$t$('home.startReading')} />
      <span class="home-start-actions">
        <button
          type="button"
          class="app-button app-button-primary"
          onclick={() => ($libraryTab$ = 'store')}
        >
          {$t$(standalone ? 'home.openLibrary' : 'home.openStore')}
        </button>
        <label class="app-button">
          <input
            type="file"
            accept={acceptFor(
              $storageSource$ === StorageKey.CALIBRE
                ? ['book', 'manga']
                : ['book', 'manga', 'mokuro']
            )}
            multiple
            hidden
            use:inputFile={onfiles}
          />
          {$t$('home.importBook')}
        </label>
      </span>
    </section>
  {/if}
  <ContinueReadingShelf
    books={continueCards}
    number={1}
    heading={$t$('home.continueReading')}
    {currentBookId}
    {selectedBookIds}
    on:bookClick={(ev) => oncoverclick(ev.detail.id)}
    on:bookRead={(ev) => onbookread(ev.detail.id)}
    on:bookSelect={(ev) => onbookselect(ev.detail.id)}
    removeTitle={$t$('home.remove')}
    on:remove={(ev) => removeFromHome([ev.detail.title])}
  />
  {#if homeCards.length}
    <section class="home-books" aria-label={$t$('home.myBooks')}>
      <SectionHead number={myBooksNumber} title={$t$('home.myBooks')} count={homeCards.length} />
      <div class="home-books-bar">
        <input
          type="search"
          class="app-input home-books-search"
          placeholder={$t$('library.searchPlaceholder')}
          aria-label={$t$('library.searchPlaceholder')}
          autocomplete="off"
          bind:value={searchTerm}
        />
        {#if filter !== 'vn'}
          <div class="app-segmented" role="radiogroup" aria-label={$t$('home.view')}>
            {#each ['books', 'series'] as const as view (view)}
              <button
                type="button"
                role="radio"
                class="app-segment"
                class:app-segment-selected={showSeries === (view === 'series')}
                aria-checked={showSeries === (view === 'series')}
                onclick={() => setView(view)}
              >
                {$t$(`store.${view}`)}
              </button>
            {/each}
          </div>
        {/if}
        {#if types.length > 1}
          <div class="app-segmented" role="radiogroup" aria-label={$t$('library.type')}>
            {#each [allBooksFilter, ...types] as type (type.key)}
              <button
                type="button"
                role="radio"
                class="app-segment"
                class:app-segment-selected={filter === type.key}
                aria-checked={filter === type.key}
                onclick={() => (chosenFilter = type.key)}
              >
                {$t$(type.key === allBooksFilter.key ? 'home.allTypes' : type.label)}
              </button>
            {/each}
          </div>
        {/if}
        {#if !showSeries}
          <button
            type="button"
            class="app-button app-button-quiet home-books-select"
            onclick={onselect}
          >
            {$t$('library.select')}
          </button>
        {/if}
      </div>
      {#if series}
        <button
          type="button"
          class="app-button home-books-series"
          title={$t$('home.showAll')}
          onclick={() => (chosenFilter = allBooksFilter.key)}
        >
          <span class="truncate" lang="ja">{series}</span>
          <Fa icon={faXmark} />
        </button>
      {/if}
      {#if showSeries}
        <SeriesGrid
          groups={seriesGroups(visibleCards)}
          on:showSeries={(ev) => openSeries(ev.detail)}
        />
      {:else if visibleCards.length}
        <BookCardList
          bookCards={visibleCards}
          {currentBookId}
          selectedBookIds={selectedBookIds ?? new Set()}
          selectMode={!!selectedBookIds}
          removeTitle={$t$('home.remove')}
          on:bookClick={(ev) => oncoverclick(ev.detail.id)}
          on:bookSelect={(ev) => onbookselect(ev.detail.id)}
          on:removeBookClick={(ev) =>
            removeFromHome(
              homeCards.filter((card) => card.id === ev.detail.id).map((card) => card.title)
            )}
        />
      {:else}
        <p class="library-empty-text">{$t$('home.noMatches')}</p>
      {/if}
    </section>
  {:else}
    <section class="home-start" aria-label={$t$('home.myBooks')}>
      <SectionHead number={myBooksNumber} title={$t$('home.myBooks')} count={0} />
      <p class="library-empty-text">
        {$t$(standalone ? 'home.myBooksEmptyLibrary' : 'home.myBooksEmpty')}
      </p>
    </section>
  {/if}
  {#if standalone}
    <AnalysisToolsOffer />
    <InstallHint />
  {/if}
</div>

<style>
  .home {
    display: flex;
    max-width: 75rem;
    flex-direction: column;
    gap: 3.5rem;
    margin: 0 auto;
    padding-top: 1.25rem;
  }

  @media (max-width: 639px) {
    .home {
      gap: 2.5rem;
      padding-top: 0.5rem;
    }

    /* Phones see the dashboard on Profile; still mounted, it keeps saving read progress */
    .home > :global(.dashboard) {
      display: none;
    }
  }

  .home-books {
    display: flex;
    min-width: 0;
    flex-direction: column;
    gap: 1.5rem;
  }

  .home-books-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem 1.25rem;
  }

  .home-books-search {
    flex: 1 1 14rem;
    min-width: 0;
    max-width: 22rem;
  }

  @media (max-width: 639px) {
    .home-books-search {
      flex-basis: 100%;
      max-width: none;
    }
  }

  .home-books-select {
    margin-left: auto;
  }

  .home-books-series {
    max-width: 100%;
    align-self: flex-start;
  }

  .home-start {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1rem;
  }

  .home-start :global(.section-head) {
    align-self: stretch;
  }

  .home-start > p {
    max-width: 40rem;
  }

  .home-start-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }
</style>
