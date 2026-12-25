/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

// /hook's sheets, for the E2Es that play a game: its threads, overlay and size are in Game, the
// script and length in Session, Clear lines in More.

/** Closes whichever sheet is open: it covers the bar. */
export async function closeSheet(page) {
  if (await page.locator('.sheet:visible').count()) await page.keyboard.press('Escape');
}

async function openSheet(page, title, button) {
  if (await page.getByRole('dialog', { name: title, exact: true }).isVisible()) return;
  await closeSheet(page);
  await page.locator(button).click();
}

export const openGame = (page) => openSheet(page, 'Game', '.hook-game');
export const openSession = (page) => openSheet(page, 'Session', '.hook-figures');

export async function startGame(page) {
  await closeSheet(page);
  await page.getByRole('button', { name: 'Start the game' }).click();
}

export async function clearLines(page) {
  await openSheet(page, 'More', '.hl-bar button:text-is("More")');
  await page.getByRole('button', { name: 'Clear lines' }).click();
}
