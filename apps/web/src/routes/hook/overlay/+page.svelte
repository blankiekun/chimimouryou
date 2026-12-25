<script lang="ts">
  /**
   * The game overlay's page (desktop app only; apps/desktop/overlay.js opens it in a transparent
   * window over a game played natively). It shows the line /hook shows last (`postOverlayLine`,
   * a BroadcastChannel) in the text box area, in `.hook-text` for the built-in popup and Yomitan,
   * and tells main which parts take the mouse: the text's line boxes and the built-in popup, or
   * the whole window (`solid`) while the pointer is over a popup, and on X11 also over the text
   * while Yomitan is loaded (its popup sits in a closed shadow root, so it can't be measured and
   * would be clipped by the window's shape). Adjust mode (from /hook) moves and resizes Band's area.
   * Invisible mode draws the text transparent with no background, each character on the cell of
   * the glyph the game drew, from a read of the game's settled frame (`readVnScreen`). There is no
   * other place for it: a line that isn't found shows nothing, and /hook says why.
   * Lookups here need no key (Yomitan keeps its own setting; main keeps its Shift from the game
   * while the pointer is on the text or a popup, `reading`, on Linux).
   */
  import LookupPopup from '$lib/components/dictionary/lookup-popup.svelte';
  import {
    desktopOverlay,
    overlayChannel,
    type OverlayArea,
    type OverlayState
  } from '$lib/data/vn/native-games';
  import { readVnScreen, vnOcrError } from '$lib/data/vn/vn-ocr';
  import { onMount, tick } from 'svelte';

  const overlay = desktopOverlay();
  let text = $state('');
  let view = $state<OverlayState>();
  let area = $state<OverlayArea>({ x: 0.04, y: 0.68, w: 0.92, h: 0.28 });
  let textEl = $state<HTMLElement>();
  let root = $state<HTMLElement>();
  let popup = $state<LookupPopup>();
  let solid = $state(false);
  let reading = $state(false);
  let solidTimer: ReturnType<typeof setTimeout> | undefined;
  let awayTimer: ReturnType<typeof setTimeout> | undefined;
  let lastSent = '';
  let frame = 0;
  /** Invisible: the line's rows, a box in page pixels and each character's spacing to the next. */
  interface Row {
    x: number;
    y: number;
    size: number;
    vertical: boolean;
    chars: { text: string; spacing: number }[];
  }
  let rows = $state<Row[]>();
  let channel: BroadcastChannel | undefined;
  /** A failed mine from /hook, shown a few seconds (the game's in front; notifications may not show) */
  let notice = $state('');
  // Over the scaled view: where to draw the page's own pointer (OverlayState.scaled).
  let pointer = $state<{ x: number; y: number }>();
  const follow = (event: PointerEvent) => (pointer = { x: event.clientX, y: event.clientY });
  $effect(() => {
    document.documentElement.classList.toggle('ov-scaled', view?.scaled === true);
  });
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let reads = 0;
  const invisible = $derived(view?.mode === 'invisible');

  /**
   * The game's window once it stops changing (a typewriter finished), as /v's settledFrame:
   * quarter-size copies 200 ms apart until under 0.1% changed, at most 3 s.
   */
  async function settledFrame(read: number) {
    const thumb = document.createElement('canvas');
    const context = thumb.getContext('2d', { willReadFrequently: true })!;
    let before: Uint8ClampedArray | undefined;
    let shot: ImageBitmap | undefined;

    for (let waited = 0; waited < 3000; waited += 200) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const png = read === reads ? await overlay?.frame() : undefined;
      shot?.close();
      shot = undefined;
      if (!png || read !== reads) return undefined;
      shot = await createImageBitmap(new Blob([png as BlobPart], { type: 'image/png' }));
      thumb.width = Math.max(1, Math.ceil(shot.width / 4));
      thumb.height = Math.max(1, Math.ceil(shot.height / 4));
      context.drawImage(shot, 0, 0, thumb.width, thumb.height);
      const now = context.getImageData(0, 0, thumb.width, thumb.height).data;
      let changed = 0;

      if (before?.length === now.length) {
        for (let i = 0; i < now.length; i += 4) {
          const diff = now[i] + now[i + 1] + now[i + 2] - before[i] - before[i + 1] - before[i + 2];
          if (diff > 72 || diff < -72) changed += 1;
        }
        if (changed <= now.length / 4000) break;
      }
      before = now;
    }
    return shot;
  }

  /** Tells /hook why a line shows nothing; empty once one is placed. */
  const status = (why: string) => channel?.postMessage({ status: why });

  /** A row's characters on their cells: each advances by exactly its cell (the font's own + spacing). */
  function layRow(
    row: NonNullable<Awaited<ReturnType<typeof readVnScreen>>>['lines'][number],
    scale: number
  ): Row {
    const cells = row.chars;
    const [from, to] = row.ink!;
    const size = (to - from) * scale;
    const vertical = !!row.vertical;
    const measure = document.createElement('canvas').getContext('2d')!;
    measure.font = `${size}px monospace`;
    return {
      x: (vertical ? from : cells[0].x0) * scale,
      y: (vertical ? cells[0].x0 : from) * scale,
      size,
      vertical,
      chars: cells.map(({ text, x0, x1 }, i) => ({
        text,
        spacing:
          ((cells[i + 1]?.x0 ?? x1) - x0) * scale -
          (vertical ? size : measure.measureText(text).width)
      }))
    };
  }

  /** Invisible: the line laid on the game's own glyphs, or nothing and a reason. */
  async function place(line: string, wanted: boolean) {
    const read = (reads += 1);
    rows = undefined;
    if (!wanted || !line) return status('');
    try {
      const shot = await settledFrame(read);
      if (read !== reads) return;
      if (!shot) return status("The game's window couldn't be captured.");
      // The frame is the game's window, as this page is: one scale.
      const scale = window.innerWidth / shot.width;
      const result = await readVnScreen(shot, line, true);
      if (read !== reads) return;
      if (!result) {
        const error = vnOcrError();
        return status(
          error ? `The text reader couldn't run: ${error}` : "The line wasn't found on the screen."
        );
      }
      rows = result.lines.map((row) => layRow(row, scale));
      status('');
    } catch (error) {
      console.warn(`Overlay screen read: ${(error as Error).message}`);
      status(`The text reader couldn't run: ${(error as Error).message}`);
    }
  }

  /** The page's own top-level element in body; any other is an extension's (Yomitan's popup). */
  const ownTop = () => root?.closest('body > *');
  const foreignTop = (element: Element | null) => {
    const top = element?.closest('body > *');
    return !!top && top !== ownTop() && top.tagName !== 'SCRIPT';
  };
  const hasYomitan = () => [...document.body.children].some((child) => foreignTop(child));

  function report() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      // The popups first: main takes 16 boxes, and a nested one left out would let clicks through.
      const boxes = [...document.querySelectorAll('.ttu-dict')]
        .map((popup) => popup.getBoundingClientRect())
        .filter(({ width, height }) => width > 0 && height > 0);
      for (const span of root?.querySelectorAll('.hook-text span') ?? [])
        boxes.push(...span.getClientRects());
      // On X11 the window's shape clips drawing too: the notice needs its own box.
      const shown = root?.querySelector('.ov-notice')?.getBoundingClientRect();
      if (shown) boxes.push(shown);
      const rects = boxes.map(({ x, y, width, height }) => ({ x, y, width, height }));
      const message = JSON.stringify([rects, solid, reading]);
      if (message === lastSent) return;
      lastSent = message;
      overlay?.setRects(rects, solid, reading);
    });
  }

  function setReading(value: boolean) {
    if (reading === value) return;
    reading = value;
    report();
  }

  function setSolid(value: boolean) {
    if (value) {
      clearTimeout(solidTimer);
      solidTimer = undefined;
      if (!solid) {
        solid = true;
        report();
      }
      return;
    }
    // A short grace: the pointer crosses the gap between a word and its popup. Not started over by
    // each move, or a click right after moving off would land here.
    if (solid)
      solidTimer ??= setTimeout(() => {
        solidTimer = undefined;
        solid = false;
        report();
      }, 300);
  }

  /**
   * Off both the text and the popup: the built-in popup closes, whatever the hide settings, since
   * a click out would land in the game and moves over the game often never reach this page.
   */
  function awayFromLookup(away: boolean) {
    if (!away) {
      clearTimeout(awayTimer);
      awayTimer = undefined;
    } else if (!awayTimer) {
      awayTimer = setTimeout(() => {
        awayTimer = undefined;
        popup?.close();
      }, 300);
    }
  }

  function onMove(event: MouseEvent) {
    if (view?.editing) return;
    const hit = document.elementFromPoint(event.clientX, event.clientY);
    const overPopup = !!hit?.closest('.ttu-dict') || foreignTop(hit);
    const overText = !!hit?.closest('.hook-text');
    setReading(overPopup || overText);
    setSolid(overPopup || (view?.platform !== 'win32' && overText && hasYomitan()));
    awayFromLookup(!overPopup && !overText);
  }

  /** Adjust mode: dragging the frame moves the area, its corner handle resizes it. */
  function drag(event: PointerEvent, resize: boolean) {
    if ((event.target as Element).closest('button')) return;
    event.preventDefault();
    const start = { x: event.clientX, y: event.clientY, area: { ...area } };
    const { innerWidth: width, innerHeight: height } = window;
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    const move = (moved: PointerEvent) => {
      const dx = (moved.clientX - start.x) / width;
      const dy = (moved.clientY - start.y) / height;
      const from = start.area;
      area = resize
        ? {
            ...from,
            w: Math.min(1 - from.x, Math.max(0.05, from.w + dx)),
            h: Math.min(1 - from.y, Math.max(0.05, from.h + dy))
          }
        : {
            ...from,
            x: Math.min(1 - from.w, Math.max(0, from.x + dx)),
            y: Math.min(1 - from.h, Math.max(0, from.y + dy))
          };
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      overlay?.setArea($state.snapshot(area));
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  }

  $effect(() => {
    // Re-measured whenever the text, its look or the area change.
    void [text, notice, rows, invisible, view?.fontSize, view?.opacity];
    void [area.x, area.y, area.w, area.h];
    tick().then(report);
  });

  $effect(() => {
    place(text, invisible);
  });

  onMount(() => {
    channel = new BroadcastChannel(overlayChannel);
    channel.onmessage = (event) => {
      if (typeof event.data?.notice === 'string') {
        clearTimeout(noticeTimer);
        notice = event.data.notice;
        noticeTimer = setTimeout(() => (notice = ''), 6000);
        return;
      }
      if (typeof event.data?.text !== 'string' || event.data.text === text) return;
      // The game moved on; clicks on it never reach this page to close the popup.
      popup?.close();
      text = event.data.text;
    };
    // The line /hook shows now; otherwise this page stays empty until the next one.
    channel.postMessage({ ask: true });
    const off = overlay?.onState((state) => {
      view = state;
      area = state.area;
    });
    // Hidden with the game left while a popup was open: main lets clicks through again.
    const offLeft = overlay?.onLeft(() => {
      popup?.close();
      pointer = undefined;
      clearTimeout(solidTimer);
      solidTimer = undefined;
      solid = reading = false;
      lastSent = '';
      report();
    });
    // The built-in popup opening, closing or moving.
    const observer = new MutationObserver(report);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden']
    });
    const resized = new ResizeObserver(report);
    if (textEl) resized.observe(textEl);
    document.addEventListener('mouseleave', () => {
      pointer = undefined;
      setReading(false);
      setSolid(false);
      awayFromLookup(true);
    });
    return () => {
      channel?.close();
      clearTimeout(noticeTimer);
      off?.();
      offLeft?.();
      observer.disconnect();
      resized.disconnect();
    };
  });
