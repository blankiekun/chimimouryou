<script lang="ts">
  import { faImage } from '@fortawesome/free-regular-svg-icons';
  import { onDestroy } from 'svelte';
  import Fa from 'svelte-fa';
  import { blurCovers$ } from '$lib/data/store';
  import { coverThumbUrl } from '$lib/data/remote/calibre';
  import { needsServerImage, serverImage } from '$lib/data/remote/server-connect';

  export let imagePath: string | Blob;
  export let title: string;
  /** The full-size cover (the book's page) rather than the card's thumbnail */
  export let full = false;
  export let explicit = false;

  let objectUrl = '';

  onDestroy(() => {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  });

  function convertImagePath(value: string | Blob) {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      objectUrl = '';
    }
    if (typeof value !== 'string') {
      objectUrl = URL.createObjectURL(
        value.type ? value : new Blob([value], { type: 'image/jpeg' })
      );

      return objectUrl;
    }

    return full ? value : coverThumbUrl(value);
  }

  function mapImagePathFactory() {
    let prevValue: string | Blob | undefined;
    let prevResponse: string | undefined;

    const isEqual = (newValue: string | Blob) => {
      if (!prevValue) return false;
      if (prevValue instanceof Blob && newValue instanceof Blob) {
        return prevValue.type === newValue.type && prevValue.size === newValue.size;
      }
      if (typeof prevValue !== 'object' || typeof newValue !== 'object') {
        return prevValue === newValue;
      }
      return false;
    };

    return (value: string | Blob) => {
      if (isEqual(value)) return prevResponse as string;

      prevValue = value;
      prevResponse = convertImagePath(value);

      return prevResponse;
    };
  }

  const mapImagePath = mapImagePathFactory();

  let imgEl: HTMLImageElement | undefined;
  let imageLoading = true;

  $: imageLoadComplete = imgEl?.complete && !imageLoading;
  $: alt = `${title}_cover`;
  // A connected server's and Drive's covers load as blobs (serverImage): <img> can't send a token.
  // Until one arrives the <img> stays see-through: if it never does, the card looks coverless.
  $: src = imagePath ? mapImagePath(imagePath) : '';
</script>

<div
  class="book-cover-box relative aspect-[375/529] w-full overflow-hidden bg-[color:color-mix(in_srgb,var(--font-color)_5%,var(--surface-color))]"
>
  {#if !imageLoadComplete}
    <div
      class="absolute inset-0 flex items-center justify-center text-4xl text-[color:color-mix(in_srgb,var(--font-color)_22%,transparent)]"
    >
      <Fa icon={faImage} />
    </div>
  {/if}

  {#if imagePath}
    <img
      decoding="async"
      loading="lazy"
      referrerpolicy="no-referrer"
      class="book-cover relative h-full w-full object-cover transition delay-150 duration-700 ease-out"
      class:blur={!imageLoadComplete}
      class:book-cover-explicit={explicit && $blurCovers$}
      class:opacity-0={needsServerImage(src) && !imageLoadComplete}
      src={needsServerImage(src) ? undefined : src}
      use:serverImage={src}
      {alt}
      bind:this={imgEl}
      on:load={() => (imageLoading = false)}
    />
  {/if}
</div>

<style>
  .book-cover-box {
    container-type: inline-size;
  }

  /* By the cover's own width: as unreadable on a card as on the book's page */
  .book-cover-explicit {
    filter: blur(9cqi);
  }
</style>
