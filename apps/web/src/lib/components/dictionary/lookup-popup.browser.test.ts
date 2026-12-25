/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error tsconfig's moduleResolution "node" doesn't read package exports; Vitest does.
import { page, userEvent } from 'vitest/browser';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import {
  builtInLookupsChoice$,
  deleteAllDictionaries,
  importDictionary,
  updateProfileOptions
} from '$lib/data/dictionary/dictionary';
import LookupPopup from './lookup-popup.svelte';

// Words looked up inside the popup, with a real dictionary, layout and mouse. It fails when:
// - the word's entry replaces the one being read, instead of opening beside the word, on top;
// - the new popup covers the word it is for, or runs off the screen;
// - another word in the first popup adds to the pile instead of replacing what was above it;
// - a click on a popup leaves those above it open, or a click on the page leaves any;
// - Escape or × on the top popup closes the ones under it;
// - the nesting limit is ignored, or 0 doesn't turn nested lookups off;
// - leaving a popup with "hide when the pointer leaves" closes the one the pointer went to;
// - pointing at a popup's own title looks that up again, on top;
// - a finger's tap on a word in the popup doesn't open it on top;
// - a link in an entry loses the way back;
// - on a phone the sheet on top hides that there is one under it.

const words: Record<string, unknown> = {
  猫: '動物の一種。人間と住む。',
  動物: '生物の一つ。',
  人間: 'ヒト。',
  生物: '命のあるもの。',
  犬: {
    type: 'structured-content',
    content: { tag: 'a', href: '?query=猫', content: '猫を見よ' }
  }
};

let popup: { close(): void; $destroy?(): void };

async function zip() {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  const rows = Object.entries(words).map(([word, text]) => [word, '', '', '', 0, [text], 1, '']);
  await writer.add(
    'index.json',
    new TextReader(JSON.stringify({ title: '試験', revision: '1', format: 3 }))
  );
  await writer.add('term_bank_1.json', new TextReader(JSON.stringify(rows)));
  return new Blob([((await writer.close()) as Uint8Array).slice()]);
}

const popups = () => [...document.querySelectorAll<HTMLElement>('.ttu-dict')];
const shown = () => popups().map((el) => el.querySelector('.dict-query')?.textContent);
const body = (at: number) => popups()[at].querySelector<HTMLElement>('.dict-body')!;

/** The box of a word on screen, in the page or a popup's definitions */
function boxOf(word: string, root: Element) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.nodeValue!.indexOf(word);
    if (at < 0 || node.parentElement?.closest('.source-text, .headword-term, style')) continue;
    const range = document.createRange();
    range.setStart(node, at);
    range.setEnd(node, at + word.length);
    return range.getBoundingClientRect();
  }
  throw new Error(`${word} isn't shown`);
}

async function mouse(action: 'hover' | 'click', x: number, y: number) {
  await userEvent[action](document.documentElement, { position: { x, y }, force: true });
}

async function hover(word: string, root: Element) {
  const { left, top, height } = boxOf(word, root);
  await mouse('hover', left + 4, top + height / 2);
}

const until = (expected: string[]) => vi.waitFor(() => expect(shown()).toEqual(expected));
/** Long enough for a lookup that must not happen */
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));
const text = () => document.querySelector('.text')!;

beforeAll(async () => {
  builtInLookupsChoice$.next(true);
  const { errors } = await importDictionary(await zip());
  expect(errors).toEqual([]);
});
afterAll(() => deleteAllDictionaries());

beforeEach(async () => {
  await page.viewport(1000, 700);
  await updateProfileOptions((profile) => {
    profile.scanning.inputs[0].include = '';
    profile.scanning.inputs[0].exclude = '';
    profile.scanning.delay = 0;
    profile.scanning.popupNestingMaxDepth = 5;
    profile.scanning.hidePopupOnCursorExit = false;
    profile.general.popupDisplayMode = 'default';
  });
  document.body.innerHTML =
    '<p class="text" style="margin: 40px 0 0 60px; font-size: 24px">猫と犬。</p><div id="app"></div>';
  popup = new (LookupPopup as never as new (options: object) => typeof popup)({
    target: document.querySelector('#app')!,
    props: { scope: '.text' }
  });
  await settle();
  await hover('猫', text());
  await until(['猫']);
});
afterEach(async () => {
  await mouse('hover', 990, 690);
  popup.close();
  popup.$destroy?.();
});

