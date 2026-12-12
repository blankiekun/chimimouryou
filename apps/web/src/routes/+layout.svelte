<script lang="ts">
  import { browser } from '$app/env';
  import { beforeNavigate } from '$app/navigation';
  import { Capacitor } from '@capacitor/core';
  import { page } from '$lib/data/page-store';
  import ThemeStyle from '$lib/components/theme/theme-style.svelte';
  import UndoToast from '$lib/components/undo-toast.svelte';
  import { accountReady } from '$lib/data/account/account';
  import { startSettingsSync } from '$lib/data/account/account-settings-sync';
  import { releaseReaderData } from '$lib/data/account/reader-data-owner';
  import { canonicalOrigin, clearConsoleOnReload, pagePath, standalone } from '$lib/data/env';
  import { watchInstall } from '$lib/data/standalone/install-app';
  import { catchDownloads } from '$lib/data/standalone/native-save';
  import { barsForRoute } from '$lib/data/standalone/android-bars';
  import { offerApkUpdate } from '$lib/data/standalone/app-update';
  import { watchYomitan } from '$lib/data/dictionary/yomitan';
  import { hasDeviceFollows } from '$lib/data/sources/sources-settings';
  import { dialogManager, type Dialog } from '$lib/data/dialog-manager';
  import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
  import { userFontsCacheName, type UserFont } from '$lib/data/fonts';
  import { fontFamilyGroupOne$, isOnline$, userFonts$ } from '$lib/data/store';
  import { reloadOnStaleBuild } from '$lib/functions/reload-on-stale-build';
  import { needsFullLoad } from '$lib/data/reader/reader-route';
  import { waitingChanges } from '$lib/data/sync/sync-status';
  import { isMobile, isMobile$ } from '$lib/functions/utils';
  import { tick } from 'svelte';
  import { distinctUntilChanged, filter } from 'rxjs';
  import '$lib/assets/fonts/biz-udpgothic/biz-udpgothic.css';
  import '../tailwind.css';
  import '../app.scss';

  let path = '';
  // The public word tests talk to no server and bring their own tags.
  const wordTest = $page.route.id === '/word-test' || $page.route.id === '/hard-word-test';
  // Prerendered pages don't know their origin: without VITE_BASE_PATH or VITE_HTTPS_URL
  // the tags are set in the browser.
  const siteOrigin = canonicalOrigin || (browser ? window.location.origin : '');
  const description =
    'Self-hosted Japanese ebook, manga and visual novel reader with a built-in Yomitan dictionary and Anki mining';
  let dialogs: Dialog[] = [];
  let clickOnCloseDisabled = false;
  let zIndex = '';

  if (browser) {
    reloadOnStaleBuild(window);
    catchDownloads(window);
    // Desktop app only (its preload sets this): a native game's saves go up when it closes.
    if ('chimiDesktop' in window && $page.route.id !== '/hook/overlay') {
      import('$lib/data/vn/native-games').then((games) => games.watchNativeExits());
    }
    if (standalone) {
      watchInstall(window);
      watchYomitan(window);
      offerApkUpdate(window);
      // Sources: followed works update and fetches run while the app is open (local-sources.ts).
      import('$lib/data/sources/local-sources').then((sources) => sources.startLocalSources());
    } else if (hasDeviceFollows()) {
      // Server edition: this device follows extension works, checked here while the app is open.
      import('$lib/data/sources/local-sources').then((sources) => sources.startLocalSources());
    }
    if (!wordTest) {
      accountReady().then(async (user) => {
        await releaseReaderData(user).catch(() => {});
        startSettingsSync(user);
      });
      // Changes an earlier page left unsent: on app start, back online and on return.
      const retrySync = () => {
        if (waitingChanges().length) {
          import('$lib/data/storage/reader-storage')
            .then((storage) => storage.retryWaitingChanges(window))
            .catch(() => {});
        }
      };
      isOnline$.pipe(distinctUntilChanged(), filter(Boolean)).subscribe(retrySync);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') retrySync();
      });
    }
  }

  // The VN player's isolation headers only come with a full page load (needsFullLoad).
  // The Android app's local server sends none and answers /v with index.html (Home, which
  // reopens the last item: a /b → /v → Home loop), so it stays client-side.
  beforeNavigate(({ from, to, type, cancel }) => {
    if (!from || !to || type === 'leave' || Capacitor.isNativePlatform()) return;
    if (!needsFullLoad(from.url, to.url, window.crossOriginIsolated)) return;
    // Back/forward has already moved the address: load it.
    if (type === 'popstate') {
      window.location.reload();
      return;
    }
    cancel();
    window.location.assign(to.url.href);
  });

  $: if (browser) barsForRoute($page.route.id);

  $: if (browser) {
    isMobile$.next(isMobile(window));
    addUserFonts($userFonts$);
  }

  if (clearConsoleOnReload && import.meta.hot) {
    // eslint-disable-next-line no-console
    import.meta.hot.on('vite:beforeUpdate', () => console.clear());
  }

  function addUserFonts(userFonts: UserFont[]) {
    let styleContent = '';

    for (let index = 0, { length } = userFonts; index < length; index += 1) {
      const userFont = userFonts[index];
      const ext = userFont.fileName.split('.').pop() || '';

      let format = '';

      switch (ext) {
        case 'otf':
          format = 'opentype';
          break;
        case 'ttf':
          format = 'truetype';
          break;
        default:
          format = ext;
          break;
      }

      styleContent += `@font-face{font-family: '${userFont.name}';font-style: normal;font-weight: 400;font-display: swap;src: local(''), url('${userFont.path}') format('${format}')}\n`;
    }

    let styleElement = document.getElementById(userFontsCacheName);

    if (!styleContent) {
      styleElement?.remove();
      return;
    }

    const textNode = document.createTextNode(styleContent);

    if (styleElement) {
      styleElement.replaceChild(textNode, styleElement.childNodes[0]);
    } else {
      styleElement = document.createElement('style');
      styleElement.id = userFontsCacheName;

      styleElement.appendChild(textNode);
      document.head.append(styleElement);
    }
  }

  function closeAllDialogs() {
    dialogManager.dialogs$.next([]);
    clickOnCloseDisabled = false;
    zIndex = '';
  }

  /** Backdrop or Escape: settle a pending resolver as cancelled, so no awaited dialog hangs */
  function cancelDialogs() {
    if (clickOnCloseDisabled || !dialogs.length) return;
    const { component, props } = dialogs[0];
    props?.resolver?.(component === ConfirmDialog ? true : undefined);
    closeAllDialogs();
  }

  let returnFocus: HTMLElement | undefined;

  /** Moves focus into the dialog unless the dialog already focused one of its own controls */
  function focusDialog(node: HTMLElement) {
    tick().then(() => {
      if (node.contains(document.activeElement)) return;
      const first = node.querySelector<HTMLElement>(
        'button:not(:disabled), [href], input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      (first ?? node).focus();
    });
  }

  dialogManager.dialogs$.subscribe((d) => {
    if (browser && d.length && !dialogs.length) {
      returnFocus = document.activeElement as HTMLElement | undefined;
    } else if (browser && !d.length && dialogs.length) {
      const el = returnFocus;
      returnFocus = undefined;
      tick().then(() => el?.isConnected && el.focus());
    }
    clickOnCloseDisabled = d[0]?.disableCloseOnClick ?? false;
    zIndex = d[0]?.zIndex ?? '';
    dialogs = d;
  });

  page.subscribe((p) => (path = p.url.pathname));
</script>

<svelte:window
  bind:online={$isOnline$}
  on:keydown={(ev) => ev.key === 'Escape' && cancelDialogs()}
/>

<svelte:head>
  {#if !wordTest}
    <title>Chimimouryou</title>
    <meta name="robots" content="index,follow" />
    <meta name="description" content={description} />
    {#if siteOrigin}
      <link rel="canonical" href="{siteOrigin}{path !== '/' ? path : ''}" />
      <meta property="og:url" content="{siteOrigin}{path !== '/' ? path : ''}" />
    {/if}
    <meta property="og:type" content="website" />
    <meta property="og:title" content="Chimimouryou" />
    <meta property="og:description" content={description} />
    {#if siteOrigin}
      <meta property="og:image" content="{siteOrigin}{pagePath}/icons/regular-icon@512x512.png" />
      <meta property="og:image:width" content="512" />
      <meta property="og:image:height" content="512" />
    {/if}
  {/if}
</svelte:head>

<ThemeStyle />

<!-- The open dialog is modal: the page behind leaves the Tab order and the accessibility tree. -->
<div class="contents" inert={dialogs.length > 0}>
  <slot />

  <UndoToast />
</div>

{#if dialogs.length > 0}
  <div class="writing-horizontal-tb fixed inset-0 z-50 h-full w-full" style:z-index={zIndex}>
    <div
      role="presentation"
      class="tap-highlight-transparent absolute inset-0 bg-[color:var(--app-overlay-color)]"
      on:click={cancelDialogs}
    />

    <div
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      use:focusDialog
      class="relative top-1/2 left-1/2 inline-block max-h-[calc(100dvh-2rem)] max-w-[80vw] -translate-x-1/2 -translate-y-1/2 overflow-y-auto outline-none"
    >
      {#each dialogs as dialog}
        {#if typeof dialog.component === 'string'}
          {@html dialog.component}
        {:else}
          <svelte:component this={dialog.component} {...dialog.props} on:close={closeAllDialogs} />
        {/if}
      {/each}
    </div>
  </div>
{/if}

<span style={`font-family: ${$fontFamilyGroupOne$ || 'Noto Serif JP'}`} />
