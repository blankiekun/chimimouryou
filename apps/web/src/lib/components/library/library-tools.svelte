<script lang="ts">
  import AdminSection from '$lib/components/admin/admin-section.svelte';
  import type { BookCardProps } from '$lib/components/book-card/book-card-props';
  import DifficultyPanel from '$lib/components/difficulty/difficulty-panel.svelte';
  import {
    aiFeatureState$,
    isReady,
    liveConnections,
    setFeature
  } from '$lib/data/ai/ai-connections';
  import { aiConnections$, modelShortName } from '$lib/data/ai/ai-settings';
  import {
    analysisToolsState$,
    analysisToolsSupported,
    checkAnalysisTools
  } from '$lib/data/analysis/analysis-tools';
  import { backgroundAnalysis$, estimateStoredBooks } from '$lib/data/analysis/background-analysis';
  import { pagePath, selfHostingGuideUrl, standalone } from '$lib/data/env';
  import {
    duplicatesFor,
    findDetails,
    resetTagChoices,
    tagBooks,
    tagChoices,
    tagChoices$,
    taggedTitles,
    withoutDetails
  } from '$lib/data/library/library-tools';
  import { bookShelves$, shelfNames } from '$lib/data/library/shelves';
  import { StorageKey } from '$lib/data/storage/storage-types';
  import { t$ } from '$lib/i18n';
  import { onDestroy, onMount } from 'svelte';

  /**
   * Library tools (Store → Tools): work on the whole library or one shelf. A layer over /manage like the book
   * page, for admins in the server's library and for anyone in a local one (routes/manage decides).
   * One run at a time, stopped when the page closes; the work itself is library-tools.ts.
   */

  interface Props {
    bookCards: BookCardProps[];
    source: StorageKey;
    /** The shelf the Store shows, where the tools start; '': all titles */
    shelf: string;
    onclose: () => void;
    /** Show the duplicates in the Store, where they can be compared, selected and deleted */
    onduplicates: (shelf: string) => void;
    /** Details or tags were saved */
    onchanged: () => void;
  }

  let { bookCards, source, shelf, onclose, onduplicates, onchanged }: Props = $props();

  // svelte-ignore state_referenced_locally
  let scope = $state(shelf);

  const isCalibre = $derived(source === StorageKey.CALIBRE);
  const local = $derived(!isCalibre);
  const shelves = $derived(shelfNames($bookShelves$));
  const cards = $derived(
    scope ? bookCards.filter((card) => card.shelves?.includes(scope)) : bookCards
  );
  const inScope = $derived(new Set(cards.map((card) => card.title)));
  const duplicates = $derived(duplicatesFor(bookCards, scope).length);
  const ai = $derived($aiFeatureState$.tags);
  const connections = $derived($aiConnections$ && liveConnections('text'));

  let layer: HTMLDivElement;
  let allMissing = $state<BookCardProps[]>();
  let tagged = $state<Set<string>>();
  let run = $state<{ tool: 'details' | 'tags'; done: number; total: number }>();
  let failed = $state<{ tool: 'load' | 'details' | 'tags'; message: string }>();
  let result = $state<{ found: number; missed: string[] }>();
  let tagResult = $state<Awaited<ReturnType<typeof tagBooks>>>();
  let again = $state(false);
  let estimated = $state(false);
  /** An estimate of the server's books finished: the cards show it */
  let finishedCompute = $state(false);

  $effect(() => {
    if (finishedCompute) onchanged();
  });

  let controller: AbortController | undefined;

  const missing = $derived(allMissing?.filter((card) => inScope.has(card.title)));
  /** Visual novels have no text to send */
  const taggable = $derived(cards.filter((card) => !card.vn));
  const alreadyTagged = $derived(taggable.filter((card) => tagged?.has(card.title)).length);
  const toTag = $derived(taggable.filter((card) => again || !tagged?.has(card.title)));

  onMount(() => {
    layer.focus();
    if (standalone) checkAnalysisTools();
    load();
  });
  onDestroy(() => controller?.abort());

  async function load() {
    try {
      [allMissing, tagged] = await Promise.all([
        withoutDetails(bookCards, local),
        taggedTitles(local)
      ]);
    } catch (error: any) {
      failed = { tool: 'load', message: error.message };
    }
  }

  async function start(
    tool: 'details' | 'tags',
    total: number,
    work: (progress: (done: number) => void, signal: AbortSignal) => Promise<void>
  ) {
    controller = new AbortController();
    failed = undefined;
    run = { tool, done: 0, total };

    const { signal } = controller;

    try {
      await work((done) => (run = { tool, done, total }), signal);
    } catch (error: any) {
      if (!signal.aborted) failed = { tool, message: error.message };
    } finally {
      run = undefined;
      // What was saved before a stop or an error counts too.
      onchanged();
      await load();
    }
  }

  const details = () =>
    start('details', missing!.length, async (progress, signal) => {
      result = undefined;
      result = await findDetails(missing!, local, progress, signal);
    });

  const tags = () =>
    start('tags', toTag.length, async (progress, signal) => {
      tagResult = undefined;
      tagResult = await tagBooks(toTag, source, tagChoices($tagChoices$), progress, signal);
      again = false;
    });

  async function estimate() {
    estimated = false;
    await estimateStoredBooks(scope ? cards.map((card) => card.title) : undefined);
    estimated = true;
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

{#snippet progress(tool: 'details' | 'tags')}
  {#if run?.tool === tool}
    <div class="tool-actions" role="status">
      <progress class="library-progress" value={run.done} max={run.total}></progress>
      <span class="tabular-nums">
        {$t$('tools.progress', { done: run.done, total: run.total })}
      </span>
      <button type="button" class="app-button" onclick={() => controller?.abort()}>
        {$t$('tools.stop')}
      </button>
    </div>
  {/if}
  {#if failed?.tool === tool}
    <p class="tool-error" role="alert">{failed.message}</p>
  {/if}
{/snippet}

<div
  class="tools"
  role="dialog"
  aria-modal="true"
  aria-labelledby="library-tools-title"
  tabindex="-1"
  bind:this={layer}
>
  <div class="tools-body">
    <button type="button" class="app-button app-button-quiet tools-back" onclick={onclose}>
      ← {$t$(standalone ? 'nav.library' : 'nav.store')}
    </button>
    <div>
      <h1 id="library-tools-title">{$t$('tools.title')}</h1>
      <p class="tools-note">{$t$('tools.stays')}</p>
      {#if shelves.length}
        <label class="tools-scope">
          {$t$('tools.scope')}
          <select
            class="app-input"
            disabled={!!run}
            bind:value={scope}
            onchange={() => {
              result = undefined;
              tagResult = undefined;
              estimated = false;
            }}
          >
            <option value="">{$t$('tools.scopeAll')}</option>
            {#each shelves as name (name)}
              <option value={name}>{name}</option>
            {/each}
          </select>
        </label>
      {/if}
    </div>

    <AdminSection number={1} title={$t$('library.sortDifficulty')}>
      {#if isCalibre}
        <DifficultyPanel
          admin
          onlyIds={scope
            ? cards.map((card) => card.calibreId).filter((id) => id !== undefined)
            : undefined}
          bind:finishedCompute
        />
      {:else if !standalone}
        <p class="tool-text">{$t$('tools.difficultyServer')}</p>
      {:else if !analysisToolsSupported()}
        <p class="tool-text">
          {$t$('book.needsDesktopOrServer')}
          <a href={selfHostingGuideUrl} target="_blank" rel="noreferrer">
            {$t$('book.selfHosting')}
          </a>
        </p>
      {:else if $analysisToolsState$.difficulty !== 'ready'}
        <p class="tool-text">
          {$t$('book.needsAnalysisTools')}
          <a href="{pagePath}/settings?section=general#general-analysis">
            {$t$('book.downloadAnalysisTools')}
          </a>
        </p>
      {:else}
        <p class="tool-text">{$t$('tools.difficultyText')}</p>
        <div class="tool-actions">
          <button
            type="button"
            class="app-button"
            disabled={!!$backgroundAnalysis$}
            onclick={estimate}
          >
            {$t$('tools.estimateAll')}
          </button>
          {#if $backgroundAnalysis$}
            <span role="status">{$t$('home.analysing', $backgroundAnalysis$)}</span>
          {:else if estimated}
            <span role="status">{$t$('tools.estimated')}</span>
          {/if}
        </div>
      {/if}
    </AdminSection>

    <AdminSection number={2} title={$t$('tools.duplicates')}>
      <p class="tool-text">{$t$('tools.duplicatesText')}</p>
      {#if duplicates}
        <div class="tool-actions">
          <button type="button" class="app-button" onclick={() => onduplicates(scope)}>
            {$t$('tools.showDuplicates', { count: duplicates })}
          </button>
        </div>
      {:else}
        <p>{$t$('tools.noDuplicates')}</p>
      {/if}
    </AdminSection>

    <AdminSection number={3} title={$t$('tools.details')}>
      <p class="tool-text">{$t$('tools.detailsText')}</p>
      {#if failed?.tool === 'load'}
        <p class="tool-error" role="alert">{failed.message}</p>
      {:else if !missing}
        <p role="status">{$t$('tools.loading')}</p>
      {:else if missing.length}
        <div class="tool-actions">
          <button type="button" class="app-button" disabled={!!run} onclick={details}>
            {$t$(missing.length === 1 ? 'tools.findDetailsOne' : 'tools.findDetails', {
              count: missing.length
            })}
          </button>
        </div>
      {:else}
        <p>{$t$('tools.detailsComplete')}</p>
      {/if}
      {@render progress('details')}
      {#if result}
        <p class="tool-note" role="status">
          {$t$('tools.detailsResult', { found: result.found, missed: result.missed.length })}
        </p>
        {#if result.missed.length}
          <details>
            <summary>{$t$('tools.missed')}</summary>
            <ul>
              {#each result.missed as title (title)}
                <li lang="ja">{title}</li>
              {/each}
            </ul>
          </details>
        {/if}
      {/if}
    </AdminSection>

    <AdminSection number={4} title={$t$('tools.tags')}>
      {#if !ai.connection}
        <p class="tool-text">
          {$t$('tools.tagsNeedConnection')}
          <a href="{pagePath}/settings?section=ai#ai-connections">{$t$('tools.aiSettings')}</a>
        </p>
      {:else}
        <p class="tool-text">
          {$t$('tools.tagsText', { provider: ai.connection.name })}
        </p>
        <div class="tools-scope">
          <label>
            {$t$('ai.connection')}
            <select
              class="app-input"
              disabled={!!run}
              value={ai.connection.id}
              onchange={(event) =>
                setFeature('tags', { connection: event.currentTarget.value, model: '' })}
            >
              {#each connections as connection (connection.id)}
                <option value={connection.id}>{connection.name}</option>
              {/each}
            </select>
          </label>
          <span class="tool-note">
            {$t$('ai.model')}: {modelShortName(ai.model) || '—'}
            <a class="underline" href="{pagePath}/settings?section=ai#ai-features">
              {$t$('tools.changeModel')}
            </a>
          </span>
        </div>
        {#if !isReady(ai)}
          <p class="tool-error" role="alert">{$t$('ai.needsKey')}</p>
        {/if}
        <label class="tools-choices">
          {$t$('tools.tagChoices')}
          <textarea class="app-input" rows="5" disabled={!!run} bind:value={$tagChoices$}
          ></textarea>
        </label>
        <button
          type="button"
          class="app-button app-button-quiet"
          disabled={!!run}
          onclick={resetTagChoices}
        >
          {$t$('tools.resetTags')}
        </button>
        {#if alreadyTagged}
          <label class="tools-again">
            <input type="checkbox" disabled={!!run} bind:checked={again} />
            {$t$('tools.tagAgain', { count: alreadyTagged })}
          </label>
        {/if}
        {#if tagged}
          <div class="tool-actions">
            <button
              type="button"
              class="app-button"
              disabled={!!run || !isReady(ai) || !toTag.length || !tagChoices($tagChoices$).length}
              onclick={tags}
            >
              {$t$(toTag.length === 1 ? 'tools.tagBooksOne' : 'tools.tagBooks', {
                count: toTag.length
              })}
            </button>
          </div>
        {/if}
        {@render progress('tags')}
        {#if tagResult}
          <p class="tool-note" role="status">
            {$t$(tagResult.tagged === 1 ? 'tools.taggedOne' : 'tools.tagged', {
              count: tagResult.tagged
            })}
          </p>
          {#if tagResult.missed.length}
            <details>
              <summary>{$t$('tools.notTagged', { count: tagResult.missed.length })}</summary>
              <ul>
                {#each tagResult.missed as { title, reason } (title)}
                  <li><span lang="ja">{title}</span>: {reason}</li>
                {/each}
              </ul>
            </details>
          {/if}
        {/if}
      {/if}
    </AdminSection>
  </div>
</div>

<style>
  /* As the book page (book-details.svelte): under the app header, over the library */
  .tools {
    position: fixed;
    inset: 4rem 0 0;
    z-index: 39;
    overflow-y: auto;
    overscroll-behavior: contain;
    outline: none;
    background: var(--background-color);
    color: var(--font-color);
  }

  @media (min-width: 1280px) {
    .tools {
      top: 3.25rem;
    }
  }

  @media (max-width: 639px) {
    .tools {
      bottom: calc(3.5rem + env(safe-area-inset-bottom));
    }
  }

  .tools-body {
    display: flex;
    max-width: 60rem;
    flex-direction: column;
    gap: 2.5rem;
    margin: 0 auto;
    padding: 1.25rem 1rem 3rem;
  }

  .tools-back {
    align-self: flex-start;
  }

  h1 {
    font-size: var(--type-h1);
    line-height: 1.3;
  }

  .tools-note {
    max-width: 50rem;
    margin-top: 0.25rem;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }

  .tools-scope,
  .tools-scope label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.75rem;
  }

  .tools-scope {
    margin-top: 1rem;
  }

  .tools-scope select {
    min-width: 12rem;
    max-width: 100%;
  }

  .library-progress {
    width: min(20rem, 100%);
  }

  .tools-choices {
    display: flex;
    margin-top: 1rem;
    max-width: 50rem;
    flex-direction: column;
    gap: 0.35rem;
    font-size: var(--type-small);
  }

  .tools-choices textarea {
    height: auto;
  }

  .tools-again {
    display: flex;
    min-height: var(--app-control-height);
    align-items: center;
    gap: 0.75rem;
  }

  summary {
    min-height: 2.5rem;
    padding: 0.6rem 0;
    cursor: pointer;
  }

  ul {
    max-height: 18rem;
    overflow-y: auto;
    padding-left: 1.1rem;
    font-size: var(--type-small);
    list-style: disc;
  }
</style>
