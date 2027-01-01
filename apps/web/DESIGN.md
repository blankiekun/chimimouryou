---
name: chimimouryou
description: Study Book, the default look of a self-hosted Japanese reader, set like a 参考書 (study book)
colors:
  paper: '#ffffff'
  paper-2: '#f3f5f4'
  ink: '#1b1b1b'
  ink-2: '#5a5f5d'
  ink-subtle: '#6a6f6d'
  rule: '#d5d9d7'
  spot: '#0f7a5c'
  spot-hover: '#0b6249'
  on-spot: '#ffffff'
  danger: '#b42318'
  warning: '#8a5300'
  dark-paper: '#121413'
  dark-paper-2: '#1b1e1d'
  dark-ink: '#e9ebea'
  dark-ink-2: '#a3a9a6'
  dark-rule: '#2e3331'
  dark-spot: '#4fbf95'
  dark-spot-hover: '#6fd0ab'
  dark-on-spot: '#0b1a15'
  dark-danger: '#f28b82'
typography:
  display:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '2.5rem'
    fontWeight: 700
  figure:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '2.75rem'
    fontWeight: 700
    lineHeight: 1.1
    fontFeature: 'tnum'
  headline:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '1.75rem'
  title:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '1.25rem'
    fontWeight: 400
    lineHeight: 1.3
  number:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '1.375rem'
    fontFeature: 'tnum'
  body:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '0.9375rem'
    fontWeight: 400
  button:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 700
    lineHeight: 1.2
  small:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '0.8125rem'
  label:
    fontFamily: 'BIZ UDPGothic, Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif'
    fontSize: '0.75rem'
    fontWeight: 700
rounded:
  sm: '2px'
spacing:
  control: '40px'
  control-touch: '44px'
  track: '3px'
components:
  button-primary:
    backgroundColor: '{colors.spot}'
    textColor: '{colors.on-spot}'
    typography: '{typography.button}'
    rounded: '{rounded.sm}'
    padding: '0 16px'
    height: '{spacing.control}'
  button-primary-hover:
    backgroundColor: '{colors.spot-hover}'
  button-secondary:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink}'
    typography: '{typography.button}'
    rounded: '{rounded.sm}'
    padding: '0 16px'
    height: '{spacing.control}'
  button-quiet:
    textColor: '{colors.spot}'
    typography: '{typography.button}'
  button-danger:
    textColor: '{colors.danger}'
    typography: '{typography.button}'
    rounded: '{rounded.sm}'
    height: '{spacing.control}'
  input:
    backgroundColor: '{colors.paper}'
    textColor: '{colors.ink}'
    typography: '{typography.body}'
    rounded: '{rounded.sm}'
    padding: '6px 10px'
    height: '{spacing.control}'
  segment-selected:
    backgroundColor: '{colors.ink}'
    textColor: '{colors.paper}'
    typography: '{typography.button}'
  switch-on:
    backgroundColor: '{colors.spot}'
    rounded: '{rounded.sm}'
    width: '40px'
    height: '24px'
  section-tag:
    backgroundColor: '{colors.spot}'
    textColor: '{colors.on-spot}'
    typography: '{typography.label}'
    rounded: '{rounded.sm}'
    height: '24px'
  point-box-tag:
    backgroundColor: '{colors.spot}'
    textColor: '{colors.on-spot}'
    typography: '{typography.label}'
    rounded: '{rounded.sm}'
  progress-track:
    backgroundColor: '{colors.rule}'
    height: '{spacing.track}'
---

# Design System: chimimouryou

## Overview

**Creative North Star: "The Study Book (参考書)"**

The app's chrome is set like a Japanese study book: white paper, near-black ink and one green spot colour that carries all the structure. The green marks where you are and what matters (the active tab, numbered section tags, the POINT box frame, primary buttons, switches that are on, progress, selection). Everything else is ink on paper, divided by rules rather than boxes or shadows. Book text keeps the reader's own font and theme; Study Book dresses the library, settings, statistics, words pages and the reader's chrome around the book.

Study Book is the default, not a lock: it ships as the built-in themes Chimi Light and Chimi Dark (`chimi-light`/`chimi-dark`, `defaultLightThemeId`/`defaultDarkThemeId` in `src/lib/data/theme/themes.ts`). Washi, Sumi and the other built-ins are the same page on other paper and ink (`studyBook` in `themes.ts`: flat, 2px corners, one spot colour; `themes.test.ts` checks it), and custom themes can recolour every token. The interface is English ("chars", "Vol. 1"); book content stays Japanese.

