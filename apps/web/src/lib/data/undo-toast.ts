/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

import { BehaviorSubject } from 'rxjs';

/** A reversible removal shown in the app's Undo toast (components/undo-toast.svelte). Not part of upstream. */
export interface UndoOffer {
  message: string;
  undo: () => void;
  /** Runs once the toast goes without Undo: closed, timed out or replaced by the next offer. */
  onexpire?: () => void;
}

export const undoToastMs = 10_000;

export const undoOffer$ = new BehaviorSubject<UndoOffer | undefined>(undefined);

let timer: ReturnType<typeof setTimeout> | undefined;

export function offerUndo(offer: UndoOffer) {
  closeUndo(false);
  undoOffer$.next(offer);
  timer = setTimeout(() => closeUndo(false), undoToastMs);
}

// A pending onexpire (cache cleanup) would be lost with the page; best effort, as it may be async.
if (typeof window !== 'undefined') addEventListener('pagehide', () => closeUndo(false));

/** Closes the toast, running the offer's undo or, without it, its onexpire. */
export function closeUndo(undo: boolean) {
  const offer = undoOffer$.getValue();

  clearTimeout(timer);
  if (!offer) return;
  undoOffer$.next(undefined);
  if (undo) offer.undo();
  else offer.onexpire?.();
}
