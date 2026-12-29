/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * A visual novel's routes, a checklist the reader keeps on its book page. By title and merged per
 * title between devices, like its status (title-status.ts). Not part of upstream.
 */

import { writableObjectLocalStorageSubject } from '$lib/data/internal/writable-object-local-storage-subject';
import { isRecord, record } from '$lib/data/setting-parsers';

export interface VnRoute {
  name: string;
  done: boolean;
}

export const vnRoutes$ = writableObjectLocalStorageSubject<Record<string, VnRoute[]>>()(
  'vnRoutes',
  {},
  record
);

/** The title's well-formed routes: the synced document is writable by the reader's other apps. */
export function routesOf(title: string, all: Record<string, unknown>): VnRoute[] {
  const routes = Object.hasOwn(all, title) ? all[title] : undefined;

  return Array.isArray(routes)
    ? routes.flatMap((route) =>
        isRecord(route) && typeof route.name === 'string' && route.name
          ? { name: route.name, done: route.done === true }
          : []
      )
    : [];
}

export function setRoutes(title: string, routes: VnRoute[]) {
  const { [title]: _previous, ...others } = vnRoutes$.getValue();

  vnRoutes$.next(routes.length ? { ...others, [title]: routes } : others);
}

/** The routes with the names that aren't there yet at the end */
export function withRoutes(routes: VnRoute[], names: string[]) {
  const known = new Set(routes.map((route) => route.name));

  return [
    ...routes,
    ...[...new Set(names.map((name) => name.trim()))]
      .filter((name) => name && !known.has(name))
      .map((name) => ({ name, done: false }))
  ];
}