**Key Characteristics:**

- One spot colour; all other colour is ink, paper and rule.
- Flat: no shadows, no gradients, no blur (`shadow`, `coverShadow` and `blur` are transparent/0 in every built-in theme). One exception: a spoiler-marked Community post is blurred until shown (`community-text.svelte`).
- Square corners (2px), 1px rules, 2px ink rules on top of tables.
- One chrome face, BIZ UDPGothic, on a fixed type scale with tabular digits for figures.
- Numbered section heads and one POINT box per screen instead of icons and cards.

## Colors

Paper, ink and one green; dark mode inverts paper and ink and lifts the green.

### Primary

- **Spot Green** (light `spot`, dark `dark-spot`): the only accent. Active tab underline, section tags, POINT box frame and tag, primary buttons, quiet buttons' text, switches on, progress fills, focus ring, success, selection (24% / 32% alpha in the reader), heatmap high. Hover darkens in light (`spot-hover`) and lightens in dark (`dark-spot-hover`).
- **On Spot** (`on-spot`, `dark-on-spot`): text and switch knobs on a green fill.

### Neutral

- **Paper** (`paper`, `dark-paper`): page, header, controls and the light reader panel.
- **Paper 2** (`paper-2`, `dark-paper-2`): the one tonal step: hover backgrounds, the dark reader panel, empty heatmap cells.
- **Ink** (`ink`, `dark-ink`): text, secondary button outlines, the selected segment's fill, the 2px top rule of tables.
- **Ink 2** (`ink-2`, `dark-ink-2`): muted text, counts, table headers, header icons, control borders, switches off.
- **Ink Subtle** (`ink-subtle`): placeholders and the faintest meta text.
- **Rule** (`rule`, `dark-rule`): 1px dividers, header border, progress tracks.

### Functional

- **Danger** (`danger`, `dark-danger`) and **Warning** (`warning`): destructive buttons, the settings danger zone and errors only. Missing keys and empty states are ink-2 text, not danger.

### Named Rules

**The One Spot Rule.** Green means structure or state. Never use it for decoration, and never introduce a second accent.

**The Token Rule.** Every colour goes through a theme variable listed in `src/lib/data/theme/theme-tokens.ts` (or the Tailwind colours mapped to them in `tailwind.config.cjs`: `text-fg`, `text-muted`, `border-line`, `bg-accent`, `text-danger`, `bg-overlay`…). A new role is a new token with a value in every built-in theme; `themes.test.ts` checks every built-in theme for WCAG AA.

## Typography

**Chrome Font:** BIZ UDPGothic (fallbacks Hiragino Kaku Gothic ProN, Yu Gothic, Meiryo, sans-serif), self-hosted in unicode-range woff2 chunks, `--app-font-ui`. A theme's `uiFont` may replace it.
**Book Font:** the reader's own choice (KZ UDMincho by default); never set by chrome styles.

**Character:** a universal-design gothic: plain, even, readable at small sizes, at home with both Latin and kana.

### Hierarchy

The scale lives in `src/app.scss` as `--type-*` and in Tailwind as `text-display`, `text-h1`… Nothing is set below 12px.

- **Display** (40px): rare page-level figures and titles.
- **Figure** (44px, bold, tabular): the POINT box's key number.
- **Headline / H1** (28px): page titles.
- **Title / H2** (20px, regular, 1.3): section head titles.
- **Number** (22px, tabular): figures in dashboards and tables.
- **Body** (15px): default text, inputs, settings labels.
- **Button** (14px, bold): buttons and segments.
- **Small** (13px): descriptions, counts, table headers.
- **Label** (12px, bold): section tags, POINT tags, footers.

### Named Rules

**The Tabular Figures Rule.** Counts, percentages, tables and tags use `font-variant-numeric: tabular-nums` so columns of figures line up.

## Layout

