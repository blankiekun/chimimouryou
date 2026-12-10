<script lang="ts">
  import Toast from '$lib/components/toast.svelte';
  import { closeUndo, undoOffer$ } from '$lib/data/undo-toast';
  import { t$ } from '$lib/i18n';

  /** The app's one Undo toast for reversible removals (offerUndo in data/undo-toast.ts). */
</script>

{#if $undoOffer$}
  <Toast label={$t$('undo.label')} onclose={() => closeUndo(false)}>
    <div class="undo">
      <p>{$undoOffer$.message}</p>
      <button type="button" class="app-button" onclick={() => closeUndo(true)}>
        {$t$('undo.undo')}
      </button>
    </div>
  </Toast>
{/if}

<style>
  .undo {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  .undo p {
    flex: 1;
  }
</style>
