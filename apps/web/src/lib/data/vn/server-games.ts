/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Windows games kept on the server (VN_PATH; catalog format 'GAME', build-catalog.py vn_games):
 * installers, disc images, archives or installed folders. Their files are read through nginx's
 * folder listings, as Files that download when read, so the Windows game dialog installs from them
 * and `saveServerGame` writes them to a folder. The game someone plays is still a Windows game
 * record of that title (windows-game.ts); the catalog row only says where its files are.
 * Not upstream.
 */

import { loadCalibreCatalog, calibreVnUrl, type CalibreBook } from '$lib/data/remote/calibre';
import { serverFetch } from '$lib/data/remote/server-connect';
import { errorMessage, importServiceRunning } from '$lib/data/remote/calibre-import';
import { account$, hasPermission } from '$lib/data/account/account';
import { StorageKey } from '$lib/data/storage/storage-types';
import { storageSource$ } from '$lib/data/storage/storage-view';
import { encodePath } from '$lib/data/vn/vn';
import type { DesktopGames } from '$lib/data/vn/native-games';
import {
  discFiles,
  discPaths,
  discSetup,
  discsOf,
  folderSetup,
  installOrder,
  listDisc
} from '$lib/data/vn/windows-install';
import { copyFiles, updaterPattern, windowsPrograms } from '$lib/data/vn/windows-game';
import { fetchOk, listFiles } from '$lib/functions/file-loaders/vn/load-vn';

export const vnRootUrl = '/calibre/vn/';

/** build-catalog.py's GAME_FILE_END: the parts of one archive share the rest of their names */
const fileEnd = /(?:\.part\d+)?\.[a-z0-9]+(?:\.\d{3})?$/i;

/** The server's files of a title, if it has any */
export async function serverGame(title: string) {
  return (await loadCalibreCatalog().catch((): CalibreBook[] => [])).find(
    (book) => book.format === 'GAME' && book.title === title
  );
}

/** Loose archives have their size in the catalog; folders don't. */
export const isGameFolder = (book: CalibreBook) => !book.size;

export interface ServerGameFile {
  path: string;
  size: number;
  url: string;
}

/** A game's files: everything in its folder, or the loose files of its name. */
export async function serverGameFiles(book: CalibreBook): Promise<ServerGameFile[]> {
  const base = isGameFolder(book) ? calibreVnUrl(book) : vnRootUrl;
  const files = isGameFolder(book)
    ? await listFiles(base)
    : ((await (await fetchOk(base)).json()) as { name: string; type: string; size?: number }[])
        .filter(
          ({ name, type }) =>
            type === 'file' && name.replace(fileEnd, '') === book.file.replace(fileEnd, '')
        )
        .map(({ name, size }) => ({ path: name, size: size ?? 0 }));

  return files.map((file) => ({ ...file, url: `${base}${encodePath(file.path)}` }));
}

/** As much of a File as the installer code uses, each read a request for just those bytes. */
export function remoteFile(url: string, name: string, total: number, from = 0, to = total): File {
  const size = Math.max(0, to - from);

  async function read() {
    if (!size) return new Response(new Blob([]));

    const part = size < total;
    const response = await serverFetch(url, {
      // GBs, already kept by whoever reads them.
      cache: 'no-store',
      ...(part && { headers: { Range: `bytes=${from}-${from + size - 1}` } })
    });

    if (response.status !== (part ? 206 : 200)) {
      throw new Error(`${name}: download failed (HTTP ${response.status})`);
    }
    return response;
  }

  return {
    name,
    size,
    slice: (start = 0, end = size) =>
      remoteFile(url, name, total, from + Math.min(start, size), from + Math.min(end, size)),
    arrayBuffer: async () => (await read()).arrayBuffer(),
    stream() {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();

      read()
        .then((response) => response.body!.pipeTo(writable))
        .catch((error) => writable.abort(error).catch(() => {}));
      return readable;
    }
  } as unknown as File;
}

export const asFiles = (files: ServerGameFile[]): Record<string, File> =>
  Object.fromEntries(
    files.map(({ path, size, url }) => [
      path,
      remoteFile(url, path.slice(path.lastIndexOf('/') + 1), size)
    ])
  );

/** Whether the browser's player has something to start from: a disc image or a program. */
export const installable = (files: { path: string; size: number }[]) =>
  files.some(({ path }) => /\.exe$/i.test(path)) || !!discPaths(files).length;

/**
 * Writes a game's files into a folder of its name under `target` (showDirectoryPicker). Files
 * already there with the same size are kept, so saving again goes on where it stopped.
 */