- **Shell:** every page and the reader use the shared `app-header` (`src/lib/components/app-header/`): a flat bar with the ち logo alone on the left, text tabs Home / Store / Words / Community / Settings (the active one gets a 3px spot underline; Community only with the Social plugin on), and Import and the avatar on the right. The avatar opens Profile (your statistics, plus the hub profile when signed in; it works with no account) and wears a 2px spot ring while there, also on Statistics, which Profile's Edit statistics opens. Below 640px the tabs move to a bottom tab bar with 13px labels so Community fits (body padding 3.5rem plus the safe area); the reader has no bottom bar.
- **Controls:** 40px tall, 44px on coarse pointers (`--app-control-height`).
- **Settings:** sidebar areas with collapsible section groups; each row is `SettingsItemGroup`: label left, control right (`wide` stacks them). On phones the sidebar becomes a list that drills into one area.
- **Shelves:** covers share one size and one baseline on every shelf and in the Store grid.
- **Reader:** a slim bar (back, title + chapter + %, Aa quick settings, More •••, panel toggle) and ONE side panel, 26.75rem wide from 768px up (`panelWidthRem` in `src/lib/data/reader/reader-panel.ts`); the book narrows beside it. Below that the panel is a bottom sheet with its tabs in a row.

## Where things go

Ask what the feature acts on, take the first row that fits, and put it in one place only. Anywhere else gets a link to it, not a second copy.

| It acts on…                                     | Place                                                                                               | File                                                                 |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| The passage, page or line being read            | Selection toolbar, or a tab of the reader panel (through a plugin when it is optional)              | `selection-toolbar.svelte`, `reader-panel.svelte`, `lib/plugins/`    |
| How the text looks, changed often while reading | Aa quick settings, and its full setting in Settings → Reader                                        | `book-reader-header.svelte`                                          |
| The open book, manga or game, once in a while   | More (•••)                                                                                          | `book-reader-header.svelte`, `moreList` in `routes/v` and `routes/m` |
| The running game, many times an hour            | A chip in the VN bar                                                                                | `chips` in `routes/v/+page.svelte`                                   |
| One title, not opened (facts, details, status)  | Its book page: a row in the facts list, or an action under the cover for the one or two main things | `library/book-details.svelte`                                        |
| Several titles at once                          | The Select bar                                                                                      | `library/library-select-bar.svelte`                                  |
| The whole library, once in a while              | Library tools (Store → Tools)                                                                       | `library/library-tools.svelte`                                       |
| Finding titles in the Store                     | A filter in the sidebar or a sort option                                                            | `library-filters.ts`, `library-sort-menu.svelte`                     |
| Getting something into the library              | The Import menu                                                                                     | `library/import-menu.svelte`                                         |
| What to read next                               | Home                                                                                                | `library/home-view.svelte`                                           |
| The reader's vocabulary                         | Words                                                                                               | `routes/words/`                                                      |
| The reader's past reading                       | Profile, or Statistics for the detail                                                               | `routes/profile/`, `routes/statistics/`                              |
| A choice made once and then left alone          | Settings, in the area named after what it changes                                                   | `settings-sections.ts`                                               |
| Every account on the server                     | Admin panel                                                                                         | `routes/admin/`                                                      |

### Named Rules

**The Once Rule.** A choice someone makes once is a setting; one they make per title lives with that title (its book page or More), never in Settings.

**The Earned Place Rule.** The header tabs, the reader bar and Home are full. A new feature starts one level down (More, a book page row, a Settings section) and moves up only when people use it in most sessions. A new header tab, settings area or panel tab is the owner's decision: ask first.

**The Same Place Rule.** Books, manga and visual novels share one library, so the same action has the same name and the same place in `/b`, `/m` and `/v`. When it can't work in one of them, leave it out there rather than showing it disabled.

**The Absent Feature Rule.** Hide what can't work here: server features in the standalone edition (`standalone`), desktop features outside the app (`desktopGames()`), a plugin's UI while it is off, actions the account has no permission for.

### Before building it

1. Name the row above that it fits, and the nearest thing already there. If that thing can grow to do the job, extend it.
2. Say what it shows with nothing to show, while loading, on failure and signed out.
3. Check it at phone width, where the panel and the menus are bottom sheets, and by touch: nothing may depend on hover.
4. Then follow CONTRIBUTING.md → Adding things for the code, and add its line to `docs/CODEMAP.md`.

**Example.** A status per title (On hold, Dropped, Finished) acts on one title that isn't open: a row in the book page's facts list. Finding titles by it is a filter in the sidebar's Status section, setting it for many is the Select bar. It gets no setting and no Home section; Home only leaves dropped titles out of Continue reading.

## Elevation & Depth

None. Surfaces are flat paper divided by 1px rules; the only tonal layer is Paper 2. Overlays dim with `overlay` (ink at 40%, black at 60% in dark). The built-in themes set `shadow`, `coverShadow` and `insetHighlight` to transparent and `blur` to 0, so inherited shadow rules render as nothing.

