/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import type { BookCardProps } from '$lib/components/book-card/book-card-props';
import { dialogManager } from '$lib/data/dialog-manager';
import { homeBookTitles$ } from './library-home';
import { toggleSeriesOnHome } from './series-on-home';

it('adds the missing books, then removes the series only once confirmed', async () => {
  const books = ['s1', 's2'].map((title) => ({ title }) as BookCardProps);
  let canceled = true;
  let asked = 0;

  dialogManager.dialogs$.subscribe(([dialog]) => {
    if (!dialog) return;
    asked += 1;
    (dialog.props as { resolver: (canceled: boolean) => void }).resolver(canceled);
  });
  homeBookTitles$.next(['other', 's1']);

  await toggleSeriesOnHome('s', books);
  expect(homeBookTitles$.getValue()).toEqual(['other', 's1', 's2']);
  expect(asked).toBe(0);

  await toggleSeriesOnHome('s', books);
  expect(homeBookTitles$.getValue()).toEqual(['other', 's1', 's2']);

  canceled = false;
  await toggleSeriesOnHome('s', books);
  expect(homeBookTitles$.getValue()).toEqual(['other']);
  expect(asked).toBe(2);
});
