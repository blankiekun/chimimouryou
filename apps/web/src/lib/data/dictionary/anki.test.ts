/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addMediaToNote,
  sentenceClip,
  useForLastNote,
  vnLineFor,
  watchAddedNotes,
  type AnkiNote
} from '$lib/data/dictionary/anki';

describe('vnLineFor', () => {
  // A page growing click by click, then the next page.
  const lines = [
    '猫がいる。',
    '猫がいる。犬もいる。',
    '猫がいる。犬もいる。鳥は？',
    '新しいページ。'
  ];

  it('takes the line where the sentence appeared', () => {
    expect(vnLineFor('犬もいる。', lines)).toBe(1);
    expect(vnLineFor('猫がいる', lines)).toBe(0);
    expect(vnLineFor('新しいページ', lines)).toBe(3);
  });

  it('ignores punctuation, spaces and katakana/hiragana differences', () => {
    expect(vnLineFor(' 犬も　イル ', lines)).toBe(1);
  });

  it('prefers the newest page with the sentence', () => {
    expect(vnLineFor('猫がいる', [...lines, '猫がいる。'])).toBe(4);
  });

  it('gives -1 for sentences not from the game', () => {
    expect(vnLineFor('魚', lines)).toBe(-1);
    expect(vnLineFor('', lines)).toBe(-1);
    expect(vnLineFor('。', lines)).toBe(-1);
  });
});

describe('sentenceClip', () => {
  const cues = [
    { startSeconds: 0, endSeconds: 2, text: '猫がいる。', start: 0, end: 4 },
    { startSeconds: 2, endSeconds: 5, text: '犬もいる。', start: 4, end: 8 },
    { startSeconds: 5, endSeconds: 7, text: '猫がいる。', start: 8, end: 12 }
  ];
  const bookText = '猫がいる犬もいる猫がいる';

  it('takes the occurrence nearest the position', () => {
    expect(sentenceClip(cues, bookText, '猫がいる。', 0)).toEqual({ start: 0, end: 2 });
    expect(sentenceClip(cues, bookText, '猫がいる', 10)).toEqual({ start: 5, end: 7 });
  });

  it('spans every line over the sentence', () => {
    expect(sentenceClip(cues, bookText, 'いる犬もいる', 0)).toEqual({ start: 0, end: 5 });
  });

  it('gives nothing for text not in the book', () => {
    expect(sentenceClip(cues, bookText, '鳥', 0)).toBeUndefined();
    expect(sentenceClip(cues, bookText, '。', 0)).toBeUndefined();
  });
});

describe('AnkiConnect', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function stubAnki(handler: (action: string, params: any) => unknown) {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const { action, params } = JSON.parse(init.body as string);

      return new Response(JSON.stringify({ result: handler(action, params), error: null }));
    });

    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('reports notes added after the first check only', async () => {
    vi.useFakeTimers();

    let ids = [5];
    const seen: number[] = [];

    stubAnki((action, params) =>
      action === 'findNotes' ? ids : params.notes.map((noteId: number) => ({ noteId, fields: {} }))
    );

    const stop = watchAddedNotes(
      async (note) => {
        seen.push(note.noteId);
      },
      () => {}
    );

    await vi.advanceTimersByTimeAsync(0);
    ids = [5, 7];
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    stop();

    expect(seen).toEqual([7]);
  });

  it('stays quiet about a missing AnkiConnect until it first answers, when asked to', async () => {
    vi.useFakeTimers();
    let up = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        if (!up) throw new TypeError('Failed to fetch');
        return new Response(JSON.stringify({ result: [], error: null }));
      })
    );
    const errors: (Error | undefined)[] = [];
    const stop = watchAddedNotes(
      async () => {},
      (error) => errors.push(error),
      2000,
      true
    );

    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toEqual([]);
    up = true;
    await vi.advanceTimersByTimeAsync(2000);
    up = false;
    await vi.advanceTimersByTimeAsync(2000);
    stop();

    expect(errors[0]).toBeUndefined();
    expect(errors[1]?.message).toMatch(/not reachable/);
    expect(errors).toHaveLength(2);
  });

  // The media can take seconds to make: the note as Anki has it then decides, or the mine shortcut and
  // the watcher both add the sound.
  it('fills only the fields still empty in Anki', async () => {
    let fields: AnkiNote['fields'];
    const fetchMock = stubAnki((action) => (action === 'notesInfo' ? [{ ...note, fields }] : null));
    // jsdom's Blob has no arrayBuffer().
    const blob = (text: string, type: string) =>
      ({
        size: text.length,
        type,
        arrayBuffer: async () => new TextEncoder().encode(text).buffer
      }) as Blob;
    const note: AnkiNote = {
      noteId: 1,
      modelName: 'Lapis',
      fields: {
        SentenceAudio: { value: '', order: 0 },
        Picture: { value: '<img src="x.png">', order: 1 }
      }
    };

    const media = { audio: blob('a', 'audio/mpeg'), picture: blob('p', 'image/webp') };

    fields = note.fields;
    expect(await addMediaToNote(note, media)).toEqual(['SentenceAudio']);

    const { params } = JSON.parse(fetchMock.mock.lastCall![1].body as string);

    expect(params.note.audio[0]).toEqual({
      data: btoa('a'),
      filename: 'chimimouryou_1_audio.mp3',
      fields: ['SentenceAudio']
    });
    expect(params.note.picture).toBeUndefined();

    fields = { ...fields, SentenceAudio: { value: '[sound:a.mp3]', order: 0 } };
    expect(await addMediaToNote(note, media)).toEqual([]);
  });

  it('puts a line on the newest note added today', async () => {
    const fetchMock = stubAnki((action, params) =>
      action === 'findNotes'
        ? [3, 9, 4]
        : action === 'notesInfo'
          ? params.notes.map((noteId: number) => ({
              noteId,
              fields: { Sentence: { value: 'old', order: 0 } }
            }))
          : null
    );

    expect(await useForLastNote('猫<だ>', async () => ({}))).toEqual(['Sentence']);

    const calls = fetchMock.mock.calls.map((call) => JSON.parse(call[1].body as string));

    expect(calls[1].params.notes).toEqual([9]);
    expect(calls[2].params.note).toEqual({ id: 9, fields: { Sentence: '猫&lt;だ&gt;' } });
  });

  it('says so when no note was added today', async () => {
    stubAnki(() => []);

    await expect(useForLastNote('猫', async () => ({}))).rejects.toThrow('no card');
  });
});
