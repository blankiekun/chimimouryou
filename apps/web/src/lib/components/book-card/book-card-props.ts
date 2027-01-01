/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import type { TitleStatus } from '$lib/data/library/title-status';

export interface BookCardProps {
  id: number;
  imagePath: string | Blob;
  /** Its cover is explicit by VNDB's rating (blurred unless the setting is off) */
  explicitCover?: boolean;
  title: string;
  /** Shown instead of the title (the identity) when details from VNDB name it */
  displayTitle?: string;
  /** What the saved details also call it, and a game's developers: searched, not shown */
  names?: string[];
  /** A visual novel's VNDB page: cards with the same one are copies of one game */
  vndbUrl?: string;
  /** VNDB's release date (its series' reading order), and its sequels' and prequels' ids */
  released?: string;
  related?: string[];
  characters: number;
  lastBookModified: number;
  lastBookOpen: number;
  progress: number;
  /** Set by hand, over what the progress says (title-status.ts) */
  status?: TitleStatus;
  /** Desktop app: linked on this computer, but its folder is gone (native-games.ts) */
  folderMissing?: boolean;
  lastBookmarkModified: number;
  isPlaceholder: boolean;
  authors?: string;
  series?: string;
  seriesIndex?: number | null;
  seriesInferred?: boolean;
  tags?: string[];
  /** The reader's own shelves it is on (shelves.ts) */
  shelves?: string[];
  rating?: number | null;
  /** The estimate's 1-10 level (`levelOf` in difficulty-core.ts) */
  difficulty?: number;
  /** Cached share of the book's word occurrences that are known (`known-words.ts`), for sorting */
  coverage?: number;
  /** CBZ/ZIP read in the manga reader */
  manga?: boolean;
  /** ONScripter game played in the visual novel player */
  vn?: boolean;
  /** Calibre book id, for books from the Calibre source */
  calibreId?: number;
}
