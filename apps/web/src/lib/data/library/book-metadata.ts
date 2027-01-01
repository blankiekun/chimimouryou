/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Book details fetched from AniList (books, manga), VNDB (visual novels) or
 * Jiten (all three, through nginx's or the VPS's /jiten/ proxy: its API only allows
 * jiten.moe) on a book's page, shared by everyone as the server's metadata rows (one per
 * book, /api/v1/metadata; `{}` is a removed entry) and keyed by title like the series. A saved
 * cover replaces the card's, a VNDB title the card's title. A Windows game (no Calibre id) keeps
 * its own: a `metadata` game doc when its record is on the server, and on its VN record
 * (`VnInfo.metadata`, synced with the record elsewhere; the local copy with a server).
 * Not part of upstream.
 */

import { matchKey } from '$lib/data/discord/discord-covers';
import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { loadCalibreCatalog } from '$lib/data/remote/calibre';
import { serverFetch, serverless } from '$lib/data/remote/server-connect';
import { apiVersion, putRow, syncMirror } from '$lib/data/remote/server-api';
import { ReplicationSaveBehavior } from '$lib/functions/replication/replication-options';

export type MetadataKind = 'book' | 'manga' | 'vn';

export type MetadataSource = 'anilist' | 'vndb' | 'jiten';

export interface BookMetadata {
  source: MetadataSource;
  /** The entry's page on the source */
  url: string;
  title: string;
  description: string;
  /** '' when the book keeps its own cover */
  cover: string;
  /** VNDB rates the cover sexually explicit; missing on details saved before it was asked for */
  explicit?: boolean;
  genres: string[];
  /** YYYY, YYYY-MM or YYYY-MM-DD */
  released: string;
  /** 0-100 */
  score: number | null;
  /** The source's romaji and English titles (Discord's {titleRomaji}, {titleEnglish}) */
  titleRomaji?: string;
  titleEnglish?: string;
  /** VNDB's; missing on details saved before they were asked for (game-match.ts adds them) */
  developers?: { name: string; original?: string }[];
  /** The VNDB ids of its official sequels and prequels (vndb-series.ts); missing like the above */
  related?: string[];
  modified: number;
}

export type MetadataCandidate = Omit<BookMetadata, 'modified'> & {
  /** Every title the source knows it by (search results only, never saved) */
  names?: string[];
  /** Jiten's character count (search results only, never saved) */
  characters?: number;
};

export type BookMetadataMap = Record<string, BookMetadata>;

const sources: MetadataSource[] = ['anilist', 'vndb', 'jiten'];
const pagePrefixes = ['https://anilist.co/', 'https://vndb.org/', 'https://jiten.moe/'];
const coverPrefixes = ['https://s4.anilist.co/', 'https://t.vndb.org/', 'https://cdn.jiten.moe/'];
const maxDescription = 5000;

let cache: Promise<BookMetadataMap> | undefined;
/** Counts saves, so other caches of the map (the Discord sender's) know to reload */
export let metadataSaves = 0;

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.slice(0, max) : '';

/** Keeps only well-formed entries with links to the two sources: the file is writable by readers. */
export function parseBookMetadata(data: unknown): BookMetadataMap {
  const result: BookMetadataMap = {};

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return result;
  }

  Object.entries(data).forEach(([title, entry]) => {
    if (
      !entry ||
      !sources.includes(entry.source) ||
      typeof entry.url !== 'string' ||
      !pagePrefixes.some((prefix) => entry.url.startsWith(prefix)) ||
      typeof entry.modified !== 'number'
    ) {
      return;
    }

    const cover = text(entry.cover, 500);

    result[title] = {
      source: entry.source,
      url: entry.url.slice(0, 500),
      title: text(entry.title, 300),
      description: text(entry.description, maxDescription),
      cover: coverPrefixes.some((prefix) => cover.startsWith(prefix)) ? cover : '',
      ...(typeof entry.explicit === 'boolean' && { explicit: entry.explicit }),
      genres: Array.isArray(entry.genres)
        ? entry.genres.filter((genre: unknown) => typeof genre === 'string').slice(0, 20)
        : [],
      released: text(entry.released, 10),
      score: typeof entry.score === 'number' ? entry.score : null,
      ...(text(entry.titleRomaji, 300) && { titleRomaji: text(entry.titleRomaji, 300) }),
      ...(text(entry.titleEnglish, 300) && { titleEnglish: text(entry.titleEnglish, 300) }),
      ...(Array.isArray(entry.developers) && {
        developers: entry.developers
          .slice(0, 10)
          .map((developer: any) => ({
            name: text(developer?.name, 200),
            original: text(developer?.original, 200)
          }))
          .filter(({ name }: { name: string }) => name)
      }),
      ...(Array.isArray(entry.related) && {
        related: entry.related.filter((id: unknown) => /^v\d{1,8}$/.test(`${id}`)).slice(0, 50)
      }),
      modified: entry.modified
    };
  });

  return result;
}

