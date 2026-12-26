<script lang="ts">
  /**
   * The game dialogs' "keep the files on the server" choice (uploadServerGame), shown only to
   * readers whose server takes games.
   */
  import { canUploadGames } from '$lib/data/vn/server-games';
  import { t$ } from '$lib/i18n';

  interface Props {
    checked: boolean;
    disabled: boolean;
    onchange?: () => void;
  }

  let { checked = $bindable(), disabled, onchange }: Props = $props();
  let available = $state(false);

  canUploadGames().then(
    (can) => (available = can),
    () => {}
  );
</script>

{#if available}
  <label class="keep">
    <input type="checkbox" bind:checked {disabled} {onchange} />
    <span>
      {$t$('vn.keepOnServer')}
      <span class="keep-hint">{$t$('vn.keepOnServerHint')}</span>
    </span>
  </label>
{/if}

<style>
  .keep {
    display: flex;
    align-items: baseline;
    gap: 0.6rem;
  }

  .keep-hint {
    display: block;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }
</style>
