<script lang="ts">
  /**
   * What chimimouryou is, in prerendered text: the page search engines and shared links land on
   * (the app's other pages are empty until the browser fills them). Listed in the standalone
   * site's sitemap (scripts/build-standalone.sh). Not part of upstream.
   */
  import AppHeader from '$lib/components/app-header/app-header.svelte';
  import SectionHead from '$lib/components/section-head.svelte';
  import { desktopAppUrl, pagePath, selfHostingGuideUrl } from '$lib/data/env';
  import { formatPageTitle } from '$lib/functions/format-page-title';

  const repoUrl = 'https://github.com/blankiekun/chimimouryou';

  const features = [
    [
      'Books',
      'EPUB, HTMLZ and text files in vertical or horizontal writing, paged or scrolling, with furigana, bookmarks, highlights and reading statistics.'
    ],
    [
      'Dictionary',
      'A built-in Yomitan-compatible popup dictionary (JMdict in one tap, or your own Yomitan dictionaries), or the Yomitan extension itself.'
    ],
    [
      'Anki mining',
      'Add words to Anki through AnkiConnect or AnkiMobile with the sentence, audio and a screenshot, using your Yomitan card formats.'
    ],
    [
      'Manga',
      'CBZ and ZIP manga with OCR text from mokuro, so every speech bubble can be looked up.'
    ],
    [
      'Visual novels',
      'Text hooking for Windows games on the desktop app, with an overlay to look words up over the game, and visual novels in the browser.'
    ],
    [
      'Difficulty and known words',
      'Difficulty estimates for every book, a word list that tracks what you know, and a placement test to start from.'
    ]
  ];
</script>

<svelte:head>
  <title>{formatPageTitle('Self-hosted Japanese ebook, manga and visual novel reader')}</title>
</svelte:head>

<AppHeader active={undefined} />

<main class="about">
  <h1 class="about-title">A Japanese reader for books, manga and visual novels</h1>
  <p class="about-lead">
    Chimimouryou is a free, open-source reader for learning Japanese. Open it in the browser with
    your books kept on this device, install the desktop app, or self-host it with Docker next to
    your Calibre library, with accounts and sync across devices.
  </p>
  <div class="about-actions">
    <a class="app-button app-button-primary" href="{pagePath}/manage">Open the reader</a>
    <a class="app-button" href={selfHostingGuideUrl} target="_blank" rel="noreferrer">
      Self-host with Docker
    </a>
    <a class="app-button" href={desktopAppUrl} target="_blank" rel="noreferrer">Desktop app</a>
    <a class="app-button" href={repoUrl} target="_blank" rel="noreferrer">Source code</a>
  </div>

  <SectionHead number={1} title="What it does" />
  <dl class="about-features">
    {#each features as [name, text] (name)}
      <div>
        <dt>{name}</dt>
        <dd>{text}</dd>
      </div>
    {/each}
  </dl>

  <SectionHead number={2} title="Self-hosted" />
  <p class="about-text">
    The server edition runs on any machine with Docker. It reads your Calibre library, keeps
    accounts, reading progress, highlights and settings in sync, and adds book difficulty and manga
    OCR services. Nothing leaves your server unless you turn on optional features such as the
    community or the AI helpers. It is a fork of ッツ Ebook Reader, under the BSD-3-Clause licence.
  </p>
</main>

<style>
  .about {
    display: flex;
    max-width: 48rem;
    flex-direction: column;
    gap: 1.25rem;
    margin: 0 auto;
    padding: 5rem 1rem 3rem;
  }

  .about-title {
    font-size: 1.75rem; /* DESIGN.md headline */
    font-weight: 700;
    line-height: 1.3;
  }

  .about-lead,
  .about-text {
    max-width: 65ch;
    line-height: 1.7;
  }

  .about-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .about-features {
    display: grid;
    gap: 1rem;
    margin: 0;
  }

  @media (min-width: 640px) {
    .about-features {
      grid-template-columns: 1fr 1fr;
    }
  }

  .about-features dt {
    font-weight: 700;
  }

  .about-features dd {
    margin: 0.25rem 0 0;
    color: var(--app-muted-fg);
    line-height: 1.6;
  }
</style>