describe('a word looked up in the popup', () => {
  it('opens on top, beside the word, and leaves the first entry as it was', async () => {
    const before = popups()[0].getBoundingClientRect();
    await hover('動物', body(0));
    await until(['猫', '動物']);

    expect(body(0).textContent).toContain('動物の一種');
    expect(body(1).textContent).toContain('生物の一つ');
    expect(popups()[0].getBoundingClientRect()).toEqual(before);

    const box = popups()[1].getBoundingClientRect();
    const word = boxOf('動物', body(0));
    expect(box.top >= word.bottom || box.bottom <= word.top).toBe(true);
    // Not kept inside the first one, but on the screen.
    expect(box.bottom > before.bottom || box.right > before.right || box.top < before.top).toBe(
      true
    );
    expect(box.left >= 0 && box.top >= 0 && box.right <= 1000 && box.bottom <= 700).toBe(true);
    const middle = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    expect(popups()[1].contains(middle)).toBe(true);
  });

  it('piles up, and another word lower down replaces what was above it', async () => {
    await hover('動物', body(0));
    await until(['猫', '動物']);
    await hover('生物', body(1));
    await until(['猫', '動物', '生物']);
    await hover('人間', body(0));
    await until(['猫', '人間']);
  });

  it('closes down to the popup clicked, and all of them on a click on the page', async () => {
    await hover('動物', body(0));
    await until(['猫', '動物']);
    const bar = popups()[0].querySelector('.dict-query')!.getBoundingClientRect();
    await mouse('click', bar.left + 5, bar.top + 5);
    await until(['猫']);

    await hover('動物', body(0));
    await until(['猫', '動物']);
    await mouse('click', 900, 20);
    await until([]);
  });

  it('closes one at a time with Escape and with its ×', async () => {
    await hover('動物', body(0));
    await until(['猫', '動物']);
    await userEvent.keyboard('{Escape}');
    await until(['猫']);

    await mouse('hover', 990, 690);
    await hover('動物', body(0));
    await until(['猫', '動物']);
    const close = popups()[1].querySelector('.dict-icon:last-child')!.getBoundingClientRect();
    await mouse('click', close.left + close.width / 2, close.top + close.height / 2);
    await until(['猫']);
    await userEvent.keyboard('{Escape}');
    await until([]);
  });

  it('stops at the nesting limit, and 0 turns it off', async () => {
    await updateProfileOptions((profile) => (profile.scanning.popupNestingMaxDepth = 1));
    await hover('動物', body(0));
    await until(['猫', '動物']);
    await hover('生物', body(1));
    await settle();
    expect(shown()).toEqual(['猫', '動物']);

    popup.close();
    await updateProfileOptions((profile) => (profile.scanning.popupNestingMaxDepth = 0));
    await hover('猫', text());
    await until(['猫']);
    await hover('動物', body(0));
    await settle();
    expect(shown()).toEqual(['猫']);
  });

  it('with hiding on leaving, keeps the popup the pointer went back to', async () => {
    await updateProfileOptions((profile) => {
      profile.scanning.hidePopupOnCursorExit = true;
      profile.scanning.hidePopupOnCursorExitDelay = 50;
    });
    await hover('動物', body(0));
    await until(['猫', '動物']);
    const top = popups()[1].getBoundingClientRect();
    await mouse('hover', top.right - 20, top.bottom - 10);
    await settle();
    expect(shown()).toEqual(['猫', '動物']);

    const bar = popups()[0].querySelector('.dict-query')!.getBoundingClientRect();
    await mouse('hover', bar.left + 5, bar.top + 5);
    await until(['猫']);
    await settle();
    expect(shown()).toEqual(['猫']);

    await hover('動物', body(0));
    await until(['猫', '動物']);
    await mouse('hover', top.right - 20, top.bottom - 10);
    await mouse('hover', 990, 690);
    await until([]);
  });

  it('looks nothing up from its own title', async () => {
    const title = popups()[0].querySelector('.dict-query')!.getBoundingClientRect();
    await mouse('hover', title.left + 4, title.top + title.height / 2);
    await settle();
    expect(shown()).toEqual(['猫']);
  });

  it('opens on top from a tap, and a tap on another word replaces it', async () => {
    await mouse('hover', 990, 690);
    const tap = (word: string) => {
      const { left, top, height } = boxOf(word, body(0));
      const at = { clientX: left + 4, clientY: top + height / 2 };
      const target = document.elementFromPoint(at.clientX, at.clientY)!;
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        target.dispatchEvent(
          new PointerEvent(type, {
            ...at,
            bubbles: true,
            cancelable: true,
            composed: true,
            isPrimary: true,
            pointerId: 7,
            pointerType: 'touch'
          })
        );
      }
    };
    tap('動物');
    await until(['猫', '動物']);
    tap('人間');
    await until(['猫', '人間']);
  });

  it('follows a link in place, with the way back', async () => {
    popup.close();
    await hover('犬', text());
    await until(['犬']);
    body(0).querySelector<HTMLElement>('.gloss-link')!.click();
    await until(['猫']);
    popups()[0].querySelector<HTMLElement>('[aria-label="Back"]')!.click();
    await until(['犬']);
  });

  it('as a sheet, leaves the one under it in sight to go back to', async () => {
    popup.close();
    await updateProfileOptions((profile) => (profile.general.popupDisplayMode = 'full-width'));
    await hover('猫', text());
    await until(['猫']);
    await hover('動物', body(0));
    await until(['猫', '動物']);
    const bar = popups()[0].querySelector('.dict-query')!.getBoundingClientRect();
    await mouse('click', bar.left + 5, bar.top + bar.height / 2);
    await until(['猫']);
  });
});
