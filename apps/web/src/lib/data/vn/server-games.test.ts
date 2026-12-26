/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// Ways it fails: a patch beside a disc image taken for the game, data files (.bin) taken for discs,
// a slice reading the wrong bytes (a disc's file system is read by slices), an error page or a
// whole file saved as a game's part.
import 'fake-indexeddb/auto';
import { Blob as NodeBlob, File as NodeFile } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { remoteFile, uploadServerGame } from '$lib/data/vn/server-games';
import { discPaths } from '$lib/data/vn/windows-install';

const big = 700 * 1024 ** 2;
const file = (path: string, size = 100) => ({ path, size });

afterEach(() => vi.unstubAllGlobals());

describe('discPaths', () => {
  it('finds the discs beside patches, scans and sheets without their image', () => {
    const found = discPaths([
      file('patch.EXE'),
      file('Scan0014.jpg'),
      file('GAME.mdf', big),
      file('GAME.mds'),
      file('disc 2/B.bin', big),
      file('disc 2/B.cue'),
      file('ost/MUSIC.cue')
    ]);

    expect(found).toEqual(['GAME.mdf', 'GAME.mds', 'disc 2/B.bin', 'disc 2/B.cue']);
  });

  it('is none for an installed game with .bin data', () => {
    expect(discPaths([file('game.exe'), file('voc.bin', big), file('icon.img')])).toEqual([]);
  });
});

describe('remoteFile', () => {
  const content = '0123456789';
  const serve = (ranges = true) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        const range = new Headers(init.headers).get('Range')?.match(/^bytes=(\d+)-(\d+)$/);

        return range && ranges
          ? new Response(content.slice(+range[1], +range[2] + 1), { status: 206 })
          : new Response(content);
      })
    );
  const text = async (bytes: ArrayBuffer) => new TextDecoder().decode(bytes);

  it('reads slices of slices as a File does', async () => {
    serve();

    const part = remoteFile('/calibre/vn/g', 'g', 10).slice(2, 8).slice(1, 100);

    expect(part.size).toBe(5);
    expect(await text(await part.arrayBuffer())).toBe('34567');
    expect(await new Response(remoteFile('/calibre/vn/g', 'g', 10).stream()).text()).toBe(content);
  });

  it('fails on a server that sends the whole file for a slice, or an error', async () => {
    serve(false);
    await expect(remoteFile('/calibre/vn/g', 'g', 10).slice(2, 4).arrayBuffer()).rejects.toThrow();
    vi.stubGlobal('fetch', async () => new Response('no', { status: 502 }));
    await expect(
      new Response(remoteFile('/calibre/vn/g', 'g', 10).stream()).text()
    ).rejects.toThrow();
  });
});

// Ways it fails: bytes doubled or skipped when it goes on (a ZIP's files can't seek), an empty file
// left out (the server then never finishes), a refusal taken for success.
describe('uploadServerGame', () => {
  // jsdom's have no stream().
  beforeEach(() => {
    vi.stubGlobal('Blob', NodeBlob);
    vi.stubGlobal('File', NodeFile);
  });

  const run = async (there: Record<string, number>, files: Record<string, File>) => {
    const sent: string[] = [];
    let finished: any;

    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const query = new URL(url, 'http://x').searchParams;

      if (url.includes('/finish')) {
        finished = JSON.parse(init.body as string);
        return Response.json({ title: 'G [1]' });
      }
      if (init.method === 'POST') {
        const text = await new Response(init.body as Blob).text();

        sent.push(`${query.get('path')}@${query.get('offset')}:${text}`);
        return Response.json({});
      }
      return Response.json({ files: there });
    });

    const title = await uploadServerGame('G', files, () => {}, new AbortController().signal);

    return { title, sent, files: finished.files };
  };

  it('sends what the server lacks, then finishes with every file', async () => {
    const zipped = { name: 'z', size: 6, stream: () => new Blob(['uvwxyz']).stream() };
    const result = await run(
      { 'a/half.bin': 2, 'whole.bin': 3, zipped: 4 },
      {
        'a/half.bin': new File(['abcd'], 'half.bin'),
        'whole.bin': new File(['xyz'], 'whole.bin'),
        'empty.dat': new File([], 'empty.dat'),
        zipped: zipped as unknown as File
      }
    );

    expect(result.sent).toEqual(['a/half.bin@2:cd', 'empty.dat@0:', 'zipped@4:yz']);
    expect(result.files).toEqual({ 'a/half.bin': 4, 'whole.bin': 3, 'empty.dat': 0, zipped: 6 });
    expect(result.title).toBe('G [1]');
  });

  it("fails with the server's reason", async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ error: 'G is already on the server' }, { status: 409 })
    );
    await expect(
      uploadServerGame('G', { a: new File(['a'], 'a') }, () => {}, new AbortController().signal)
    ).rejects.toThrow('already on the server');
  });
});