/** A Windows game's details on its VN record, checked like the server's (the record syncs). */
export const recordMetadata = (entry: unknown): BookMetadata | undefined =>
  parseBookMetadata({ entry }).entry;

/** A title's saved details as stored: an entry's fields and the tags; neither (`{}`): removed. */
export type DetailsRow = Record<string, unknown> & { modified: number };

/** Nothing saved yet, or only tags: details someone removed are a row too, and stay removed. */
export const hasNoDetails = (row?: Record<string, unknown>) =>
  !row || ('tags' in row && !('source' in row));

/** The tags a decision model gave (library-tools.ts), by title; [] when none fitted or cleared. */
export function parseBookTags(rows: Record<string, DetailsRow>) {
  return Object.fromEntries(
    Object.entries(rows).flatMap(([title, { tags }]) =>
      Array.isArray(tags)
        ? [[title, tags.filter((tag): tag is string => typeof tag === 'string').slice(0, 50)]]
        : []
    )
  ) as Record<string, string[]>;
}

export function applyTags(card: BookCardProps, tags: Record<string, string[]>) {
  return Object.hasOwn(tags, card.title) && tags[card.title].length
    ? { ...card, tags: [...new Set([...(card.tags ?? []), ...tags[card.title]])] }
    : card;
}

/** The mirror's metadata rows by title, as `{...data, modified}`. */
export async function sharedDetails(refresh = true): Promise<Record<string, DetailsRow>> {
  if (serverless) return {};

  await apiVersion();

  const [mirror, books] = await Promise.all([syncMirror(refresh), loadCalibreCatalog()]);
  const titles = new Map(books.map((book) => [book.bookId, book.title]));
  // A server game's record stays its reader's own (bookIdOf); the shared details below win over its.
  const catalogTitles = new Set(
    books.filter((book) => book.format !== 'GAME').map((book) => book.title)
  );
  const rows = [
    // Windows games' own (game docs); a catalog book of the same name keeps its row.
    ...mirror.gameDocs
      .filter((row) => !row.deleted && row.kind === 'metadata' && !catalogTitles.has(row.name!))
      .map((row) => [row.name, row] as const),
    ...mirror.metadata
      .filter((row) => titles.has(row.book))
      .map((row) => [titles.get(row.book), row] as const)
  ];

  return Object.fromEntries(
    rows.map(([title, row]) => [title, { ...row.data, modified: row.modified }])
  );
}

const fetchBookMetadata = async () => parseBookMetadata(await sharedDetails());

export const loadBookTags = async () => parseBookTags(await sharedDetails(false));

/** Sets a catalog book's tags for everyone, its details kept. */
export async function saveBookTags(title: string, tags: string[]) {
  const id = (await loadCalibreCatalog()).find((book) => book.title === title)?.bookId;

  if (id === undefined) return;

  const row = (await syncMirror(false)).metadata.find((found) => found.book === id);

  await putRow(`metadata/${id}`, { modified: Date.now(), data: { ...row?.data, tags } });
  await syncMirror(true);
}

/** What is kept of a picked search result. */
export function savedFields(entry: MetadataCandidate) {
  const { names: _names, characters: _characters, ...saved } = entry;

  return saved;
}

/** Fetched once per session; `refresh` refetches. Failures are not cached. */
export function loadBookMetadata(refresh = false) {
  if (refresh) {
    cache = undefined;
  }

  cache ??= fetchBookMetadata().catch((error) => {
    cache = undefined;
    throw error;
  });

  return cache;
}

/**
 * Saves (or with `undefined` removes) a title's details on top of the latest server copy: a
 * catalog book's metadata row, a server Windows game's game doc. A Windows game in this browser
 * also keeps them on its record, synced with it (a newer lastBookModified) when not on the server.
 * `games: false` (Discord's automatic matches) leaves a Windows game's own as they are.
 */
