/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * A visual novel's characters from VNDB, for its book page: asked only when the reader wants them,
 * kept for the session, never saved. Whoever is a spoiler in this game is left out, as are the
 * descriptions, which give plots away. Not part of upstream.
 */

import { postJson } from '$lib/data/library/book-metadata';
import type { MessageKey } from '$lib/i18n';

/** VNDB's roles, in the order shown */
export const characterRoles = {
  main: 'book.roleProtagonist',
  primary: 'book.roleMain',
  side: 'book.roleSide',
  appears: 'book.roleAppears'
} satisfies Record<string, MessageKey>;

export interface VndbCharacter {
  id: string;
  name: string;
  /** The name in latin letters, when `name` isn't */
  reading: string;
  role: keyof typeof characterRoles;
  image: string;
  /** VNDB's readers rate the portrait explicit, by the covers' line (book-metadata.ts) */
  explicit: boolean;
}

const roles = Object.keys(characterRoles) as VndbCharacter['role'][];
const cache = new Map<string, Promise<VndbCharacter[]>>();

/** The visual novel's id in a VNDB link; a release's (a box of several) has no characters here */
export const vndbVnId = (url?: string) => url?.match(/^https:\/\/vndb\.org\/(v\d+)$/)?.[1];

export function vndbCharacters(vn: string) {
  let characters = cache.get(vn);

  if (!characters) {
    characters = fetchCharacters(vn);
    cache.set(vn, characters);
    characters.catch(() => cache.delete(vn));
  }

  return characters;
}

async function fetchCharacters(vn: string): Promise<VndbCharacter[]> {
  const found: any[] = [];
  let more = true;

  // shortcut: the first 500, more than any game has today; raise it if one grows past that.
  for (let page = 1; more && page <= 5; page += 1) {
    const answer = await postJson('https://api.vndb.org/kana/character', {
      filters: ['vn', '=', ['id', '=', vn]],
      fields: 'name,original,image.url,image.sexual,vns.id,vns.role,vns.spoiler',
      results: 100,
      page
    });

    found.push(...(answer.results ?? []));
    more = !!answer.more;
  }

  return found
    .flatMap((entry) => {
      // One per release it differs in: a spoiler in any of them is one here.
      const here = (entry.vns ?? []).filter((other: any) => other.id === vn);
      const role = roles.find((name) => here.some((other: any) => other.role === name));

      if (!role || here.some((other: any) => other.spoiler)) return [];

      return {
        id: entry.id,
        name: entry.original || entry.name,
        reading: entry.original ? entry.name : '',
        role,
        image: entry.image?.url || '',
        explicit: entry.image?.sexual > 1.3
      };
    })
    .sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role));
}