export async function saveServerGame(
  target: FileSystemDirectoryHandle,
  title: string,
  files: ServerGameFile[],
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal
) {
  // Windows refuses these characters, and names ending in a dot or space.
  const name = title.replace(/[\\/:*?"<>|]/g, '_').replace(/[. ]+$/, '') || 'game';

  await copyFiles(
    await target.getDirectoryHandle(name, { create: true }),
    asFiles(files),
    onProgress,
    signal
  );
}

/** A picked folder of the desktop app, as copyFiles writes into one */
const desktopFolder = (games: DesktopGames, id: string, prefix = '') =>
  ({
    getDirectoryHandle: async (name: string) => desktopFolder(games, id, `${prefix}${name}/`),
    getFileHandle: async (name: string) => ({
      getFile: async () => ({ size: await games.downloaded(id, prefix + name) }),
      createWritable: async () => {
        let offset = 0;

        await games.write(id, prefix + name, 0, new Uint8Array());
        return new WritableStream<Uint8Array>({
          async write(chunk) {
            await games.write(id, prefix + name, offset, chunk);
            offset += chunk.length;
          }
        });
      }
    })
  }) as unknown as FileSystemDirectoryHandle;

/**
 * Desktop app: a game's files into a folder on this computer, its disc images unpacked ("Disc 1"),
 * and what to install from: `programs`, the installer first, and the number of discs.
 */
export async function downloadServerGame(
  games: DesktopGames,
  id: string,
  files: ServerGameFile[],
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal
) {
  const all = asFiles(files);
  const images = discPaths(files);
  const discs = await discsOf(images.map((path) => all[path]));
  const listings = await Promise.all(discs.map((disc) => listDisc(disc)));
  const wanted = Object.fromEntries(Object.entries(all).filter(([path]) => !images.includes(path)));
  const programs: string[] = [];

  for (const [index, disc] of installOrder(listings).entries()) {
    const listing = listings[disc];
    const folder = `Disc ${index + 1}/`;

    if (!listing) throw new Error(`${discs[disc].main.name}: the reader can’t read this image`);
    for (const [path, file] of Object.entries(discFiles(listing))) wanted[folder + path] = file;
    // Wine's name for a drive's volume label, which some installers and games check.
    wanted[`${folder}.windows-label`] = new File([listing.label], '.windows-label');
    programs.push(...(await discSetup(listing)).programs.map(({ path }) => folder + path));
  }

  const loose = Object.fromEntries(Object.entries(wanted).filter(([path]) => path in all));
  const setup = await folderSetup(loose);
  const others = windowsPrograms(loose).filter((path) => path !== setup?.installer);

  await copyFiles(desktopFolder(games, id), wanted, onProgress, signal);

  return {
    discs: discs.length,
    programs: [
      ...programs,
      ...(setup ? [setup.installer] : []),
      ...others.filter((path) => setup || programs.length || updaterPattern.test(path))
    ]
  };
}

/** Whether this reader can put games on the server: signed in to it, with the import permission. */
export const canUploadGames = async () =>
  storageSource$.getValue() === StorageKey.CALIBRE &&
  hasPermission(account$.getValue(), 'import') &&
  (await importServiceRunning());

const uploadUrl = '/calibre/import/api/games/';
/** Under the usual 100 MB body limit of proxies in front of a server */
const chunkBytes = 32 * 1024 ** 2;

async function answered(response: Response) {
  if (!response.ok) throw new Error(await errorMessage(response));
  return response.json();
}

/**
 * Sends a game's files to the server's visual novel folder, in chunks; the same files sent again go
 * on where they stopped. The game is listed once all are there. Returns the server's title for it.
 */
export async function uploadServerGame(
  title: string,
  files: Record<string, File>,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal
): Promise<string> {
  const entries = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1));
  const total = entries.reduce((sum, [, file]) => sum + file.size, 0);
  const print = entries.map(([path, file]) => `${path}\t${file.size}\t${file.lastModified ?? ''}`);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(print.join('\n')));
  const id = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(
    ''
  );
  const query = new URLSearchParams({ title, id });
  const { files: there } = (await answered(
    await serverFetch(`${uploadUrl}upload?${query}&size=${total}`, { cache: 'no-store', signal })
  )) as { files: Record<string, number> };
  let done = 0;

  onProgress(0, total);
  for (const [path, file] of entries) {
    let offset = there[path] ?? 0;
    const send = async (parts: Uint8Array[]) => {
      const body = new Blob(parts as BlobPart[]);

      await answered(
        await serverFetch(
          `${uploadUrl}upload?${query}&path=${encodeURIComponent(path)}&offset=${offset}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/octet-stream' },
            body,
            signal
          }
        )
      );
      offset += body.size;
      onProgress(done + offset, total);
    };

    if (offset < file.size) {
      // A ZIP's entries only stream from their start (zipGameFiles).
      const seekable = 'slice' in file;
      let skip = seekable ? 0 : offset;
      const reader = (seekable ? file.slice(offset) : file).stream().getReader();
      let parts: Uint8Array[] = [];
      let held = 0;

      for (;;) {
        const { done: ended, value } = await reader.read();

        if (ended) break;

        const rest = value.subarray(Math.min(skip, value.length));

        skip -= value.length - rest.length;
        parts.push(rest);
        held += rest.length;
        if (held >= chunkBytes) {
          await send(parts);
          parts = [];
          held = 0;
        }
      }
      if (held) await send(parts);
    } else if (!file.size && !(path in there)) await send([]);
    done += file.size;
  }

  const finished = await answered(
    await serverFetch(`${uploadUrl}finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        id,
        files: Object.fromEntries(entries.map(([path, file]) => [path, file.size]))
      }),
      signal
    })
  );

  return finished.title;
}