export async function saveBookMetadata(
  title: string,
  entry: MetadataCandidate | undefined,
  games = true
) {
  const id = (await loadCalibreCatalog()).find((book) => book.title === title)?.bookId;
  const modified = Date.now();
  const data = entry ? savedFields(entry) : {};

  const failed = (error: { status?: number }) => {
    throw new Error(`Saving the details failed (HTTP ${error.status})`);
  };
  let local: BookMetadata | undefined;

  if (id !== undefined) {
    const tags = (await syncMirror(false)).metadata.find((row) => row.book === id)?.data?.tags;

    // 409: a newer save of this book elsewhere wins and is kept.
    await putRow(`metadata/${id}`, { modified, data: { ...data, ...(tags && { tags }) } }).catch(
      failed
    );
  } else if (games) {
    // Imported here: the store and vn.ts open IndexedDB, which this module's other users never need.
    const [{ database }, { isVn, vnElementHtml, vnInfo }] = await Promise.all([
      import('$lib/data/store'),
      import('$lib/data/vn/vn')
    ]);
    const game = await database.getDataByTitle(title);
    // Signed out or unreachable: a game in this browser still keeps them on its record.
    const mirror = serverless ? undefined : await syncMirror(false).catch(() => undefined);
    const onServer = !!mirror?.games.some((row) => !row.deleted && row.name === title);

    if (onServer) {
      await putRow(`games/${encodeURIComponent(title)}/docs/metadata`, { modified, data }).catch(
        failed
      );
    }
    if (game && isVn(game) && vnInfo(game).engine === 'vnbox') {
      local = recordMetadata(entry && { ...data, modified });
      await database.upsertData(
        {
          ...game,
          elementHtml: vnElementHtml({ ...vnInfo(game), metadata: local }),
          ...(!onServer && { lastBookModified: modified })
        },
        ReplicationSaveBehavior.Overwrite,
        false,
        false
      );
    }
  }

  const remote = await fetchBookMetadata().catch((error) => {
    if (id !== undefined) throw error;
    return {};
  });
  const map = { ...(local && { [title]: local }), ...remote };

  cache = Promise.resolve(map);
  metadataSaves += 1;

  return map;
}

export function applyMetadata(card: BookCardProps, map: BookMetadataMap) {
  const entry = map[card.title];

  if (!entry) {
    return card;
  }

  // Only VNDB's: AniList and Jiten name a whole series, not this volume.
  const displayTitle = entry.source === 'vndb' ? entry.title : '';
  const developers = entry.developers ?? [];
  const names = [
    entry.title,
    entry.titleRomaji,
    entry.titleEnglish,
    ...developers.flatMap(({ name, original }) => [name, original])
  ].filter((name): name is string => !!name);

  return {
    ...card,
    names,
    ...(!card.authors && developers.length
      ? { authors: developers.map(({ name }) => name).join(', ') }
      : {}),
    ...(entry.cover ? { imagePath: entry.cover, explicitCover: entry.explicit } : {}),
    ...(displayTitle ? { displayTitle } : {}),
    ...(card.vn && entry.source === 'vndb'
      ? { vndbUrl: entry.url, released: entry.released, related: entry.related }
      : {})
  };
}

/** Plain text of AniList's HTML/markdown or VNDB's BBCode, spoilers removed. */
export function cleanDescription(value: string) {
  const withoutMarkup = value
    .replace(/~!.*?!~/gs, '')
    .replace(/\[spoiler\].*?\[\/spoiler\]/gis, '')
    .replace(/\[url=[^\]]*\](.*?)\[\/url\]/gis, '$1')
    .replace(/\[\/?[a-z]+\]/gi, '')
    .replace(/<br\s*\/?>/gi, '\n');
  // Inert document: nothing in it runs or loads.
  const body = new DOMParser().parseFromString(withoutMarkup, 'text/html').body;

  return (body.textContent || '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxDescription);
}

export async function postJson(url: string, body: object) {
  const response = await serverFetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw new Error(`Search failed (HTTP ${response.status})`);
  }

  return response.json();
}

const aniListQuery = `query ($search: String, $formats: [MediaFormat]) {
  Page(perPage: 8) {
    media(search: $search, type: MANGA, format_in: $formats) {
      siteUrl
      title { native romaji english }
      synonyms
      description(asHtml: false)
      coverImage { extraLarge }
      genres
      averageScore
      startDate { year month day }
    }
  }
}`;

