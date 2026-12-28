<script lang="ts">
  import { faXmark } from '@fortawesome/free-solid-svg-icons';
  import { vndbCharacters } from '$lib/data/library/vndb-characters';
  import { routesOf, setRoutes, vnRoutes$, withRoutes } from '$lib/data/library/vn-routes';
  import { t$ } from '$lib/i18n';
  import Fa from 'svelte-fa';

  /** The book page's Routes (book-details.svelte): a visual novel's checklist (vn-routes.ts). */

  interface Props {
    title: string;
    /** Its VNDB id, when known: an empty list can start from its main characters */
    vn: string | undefined;
  }

  let { title, vn }: Props = $props();

  let name = $state('');
  let loading = $state(false);
  let note = $state('');

  const routes = $derived(routesOf(title, $vnRoutes$));

  function add(event: SubmitEvent) {
    event.preventDefault();
    setRoutes(title, withRoutes(routes, [name]));
    name = '';
  }

  async function addMain(id: string) {
    loading = true;
    note = '';
    try {
      const names = (await vndbCharacters(id))
        .filter(({ role }) => role === 'primary')
        .map((character) => character.name);

      if (!names.length) note = $t$('book.noMainCharacters');
      setRoutes(title, withRoutes(routes, names));
    } catch (failure: any) {
      note = $t$('book.searchFailed', { source: 'VNDB', error: failure.message });
    } finally {
      loading = false;
    }
  }
</script>

<section class="details-routes" aria-labelledby="details-routes-title">
  <h2 id="details-routes-title">
    {$t$('book.routes')}
    {#if routes.length}
      <span class="route-count">{routes.filter(({ done }) => done).length} / {routes.length}</span>
    {/if}
  </h2>
  {#if routes.length}
    <ul>
      {#each routes as route, index (index)}
        <li>
          <label lang="ja">
            <input
              type="checkbox"
              checked={route.done}
              onchange={(event) =>
                setRoutes(
                  title,
                  routes.map((other) =>
                    other === route ? { ...route, done: event.currentTarget.checked } : other
                  )
                )}
            />
            {route.name}
          </label>
          <button
            type="button"
            class="app-button app-button-quiet"
            aria-label={$t$('book.removeRoute', { name: route.name })}
            onclick={() =>
              setRoutes(
                title,
                routes.filter((other) => other !== route)
              )}
          >
            <Fa icon={faXmark} />
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  <form onsubmit={add}>
    <input
      class="app-input"
      lang="ja"
      maxlength="100"
      aria-label={$t$('book.addRoute')}
      placeholder={$t$('book.addRoute')}
      bind:value={name}
    />
    <button type="submit" class="app-button">{$t$('book.addRouteButton')}</button>
    {#if vn && !routes.length}
      <button
        type="button"
        class="app-button app-button-quiet"
        disabled={loading}
        onclick={() => addMain(vn)}
      >
        {$t$(loading ? 'book.loadingCharacters' : 'book.addMainCharacters')}
      </button>
    {/if}
  </form>
  {#if note}<p role="alert">{note}</p>{/if}
</section>

<style>
  h2 {
    margin-bottom: 0.75rem;
    font-size: var(--type-h2);
    font-weight: 700;
  }

  .route-count {
    margin-left: 0.5rem;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }

  ul {
    max-width: 40em;
    margin-bottom: 0.75rem;
    border-top: 1px solid var(--border-color);
  }

  li {
    display: flex;
    align-items: center;
    border-bottom: 1px solid var(--border-color);
  }

  label {
    display: flex;
    min-width: 0;
    min-height: 2.75rem;
    flex: 1;
    align-items: center;
    gap: 0.75rem;
    cursor: pointer;
    overflow-wrap: anywhere;
  }

  /* A thumb's width */
  li .app-button {
    min-width: 2.75rem;
    min-height: 2.75rem;
    justify-content: center;
  }

  form {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  form input {
    min-width: 0;
    max-width: 20rem;
    flex: 1 1 10rem;
  }
</style>
