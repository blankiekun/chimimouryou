<script lang="ts">
  import {
    characterRoles,
    vndbCharacters,
    type VndbCharacter
  } from '$lib/data/library/vndb-characters';
  import { blurCovers$ } from '$lib/data/store';
  import { t$ } from '$lib/i18n';

  /** The book page's Characters (book-details.svelte): VNDB's for this game, when asked for. */

  interface Props {
    /** The game's VNDB id ("v4") */
    vn: string;
  }

  let { vn }: Props = $props();

  let characters = $state<VndbCharacter[]>();
  let loading = $state(false);
  let error = $state('');

  async function show() {
    loading = true;
    error = '';
    try {
      characters = await vndbCharacters(vn);
    } catch (failure: any) {
      error = $t$('book.searchFailed', { source: 'VNDB', error: failure.message });
    } finally {
      loading = false;
    }
  }
</script>

<section class="details-characters" aria-labelledby="details-characters-title">
  <h2 id="details-characters-title">{$t$('book.charactersTitle')}</h2>
  {#if !characters}
    <button type="button" class="app-button" disabled={loading} onclick={show}>
      {$t$(loading ? 'book.loadingCharacters' : 'book.showCharacters')}
    </button>
    {#if error}<p role="alert">{error}</p>{/if}
  {:else if !characters.length}
    <p class="character-note">{$t$('book.noCharacters')}</p>
  {:else}
    <ul>
      {#each characters as character (character.id)}
        <li>
          <span class="character-portrait">
            {#if character.image}
              <img
                src={character.image}
                class:character-explicit={character.explicit && $blurCovers$}
                alt=""
                loading="lazy"
                referrerpolicy="no-referrer"
              />
            {/if}
          </span>
          <span class="character-text">
            <a
              href="https://vndb.org/{character.id}"
              target="_blank"
              rel="noreferrer"
              lang={character.reading ? 'ja' : undefined}
            >
              {character.name}
            </a>
            {#if character.reading}<span class="character-note">{character.reading}</span>{/if}
            <span class="character-note">{$t$(characterRoles[character.role])}</span>
          </span>
        </li>
      {/each}
    </ul>
    <p class="character-note">{$t$('book.charactersFrom')}</p>
  {/if}
</section>

<style>
  h2 {
    margin-bottom: 0.75rem;
    font-size: var(--type-h2);
    font-weight: 700;
  }

  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(15rem, 100%), 1fr));
    gap: 1rem 1.5rem;
    margin-bottom: 0.75rem;
  }

  li {
    display: flex;
    min-width: 0;
    gap: 0.9rem;
  }

  .character-portrait {
    width: 4rem;
    height: 5rem;
    flex: 0 0 auto;
    overflow: hidden;
    background: var(--surface-color);
  }

  .character-portrait img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
  }

  /* As the search results' covers (details-metadata-search.svelte) */
  .character-explicit {
    filter: blur(0.4rem);
  }

  .character-text {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .character-text a {
    font-weight: 700;
  }

  .character-text a:hover {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }

  .character-note {
    display: block;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }
</style>