async function searchAniList(query: string, kind: 'book' | 'manga'): Promise<MetadataCandidate[]> {
  const { data } = await postJson('https://graphql.anilist.co', {
    query: aniListQuery,
    variables: { search: query, formats: kind === 'book' ? ['NOVEL'] : ['MANGA', 'ONE_SHOT'] }
  });

  return (data?.Page?.media ?? []).map((media: any) => ({
    source: 'anilist',
    url: media.siteUrl,
    title: media.title?.native || media.title?.romaji || '',
    titleRomaji: media.title?.romaji || '',
    titleEnglish: media.title?.english || '',
    names: [
      media.title?.native,
      media.title?.romaji,
      media.title?.english,
      ...(media.synonyms ?? [])
    ].filter(Boolean),
    description: cleanDescription(media.description || ''),
    cover: media.coverImage?.extraLarge || '',
    genres: media.genres ?? [],
    released: [media.startDate?.year, media.startDate?.month, media.startDate?.day]
      .filter(Boolean)
      .map((part: number) => String(part).padStart(2, '0'))
      .join('-'),
    score: media.averageScore ?? null
  }));
}

/** A VNDB entry's romaji title (its main title's latin) and English title (official first) */
export function vndbAltTitles(vn: any) {
  const titles: any[] = vn.titles ?? [];
  const english =
    titles.find((entry) => entry.lang === 'en' && entry.official) ??
    titles.find((entry) => entry.lang === 'en');

  return {
    titleRomaji: (vn.alttitle ? vn.title : titles.find((entry) => entry.main)?.latin) || '',
    titleEnglish: english?.title || ''
  };
}

const searchVndb = (query: string) => vndbVns(['search', '=', query], 'searchrank');

/** A VNDB visual novel by its id ("v44199") or a release's of it alone ("r3950"), if there is one */
export async function vndbEntry(id: string): Promise<MetadataCandidate | undefined> {
  const found = await vndbVns(id[0] === 'r' ? ['release', '=', ['id', '=', id]] : ['id', '=', id]);

  return found.length === 1 ? found[0] : undefined;
}

/**
 * A VNDB release of that very name, for what is no visual novel of its own there: its game, or for a
 * box of several the release itself with the first one's cover and description.
 */
export async function vndbRelease(query: string): Promise<MetadataCandidate | undefined> {
  const { results } = await postJson('https://api.vndb.org/kana/release', {
    filters: ['search', '=', query],
    fields: 'title,alttitle,released,vns.id',
    results: 10
  });
  const key = matchKey(query);
  const release = (results ?? []).find((entry: any) =>
    [entry.title, entry.alttitle].some((name) => name && matchKey(name) === key)
  );
  const ids: string[] = (release?.vns ?? []).map((vn: any) => vn.id);

  if (!ids.length) return undefined;

  const [first] = await vndbVns(['or', ...ids.map((id) => ['id', '=', id])], 'released');

  if (!first || ids.length === 1) return first;

  return {
    ...first,
    url: `https://vndb.org/${release.id}`,
    title: release.alttitle || release.title,
    titleRomaji: release.alttitle ? release.title : '',
    titleEnglish: '',
    names: [release.title, release.alttitle].filter(Boolean),
    released: /^\d/.test(release.released ?? '') ? release.released : first.released
  };
}

async function vndbVns(filters: unknown[], sort = 'id'): Promise<MetadataCandidate[]> {
  const { results } = await postJson('https://api.vndb.org/kana/vn', {
    filters,
    fields:
      'title,alttitle,titles.title,titles.lang,titles.latin,titles.official,titles.main,aliases,description,image.url,image.sexual,released,rating,developers.name,developers.original,tags.name,tags.rating,tags.spoiler,tags.lie,relations.id,relations.relation,relations.relation_official',
    sort,
    results: 8
  });

  return (results ?? []).map((vn: any) => ({
    source: 'vndb',
    url: `https://vndb.org/${vn.id}`,
    title: vn.alttitle || vn.title || '',
    ...vndbAltTitles(vn),
    names: [
      vn.title,
      vn.alttitle,
      ...(vn.titles ?? []).map((entry: any) => entry.title),
      ...(vn.aliases ?? [])
    ].filter(Boolean),
    description: cleanDescription(vn.description || ''),
    cover: vn.image?.url || '',
    // Its site's line for "explicit": the readers' votes, 0 (safe) to 2, average
    explicit: vn.image?.sexual > 1.3,
    genres: (vn.tags ?? [])
      .filter((tag: any) => tag.spoiler === 0 && !tag.lie && tag.rating >= 2)
      .sort((a: any, b: any) => b.rating - a.rating)
      .slice(0, 8)
      .map((tag: any) => tag.name),
    released: vn.released && vn.released !== 'TBA' ? vn.released : '',
    score: vn.rating === null || vn.rating === undefined ? null : Math.round(vn.rating),
    developers: (vn.developers ?? []).map(({ name, original }: any) => ({
      name,
      ...(original && { original })
    })),
    related: (vn.relations ?? [])
      .filter((other: any) => other.relation_official && /^(seq|preq)$/.test(other.relation))
      .map((other: any) => other.id)
  }));
}