### Named Rules

**The Flat Paper Rule.** No shadows, no gradients, no glass. Separate with a rule or a Paper 2 field, never with depth.

## Shapes

Square corners: 2px on controls, tags, boxes and switch tracks (`--app-radius-scale` 0.3, so controls compute to about 2px). Lines are 1px rules; emphasis lines are 2px (POINT frame, table top rule, panel title rule) or 3px (active tab underline, progress track). No pills.

## Components

### Buttons

Plain and printed. All share 40px height, 0 16px padding, Button type, 2px corners (`.app-button` in `app.scss`, `buttonClasses` in `css-classes.ts`).

- **Secondary (default):** 1px ink outline, transparent fill; hover adds ink at 6%.
- **Primary:** spot fill, on-spot text; hover `spot-hover`.
- **Quiet:** spot text with no frame, like a link; hover underlines.
- **Danger:** 1px danger outline and text.
- **Disabled:** 50% opacity.

### Inputs / Fields

- **Style:** `.app-input`: 1px ink-2 border, paper fill, 2px corners, 40px, Body type.
- **Focus:** border and a 2px outline in the spot colour, offset 2px. No glow.

### Switch and Segmented Control

`ButtonToggleGroup` renders on/off groups as a switch and other groups as a segmented control, named by its settings row.

- **Switch** (`.app-switch`): square 40x24 track. Off: 1px ink-2 outline with an ink-2 knob. On: spot fill with an on-spot knob slid right.
- **Segmented** (`.app-segmented`): 1px ink-2 frame with 2px gaps; the selected segment is filled with ink and set bold in paper.

### Section Head (signature)

`section-head.svelte`: a spot tag with the two-digit number (01, 02…, Label bold, tabular), the title in H2 regular, an optional count in Small ink-2, and a 1px rule running to the right edge. It replaces icons before headings.

### POINT Box (signature)

`point-box.svelte`: the one key figure of a screen. 2px spot frame, a spot tag in the top-left corner holding just its label ("Today"), the figure in Figure type with an optional unit in Body ink-2; anything else goes below. Without a figure it frames guidance.

### Ruled Table

`.app-table`: 2px ink rule on top, a 1px rule under each row, Small ink-2 headers, left-aligned, tabular digits. Status tags (`.app-tag`) are square: Known in spot, Ignored muted.

### Cover Card

`library/cover-card.svelte`, used by every shelf and the Store: one fixed cover size, a 3px progress track under the cover (rule track, spot fill), then the title and one line of meta.

### Navigation (app-header)

Flat paper bar with a 1px rule under it; tabs are text in ink, the active one in ink with a 3px spot underline. The ち logo is a circle mark drawn in `currentColor`.

### Reader Panel

`book-reader/reader-panel.svelte`: index tabs standing vertically on the panel's edge (Contents, Search, Highlights | Community | Listen | Story with the AI plugin: Story so far, then Lore, in one scrolling view); the active tab joins the panel with a spot border. Each tab opens with its title over a 2px ink rule, and rows are divided by 1px rules. Ask AI opens inside the panel. On phones it is a bottom sheet with the tabs in a row.

## Do's and Don'ts

### Do:

- **Do** take every colour from a theme variable or its Tailwind mapping, and add a token to every built-in theme for a new role.
- **Do** open a section with `SectionHead` and give a screen at most one `PointBox`.
- **Do** use `.app-button`, `.app-input`, `.app-switch`, `.app-segmented` and `.app-table` rather than one-off control styles.
- **Do** keep controls at `--app-control-height` (40px, 44px on touch) and set text from the `--type-*` scale.
- **Do** label buttons with words ("Export", "Delete all", "Difficulty").
- **Do** write the interface in plain English sentence case ("chars", "Vol. 1").

### Don't:

- **Don't** use shadows, gradients, blur or pill shapes (the spoiler blur on Community posts is the one exception).
- **Don't** put icons before headings, or use unlabelled glyph buttons where a word fits.
- **Don't** use Tailwind palette classes (`bg-gray-700`, `text-red-500`) or fixed colours in components.
- **Don't** add a second accent colour or use green as decoration.
- **Don't** mark rows with a coloured left stripe; use a small square swatch.
- **Don't** set Japanese text in the interface (badges, labels); only book content is Japanese.
- **Don't** style book text from chrome; it belongs to the reader's settings and theme.
