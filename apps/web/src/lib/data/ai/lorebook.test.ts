/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aiConnectionKeys$, aiConnections$ } from '$lib/data/ai/ai-settings';
import { saveConnection } from '$lib/data/ai/ai-connections';
import { buildSearchIndex } from '$lib/functions/book-text/book-search';
import {
  copyLorebookTo,
  getLorebook,
  laterInSeries,
  isLorebookUpdating,
  lorebookProgress$,
  stopLorebookUpdate,
  mergeLoreEntries,
  parseLoreAnswer,
  saveLoreEntries,
  updateLorebook,
  type LoreEntry
} from './lorebook';

// Signed out: no session check (fetch is stubbed for the AI calls).
vi.mock('$lib/data/account/account', () => ({ accountReady: async () => null }));

function answer(json: unknown) {
  const content = '```json\n' + JSON.stringify(json) + '\n```';

  // The lorebook asks without streaming (Settings → AI → Lorebook → Stream).
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }));
}

const aoi: LoreEntry = {
  id: 'a',
  name: '葵',
  reading: 'あおい',
  category: 'character',
  keys: ['葵'],
  content: 'A student.',
  firstSeen: 0,
  updated: 10
};

/** An OpenRouter connection with this key; an empty key removes every connection. */
function setOpenRouterKey(key: string) {
  aiConnections$.next([]);
  aiConnectionKeys$.next({});
  if (key)
    saveConnection({ id: 'openrouter', name: 'OR', provider: 'openrouter', kind: 'text' }, key);
}

describe('mergeLoreEntries', () => {
  it('updates entries matched by name or key and adds new ones', () => {
    const merged = mergeLoreEntries(
      [aoi],
      [
        { name: '葵ちゃん', keys: ['葵'], content: 'A student who likes cats.' },
        { name: '東京', category: 'place', content: 'Where they live.' },
        { name: '', content: 'ignored' },
        { name: 'bad', category: 'nonsense' as never, content: 'Falls back to term.' }
      ],
      100,
      200
    );

    expect(merged[0]).toMatchObject({
      name: '葵',
      content: 'A student who likes cats.',
      updated: 200
    });
    expect(merged[1]).toMatchObject({
      name: '東京',
      category: 'place',
      firstSeen: 100,
      keys: ['東京']
    });
    expect(merged[2].category).toBe('term');
    expect(merged).toHaveLength(3);
  });
});

describe('parseLoreAnswer', () => {
  it('reads JSON inside code fences', () => {
    expect(parseLoreAnswer('Here:\n```json\n{"entries":[{"name":"x"}]}\n```')).toEqual([
      { name: 'x' }
    ]);
    expect(() => parseLoreAnswer('no json')).toThrow();
  });
});