// Jiten's MediaType and Genre enums (api.jiten.moe/swagger).
const jitenTypes: Record<MetadataKind, number[]> = { book: [4, 5, 8], manga: [9], vn: [7] };
const jitenGenres = [
  '',
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Horror',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
  'Adult'
];

export function parseJitenDecks(data: any, kind: MetadataKind): MetadataCandidate[] {
  return (data?.data ?? [])
    .filter((deck: any) => jitenTypes[kind].includes(deck.mediaType) && !deck.parentDeckId)
    .slice(0, 8)
    .map((deck: any) => ({
      source: 'jiten',
      url: `https://jiten.moe/decks/media/${deck.deckId}/detail`,
      title: deck.originalTitle || deck.romajiTitle || deck.englishTitle || '',
      titleRomaji: deck.romajiTitle || '',
      titleEnglish: deck.englishTitle || '',
      description: cleanDescription(deck.description || ''),
      cover: deck.coverName || '',
      genres: [
        ...(deck.genres ?? []).map((genre: number) => jitenGenres[genre]).filter(Boolean),
        ...(deck.tags ?? [])
          .filter((tag: any) => tag.percentage >= 60)
          .slice(0, 5)
          .map((tag: any) => tag.name)
      ],
      released: (deck.releaseDate || '').slice(0, 10),
      score: typeof deck.externalRating === 'number' ? deck.externalRating : null,
      ...(deck.characterCount > 0 && { characters: deck.characterCount })
    }));
}

/** A deck's details (`/api/media-deck/<id>/detail`): its count if it is a whole VN deck linked to `vndbUrl`. */
export function jitenVnCharacters(detail: any, vndbUrl: string): number | undefined {
  const deck = detail?.data?.mainDeck;
  const linked = (deck?.links ?? []).some((link: any) => link.url === vndbUrl);

  return linked && deck.mediaType === 7 && !deck.parentDeckId && deck.characterCount > 0
    ? deck.characterCount
    : undefined;
}

async function jitenGet(path: string) {
  const response = await fetch(`/jiten/${path}`);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}

/**
 * A picked entry's length from Jiten: a Jiten deck's own count, or for a VNDB entry the Jiten
 * deck linked to that VNDB id (looked up only on the player's pick: Jiten's API is small scale).
 */
export async function jitenCharacters(candidate: MetadataCandidate): Promise<number | undefined> {
  if (candidate.source === 'jiten') {
    const deckId = candidate.url.match(/^https:\/\/jiten\.moe\/decks\/media\/(\d+)\/detail$/)?.[1];

    // A saved pick has no count: its deck is asked again.
    if (candidate.characters || !deckId) return candidate.characters;

    const detail = await jitenGet(`api/media-deck/${deckId}/detail?pageSize=1`);

    return detail?.data?.mainDeck?.characterCount || undefined;
  }

  const vndbId =
    candidate.source === 'vndb' && candidate.url.match(/^https:\/\/vndb\.org\/(v\d+)$/)?.[1];

  if (!vndbId) return undefined;

  // shortcut: only the first linked deck is checked; loop over the ids if Jiten starts linking several.
  const [deckId] = await jitenGet(`api/media-deck/by-link-id/2/${vndbId}`);

  if (typeof deckId !== 'number') return undefined;

  return jitenVnCharacters(
    await jitenGet(`api/media-deck/${deckId}/detail?pageSize=1`),
    candidate.url
  );
}

async function searchJiten(query: string, kind: MetadataKind) {
  return parseJitenDecks(await jitenGet(`search?titleFilter=${encodeURIComponent(query)}`), kind);
}

export const sourceNames: Record<MetadataSource, string> = {
  anilist: 'AniList',
  vndb: 'VNDB',
  jiten: 'Jiten'
};

export function defaultSource(kind: MetadataKind): MetadataSource {
  return kind === 'vn' ? 'vndb' : 'anilist';
}

export function searchMetadata(kind: MetadataKind, query: string, source = defaultSource(kind)) {
  if (source === 'jiten') {
    return searchJiten(query, kind);
  }

  return kind === 'vn' ? searchVndb(query) : searchAniList(query, kind);
}
