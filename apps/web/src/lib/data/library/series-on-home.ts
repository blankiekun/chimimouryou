/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import ConfirmDialog from '$lib/components/confirm-dialog.svelte';
import { dialogManager } from '$lib/data/dialog-manager';
import { addToHome, homeBookTitles$, removeFromHome } from '$lib/data/library/library-home';
import { tr } from '$lib/i18n';

/** A series' Home button: adds the books not on Home yet; with all there, removes them once confirmed. */
export async function toggleSeriesOnHome(series: string, books: BookCardProps[]) {
  const titles = books.map((book) => book.title);
  const home = new Set(homeBookTitles$.getValue());
  const missing = titles.filter((title) => !home.has(title));

  if (missing.length) {
    addToHome(missing);
    return;
  }

  const wasCanceled = await new Promise<boolean>((resolver) => {
    dialogManager.dialogs$.next([
      {
        component: ConfirmDialog,
        props: {
          dialogHeader: tr('home.removeSeries', { series }),
          dialogMessage: tr('home.removeSeriesText', { count: titles.length }),
          confirmLabel: tr('home.remove'),
          resolver
        }
      }
    ]);
  });

  if (!wasCanceled) removeFromHome(titles);
}
