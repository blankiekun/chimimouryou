<script lang="ts">
  /** The header's Import menu (books and manga, folders, games, sources, backup), shared by the library and /words. */
  import { mergeEntries } from '$lib/components/merged-header-icon/merged-entries';
  import Popover from '$lib/components/popover/popover.svelte';
  import { inputAllowDirectory } from '$lib/functions/file-dom/input-allow-directory';
  import { inputFile } from '$lib/functions/file-dom/input-file';
  import { acceptFor } from '$lib/functions/file-loaders/formats';
  import { isMobile$ } from '$lib/functions/utils';
  import { t$, type MessageKey } from '$lib/i18n';
  import { goto } from '$app/navigation';
  import { account$, hasPermission } from '$lib/data/account/account';
  import { pagePath, standalone } from '$lib/data/env';
  import { StorageKey } from '$lib/data/storage/storage-types';
  import { storageSource$ } from '$lib/data/storage/storage-view';
  import { desktopGames } from '$lib/data/vn/native-games';
  import {
    faChevronDown,
    faDesktop,
    faFileImport,
    faGlobe,
    type IconDefinition
  } from '@fortawesome/free-solid-svg-icons';
  import { createEventDispatcher } from 'svelte';
  import Fa from 'svelte-fa';

  export let disabled = false;
  /** The library offers Windows games (windows-game-dialog.svelte; phones pick a ZIP) */
  export let windowsGames = false;

  const dispatch = createEventDispatcher<{
    filesChange: FileList;
    importBackup: File;
    windowsGame: void;
    installedGame: void;
  }>();
  // Each entry is named by what it adds, with a line of what it takes.
  type Entry = { id: string; label: MessageKey; hint: MessageKey; icon: IconDefinition };
  // Calibre takes a manga's .mokuro on its page, not here (import-files.ts).
  $: toCalibre = $storageSource$ === StorageKey.CALIBRE;
  $: filesEntry = {
    id: 'files',
    label: 'library.importFiles',
    hint: toCalibre ? 'library.importFilesHintCalibre' : 'library.importFilesHint',
    icon: mergeEntries.FILE_IMPORT.icon
  } satisfies Entry;
  const folderEntry: Entry = {
    id: 'folder',
    label: 'library.importFolders',
    hint: 'library.importFoldersHint',
    icon: mergeEntries.FOLDER_IMPORT.icon
  };
  const windowsGameEntry: Entry = {
    id: 'windowsGame',
    label: 'library.importWindowsGame',
    hint: 'library.importGameHint',
    icon: faDesktop
  };
  // The desktop app: a game installed on this computer, played natively (native-games.ts).
  const installedGameEntry: Entry = {
    id: 'installedGame',
    label: 'library.importInstalledGame',
    hint: 'library.importGameHint',
    icon: faDesktop
  };
  // Sources (routes/sources): on the server with the import permission; standalone: on this device.
  const sourcesEntry: Entry = {
    id: 'sources',
    label: 'library.importSources',
    hint: 'library.importSourcesHint',
    icon: faGlobe
  };
  const backupEntry: Entry = {
    id: 'backup',
    label: 'library.importBackup',
    hint: 'library.importBackupHint',
    icon: mergeEntries.BACKUP_IMPORT.icon
  };

  let fileImportElm: HTMLElement;
  let folderImportElm: HTMLElement;
  let backupImportElm: HTMLElement;
  let importMenuElm: Popover;

  $: importMenuItems = [
    filesEntry,
    ...($isMobile$ ? [] : [folderEntry]),
    // The desktop app has no VNBox to play a game copied into it: it plays installed ones.
    ...(windowsGames && !desktopGames() ? [windowsGameEntry] : []),
    ...(windowsGames && desktopGames() ? [installedGameEntry] : []),
    ...(standalone || hasPermission($account$, 'import') ? [sourcesEntry] : []),
    backupEntry
  ];

  function triggerImport(id: string) {
    switch (id) {
      case folderEntry.id:
        folderImportElm.click();
        break;

      case backupEntry.id:
        backupImportElm.click();
        break;

      case windowsGameEntry.id:
        dispatch('windowsGame');
        break;

      case installedGameEntry.id:
        dispatch('installedGame');
        break;

      case sourcesEntry.id:
        goto(`${pagePath}/sources`);
        break;

      default:
        fileImportElm.click();
        break;
    }

    importMenuElm.toggleOpen();
  }
</script>

<input
  hidden
  multiple
  type="file"
  accept={acceptFor(toCalibre ? ['book', 'manga'] : ['book', 'manga', 'mokuro'])}
  use:inputFile={(fileList) => dispatch('filesChange', fileList)}
  bind:this={fileImportElm}
/>
<input
  hidden
  multiple
  type="file"
  use:inputAllowDirectory
  use:inputFile={(fileList) => dispatch('filesChange', fileList)}
  bind:this={folderImportElm}
/>
<!-- Phones: no accept, Android's picker greys out ZIPs whose provider reports another type. -->
<input
  hidden
  type="file"
  accept={$isMobile$ ? undefined : '.zip,application/zip'}
  use:inputFile={(fileList) => dispatch('importBackup', fileList[0])}
  bind:this={backupImportElm}
/>

<Popover
  placement="bottom-end"
  fallbackPlacements={['bottom', 'bottom-start']}
  yOffset={10}
  panelClasses="app-popover-panel"
  bind:this={importMenuElm}
>
  <button
    slot="icon"
    type="button"
    class="app-header-icon app-header-icon-label"
    title={$t$('library.importBooks')}
    {disabled}
  >
    <Fa icon={faFileImport} />
    <span class="hidden md:inline">{$t$('library.import')}</span>
    <Fa icon={faChevronDown} size="xs" class="hidden opacity-70 md:block" />
  </button>
  <div slot="content" class="flex flex-col">
    {#each importMenuItems as item (item.id)}
      <button type="button" class="app-popover-item" on:click={() => triggerImport(item.id)}>
        <Fa icon={item.icon} fw />
        <span class="flex flex-col">
          {$t$(item.label)}
          <span class="text-muted text-[length:var(--type-label)]">{$t$(item.hint)}</span>
        </span>
      </button>
    {/each}
  </div>
</Popover>
