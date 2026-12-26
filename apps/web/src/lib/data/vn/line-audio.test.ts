/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The speech detector's worker is the boundary. Ways it fails: its file is gone (a redeploy while
// the game is open), it never answers, it reports an error. Each must end in no sound for that
// card, so the rest of its media still arrives, and leave the next card a working detector.
describe('lineAudio when the speech detector fails', () => {
  const workers: { posted: any[]; onmessage?: any; onerror?: any; terminated?: boolean }[] = [];
  const pcm = () => ({ samples: new Int16Array(16000), rate: 16000, start: 0, end: 1 });
  let lineAudio: typeof import('./line-audio').lineAudio;

  beforeEach(async () => {
    workers.length = 0;
    vi.stubGlobal(
      'Worker',
      class {
        posted: any[] = [];
        constructor() {
          workers.push(this);
        }
        postMessage(data: unknown) {
          this.posted.push(data);
        }
        terminate() {
          (this as any).terminated = true;
        }
      }
    );
    vi.resetModules();
    ({ lineAudio } = await import('./line-audio'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('a worker file that fails to load gives no sound, and the next card tries a new worker', async () => {
    const audio = lineAudio(pcm(), 'あ');

    workers[0].onerror({ message: '' });
    await expect(audio).resolves.toBeUndefined();

    const next = lineAudio(pcm(), 'あ');

    expect(workers).toHaveLength(2);
    expect(workers[0].terminated).toBe(true);
    workers[1].onmessage({ data: { id: workers[1].posted[0].id, error: 'bad model' } });
    await expect(next).resolves.toBeUndefined();
  });

  it('a worker that never answers gives no sound after the timeout', async () => {
    vi.useFakeTimers();
    const audio = lineAudio(pcm(), 'あ');

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await expect(audio).resolves.toBeUndefined();
    expect(workers[0].terminated).toBe(true);
  });
});

// How GameSentenceMiner's rules could go wrong: the clip runs on into the next line's voice; speech
// that starts before the window or late in it is thrown away (cards with no sound); a long pause
// loses the line's second half; the next line's first sound stretches the end; a short noise on a
// long line passes as its voice.
describe('lineAudio window', () => {
  const seconds = 12;
  const rate = 16000;

  async function clipLength(
    window: { start: number; end: number },
    spans: [number, number][],
    text = 'あ'
  ) {
    const posted: { id: number }[] = [];
    let onmessage: (event: { data: unknown }) => void;

    vi.stubGlobal(
      'Worker',
      class {
        set onmessage(handler: typeof onmessage) {
          onmessage = handler;
        }
        postMessage(data: { id: number }) {
          posted.push(data);
        }
        terminate() {}
      }
    );
    vi.resetModules();
    const { lineAudio } = await import('./line-audio');
    const audio = lineAudio({ samples: new Int16Array(seconds * rate), rate, ...window }, text);

    onmessage!({
      data: { id: posted[0].id, segments: spans }
    });
    const blob = await audio;

    vi.unstubAllGlobals();
    return blob && (blob.size - 44) / 2 / rate;
  }

  // Segments are seconds into the window, which starts 0.5 s into the samples.
  const line = { start: 0.5, end: 5 };

  it('stops at the next line', async () => {
    expect(await clipLength(line, [[0.1, 4.5]])).toBeCloseTo(4.5, 1);
  });

  it('keeps a voice through a long pause and 0.5 s after it', async () => {
    const length = await clipLength({ ...line, end: 8 }, [
      [0.1, 1.1],
      [2.6, 3.7]
    ]);

    expect(length).toBeCloseTo(4.2, 1);
  });

  it('a last segment starting in the final half second ends the clip before it', async () => {
    const length = await clipLength(line, [
      [0.5, 2.5],
      [4.2, 4.5]
    ]);

    expect(length).toBeCloseTo(3, 1);
  });

  it('too little speech for the text gives no sound', async () => {
    expect(await clipLength(line, [[0.5, 1.5]], 'あ'.repeat(40))).toBeUndefined();
    expect(await clipLength(line, [[0.5, 2.5]], 'あ'.repeat(40))).toBeGreaterThan(2);
  });
});

// A card made while its line is still being spoken. Ways it goes wrong: the clip stops where the
// card was made (mid-voice, or in a pause before the rest); the voice after a pause is taken for the
// next line's; the wait never ends (a song, a paused game); it runs into the next line's voice.
describe('lineAudio of the line being spoken', () => {
  const rate = 16000;
  /** The line's voice, in seconds after it came. */
  let voice: [number, number][];
  /** When the next line came. */
  let nextLine: number;
  let began: number;

  const now = () => (Date.now() - began) / 1000;
  const recorded = () => {
    const end = Math.min(now(), nextLine);

    return { samples: new Int16Array(Math.round(end * rate)), rate, start: 0, end };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    began = Date.now();
    nextLine = Infinity;
    vi.stubGlobal(
      'Worker',
      class {
        onmessage?: (event: { data: unknown }) => void;
        // A detector that hears `voice` in what was recorded so far.
        postMessage({ id, samples }: { id: number; samples: Int16Array }) {
          const heard = samples.length / rate;
          const segments = voice
            .filter(([from]) => from < heard)
            .map(([from, to]) => [from, Math.min(to, heard)]);

          setTimeout(() => this.onmessage!({ data: { id, segments } }), 50);
        }
        terminate() {}
      }
    );
    vi.resetModules();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** The clip's length for a card made `at` seconds after the line came, and when it was ready. */
  async function mine(at: number) {
    const { lineAudio } = await import('./line-audio');

    await vi.advanceTimersByTimeAsync(at * 1000);
    let ready = 0;
    const clip = lineAudio(recorded(), 'あ', async () => recorded()).then((blob) => {
      ready = now();
      return blob && (blob.size - 44) / 2 / rate;
    });

    await vi.advanceTimersByTimeAsync(120_000);
    expect(ready).toBeGreaterThan(0);
    return { length: await clip, ready };
  }

  it('mined mid-voice, in a pause or just after one, the clip holds the whole voice', async () => {
    voice = [
      [0.5, 3],
      [5.5, 8]
    ];
    for (const at of [2, 4, 5.7]) {
      began = Date.now();
      expect((await mine(at)).length).toBeCloseTo(8.5, 1);
    }
  });

  it('mined long after the voice, the card doesn’t wait', async () => {
    voice = [[0.5, 3]];
    const { length, ready } = await mine(10);

    expect(length).toBeCloseTo(3.5, 1);
    expect(ready).toBeLessThan(10.5);
  });

  it('the next line ends the wait and the clip', async () => {
    voice = [
      [0.5, 3],
      [4.8, 9]
    ];
    nextLine = 5;
    const { length } = await mine(2);

    expect(length).toBeCloseTo(3.5, 1);
  });

  it('a voice that never stops (a song) still gives a card its sound', async () => {
    voice = [[0.5, 1000]];
    const { length, ready } = await mine(2);

    expect(length).toBeGreaterThan(20);
    expect(ready).toBeLessThan(45);
  });
});