describe('updateLorebook', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setOpenRouterKey('');
  });

  it('only sends the text after the last update', async () => {
    setOpenRouterKey('sk-or-test');
    const index = buildSearchIndex('<p>葵は学生。</p><p>葵は猫が好き。</p>');
    const fetch = vi.fn(async () => answer({ entries: [{ name: '葵', content: 'Student.' }] }));

    vi.stubGlobal('fetch', fetch);

    await updateLorebook('Lore', index, 4);
    expect((await getLorebook('Lore')).processedUpTo).toBe(4);

    fetch.mockImplementation(async () =>
      answer({ entries: [{ name: '葵', content: 'Student who likes cats.' }] })
    );
    const lorebook = await updateLorebook('Lore', index, 10);
    const sent = (fetch.mock.calls as unknown as [string, RequestInit][]).map(
      ([, init]) => JSON.parse(init.body as string).messages[1].content as string
    );

    expect(sent[0]).toContain('葵は学生');
    expect(sent[0]).not.toContain('猫');
    expect(sent[1]).toContain('葵は猫が好き');
    expect(sent[1]).not.toContain('学生');
    expect(lorebook.entries).toHaveLength(1);
    expect(lorebook.entries[0]).toMatchObject({ content: 'Student who likes cats.', updated: 10 });
    expect(lorebook.processedUpTo).toBe(10);
  });

  // Bugs: the answer out when the reader deleted the entry names it, or a later chunk's does, and it
  // comes back as new; or the answer's other entries are lost with it.
  it('keeps an entry deleted during the update out of the rest of it', async () => {
    setOpenRouterKey('sk-or-test');
    const answers = [
      [{ name: '葵', content: 'First met.' }],
      [
        { name: '葵', content: 'Still here.' },
        { name: '樹', content: 'Someone else.' }
      ],
      [{ name: '葵さん', content: 'Back again.' }]
    ];
    let call = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        call += 1;
        if (call === 2) await saveLoreEntries('Deleted', []);
        return answer({ entries: answers[call - 1] });
      })
    );
    const text = 'あ'.repeat(50_000);
    const lorebook = await updateLorebook('Deleted', buildSearchIndex(`<p>${text}</p>`), 50_000);

    expect(call).toBe(3);
    expect(lorebook.processedUpTo).toBe(50_000);
    expect(lorebook.entries.map(({ name }) => name)).toEqual(['樹']);
    expect((await getLorebook('Deleted')).entries.map(({ name }) => name)).toEqual(['樹']);
  });

  it('retries half the passage when the answer is cut off', async () => {
    setOpenRouterKey('sk-or-test');
    const fetch = vi.fn(async () =>
      fetch.mock.calls.length === 1
        ? new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"entr' }, finish_reason: 'length' }]
            })
          )
        : answer({ entries: [] })
    );

    vi.stubGlobal('fetch', fetch);
    const lorebook = await updateLorebook(
      'Cut',
      buildSearchIndex(`<p>${'あ'.repeat(1000)}</p>`),
      1000
    );
    const passages = (fetch.mock.calls as unknown as [string, RequestInit][]).map(
      ([, init]) => JSON.parse(init.body as string).messages[1].content.split('<passage>')[1]
    );

    expect(passages[1].length).toBeLessThan(passages[0].length);
    expect(lorebook.processedUpTo).toBe(1000);
  });
});

describe('stopLorebookUpdate', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setOpenRouterKey('');
  });

  it('stops a running update without losing saved progress or reporting an error', async () => {
    setOpenRouterKey('sk-or-test');
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_, reject) => {
            const abort = () => reject(new DOMException('Aborted', 'AbortError'));

            if (init.signal?.aborted) {
              abort();
            }
            init.signal?.addEventListener('abort', abort);
          })
      )
    );

    const update = updateLorebook('Stop', buildSearchIndex('<p>猫が好き</p>'), 4);

    await vi.waitFor(() => expect(isLorebookUpdating('Stop')).toBe(true));
    stopLorebookUpdate('Stop');

    await expect(update).rejects.toThrow();
    expect(isLorebookUpdating('Stop')).toBe(false);
    expect((await getLorebook('Stop')).processedUpTo).toBe(0);
    expect(lorebookProgress$.getValue()).toEqual({ title: 'Stop', message: '', error: '' });
  });
});

describe('laterInSeries', () => {
  it('lists later volumes, next first, preferring books on Home', () => {
    const books = [
      { title: 'A1', series: 'A', seriesIndex: 1 },
      { title: 'A3', series: 'A', seriesIndex: 3 },
      { title: 'A2 (other edition)', series: 'A', seriesIndex: 2 },
      { title: 'A2', series: 'A', seriesIndex: 2 },
      { title: 'B2', series: 'B', seriesIndex: 2 }
    ];

    expect(laterInSeries(books, 'A1', ['A2']).map((b) => b.title)).toEqual([
      'A2',
      'A2 (other edition)',
      'A3'
    ]);
    expect(laterInSeries(books, 'A3', [])).toEqual([]);
    expect(laterInSeries([{ title: 'X' }], 'X', [])).toEqual([]);
  });
});

describe('copyLorebookTo', () => {
  it('adds entries the next book lacks, visible from its start', async () => {
    const { saveLoreEntries } = await import('./lorebook');

    await saveLoreEntries('Vol 1', [aoi, { ...aoi, id: 'b', name: '東京', keys: ['東京'] }]);
    await saveLoreEntries('Vol 2', [{ ...aoi, id: 'own', content: 'Already known.' }]);

    expect(await copyLorebookTo('Vol 1', 'Vol 2')).toBe(1);

    const target = await getLorebook('Vol 2');

    expect(target.entries.map((e) => [e.name, e.content, e.firstSeen, e.fromBook])).toEqual([
      ['葵', 'Already known.', 0, undefined],
      ['東京', 'A student.', 0, 'Vol 1']
    ]);
    expect(target.processedUpTo).toBe(0);
  });
});
