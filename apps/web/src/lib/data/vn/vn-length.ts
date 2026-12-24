/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * A Windows game's length in characters. Its files say nothing about it, so the record starts at
 * 0 and its progress has no percentage until Jiten's count is saved: by a Find details pick on the
 * book page, or by /hook's Find length. Asked only on the player's click (Jiten's API is small
 * scale). Not upstream.
 */

import type { BooksDbBookData } from '$lib/data/database/books-db/versions/books-db';
import { matchKey } from '$lib/data/discord/discord-covers';
import {
  jitenCharacters,
  recordMetadata,
  searchMetadata,
  type MetadataCandidate
} from '$lib/data/library/book-metadata';
import { database } from '$lib/data/store';
import { vnBookmark, vnElementHtml, vnInfo, type LengthFrom } from '$lib/data/vn/vn';
import { ReplicationSaveBehavior } from '$lib/functions/replication/replication-options';

/** What an installed game's title has after the work's own (matchKey form). */
const edition =
  /(?:complete|hd|remaster(?:ed)?|renewal|(?:complete|hd|full ?voice|package|download)edition|fullvoice|フルボイス版?|完全版|新装版|通常版|初回限定版|豪華版|廉価版|普及版|dl版|ダウンロード版|パッケージ版)$/;

/** The key without its edition words (完全版 HD): never the whole of it. */
function plainKey(title: string) {
  let key = matchKey(title);

  for (let next = key.replace(edition, ''); next && next !== key; next = key.replace(edition, ''))
    key = next;

  return key;
}

/**
 * The one deck with a count that has the game's title, else its title without the edition. Two
 * that fit are no answer: the player picks one with Find details.
 */
export function lengthMatch(title: string, candidates: MetadataCandidate[]) {
  const counted = candidates.filter(({ characters }) => characters);

  for (const wanted of [matchKey(title), plainKey(title)]) {
    const found = counted.filter((candidate) =>
      [candidate.title, candidate.titleRomaji, candidate.titleEnglish].some(
        (name) => name && matchKey(name) === wanted
      )
    );

    if (wanted && found.length) return found.length === 1 ? found[0] : undefined;
  }

  return undefined;
}

/** Jiten's count for a game: of its Find details pick when it has one, else of its title's deck. */
export async function findVnLength(book: BooksDbBookData) {
  const picked = recordMetadata(vnInfo(book).metadata);
  const characters = picked && (await jitenCharacters(picked));

  if (characters) return { title: picked.title, characters };

  // Jiten finds titles holding the search: an edition's name (… COMPLETE) finds nothing.
  const words = book.title.trim().split(/\s+/);
  const plain = words.filter((word, index) => !index || plainKey(`a${word}`) !== 'a').join(' ');

  for (const query of new Set([book.title.trim(), plain])) {
    const found = lengthMatch(book.title, await searchMetadata('vn', query, 'jiten'));

    if (found?.characters) return { title: found.title, characters: found.characters };
  }

  return undefined;
}

/**
 * Saves a game's length on its record (a newer lastBookModified syncs it) and its bookmark's
 * percentage with it; the record as saved. `choice`: also where the length comes from, and the
 * characters read as that counts them.
 */
export async function saveVnLength(
  title: string,
  characters: number,
  choice?: { from?: LengthFrom; read: number }
) {
  const stored = await database.getDataByTitle(title);

  if (!stored) return undefined;

  const book = {
    ...stored,
    characters,
    ...(choice && {
      elementHtml: vnElementHtml({ ...vnInfo(stored), lengthFrom: choice.from })
    }),
    lastBookModified: Date.now()
  };

  await database.upsertData(book, ReplicationSaveBehavior.Overwrite, false, false);

  const bookmark = await database.getBookmark(stored.id);

  if (bookmark)
    await database.putBookmark(
      vnBookmark(stored.id, choice?.read ?? bookmark.exploredCharCount ?? 0, characters)
    );

  return book;
}