</script>

<svelte:head>
  <title>Overlay</title>
</svelte:head>

<!--
  The game switched windowed <-> fullscreen: the area's text moved without changing size (the
  shape would stay where it was), and the rows were for the old size.
-->
<svelte:window
  onmousemove={onMove}
  onpointermove={follow}
  onpointerover={follow}
  onresize={() => {
    // Main dropped its boxes with the old size: sent again even when they are the same.
    lastSent = '';
    report();
    if (invisible) place(text, true);
  }}
/>

<div class="ov-root" class:ov-invisible={invisible} bind:this={root}>
  {#if notice}
    <p class="ov-notice" role="status">{notice}</p>
  {/if}
  {#if invisible && rows}
    <div class="hook-text ov-rows" lang="ja">
      {#each rows as row, index (index)}
        <span
          class:ov-vertical={row.vertical}
          style:left="{row.x}px"
          style:top="{row.y}px"
          style:font-size="{row.size}px"
        >
          {#each row.chars as char, at (at)}<i style:letter-spacing="{char.spacing}px">
              {char.text}
            </i>{/each}
        </span>
      {/each}
    </div>
  {/if}
  <div
    class="ov-area"
    class:ov-editing={view?.editing}
    hidden={invisible}
    style:left="{area.x * 100}%"
    style:top="{area.y * 100}%"
    style:width="{area.w * 100}%"
    style:height="{area.h * 100}%"
    role="presentation"
    onpointerdown={(event) => view?.editing && drag(event, false)}
  >
    <p class="hook-text" lang="ja">
      <span
        bind:this={textEl}
        style:font-size="{view?.fontSize ?? 28}px"
        style:--ov-opacity="{Math.round((view?.opacity ?? 0.75) * 100)}%"
      >
        {text || (view?.editing ? 'テキストの場所' : '')}
      </span>
    </p>
    {#if view?.editing}
      <button
        type="button"
        class="app-button ov-done"
        onclick={() => overlay?.edit(false)}
        onpointerdown={(event) => event.stopPropagation()}
      >
        Done
      </button>
      <div
        class="ov-handle"
        role="presentation"
        aria-label="Resize"
        onpointerdown={(event) => {
          event.stopPropagation();
          drag(event, true);
        }}
      ></div>
    {/if}
  </div>
</div>

<LookupPopup bind:this={popup} scope=".hook-text" plainHover />

{#if view?.scaled && pointer && (view.platform !== 'win32' || solid || (reading && !invisible))}
  <!--
    The same pointer as the scaled view's (apps/desktop/scaled.html). On Windows this page is sent
    the moves the view gets too, and the view draws them: only what covers the view (a popup, Band's text) needs one here.
  -->
  <svg
    class="ov-pointer"
    width="13"
    height="20"
    viewBox="0 0 13 20"
    aria-hidden="true"
    style:transform="translate({pointer.x}px, {pointer.y}px)"
  >
    <path d="M0.5 0.5v16.5l4-4 3 6.5 2.5-1-3-6.5h5.5z" fill="#fff" stroke="#000" />
  </svg>
{/if}

<style>
  :global(html),
  :global(body) {
    background: transparent !important;
    overflow: hidden;
  }

  .ov-root {
    position: fixed;
    inset: 0;
  }

  /* The capture paints the current cursor into the game's picture: none over the scaled view. */
  :global(html.ov-scaled),
  :global(html.ov-scaled *) {
    cursor: none !important;
  }

  .ov-pointer {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 2147483647;
    pointer-events: none;
  }

  .ov-area {
    position: absolute;
    overflow: hidden;
  }

  .ov-editing {
    border: 2px dashed var(--app-progress-fill);
    background: color-mix(in srgb, var(--background-color) 30%, transparent);
    cursor: move;
  }

  .hook-text {
    margin: 0;
    padding: 0.5rem;
    line-height: 1.8;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .hook-text span {
    color: var(--font-color);
    background: color-mix(in srgb, var(--background-color) var(--ov-opacity), transparent);
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
    padding: 0 0.25em;
  }

  /* Invisible: only the game's own glyphs show; a lookup's popup still does. */
  .ov-invisible .hook-text span {
    color: transparent;
    background: none;
  }

  /* A lookup marks its word on the game's own glyphs; ours stay unseen. */
  .ov-invisible .hook-text span::selection {
    color: transparent;
    background: color-mix(in srgb, var(--app-progress-fill) 35%, transparent);
  }

  .ov-rows {
    padding: 0;
  }

  .ov-rows span {
    position: absolute;
    padding: 0;
    /* The advance per character is measured in this font (layRow). */
    font-family: monospace;
    /* Else 。」, 」「 and って are set closer, and the rest of the line moves left. */
    text-spacing-trim: space-all;
    font-kerning: none;
    line-height: 1;
    white-space: pre;
  }

  .ov-rows i {
    font-style: normal;
  }

  .ov-vertical {
    writing-mode: vertical-rl;
    text-orientation: upright;
  }

  .ov-notice {
    position: absolute;
    top: 0.5rem;
    left: 0.5rem;
    z-index: 1;
    max-width: min(32rem, calc(100% - 1rem));
    margin: 0;
    padding: 0.375rem 0.625rem;
    border: 2px solid var(--app-danger-color);
    border-radius: 2px;
    background: var(--background-color);
    color: var(--font-color);
    font-size: var(--type-small);
    line-height: 1.4;
  }

  .ov-done {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
  }

  .ov-handle {
    position: absolute;
    right: 0;
    bottom: 0;
    width: 1.25rem;
    height: 1.25rem;
    background: var(--app-progress-fill);
    cursor: nwse-resize;
  }
</style>
