# Changelog

chimimouryou is a fork of [ッツ Ebook Reader](https://github.com/ttu-ttu/ebook-reader);
upstream's own changes are not listed here. Each version's section is written when it is released,
from the pull requests merged since the previous tag (pull requests don't edit this file).

## v3.33.0 (2027-01-01)

### Added

- Shelves: put titles on shelves of your own with Select, from a series' page or from a title's page. They
  are in the library's sidebar, can be renamed and deleted (with Undo), and follow your account. A series
  goes on with the volumes it has at that moment.
- Library tools (Library or Store → Tools), for all titles or one shelf: for admins on a server, for everyone
  in a library in the browser, a folder or Google Drive.
  - Difficulty estimates every book.
  - Duplicates lists the same book or volume under differently written titles, to compare and delete yourself.
  - Details fills in descriptions and genres from AniList and VNDB where the name matches exactly.
  - Tags lets an AI model read each book, and each manga volume with mokuro text, and pick from a list of 50
    tags you can edit. The whole text is sent to the AI connection you choose, which charges by length. Its
    model is under Settings → AI → Features → Library tags. Library search finds the tags.
- Titles in a library in the browser, a folder or Google Drive can have details from AniList or Jiten too.

### Changed

- All built-in themes have the flat look of Chimi Light and Dark and differ in their colours only. Your own
  themes based on a built-in one become flat too, unless they set their roundness and blur.
- The one-tap JMdict is the 2026-12-31 release.

### Fixed

- AI: a text that is too long for a model says so, instead of "Model no longer offered".

## v3.32.1 (2026-12-29)

### Changed

- The web app's only address is https://chimireader.blankie.moe. https://chimireader.github.io now just
  points there, and the Discord add-on no longer accepts it.

### Fixed

- Desktop: Settings → Analysis tools downloads the difficulty and furigana tools again, instead of failing
  with "The analysis tools aren't on this site".

## v3.32.0 (2026-12-29)

### Added

- A title can be set to Finished, On hold or Dropped on its page, or several at once with Select. It leaves
  Continue reading and keeps its place and statistics; the library filters by On hold and Dropped. The
  KOReader plugin follows it.
- Visual novels that VNDB lists as sequels or prequels of each other are a series, in release order. Series
  you made stay as they are, and a game can be taken out.
- A visual novel's page has its characters from VNDB (Show characters), without the ones that are spoilers,
  and a checklist for its routes.
- Desktop: Import → Installed game → "Scan a folder of games" adds many games at once and finds games whose
  folder was moved. Covers say when a game's folder is missing, and a game's own settings program can be
  opened.

### Changed

- Covers that VNDB rates sexually explicit are blurred. A title's page can show its cover, and Settings →
  General → Themes turns the blur off for that device.
- Several folders of the same game on the server show as one card, with the copies on its page.
- Library search also finds a title by its original, romaji and English names and a game's developer, and
  ignores width, accents and punctuation.
- More server game folders find their VNDB details by name.
- Server operators: games already matched to VNDB are asked for once more, in the background, for their
  developers, sequels and cover rating.
- The one-tap JMdict is the 2026-12-28 release.

### Fixed

- Reading statistics: a visual novel left open no longer overwrites reading from another device or a
  correction, hidden time and skipped or reread lines add nothing, and long lookups and the last line count.
- `/hook` counts lines that arrive while another page of the app is open, and only once across tabs.
- Manga: looking ahead no longer loses the pages between.
- A card made while its line is still being spoken gets the whole voice.
- Desktop: adding an installed game with the same title as a book no longer replaces the book.
- The arrow of dropdowns no longer covers their text.

## v3.31.0 (2026-12-26)

### Added

- Visual novels on the server: games in the `VN_PATH` folder (installers, disc images or installed folders)
  are in the library with their cover and details from VNDB, and every signed-in device can install them in
  the browser or download them. Disc swaps and a game's own updater work, and a game installed in another
  folder is found and moved.
- Desktop: "Download and install…" on such a game downloads it, opens its installer and then finds the
  installed game.
- Importing a game can keep its files on the server (needs the `import` profile and a writable `VN_PATH`).
- Words looked up in the dictionary popup open their own popup, stacked on top.

### Changed

- `/hook` is one slim bar over the lines, which fill the screen; the session, length, pomodoro, notes and
  settings open from it.
- Server operators: the names of the folders in `VN_PATH` are sent to VNDB to find the games' details, and
  everyone who is signed in can download the games.
- The one-tap JMdict is the 2026-12-26 release.

### Fixed

- A visual novel's folder or ISO dropped on the library opens the game dialog instead of an error.
- Dictionaries with SVG images import, and a bad image or entry is left out and reported instead of
  stopping the whole import.
- `/hook` keeps its session and pomodoro when another page is opened, and Undo brings back cleared lines.
- Desktop: games run through Wine no longer add menu entries or file types to the desktop.

## v3.30.0 (2026-12-24)

### Added

- `/hook` has a pomodoro timer under the session: a break pauses the session's count and the next focus
  resumes it, with a notification and a sound (which can be turned off). The lengths can be set.
- `/hook`: auto-pause (Settings → Time). Time stops when a line has been on for 60 seconds and goes on with
  the next line. The seconds can be set, or it can be turned off; it replaces the reader's idle time there.
- Desktop: for a game whose script was read, `/hook` lets you choose what its length and progress count:
  the script, Jiten's character count, or a part of the script between a start and an end you set.

### Changed

- `/hook` shows the reading speed from the second line instead of after a minute, and leaves out the line
  you are still on.
- Desktop: "Find my place…" in `/hook` only shows while your place in the script isn't known, and "I've
  read this part up to here" is gone.
- The one-tap JMdict is the 2026-12-24 release.

### Fixed

- Desktop: a game's length from its script no longer comes out far too low (a few hundred characters) when
  only some of its lines had been matched. A wrong length corrects itself the next time the game is
  played. It stays an estimate, and can be somewhat too high.

## v3.29.0 (2026-12-24)

### Added

- Desktop: `/hook` reads a Windows game's own script from its files to give its length and how much of
  it you have read, without Jiten. It remembers what was read, so a line that comes up twice counts in
  the right place, and lines that fly past in skip mode count as read but not towards today. Nothing
  that could spoil the story is shown, and the script stays on the computer.
- Desktop: for games that pack or encrypt their script, `/hook` offers "Read it at the next start": the
  game stands still for up to a minute while its script is read, once, then goes on. Only when you ask.
  Tried on Linux only so far; it doesn't work with every game, and antivirus may object to it on
  Windows.
- Visual novels: "Find length" in `/hook` gets a Windows game's length from Jiten, only when clicked.
  Without a length no percentage is shown, instead of a lasting 0 %.

### Fixed

- Desktop (Windows): "Restart to update" no longer freezes the app while Defender scans the installer
  (from the update after this one). A window that crashed or hangs is loaded again instead of staying
  white.
- Desktop (Windows): the overlay popup's buttons take mouse clicks again, clicks are no longer lost on
  returning to a scaled game, and a second pointer no longer shows over the scaled view.
- Desktop: moving over the overlay's popup keeps its entry; text inside the popup needs the scan key.
- Desktop (Windows): `inject32.exe`, which Defender had flagged and removed, now loads only the app's own
  files and says what it is.
- Visual novels: hooked lines sent in pieces, or redrawn with other spacing, count once.

## v3.28.0 (2026-12-20)

### Added

- Visual novels: a game's text cleanup and picked hook now sync to your other devices (a small
  `vnhook.json` per game); the newest change wins. Needs the updated server when you sync through
  it. A game started without the built-in hook now keeps its own cleanup too, instead of sharing
  one for every game.

### Changed

- Desktop (Linux): Automatic runs games with GE-Proton when it is installed, so VN movies play;
  Valve's Proton can't play most of them in a non-Steam game. Install GE-Proton with ProtonUp-Qt
  or ProtonPlus (see the Steam Deck guide). A build picked by hand is kept.
- Desktop (Linux): on a Wayland session, including Steam Deck Game Mode, the app always runs on
  XWayland, so Game size and the text overlay are there from the start. Start it with
  `--ozone-platform=wayland` to stay on Wayland.

### Fixed

- Desktop (Windows): clicks on a scaled game land where you click on displays scaled above 100 %.
- Desktop: no crackle in the sound of Anki clips.

## v3.27.1 (2026-12-19)

### Fixed

- Desktop: clicks on a scaled game reach games that read the mouse buttons through
  GetKeyboardState, such as Xuse's (最果てのイマ).
- Desktop: no second, big cursor flickering in a scaled game's picture when the pointer is over
  the text overlay, or when a key brings new text under it.

## v3.27.0 (2026-12-19)

### Added

- Desktop: Picture beside Game size: Sharp (the default) draws a scaled game from its own pixels,
  as whole pixels at 200 % and with a sharp filter between, so small text stays crisp; Smooth is
  the earlier, softer look.

### Changed

- Desktop: Anki mining (Settings → Anki) is on by default in the desktop app; without Anki
  running it stays quiet. Browsers keep it off by default.
- Windows games in the browser (VNBox v0.2.17): faster: the JIT compiles hot code off the page
  thread, jumps between compiled blocks are cheaper, and the C library's memory and string
  functions built into a game run as native code.

### Fixed

- Desktop: clicks on a scaled game reach games that read the mouse through DirectInput.
- Desktop (Linux): hovering the text overlay over a scaled game looks words up again; the scaled
  copy covered the overlay.

## v3.26.3 (2026-12-18)

### Fixed

- Desktop: clicks on a game shown at another Game size reach games that read the mouse
  themselves instead of waiting for click messages (under Wine and on Windows), and the copy
  shows one pointer, not the game's big one beside the desktop's.

## v3.26.2 (2026-12-18)

### Added

- Desktop: Game size on the texthooker page shows a small game at 125–200 %, or full screen,
  saved for each game. It is a live copy of the game's window: the game stays a normal window
  behind it, and clicks and the wheel on the copy reach the game. The overlay, Band or Invisible,
  goes on the copy. Games that read the cursor position themselves may not follow clicks on it.

### Changed

- Windows games in the browser (VNBox v0.2.16, from v0.2.13): hooked lines arrive 400 ms after
  they appear instead of after the game stops redrawing them; a due timer or input no longer
  waits for the next frame; cached reads of the game's files are quicker.

### Fixed

- Windows games in the browser: a fitted game window as tall as the screen keeps its full height;
  dialogs give focus back to their window and popup menus stay open; more display modes
  (640x480, 800x600, 1024x768); fixes to the JIT (loops after a rotate, 16-bit pointer
  arithmetic, faults inside compiled code), CPU exceptions, OpenGL and many smaller fixes.

## v3.26.1 (2026-12-18)

### Changed

- Desktop: Electron 45.8.2.
- The one-tap JMdict is the 2026-12-18 release.

### Fixed

- Desktop (Windows): the overlay over a game lines up with its text. On a display scaled over 100%
  it was too small and up and to the left, and Invisible in a window was off by the title bar.
- Desktop (Windows): screenshots for Anki cards no longer include the game's title bar and borders.
- Visual novels: virtual mice that show up as a gamepad (such as Apollo's) no longer pull the
  game's pointer to the top left corner.

## v3.26.0 (2026-12-13)

### Added

- Home: My books is a searchable grid with Books / Series and type toggles, and lists every book
  added to Home, including those being read.
- Home: Select offers Remove from Home for the whole selection, and a series' Home button removes
  the whole series (after a confirmation) once all its books are on Home. Progress, statistics and
  highlights stay.
- Undo toast after deleting a highlight, Remove from Home and unmarking a word.
- /about: a page on what the reader does, linking the app, install guide, desktop app and source.
  The standalone build writes robots.txt and a sitemap.

### Changed

- Import menu: Books & manga, A folder, games, From the web and Restore backup, each with a hint.
  A mixed pick or drop imports what it can and names the files it skipped and why.
- Library Delete always asks first; on Calibre, readers who aren't admins get Remove download.
  Statistics' Delete All sits in its own row and always asks.
- Visual novels: the menu names the actions that stop the game or delete an install; Tuning's Reset
  and Discard install ask for a second click. A game over 10 MB starts at once without waiting for
  the keep-files question, and Not now is remembered per game.
- Lookup popup: one plus Anki button (a check once the word is in Anki); format names show only when
  there are several. The Reading card format is no longer a default.
- Desktop: the File/Edit menu bar is hidden until Alt is pressed. Electron 45.7.0.

### Fixed

- Dialogs behave as modal dialogs: focus moves in and back, Escape closes them, and tall ones
  scroll.
- Imported text titles lose .TXT whatever its case.

## v3.25.0 (2026-12-03)

### Added

- AI: NanoGPT as a provider (Settings → AI), with the thinking levels each model takes. Ask AI
  defaults to Gemini 4 Neon, Story so far and Lorebook to DeepSeek V4.1 Flash Uncensored; both are
  charged per use.
- AI: a thinking level for custom endpoints, and the levels Minimal, Very high and Max where a model
  lists them.

### Changed

- AI: temperature, top P, penalties, answer length and thinking are left to the model unless you set
  them, for every provider. Settings you changed stay. Models that think by default now do, which can
  be slower and cost more; choose Off where the model allows it.
- Desktop: Electron 45.6.0.

### Fixed

- Desktop overlay (Invisible) and Windows visual novels in the browser: the text sits on the game's
  own much more exactly. Touching characters no longer split に or 飲, short lines like うん。 are
  placed right, and lines no longer shift after 。」 or って.
- Desktop overlay: vertical text is read and placed better.
- Desktop overlay on Linux: holding Shift over the text (Yomitan's scan key) no longer reaches the
  game.

## v3.24.0 (2026-12-01)

### Changed

- Styling moved to Tailwind CSS 4 (the UI looks the same). The web app now needs Chrome 111+,
  Safari 16.4+ or Firefox 128+; older browsers and WebViews lose most styling.
- Docker images and CI build on Node 26 and pnpm 12.
- SvelteKit 3.4.1, Svelte 5.59.2, zip.js 2.25, Capacitor 8.6.3, ESLint 10, jsdom 31 and other
  dependency updates; security fixes for SvelteKit, adapter-static, fast-xml-parser, minimatch,
  glob, cross-spawn and ws.
- Reader: page swipes use svelte-gestures' new `useSwipe` (same behaviour).

## v3.23.0 (2026-12-01)

### Added

- KOReader: reading statistics on the device (today, 7 days, streak, total, speed, and a book's
  time, place and time left), from the menu, a gesture or by holding a library row.
- KOReader: the library starts with Continue reading, Home and On this device, rows show your place
  and level, and Tools → Continue opens the last book offline.
- KOReader: a Reading folder that follows the web's Home (books downloaded and removed with it), and
  manga page sync.
- Catalog API: books carry their length (`characters`, and `pages` for manga); `GET /api/v1/books`
  takes `ids=` and `titles=`.
- Discord status: the progress ring and kind icons are served by the social hub, so nothing has to
  be uploaded to the Discord app.

### Changed

- Desktop: Electron 45.5.0. JMdict 2026-11-30.
- Desktop: saves found after a game's first run are offered one folder at a time.
- Difficulty: a book whose file changes in Calibre (same date added, new size) is estimated again.

### Fixed

- Docker: the web container starts when PGID is an existing group (e.g. 100), and Jiten and an
  Audiobookshelf hostname resolve with host networking.
- Catalog: an unreadable game folder no longer stops every catalog build.
- Manga text: Stop on a queued volume no longer stops another volume's OCR or clears the queue;
  Upload and Remove wait until the volume is done.
- Visual novels no longer store their game files twice in the browser.
- Words met and the words-known history are no longer wiped when the server can't be reached.
- Settings sync: a setting the server holds in a newer format, or changed on a device with a slow
  clock, syncs again.
- Highlights: the page and export list books whose highlights were held for your account.
- EPUB: images are kept when the package file is two folders deep or image names overlap, and rare
  kanji written as entities survive the Extended import fix.
- Reader: the keep-screen-on lock is released when leaving the book or turning the setting off;
  finished-book confetti no longer slows the reader down over time.
- Lorebook: a cut-off answer is retried with half the passage.
- Social: hiding a book no longer sends its title to the hub; signing out clears the Discord relay
  status; a mutual block stays when one side unblocks.
- Anki add-on: the relay survives a broken hub reply and a long time offline, and a closed page's
  status gives way to your other devices'.
- KOReader: changing the server address from http to https keeps sync working; closing a book
  right after opening it no longer crashes; syncs no longer freeze the reader for 10 s when the
  server can't be reached; a dead token signs the device out instead of syncing as the shared account.
- Desktop: a synced save that can't be written no longer stops the game from starting.
- Android: Mihon extensions can no longer reach private addresses written as IPv4-mapped IPv6.
- Admin: resetting your own password no longer signs you out.

## v3.22.0 (2026-11-13)

### Added

- Discord status: new variables: links to the work on VNDB/AniList (`{workUrl}`, `{vndbId}`,
  `{anilistId}`), romaji and English titles from Find details (`{titleRomaji}`, `{titleEnglish}`),
  `{communityUrl}` and `{profileUrl}`, Calibre's `{rating}`, `{tags}` and `{publisher}`, this
  session's `{charsSession}` and `{timeSession}`, `{comprehension}`, `{cardsMinedToday}`,
  `{newWordsToday}`, and VN `{linesRead}` and `{linesToday}`. Link fields and buttons accept link
  variables.
- Discord status: a progress ring or a book/manga/VN icon as the small image.
- Discord status: a Listening activity while Audiobookshelf plays ("Listening to …"), with its own
  template. Needs the updated Anki add-on and hub.
- Community: the feed can be filtered to one work (`/community?work=`).

### Changed

- Statistics: characters read with no recorded time now count toward totals and days read
  everywhere (Statistics, Home, profile, Discord, social); speed still uses only time-tracked
  reading. A streak that ended yesterday stays current until today ends, on every screen.
- Statistics: reading goals and the immersion log's Books row and Total no longer follow the title
  filter.
- Profiles: shared stats age with time, so a lapsed streak shows as ended, the week figures clear
  after 7 days, and the finished count is labelled with its own year.
- Desktop: Electron 45.3.2. JMdict 2026-11-13.

### Fixed

- Reader: the reading tracker no longer stays paused after cancelling the Close dialog,
  double-clicking the sync icon, or coming back to the reader with Back.
- Statistics deleted on one device are now deleted on the others.
- VN and texthooker: repeated short lines (はい。, ……) count; a linked game follows the idle
  setting and the gap since the last line; deleting or editing the newest line no longer counts
  the next one twice; kanji are no longer counted twice after a failed save.
- Manga: pages turned before the text loads are counted; hidden time no longer counts after a
  layout change.
- Immersion log: listening time is kept on tab close and no longer counts buffering; deleted entries
  from another device stay deleted; clearing browser data no longer overwrites a larger synced day;
  listening during reading is no longer counted twice in the Total.
- Statistics: Alt Min speed in By book and By day; days with characters but no time are shown.
- Social: a finished book is announced once, also when it left the current books; a failed rank load
  no longer resets your rank; the finished month follows your local day; implausible stats are capped
  and no longer make streak milestones; turning sharing off always removes the shared data.
- KOReader: days follow the start-of-day setting, and time is no longer counted twice when an upload's
  reply is lost.

## v3.21.0 (2026-11-12)

### Added

- Desktop: a log file for the app. Settings → Desktop games → Diagnostics has Copy diagnostics
  (this computer, what runs the games, and the end of the log, with no keys, tokens or game text)
  and Open log folder. Useful in Steam Deck Game Mode, which has no terminal.
- Desktop: a Steam entry can start straight into one game. Each linked game in Settings → Desktop
  games has Copy Steam launch option (`--game=…`) for a non-Steam shortcut's Launch Options.
- Desktop: Start Anki with games (Settings → Desktop games, off by default). When a game starts
  and the AnkiConnect on this computer doesn't answer, the app starts Anki first, waits up to 30
  seconds, then starts the game. Anki stays open afterwards.
- Desktop: a failed Mine also shows as a short line on the game overlay, since notifications may not
  show in Steam Deck Game Mode. Successes still say nothing.
- Docs: a Steam Deck guide (docs/STEAM-DECK.md) for Windows visual novels.

### Changed

- Windows games in the browser (VNBox v0.2.13, from v0.2.11): many speed-ups (texture uploads,
  fake bold text, Vorbis audio, memory copies, file and disc reads, saves, pointer moves, blits),
  and a game's first movie starts without waiting for the decoder to download.
- Desktop: Electron 45.3.1.

### Fixed

- Windows games in the browser: a key pressed with Ctrl held now gets released; audio that could
  stall or start late; a frame arriving late no longer holds the game for 100 ms; a JIT block the
  browser rejects is no longer retried over and over; drawing fixes for WebGL games.
- Not yet tried: Steam Deck Game Mode, Proton on a Deck, and Start Anki with a real Anki.

## v3.20.1 (2026-11-10)

### Changed

- Visual novels: a mined line's voice clip now follows GameSentenceMiner: the same window around
  the line, the same checks, and its default speech detector, FireRedVAD, in place of Silero. The
  old rules based on your clicks are gone. A line with no voice can now sometimes get the end of a
  neighbouring voice.
- Desktop: Invisible overlay is automatic only. Each character sits over the same character the
  game drew, and if it can't be placed nothing is shown and the hook page says why. Manual area,
  Placement and Adjust are gone from Invisible; Band keeps its area and Adjust. Hovering the text
  looks words up with no key held.
- Anki: no more "Added to the last Anki card" message after mining. Failures still show.

### Fixed

- Anki: Yomitan's sentence on the hook page and the Backlog now ends at the line, so labels like
  "Picture · Sound" and neighbouring lines no longer end up in it. Such sentences also stopped the
  card from being matched to its line.
- Desktop (Linux): when a game's own sound can't be found, its clips come from the system's sound
  instead of having none. A card with no clip says why on the hook page.
- Desktop (Linux): the app starts on Wayland without a flag, no longer pops up screen-share
  dialogs, and no longer reroutes the game's sound, which could change its volume.
- Not yet tried: Steam Deck and Windows. Invisible placement is still off for very small or very
  large text, vertical text, and hook threads that carry the name line.

## v3.20.0 (2026-11-10)

### Added

- Desktop: the overlay over a natively played game now has a mode per game: Off, Band or
  Invisible. Band is the overlay as before. Invisible draws the line as transparent text over the
  game's own text, so hovering or tapping the game's text looks words up (built-in popup or
  Yomitan). Placing is per game: Screen read (the default, reads the game window's picture) or
  Manual area (an area and text size you set; also the fallback when the screen read finds too
  little). Set it on the hook page or per game in Settings → Desktop games. An older global "on"
  becomes Band for every game.
- Desktop: the overlay follows a game that goes fullscreen, and back. The app never makes a game
  fullscreen itself.
- Desktop: the screen-text models now ship in the desktop app.
- Not yet tried: Steam Deck (Desktop Mode and Game Mode), Proton, Windows and touch input. The
  overlay modes were run on Linux with Wine only.

### Changed

- Desktop (Linux): a game with its overlay on (Band or Invisible) no longer confines the pointer,
  so the overlay's text keeps getting the pointer once the game is fullscreen. It takes effect at
  the game's next start.

### Fixed

- Desktop: changing an overlay setting before any game had run in that app session threw an error
  in the shortcuts.

## v3.19.0 (2026-11-10)

### Added

- Manga: the reader now records reading time, characters and kanji met in Statistics, as books and
  visual novels do (a turn counts at most 120 seconds). Volumes without text record time only.
  More → "Search text" (or Ctrl+F) lists the speech bubbles whose text has your search and opens
  their page. Cards made with the Yomitan extension while a volume is open get the page the
  sentence is on as their picture.
- Highlights: a new page, `/highlights`, lists every book's highlights and notes held in this
  browser, with a text filter, "With notes only", Copy and Download all as Markdown, and "Open in
  the book". Reached from the reader's Highlights tab ("All books"). Books never opened in this
  browser aren't listed.
- Desktop (Linux): native Windows visual novels can run with Steam's Proton, for computers with no
  Wine such as a Steam Deck. Settings → Desktop games, "Runs games with": Automatic (Wine when
  installed, else the newest Proton that can run), Wine, or a Proton build, also per game. Saves
  are carried over when a game changes runner. The Proton runner has not yet been run against
  Valve's real Proton or on a Steam Deck; it was tried only with stand-ins for Valve's programs.

### Changed

- Desktop: Electron 45.3.0.

## v3.18.1 (2026-11-10)

### Changed

- Dictionary: the one-tap JMdict install takes the 2026-11-10 release.

### Fixed

- Dictionary lookups: if the dictionary's worker fails to load, lookups recover instead of staying
  dead until a reload. The same word elsewhere on the page is looked up again where it is.
- Dictionary lookups: word audio from an earlier lookup no longer plays after a newer one, or after
  the popup closes.
- Anki: "Add to Anki" no longer marks the next looked-up word as added. Importing a settings file
  keeps this browser's AnkiConnect key, and says when it changed the AnkiConnect address.
- Visual novels and texthooker: reading changes from a save that failed are kept for the next save.
  Leaving the texthooker page while a game is starting no longer starts it.
- Desktop: a Mihon download (Java, extensions) that stalls is given up after 60 seconds without
  data, instead of blocking installs until the app restarts.
- Desktop: a sign-in redirect with an odd `state` no longer raises an error dialog, and forgetting
  a game while it runs no longer raises an error when it exits.
- Google Drive: book folders with more than 100 files were read only up to the first 100, so the
  newest progress or statistics could be missed. Now all are read.
- Google Drive: cancelling a library export no longer drops other books' waiting changes or shows
  "Synced". Deleting a book that had two folders on Drive removes both. A reading goal saved in
  another tab during a sync is no longer lost.
- Community: actions limited for the day (helpful, edit, delete and similar) show a message that
  fits.
- Visual novels: the rail button reads "Exit full screen" while in full screen.
- Standalone connected to a server: the empty library says imports go to the server's library.
- Server: a locked Calibre library during an import is reported as a failed job, not read as
  "duplicate". Two cover uploads at once for one book no longer lose the cover, and the difficulty
  results file is flushed to disk before it replaces the old one.
- Social hub: a malformed address answers 400, not 500.
- VPS site: the deploy workflow purges all of /vn/ from Cloudflare.

### Security

- Accounts: after a session expired with changes unsent, another reader signing in on the same
  browser could get the first reader's progress and statistics written into their account. They
  no longer are.
- Desktop games: synced saves may no longer write engine archives, Python modules or Windows side
  files (.xp3, .rpa, .pyd, .config and similar) into a game's folder.
- Google Drive: the Drive token is no longer put in the address when access is revoked.
- Server: the difficulty service's request limit could be skipped with a trailing slash. It no
  longer can.

## v3.18.0 (2026-11-09)

### Added

- Dictionary lookups: Yomitan's kanji entries, prefix matching and Anki card formats and options,
  in the built-in popup. Settings exports leave the AnkiConnect API key out.
- Dictionary lookups: Yomitan's scanning inputs, popup, audio and shortcut options are in Settings
  → Dictionary lookups.
- Games: Windows games' audio on a plain host runs through the AudioWorklet (VNBox v0.2.11, about
  40 ms queued instead of 0.4 s).

### Fixed

- Texthooker: lines hooked from a game linked to a library visual novel count in the book's
  statistics (progress, day statistics, kanji met), synced like /v.
- Desktop: the app shows its window on Wayland with the game overlay on, without a share dialog
  per Anki screenshot.
- Sources: a URL lookup no longer drops the list while it is still loading.

## v3.17.1 (2026-11-08)

### Fixed

- Dictionary lookups: Settings → Dictionary lookups → Scanning has Yomitan's "Scan using middle
  mouse button" again, so the built-in popup can scan while the middle button is held.

## v3.17.0 (2026-11-08)

### Added

- Desktop games: "Add hook code…" on /hook takes an H-code or R-code for games no automatic hook
  reads. The code is saved and inserted again at the next start.
- Desktop games: "Attach to running game…" hooks a linked game started outside the app.
- Desktop games: "Launch only" starts a game without the built-in hook, for your own hooking tool;
  the overlay, saves and Anki media still work.
- Desktop games: a launcher that starts the real game and exits is followed to the game.
- Desktop games: a thread that is clearly the game's text is picked automatically, with Undo.
- Desktop games: global shortcuts while a game runs: Ctrl+Shift+M puts the newest line on the last
  Anki card, Ctrl+Shift+H brings /hook to the front. Change or clear them in Settings → Desktop
  games.
- Texthooker: the Game field suggests library titles, so a WebSocket session counts toward that
  book.

### Fixed

- Desktop games: a game that failed to start no longer leaves the overlay open.

## v3.16.0 (2026-11-07)

### Added

- Visual novels: a Stats toggle in the bar pauses counting on menus and title screens. It starts
  paused each time a game opens; while paused, lines don't move progress, statistics or Kanji met,
  but the Backlog still fills.

### Changed

- Desktop: Electron 45.2.3.

### Fixed

- Visual novels: lines no longer show twice. Engines' glyph hooks and text export hooks run only
  when real hooks fail, and text export hooks wait until the engine attaches.
- Desktop: middle-click paste is caught again with Yomitan on.

### Security

- Dependencies: fixable Dependabot alerts cleared, with patch and minor updates.

## v3.15.0 (2026-11-03)

### Added

- Community: a thread's ••• menu reports a work's title or cover, and, in the reader, a wrong book
  match.
- Visual novels: phones turn to landscape on the player. In full screen on a phone browser the bar
  hides, giving the game its height.
- Visual novels: a warning when VNBox can't store saves, and a clear message when a second tab is
  the problem.
- Admin: a damaged estimates file stops estimate jobs and says so, instead of being overwritten.

### Changed

- OneDrive is gone. Sync and libraries use Google Drive, a folder or a server.
- Visual novels: a mined line's sound follows the click that brought it: speech already playing at
  the click is left out, and a line whose speech starts over 1 s later gets no sound.
- Drive: covers load through Drive's API, so the site no longer allows images from
  googleusercontent.com. They can be heavier than the old thumbnails.
- Statistics: a laptop asleep with idle off counts at most a minute, and a tick over the day's start
  no longer counts its characters twice. Some totals read slightly differently.
- Statistics: a tab open on two devices adds its own reading to the other's count for today.
- Delete account asks for your password.
- Standalone: Disconnect tries to send waiting changes and asks before dropping them.
- Server: word lists refetch once after a term dictionary changes. Every browser refetches each
  list once after this update.
- Server: catalog and import containers no longer mount all of `/data`. Check your compose override
  if it relies on them seeing it.
- Mihon: updating an extension or removing its repository deletes the code nothing else uses.
- Visual novels: VNBox v0.2.10.

### Fixed

- Reading place: loading or hiding a page, a layout change and a re-render keep your place and your
  manual bookmark, on every device.
- Statistics: finishing a book stays finished after reopening it, an open tab no longer erases what
  another device read today, older days and goals reach other devices, deleted days stay deleted,
  and reading saved but unsent survives a failed upload.
- Sync: waiting changes survive a closed tab, a network blip keeps the Drive sign-in, coming back
  refreshes the library, manga and highlights, corrections reach the source, and duplicate Drive
  files and folders are read the same way on every device. Sync failures show in the header with
  their reason, and a sign-in that's needed asks for it.
- Server: refuses rows dated past its clock, moves on from a restored database, and keeps replaced
  books, restarts during import, failed replaces and long game names working.
- Deploy and update: an unhealthy release rolls back, with its settings, and deploys and updates
  wait for each other.
- Security: extensions' requests have a total time limit and tighter address checks, nginx's error
  log no longer holds Audiobookshelf tokens, Android drops links to other apps, and hidden books
  leave the hub.
- Books: odd EPUB, HTMLZ and CBZ files open or fail with a clear reason, SVG-only chapters show,
  inline images survive, broken stylesheet rules cost only themselves, and script text no longer
  counts as characters.
- Visual novels: saves push when a game closes on any page, cards keep their pictures, and screen
  text has Try again.
- Lore: an earlier version shows read-only with no spoilers, and an entry deleted during an update
  stays out.
- KOReader: time read offline is kept, partial downloads aren't taken as books, and sync asks only
  for the tables it reads.
- Hub: a push with fewer statistics no longer lowers a shared rank, hidden posts leave no markers,
  and moderators can clear a removed post's line and delete an account.

## v3.14.0 (2026-11-02)

### Added

- Visual novels: a Windows game's overlay text now lands on the game's own text, placed by OCR.
  Games whose hook gives nothing can be read from the screen instead (Hooks → Text from).

### Changed

- Anki: a mined visual novel line's sound is always trimmed to its voice, and a line with no voice
  gets none, so the Voice only setting is gone. The clip now starts with the line and ends 0.5 s
  after its last speech. The Backlog shows Sound and Play only for lines with a voice.
- AI voice: `eleven_v4` models are told the text is Japanese.
- Discord: a running native game stays your status, with no Away, from launch until it closes.
- Desktop: reopening the app no longer starts the last visual novel; it opens the Library.
- Desktop: no game screenshots on native Wayland, where each one asked to share the screen; they
  work with the overlay on.
- Visual novels: VNBox v0.2.9.

### Fixed

- Reading progress is sent when the page is hidden, and pulled again when you return after a
  minute or more, so a book left open follows your other devices.
- Dictionary: a collection import resumes when the file stalls mid-read (NAS, USB).
- Text cleanup: recent lines ignores spacing, and a page resent behind the last line shown is
  dropped.
- Texthooker: a middle click on Linux no longer pastes the selection as a line.

## v3.13.2 (2026-11-01)

### Fixed

- Android: opening a visual novel no longer flickers forever and locks the app on every launch
  (the app kept loading pages in a loop); it opens the game, or asks for its files.

## v3.13.1 (2026-11-01)

### Fixed

- Android: Windows games play in the app. The APK now ships VNBox; before, opening a game showed
  its loader forever.
- Visual novels: a Windows game that didn't finish starting isn't reopened at the next launch;
  Home offers Try again or the library instead, so the app can't get stuck on it.
- Desktop: Jiten searches (Find details) go through the app's proxy, as on the server and the site.

### Changed

- Visual novels: the Tuning sheet takes its settings from the list VNBox ships with it (newer
  VNBox releases), and keeps the old list for builds without one.

## v3.13.0 (2026-11-01)

### Added

- Reading rank steps: each rank now has steps I, II and III (III is the old rank), 19 in all.
  The rank row shows a track per requirement with an estimate of when you reach the next step,
  and says how many more books at your level you need. Friends and Community show the step.
- Android (GitHub build): the app offers a newer release once a day and opens its APK in the
  browser.
- Visual novels: on iPhone and iPad, Safari is told to add the app to the Home Screen before
  installing a Windows game, so its data isn't deleted after 7 days.

### Changed

- Smaller build (196 → 116 MB) and less JavaScript on every page; reader fonts are cached on
  first use instead of downloaded with every update, so they work offline once used online.
- Visual novels: less work beside a running game (no screenshots unless Anki screenshots are on,
  progress synced at most once a minute, an idle gamepad polled less often) and a faster start.
- Visual novels: VNBox v0.2.8.

### Fixed

- Lore keeps names, earlier facts and spoilers straight: a character first described and later
  named stays one entry, earlier facts and your edits survive updates, and honorifics and name
  order no longer split entries.
- Lore and Story so far get the book's furigana, so names read correctly; keys are specific and
  nicknames are kept.
- The Windows game notice names Safari 27 as supported.

## v3.12.0 (2026-10-31)

### Added

- Sources: Mihon/Tachiyomi extension repositories (keiyoushi's `index.pb`) in the desktop app and
  the Android app's GitHub build. The desktop app runs them in its own Java host on a pinned Java
  runtime downloaded when you turn Mihon on (Settings → Mihon extensions, with a warning: they run
  as full programs). Extension files are pinned on install; Android also checks each one against
  the repository's signing key. The Play build and plain browsers say they need the app.
- Sources: Manatan v2 extension repositories (manga and novels) in the desktop and Android apps,
  pinned by SHA-256 and run in a sandboxed worker limited to the hosts each package declares.
- KOReader plugin for a chimimouryou server: browse and download the library, sync progress both
  ways by exact character count, and add KOReader reading time to your statistics. Attached to
  each release as `chimimouryou.koplugin.zip`.
- Android: the readers run in immersive fullscreen.
- Anki mining from visual novels: a mined line gets its own voice, or no audio when the line has
  none, instead of the previous line's voice or background music (on-device voice detection;
  Settings → Anki → Voice only, on by default). Native play times lines from your clicks.

### Changed

- Home: Read next is gone, the friends block moved to Community, and on phones your statistics
  show only on Profile. Profile now shows the reading calendar.
- Tapping a friend's book opens your copy when you have it, else the friend's profile.
- Server: the Android and desktop apps can always connect, without adding their origins to
  `CORS_ORIGINS`.
- Visual novels: VNBox v0.2.7.

### Fixed

- Windows games stay in Continue reading instead of jumping back to My books, and details found
  on VNDB or Jiten are kept and sync with the server.
- On phones, a long server name no longer pushes the avatar off the top bar.
- The desktop app plays Windows games natively instead of a VNBox stuck on downloading.
- Read next's known-words line wraps instead of running into the next card; the statistics title
  filter opens above its backdrop.

## v3.11.0 (2026-10-30)

### Added

- Sources: add web novels from Syosetu and Kakuyomu as library volumes (50 chapters each, with
  series and cover). Paste a link or search, browse Popular and Latest, pick which volumes to add,
  and follow a work: new chapters update its open volume in place and a full volume starts the
  next one. A queue shows fetches with Retry, Cancel and Check now. Server edition: Import →
  Sources… for readers with the import permission, run by the `import` profile.
- Sources: OPDS catalogs (Komga, Kavita, Calibre-web) and Suwayomi servers as sources, private to
  the account: whole EPUB/CBZ files become volumes, page-only manga become one CBZ per chapter or
  per volume.
- Sources: Mangayomi JS extension repositories. Extensions are installed with their code pinned,
  updated only on tap, and run in a sandboxed frame that may only reach the hosts they declare;
  in the server edition's browser their requests go through the server. Extension works can be
  followed on the device that added them.
- Sources in the standalone edition: the same sites, catalogs and follows run on the device and
  save into its library. Follows sync between devices as `sources.json` and each one is checked
  by a single device; sites that block browser requests work in the desktop app and the Android
  app, and a follow a plain browser can't check is taken over by the first of those that can.
- Android: an APK of the standalone edition with native Google Drive sign-in, attached to each
  release.
- Desktop app: play Windows games natively (Wine on Linux, Locale Remulator on Windows) with the
  built-in LunaHook text hook on /hook. Saves sync with VNBox's, mined Anki cards get the line's
  screenshot and audio, and a text overlay over the game (Windows, X11) shows the current line
  with lookups; size, opacity and area are set per device.
- Texthooker (/hook): select mode to copy, edit or delete lines with undo, notes, setting
  presets, a stats strip (time, characters per hour, lines), Pause, newest first, text size and
  a second WebSocket (ported from texthooker-ui, MIT).
- Visual novels: Windows games can be added on phones from a ZIP of the game folder, and backups
  imported there. Installs take ZIPs and folders holding an installer or disc images, find
  installers by their contents, and run a setup's MSI silently.
- Visual novels: More → Disc swaps discs of multi-disc games, and Find details on a Windows game
  sets its length from Jiten.
- Reader: after a jump (search, Contents, a link, Return to bookmark, highlights, Jump to
  position) a Back pill returns to the place before it; it shows with the reader bar.

### Changed

- Server: a new `api` service (the v1 API) keeps the catalog and all reading data in
  `state/api/library.db`; the WebDAV sync routes (`/calibre/sync/`, `/account/sync/`,
  `/calibre/catalog.json`) are gone. `deploy.sh` and `ebook-update` copy the old `sync/` and
  `accounts/<id>/ttu-reader-data/` folders into it once, with `web` stopped; updating by hand,
  run the catalog build and `migrate.py --apply` before starting (docs/INSTALL.md). Back up
  `DATA_PATH` first; the old folders can be deleted once everything looks right.
- Server: Sources settings `SOURCES_HOST_INTERVAL` (default 2 s per site), `SOURCES_CHECK_HOURS`
  (default 6) and `SOURCES_SECRET_KEY`, which encrypts the passwords of added OPDS and Suwayomi
  servers. Set it (`openssl rand -base64 32`) to allow servers with a password; changing it
  makes saved passwords unreadable.
- Server: writing a book's text copy needs a signed-in account and is rate-limited; the Python
  services answer every error with JSON (411 or 413 for missing or oversized bodies).
- AI keys stay in the browser they were typed in and are never synced; the account's old copy is
  removed on the next settings sync. A key is bound to its connection's provider and address.
- Story so far and Lorebook allow longer answers by default (8,192 and 16,384 tokens), and an
  answer cut off at Max tokens says so. Reasoning Off turns reasoning off on OpenRouter.
- Paginated Contents and in-book link jumps no longer move the auto bookmark; page turns made by
  Listen do.
- Visual novels: the text panel under the game, which resized it with every page, is now a Backlog
  sidebar on the right (phones held upright keep the Backlog sheet): the line history with lookups,
  kept even with Anki off. Progress moved into the bar.
- Visual novels: the hook cleanup's New text only is on by default, and the VN player alone is
  cross-origin isolated.
- VNBox v0.2.6: Direct3D 10/11 games such as Muramasa EN render with text, and disc swaps work.
- Shorter UI text: helper lines and subtext cut across the app.

### Fixed

- Reader: search highlights matches that start or end with punctuation and keeps them on screen;
  a search jump in continuous horizontal text is kept after the panel closes; a same-size window
  resize no longer freezes the paginated reading point or skips the next continuous scroll; book
  text stays clear of the mini player; Community line marks come back after a paginated chapter
  turn; books cached in the browser open while the server is out of reach.
- EPUBs whose manifest has a single item open.
- Deleting a book removes all its reader extras (highlights, recaps, word lists, OCR text…) from
  the browser.
- Sync: a synced file of the wrong shape is never written over and its error names the file; a
  malformed setting from another device is ignored instead of stopping settings sync; deleted
  highlights and word marks win ties; a backup without `staticdata.json` no longer replaces a
  book with a blank one; Windows game progress, statistics and saves sync through the server.
- Damaged manga or VN records show a notice instead of failing.
- The empty "server can't be reached" library has a Retry button; the difficulty panel of a
  standalone app connected to a server asks that server.
- Phones: the library list, the characters chart tip and the selection toolbar fit.
- Visual novels: New text only no longer repeats a line a game sends twice or a page redrawn in
  pieces; installs find games whose files keep their packed dates; a launcher's crash no longer
  opens Wine's debugger; a full storage quota is shown instead of a black player; holding
  Yomitan's scan key over the game's text no longer reaches the game; Windows games show in
  Continue reading.
- Standalone builds write `/version.txt` with the commit.

### Security

- Book HTML: `data:` links are dropped, and book HTML is cleaned again after a parse round trip.
- Sources: the server's fetch proxy for extensions takes only the hosts the repository's index
  declares, reaches public addresses only (checked on every redirect, connection pinned to the
  checked address) and paces each host; the desktop app's fetch sends no cookies to sites.
- Desktop app: save names synced from VNBox are checked before natively played games' saves are
  written or read.

## v3.10.1 (2026-10-28)

### Fixed

- Reader: in paginated mode the auto bookmark follows every page inside a long paragraph. On
  phones it used to stay on the paragraph's start (or jump to the next one), and reopening the
  book went back there.
- Visual novels: the Windows game dialog lists every bundled hook script after an update; browsers
  kept the old script list for up to a day.

## v3.10.0 (2026-10-28)

### Added

- Visual novels: Windows games install from a disc image (ISO, BIN+CUE, MDS+MDF) or an installer
  folder in the import dialog. The disc is read from browser storage on demand, the installer runs
  in the player (silently where it can, else clicked through), and the installed program is picked
  from what it created. Copy protection found on the disc is named.
- Visual novels: a per-game Compatibility section in Tuning: renderer, Windows version, movies
  off, a virtual desktop, DLL overrides, registry values and Wine environment variables.
- Visual novels: a save file explorer (More → Saves) for ONScripter and Windows games: browse,
  download, upload, replace and delete, with a backup ZIP before anything is overwritten.
- Visual novels: Windows game saves sync between devices, and "This game is already in my
  library" adds a game's files on a new device to the record that synced there.
- Visual novels: Windows games play on phones, with a side rail (Menu, Skip, Full screen) and
  gamepads in both engines.
- Visual novels: LunaHook's game engines ported as text hook scripts (GPL-3.0-or-later), picked
  automatically by the engine's files, with API-hook engines and a status table.
- Reader: on phones the side panel and the Aa/More sheets swipe up to full height and down to
  close. While Listen isn't shown, a docked mini player drives the audiobook, Audiobookshelf or AI
  voice: play/pause, previous/next line, speed, and a button back to Listen.

### Changed

- VNBox v0.2.2: faster MMX drawing loops (forward jumps inside compiled blocks), Wine environment,
  registry, DLL override and virtual desktop settings from the address, MDS+MDF discs and discs
  read lazily from browser storage.

### Fixed

- The texthooker no longer counts the time a tab was closed as reading time.
- A reading-help switch turned on from a desktop through settings sync can be turned off on a
  phone.

## v3.9.0 (2026-10-28)

### Added

- A built-in dictionary for browsers where Yomitan can't run (iPhone, iPad, Safari, Android):
  Yomitan's lookup engine (GPL-3.0) with a tap-to-look-up popup in books and in the visual novel
  player, Add to Anki from each entry with Yomitan's note builder and card settings, and Yomitan
  dictionaries or whole exported dictionary collections imported in the background and stored
  compressed. Lookups sort by the first frequency list imported (Settings → Dictionary links
  Jiten's), and JMdict (EDRDG, CC BY-SA 4.0) installs with one tap. With no dictionary installed,
  taps go on turning pages.
- Words: a level check (20, 40 or 60 yes/no words, about two minutes) and a hard mode that asks
  each word's reading and meaning set the words you know by frequency rank, shown as the words
  known along the fitted curve. Unknown words can be underlined in the book, and each chapter in
  Contents shows "N new" with the words you don't know that it uses three or more times.
- Reading rank: seven tiers (見習い to 魔王), each gated on words known, characters read, reading
  days and a finished book at a difficulty level, rising at most one tier a week; shown on Home,
  Statistics and social profiles.
- Social (the `social` plugin, a hub on Cloudflare Workers in `deploy/social-hub/`): friends,
  profiles with activity, finished books, picture avatars and covers, a header account control,
  password change, a recovery code and Sign out everywhere, moderation with a Dev badge, and
  sending a book to a friend peer to peer over WebRTC. On server builds the hub sign-in follows
  the server account. The hub keeps only public data (status, stats, finished books, Community,
  covers); settings and other private data sync only through Drive, OneDrive, a folder or the
  server.
- Community: a tab with a feed and threads, posts on a line of a book (or on that line only),
  plain posts, @ mentions of works, Show context under feed lines, and spoilers behind Show
  spoiler. Books matched to their work show bubbles on commented lines when they open, signed
  out too; an unmatched book offers a match. Statistics moves into the profile.
- Discord: a `discord` plugin (off by default) shows what you are reading or playing as your
  Discord status through an Anki add-on (AnkiWeb code 25885905), with an editable status, covers
  from the hub, AniList or VNDB, and status from your other devices relayed through the hub to
  the paired add-on. The status shows on profiles. A privacy policy and terms of service are in
  `docs/PRIVACY.md` and `docs/TERMS.md`.
- Windows games in the visual novel player, run by VNBox (a fork of Boxedwine, GPL-2.0, fetched
  for the web image and the Pages build): games fill the player at their own size without Wine's
  title bar and get Japanese font replacements. More → Tuning changes VNBox's settings per game
  (sound, colour depth, CPU, screen size, frame rate) with a speed readout; More → Hooks picks a
  text hook, from engine hooks ported from LunaTranslator's LunaHook (GPL-3.0), with a per-game
  text cleanup chain; More → Backlog lists the lines kept for mining, with Use for last card to
  fill the newest Anki card.
- A texthooker page (`/hook`) for game text from Textractor, LunaTranslator or agent over a local
  WebSocket, or pasted, with lookups; and an immersion log in Statistics with manual entries
  (visual novels, anime, podcasts…) and time from the texthooker and audiobook players.
- Audiobook listening practice for both players: 0.5-2× speed with pitch kept, replay, repeat
  each line, pause after each line, pause while looking up a word, a sleep timer, a follow
  toggle, keyboard shortcuts and media keys.
- Manga get a difficulty estimate, coverage and Book words from their mokuro text. Standalone:
  a `.mokuro` file can be added to a browser manga, and Manga text (an analysis tool: text
  detection and manga-ocr models, Apache-2.0) makes it in the browser; Whisper subtitles are an
  analysis tool too.
- Standalone: analysis tools to download on desktop browsers (Settings → General → Analysis
  tools) for difficulty, word lists and generated furigana, run in the background on stored books;
  the Words tab; series for browser books (from EPUB metadata or titles, Make series on the book
  page, 上/中/下 volumes) that travel with sent books.
- AI: connections to any provider (OpenRouter, Google AI Studio, Groq, OpenAI, Anthropic, Ollama,
  LM Studio, any OpenAI-compatible server…) with a model and samplers per feature, editable
  system prompts per language, sign-in with OpenRouter on first use, and ElevenLabs as a voice
  connection. Read aloud uses the device's voices until an ElevenLabs key is set. Story so far
  and Lore are one Story tab.
- `deploy/vps/`: hosting the standalone site on a small server with Caddy behind Cloudflare.

### Changed

- The project is now licensed GPL-3.0-or-later, so GPL code (Yomitan) can be included; upstream's
  BSD 3-Clause licence stays in `LICENSE-BSD` and BSD-licensed files keep it.
- Difficulty: one 1-10 book level everywhere (from the vocabulary that covers 98% of the text),
  with a 0-5 "for you" line and the share of words known, full furigana and sentence length
  beside it, and a with-furigana level for books in full ruby. Reading rank gates on it. The old
  model is gone (the service no longer needs onnxruntime or numpy), word lists are made the first
  time they are asked for, and every estimate carries one engine fingerprint shared by server and
  browser. Stored estimates must be redone: run "Books without an estimate" after upgrading.
- Faster analysis: Sudachi tokenizes about three times faster in the browser, one worker runs a
  book in one pass (two on large machines) and starts loading as a book opens, readings files
  come back sooner, and yurigana 0.5.11 reads about 40% faster with the same readings
  (SudachiDict-core 20261015).
- First run asks one question (where books live); the analysis tools are offered on Home, a
  "Coming from ッツ Reader?" dialog explains moving a backup over, and the first book shows how
  to look up a word. The README opens with the hosted standalone site.
- New defaults: phones keep the screen on while reading, themes follow the system's light or
  dark mode, reading time stops after 5 idle minutes, Anki cards get the book's audio, and the
  Audiobookshelf plugin starts off. Existing choices are kept.
- Visual novels: a game ZIP imports without unpacking its stored files, Windows games import with
  six parallel copies, and VNBox's downloads are cached.
- Imports of more than three books stay off Home.
- SvelteKit 3, Svelte 5 (legacy mode), Vite 8 and Vitest 4.

### Removed

- The Wiktionary dictionary downloads (their entries mixed senses); the JMdict link stays.
- The copy of AI connections into the old OpenRouter and ElevenLabs settings, kept for one
  release for devices on older versions.

### Security

- Visual novels: game scripts can only open web pages, save names from synced saves can't be
  paths, and the desktop app opens no `file:` links from books. VNBox's player page no longer
  loads hook scripts from other sites.
- Account service: a `//` path could bypass the shared folder's checks, two Destination headers
  could move files past the series permission, a server-connect token could pass admin checks,
  and the trusted network now also needs a known Host (new optional `SERVER_NAMES`) against DNS
  rebinding.
- Deploys stop when `DATA_PATH` or `LIBRARY_PATH` is relative; CI runs with least privilege and
  pinned actions and downloads.
- Social hub: covers per reader, fair sign-in lockouts, rate limits per IPv6 /64, capped event
  rows, and hub-wide limits on image uploads and storage.

### Fixed

- Reader: books reopen at their bookmark again; a mouse drag selects text instead of turning the
  page; typing in a panel box no longer turns pages; opening the side panel or resizing right
  after a page turn keeps the auto bookmark; continuous-mode jumps right after opening or before a
  re-layout are no longer undone; highlights with a note are marked in vertical text.
- Sync: an expired session no longer wipes word marks or unsynced progress; the newest progress
  file wins over leftovers, and older duplicates are removed; AI keys, Home titles, themes and
  presets merge per entry. Browser libraries that replicate to Drive, OneDrive or a folder sync
  settings, words, kanji and the immersion log there.
- Server: a game folder with a non-UTF-8 name no longer stops the catalog build; of two books
  with the same title, the newest keeps it; the import queue survives errors and a lost job
  list; manga volumes named only by number import with their folder's name. The library says
  when it is still being built, and importing into an empty `LIBRARY_PATH` creates a library.
  The desktop app's `http://127.0.0.1` origin is allowed in `CORS_ORIGINS`.
- Difficulty and words: ruby words split by line breaks in the EPUB source, words ranked by
  their best spelling, rare katakana names counted as names, compounds Sudachi splits joined as
  JMdict words, and words known counting Anki and marked words once.
- Dictionary popup: kanji readings, entries without a reading and name entries rank after the
  word.
- Visual novels: background analysis can't stick, a game folder imports as one visual novel,
  large imports cancel cleanly and show their size, visual novels and manga open straight from
  Home and Continue, and Windows games larger than 800x600 keep their size.
- Standalone: the book page points to the analysis tools and says why an estimate failed, the
  analysis shows its percent and gives up a stalled book, Firefox says why the tools can't be
  stored, and imports into Drive keep a browser copy.
- Firefox imports no longer wait for the persistent-storage prompt.
- ElevenLabs connections use the right endpoint, model list and voice IDs.

## v3.8.0 (2026-10-23)

### Added

- A standalone edition: `VITE_EDITION=standalone` builds the reader as a static web app without
  a server (books on the device, in a folder or on Google Drive; no accounts, Calibre,
  difficulty, Words page or Read next), and `deploy/pages/pages.yml` publishes it on GitHub
  Pages. CI builds it too.
- The installed app accepts books shared to it (Android) and opens .epub, .htmlz, .cbz and .zip
  files from the system (desktop Chromium); its window and colours follow Study Book.
- Standalone edition: a book's page shows its number of different kanji, counted in the browser
  from the stored book (furigana left out), and Home's Read next lists the next volumes of
  series you are reading, grouped by the volume numbers in titles.
- A desktop app (Linux AppImage, Windows installer, macOS universal dmg; unsigned) attached to
  each release: the standalone edition with Yomitan built in, served from
  `http://127.0.0.1:41917`. Google Drive signs in through the system browser. Windows and Linux
  builds download updates in the background and offer "Restart to update"; macOS points at
  the release page.
- The standalone edition can connect to a chimimouryou server (Settings → Sync): Calibre books,
  progress and server visual novels while connected, with a token kept in this browser only.
- Standalone: a first-run screen, the sync status in the header, Settings → Sync, and install
  hints per platform (docs on reading with lookups on Android and iOS).
- Highlights, recaps, lorebook, visual novel saves, kanji, word marks and settings sync through
  every storage source (Google Drive, OneDrive, folders), not only the server.
- Statistics in the Study Book look, with a full-width heatmap and streaks shown once.

### Changed

- Jiten's word frequency list is bundled with the difficulty service (CC BY-SA 4.0), so estimates
  work without downloading it: on start the service installs it when no list is installed, and
  an installed or uploaded list is kept. Admins can still upload a newer one (Tools → Estimate
  difficulty → "Replace frequency list").
- Standalone: Settings → Audiobookshelf asks for the server's address and explains the CORS origin to add in Audiobookshelf.
- Imported books are added to Home's My books.
- Statistics, selecting text to bookmark, and the AI and Audiobookshelf plugins are on by default (browsers that already chose keep their choice).
- The library's top bar shows only Import and the account: view and sort are in the Store's Sort
  menu, Select is a Store button (long press still selects on Home), and the storage source and
  "Report an issue" are in Settings → Data → Storage. The old-domain hint and the `?count` loader
  are gone, and so is the Q shortcut.
- The manga reader and visual novel player use the Study Book reader bar: the manga reader has a
  page slider, a settings panel and a new card between volumes; the player shows reading progress
  and asks to keep a large game's files in a bar instead of a browser dialog. On phones it has
  Menu (the game's right-click menu), Skip and Full screen buttons.
- Settings and the admin panel in the Study Book look: numbered sections, ruled tables, one theme
  gallery (built-in and custom themes, with the editor under it) instead of Theme and Custom
  Themes, an AnkiConnect status line, Show for API keys, and settings labels in plain sentence
  case; on phones Settings is a numbered list of areas with section tabs. Underscores (`sk_`,
  `eleven_v4`) are visible again.
- Library cards load small cover thumbnails (about 30 KB instead of the full cover, often
  700 KB or more), made by the catalog service in `state/catalog/thumbs/` (up to five minutes per
  run, so a large library takes a few runs); the book page still shows the full cover.
- The book uses the full width again while the reader panel is closed and shrinks beside it
  (and below the bar) while it is open, keeping the text being read on screen; the
  position is measured in the visible part of the book. A book that re-renders with its
  generated furigana (on opening, or while listening) stays on the bookmarked text instead of
  jumping to the top of the page or back to the start.
- Opening or closing the reader panel keeps your place exactly: in paginated mode the first
  line of the page stays the first line (the chapter's first page may start with a blank gap
  until the next chapter), and closing it without turning a page returns to the same page; in
  continuous mode the line being read stays where it was on screen unless the panel or bar
  would cover it.
- Difficulty meters use each theme's own colours (from its accent for Beginner to its text
  colour for Expert) instead of a fixed rainbow; the Words page has the Import menu too, and
  the last rounded pills are square.
- The book page shows only how many different kanji a book has, without the new-kanji count
  and the list of its most frequent new kanji.
- New default look, "Study Book" (first step of the interface rework): white paper, ink and
  one green, as the default themes Chimi Light and Chimi Dark. Washi and Sumi stay
  selectable in Settings → Themes. Browsers and accounts still on Washi or Sumi from before
  move to Chimi Light and Chimi Dark once; picking Washi again afterwards sticks.
- The app's interface uses BIZ UDPGothic, served by the server itself and split by
  character set, so a page downloads only the parts it shows (about 0.55 MB the first time
  for a typical page, kept for later visits; 4.4 MB if every character were shown). Book text
  keeps the reader's own font.
- Installing the app downloads about 100 MB less: KZ UDMincho, the old Washi look's heading font and
  still a reader font choice, is now downloaded the first time it is used instead of up front, and
  the reader fonts' old .woff copies, which browsers skip for the .woff2 ones, are no longer downloaded.
- Buttons, inputs, switches and segmented controls are square-cornered and flat; buttons
  are 44 px tall on touch screens. The top bar shows the ち mark alone and text tabs with a
  green underline, and the disabled Notes tab is gone; the phone tab bar matches it.
- The library in the Study Book look. Home: today's characters in a Today box with the past
  week as bars (the 18-week heatmap is gone; Statistics has the history) and the totals as a
  ruled table, then numbered sections: Continue reading with Resume, Read next as three books
  with their difficulty, share of words known, why they were picked and a Read button, and My
  books. A first visit shows Start reading (Open the Store, Import a book) instead of empty
  totals. Covers are one size on every shelf with a progress line under each.
- Store: ruled filter groups with counts, Books/Series as a segmented control with the
  number of titles, a series header with "Add all to Home", and on phones a Filters button
  that opens the filters as a bottom sheet. Select mode is a bar along the bottom with
  labelled actions; deleting from the library asks in the new confirm dialog, which names the
  action ("Delete 3 titles").
- Book page: a Difficulty box (score, likely range, share of words known, kanji, common words
  for 95%), the details as a ruled table with the tags in it, and Vol. N with the series; the
  obi on the cover is gone. Dialogs, menus and loading placeholders are flat and square.
- A Words tab (Home, Store, Words, Statistics, Settings): words known with this month's gain,
  why they are known (met 8+ times, mature in Anki, marked, ignored), the words you marked
  with filters, search, Unmark and a CSV export, and the Anki deck and field that count as
  known. It replaces Settings → Anki → Known Words; old links to it open the Words tab.
- Book page: the New words section became a Words row (new · known · ignored) with a
  Word list link to the book's word list: coverage, why its words are known, and every
  listed word as New, Known, Ignored or All with search, ✓/✕, Copy and CSV.
- The reader has a slim bar (back, title with chapter and progress, Aa, More, panel toggle)
  and one side panel with index tabs on its edge: Contents, Search, Highlights, Listen, and
  Story so far and Lorebook with the AI plugin. It replaces the table of contents, the search
  panel, the Listen bar and the reading companion; Ask AI opens in it too. On larger screens
  the book makes room for the panel; on phones the panel, Aa and More are bottom sheets.
  Listening goes on with the panel closed. Aa holds size, direction, view, furigana (Show,
  Known, Hide) and theme; changing direction or view saves your place first. More holds the
  bookmark, reading point, auto-scroll, fullscreen, jump, tracker and finish actions.

### Security

- Server connect, off unless the server lists the standalone app's address in
  `CORS_ORIGINS` (docs/CONFIGURATION.md): the app signs in for a token
  (`POST /account/api/token`, HTTPS only, from a listed origin, throttled and rate-limited
  like sign-in) and sends it as `Authorization: Bearer`; tokens are sessions with the same
  expiry, listed and revoked through `/account/api/tokens`. nginx answers CORS preflights only
  on the reader's paths, echoes only listed origins and never allows credentials. Requests
  from another origin count only with a token, never the cookie or `TRUSTED_NETWORKS`, and a
  token never counts as an admin.

### Fixed

- Continuous mode reopens at the exact character read; jumps from Contents are saved and land
  clear of the panel and bar, the bar never covers the first line, and opening or closing the
  panel moves nothing.
- No sign-in prompt while the server can't be reached; Drive and OneDrive sign-in only open
  after a click.
- Standalone: the Drive account is kept, the header names what last synced, and the Yomitan
  hint hides once Yomitan works.
- OneDrive covers show (the content security policy blocked its thumbnails).
- Admin panel: the engine's install status is shown apart from the update's.
- Study Book finish fixes: a flat audiobook player, the spot-tint token, and new README
  screenshots.
- Google Drive: files over 5 MB (large manga, games) go up as resumable uploads in 8 MiB
  chunks, retried on failure, instead of one request that Google refuses. OneDrive sends files
  over 60 MiB in 10 MiB slices the same way.
- Importing or exporting a visual novel to Google Drive or OneDrive first asks whether to upload
  it (with its size) or keep it on this device: a kept game is listed with the source's books,
  opens from this browser and is never uploaded; its progress and statistics still sync.
  Deleting it there deletes the browser copy too.
- The import and export progress shows "Estimating…" instead of "??:??:??" until it can tell
  the time left.
- Google Drive (built-in client): the sign-in lasts. Builds with `VITE_GDRIVE_CLIENT_SECRET` now use it, so Google returns a refresh token, which is kept in this browser and renews the session on every page instead of opening sign-in again.
- Google Drive: book covers show again after a reload (the page's content security policy blocked Drive's thumbnails).
- Visual novels: right-clicking the game no longer opens the browser's menu.
- An app update no longer deletes every cache of the site: only the service worker's own (now
  named `chimi:…`), so games kept for offline play and other sites on the same origin keep theirs.
- Pages no longer name reader.ttsu.app as their canonical address; without `VITE_BASE_PATH` they
  use their own. Links to the theme guide and settings work under `VITE_PAGE_PATH`.

## v3.7.0 (2026-10-22)

### Security

- Only admins can import the frequency list for difficulty estimates (the `difficulty`
  permission no longer can). The server refuses lists with fewer than 50,000 words, and
  a list replacing an installed one whose readings for the 5,000 most frequent words agree
  with it on less than 95% needs a confirmation that shows the share.

### Added

- Reader: generated furigana (Settings → Reader, next to Hide furigana): words
  the book gives no furigana get yurigana's reading from the difficulty service, in a colour
  leaning towards the theme's accent. Calibre books only; the server prepares a book the first time
  (they appear when ready). Hide/hover furigana styles apply to them too.
  Each book's furigana are kept in the browser, so the book opens with them at once (offline too)
  and they are only downloaded again when the server's copy changes; a book being prepared is asked for
  again after 3 s rather than 15 s. The server prepares a book in ~3 s, and reuses a book's furigana when it is processed
  again with the same text (another device, or deleted and reopened). Home's books get their furigana
  in the background, and a book's page asks for them, so books usually open with them already there.
- Reader: generated furigana also go over names (and other words) the book gives ruby once and
  leaves bare elsewhere, with the book's own reading. Readings files are made again on the next request.
- Reader: a "Hover" furigana style (hidden, shown while the pointer is over a word; tap toggles on
  touch screens) and a "Furigana on hover" switch in the reader's quick settings (palette icon).
- Difficulty estimates: admins can add Yomitan term dictionaries of their own (admin panel → Tools,
  difficulty estimates). Word lists and readings files then read words the frequency list lacks
  (coined compounds, names, words the tokenizer doesn't know) from them. None is
  bundled; without one nothing changes.
- Difficulty estimates: an uploaded JMnedict is read as a name dictionary (yurigana 0.5.1): names
  it reads only one way (姫路 ひめじ) are sure readings in readings files. Before, it gave nothing.

### Changed

- yurigana 0.5.7: 川 after a name is voiced (メコン川 がわ) and names a book rubies in large kana
  (佳樹《かじゆ》) are read with small kana (かじゅ). Word lists are redone (`WORDS_VERSION` 15) and
  readings files made again on request.
- Generated furigana: every word with a reading gets it, not only the ones yurigana is
  sure of (defaults, dictionary readings and counter spans too). Readings files are redone.
- Difficulty service: the reading engine's tables and the frequency list are built once into
  `state/difficulty/reader.ygp` and `frequency.ygp` and shared by every worker, so workers
  start at once and use about 750 MB less each (an estimate worker ~500 MB instead of ~1.25 GB).
  Estimates count marker expressions from an index of the book's words rather than scanning
  it once per expression (~2 s less per novel).
- yurigana 0.5.3: readings for word lists and generated furigana (the top reading of 118 more
  words shown, voiced tails after a noun, 血肉 ちにく) and about 40% faster reading. Word lists
  are redone (`WORDS_VERSION` 12) and readings files made again on request. The readings worker
  now stops 2 minutes after its last book rather than 10.
- yurigana 0.5.5: readings for word lists and generated furigana: glued compounds from a
  shipped table, the top reading of 226 more words shown, casual spellings (ながーい, ふいんき) no
  longer hide a word, and context rules for 何, 方, 様, 上, 子, 一, 間, 前, 頭 and 今日. Word lists
  are redone (`WORDS_VERSION` 13) and readings files made again on request (`READINGS_VERSION` 6).
- yurigana 0.5.6: names a book rubies and uses as names (honorifics, speaker tags) are read the
  book's way through the whole book, more two-reading words read from context (抱く, 間, 札, 描く,
  止める, 側, 空く, 家, 方, 何, 主 …), 辛い no longer shown as つらい where it means spicy, and better
  verb forms in word lists (入れる, 通っ, 行っ). Word lists are redone (`WORDS_VERSION` 14) and readings
  files made again on request (`READINGS_VERSION` 7).

- Japanese UI: reworded strings throughout (595 of 973) to read more naturally.

### Fixed

- Cancelling a difficulty job stops it within a second instead of after the books in progress
  finish, and the panel shows "cancelling…" until it has stopped.
- Word lists and readings files: 行っ on a going cue (学校へ行った) reads いっ, not おこなっ (yurigana
  0.5.1). "Books without an estimate" redoes the word lists (`WORDS_VERSION` 11).

- Word lists of difficulty estimates read words like readings files do (yurigana's whole
  reader): 私 わたし, 言う いう, 一回 いっかい, 三百 さんびゃく, 鶏肉 とりにく, and conjugated
  words (買って かう). "Books without an estimate" redoes the word lists (`WORDS_VERSION` 8);
  the difficulty scores are unchanged. Estimates take about 0.9 s longer per book.
- Words met, known words and coverage: a word list the server failed to send (restart,
  sign-in) is retried instead of treated as missing; books read before kanji were recorded
  count from their synced progress; a finished book counts as read through; a word met only
  conjugated (no reading) is one word with its reading; noise words no longer count on Home;
  Anki fields with Yomitan furigana, several words (`<br>`, 、, ・ …), a leading 〜 or a
  trailing する (勉強する also covers 勉強) are read right; cached coverages are redone
  when a book is re-estimated. Marks are by word, not reading (unless the book reads it two
  ways), so new word lists keep them; "Mark known" in the reader also offers conjugated
  selections. The book page says "at least N%" and tells the words new in its list from the
  rarely used ones past it, and the 95% sentence says it counts by frequency rank.

### Documentation

- The README is ordered for whoever sets the server up: what it is, setup, then "How you
  read with it" (Yomitan → Anki → next book by difficulty), the features (learner ones
  first) and the credits last.
- docs/LEARNING.md, a guide for learners: Yomitan and dictionaries, its secure container
  and the tracker's dictionary detection, AnkiConnect and the card fields, furigana, manga
  text and reading a book's difficulty and kanji met. Linked from Home and Settings → Anki.

### Server

- The difficulty service uses SudachiDict-core instead of SudachiDict-full (yurigana's new default): the image is
  about 130 MB smaller and each worker uses about 100 MB less RAM. With it comes yurigana 0.3.0,
  which reads more hard words right (開く あく after 穴, 描く かく after a picture, 四つ よっつ,
  三日月 みかづき…) and splits some compounds differently (word lists version 9, readings
  files version 3: run "Books without an estimate" once to redo the lists).
  Difficulty scores move by at most 0.05 (0.01 on average), so existing estimates are kept.
- Word lists version 7: words met only conjugated get a reading (the form's reading in the
  book, else Sudachi's), one form and reading from different dictionary words is one row
  (ある, もの, よう), particles and auxiliaries (です, ます, らしい, ながら…) are left out by
  part of speech, and each row carries a 5th column, the lemma, so spelling variants
  (分かる/わかる/判る) match Anki words and marks. Run "Books without an estimate" once
  (admin panel → Tools) to redo the lists; it also adds the word totals to estimates that
  lack them.
- yurigana v0.2.0 (pinned in the difficulty image and the web app). Word lists (version 7)
  get its context rules for more words with two readings (表 主 抱く 家 側 傍 間 後 方 留まる …)
  and count a voiced reading the list lacks for its unvoiced one (この箱 ばこ: はこ). Readings
  files (version 2) also get its numbers with counters (三本 さんぼん), rendaku and default
  readings, carry a name's ruby to its later bare occurrences without adding furigana for it,
  and gloss 来た as き.
- Readings files: with the `difficulty` profile, the service makes a file per book with every
  kanji word's reading in context and the furigana the reader may add, in the reader's own
  character positions (`POST`/`GET /calibre/difficulty/api/readings/<id>`, for every reader who
  may use the shared sync folder, rate-limited). It reads the processed book in the shared sync
  folder, which the `difficulty` service now mounts read-only (`SYNC_PATH`). Nothing in the
  reader uses them yet (docs/READINGS.md → Readings files).
- The readings in context (the book's ruby, context rules, the reading model and its tools)
  and the "Known" furigana check moved to their own package,
  [yurigana](https://github.com/blankiekun/yurigana) (v0.1.1, pinned), which the difficulty
  image and the web app install. Word lists read exactly as before; the command that builds
  a server's own reading model is now `python -m yurigana.reading_context build`.
- Recommended server sizes per profile (docs/INSTALL.md → Server size). The `difficulty`
  and `mokuro` services get a lower CPU share (`cpu_shares: 512`) in `docker-compose.yml`
  itself, not only in the Tailscale example.
- Deprecated: the `adjusted` field of `/calibre/difficulty.json`. It has been a copy of
  `difficulty` since chimi-difficulty and the app no longer reads it; the release after
  this one stops writing it. Scripts reading it should use `difficulty`.
- Difficulty estimates also save each book's 2,000 most frequent words with their frequency
  rank (`state/difficulty/words/`, about 20 KB per book; `GET /calibre/difficulty/api/words/<id>`),
  for word lists on the book page. "Books without an estimate" redoes existing estimates once
  to add them.
- Word lists keep a word's readings apart: 他 read ほか and 他 read た are two rows, each with
  its own count and frequency rank (before, the first occurrence's reading counted for all).
  "Books without an estimate" redoes word lists made before this once (`words` in
  `difficulty.json`). The difficulty scores don't change.
- Word lists take a word's reading from the book's own furigana when it gives an ordinary
  reading: 人気 with ひとけ above it counts as ひとけ, not にんき. Flavour readings (マジ over
  本気, そら over 宇宙) are ignored. "Books without an estimate" redoes word lists once;
  the difficulty scores don't change.
- Word lists use more of the book's furigana (about 79% of it instead of 32%): furigana over
  the kanji of an inflected word (行《い》った counts as 行く read いく, 上手《うま》く as うまい),
  furigana set kanji by kanji (人《ひと》気《け》), and older books' large kana (いつしよ is
  いっしょ). "Books without an estimate" redoes word lists once; the difficulty scores don't
  change.
- Without furigana, word lists read about 30 ambiguous words from the words around them:
  人気がない is ひとけ, 今日の社会 こんにち, 舞台の上手 かみて, 金を貸す かね, and 明日 is あした
  except in formal phrases (明日の日本). "Books without an estimate" redoes word lists once;
  the difficulty scores don't change.
- 人気がない in word lists is only ひとけ with a place or absence word around it (周囲に人気がない,
  人気がない場所); この店は人気がない and 人気のない奴 stay にんき. "Books without an estimate"
  redoes word lists once; the difficulty scores don't change.
- Where no rule applies, a small model learned from books' furigana reads ambiguous words
  from the words around them (柄 がら/つか/え, 踵 かかと/きびす, 何 なに/なん). The one that
  ships is trained on Aozora Bunko's public-domain works and half of Tatoeba's reviewed
  sentences (CC BY 2.0 FR), and keeps only the 42 words it reads no worse than before on the
  other half. A server can build its
  own from its library, which suits modern books better (`docker compose exec difficulty
/opt/venv/bin/python -m yurigana.reading_context build`, about half an hour for
  19,000 books; see docs/CONFIGURATION.md). "Books without an estimate" redoes word lists
  once; the difficulty scores don't change.
- Estimates store `uniqueWords` and `tokens` in `/calibre/difficulty.json`: the book's
  different words and their occurrences, without particles, numbers and lone kana, for the
  reader's word coverage. Only new estimates have them; nothing is redone.

### Library

- Mark words known or ignored by hand: ✓ and ✕ on each of a book page's New words and
  "Mark all shown known", and "Mark known" in the reader's selection toolbar when the
  selection is a word of the book's list. Both count as known in coverage, New words, Read
  next and Home's Words known, with or without Anki. Settings → Anki → Known Words lists them
  to search and unmark. Synced as `words.json` in the account folder while signed in.
- Words known over time: the Statistics page has a "Words known" chart and Home's Words
  known tile shows "+N this month". Both are estimates rebuilt from the characters read
  each day and the books' word lists (words met 8 times); Anki's words count only in
  today's total. Computed in the browser and cached; nothing new is synced.
- Home's "Kanji met" is replaced by **Words met** and **Words known**: the words of the
  Calibre books you have read (from the server's word lists and how far you got, so past
  reading counts; text skipped by a jump and particles don't), known once met 8 times or
  mature in Anki. Kanji are still recorded.
- Word coverage replaces Anki-only known words: a book's page says how many different words
  it uses and how much of its text you already know ("N different words, X% of its words
  already known (M new)"), with known meaning met 8 times or mature in Anki, so it works
  without Anki. "Words to study first" becomes **New words**: those you don't know yet,
  frequent in the book and rare in general first, with Copy and the CSV of the same list.
  Difficulty details on selected books, the Store's "Known words" sort and Read next use
  the same coverage. New estimates count the words past the book's 2,000 most frequent
  as unknown; older ones count only those 2,000, and the page says so.
- Japanese interface (Settings → General → Language · 言語, English by default, synced with
  the account), separate from the AI's language. This release translates the header, Home,
  the book page (difficulty bands and badge included), the settings page's sidebar,
  Settings → Anki and → AI (with the key setup guide), the rest of the settings (reader,
  tracking, data, account, themes, plugins, Audiobookshelf; the theme editor's colour names
  and the storage source dialogs stay English), the library (the Store's toolbar, filters and
  sorting, select mode, the difficulty dialog, Make series and the manga text row) and the
  reader (header and menus, dialogs, table of contents, tracker, highlights, search, Listen,
  Ask AI, Story so far and Lorebook); the rest of the app follows.
- A book's page lists the new kanji: the 30 most frequent kanji in the book you haven't
  met yet, with a button that copies them.
- The difficulty badge's tooltip says what the band means for a learner, and that the
  likely range holds the true score for about 8 books in 10.
- Home has a "Read next" shelf: the next unread volume of each series you have started, then
  unread books within ±0.3 of the median difficulty of your last 3 finished books, those with
  the most known words from Anki first (otherwise the closest in difficulty). Hidden until a
  finished book has a difficulty estimate.
- The book page lists "Words to study first": words the book uses often that are outside the
  most common words needed for 95% of it (`words95`), by count in the book, with a CSV
  download (word, reading, count, frequency rank) for Anki. Shown once the book has an
  estimate with a word list.
- Known words from Anki (Settings → Anki → Known Words, off by default): the words of a deck's
  mature cards (interval of 21 days or more, read through AnkiConnect at most once a day) are
  marked ✓ in the book page's "Words to study first", which says how many of them you know
  (by written form, an estimate). The Store gets a "Known words" sort by the share of those
  words' occurrences you know, for the books where it was worked out (pages opened, Home's
  books); the rest come last. Kept in this browser only and forgotten when another account signs in.
- Deleting books in the Calibre library (select mode → Delete) now removes them from the
  library for admins, after a confirmation: books go to Calibre's recycle bin
  (`calibredb remove`), visual novel folders are deleted, and the catalog is rebuilt
  (`POST /calibre/import/api/remove`, admins only). For other accounts, Delete still
  removes only the synced data. The import service empties Calibre's recycle bin of books
  deleted more than 14 days ago once a day (Calibre itself only does so when the library
  is opened).
- Kanji met now sync between devices for signed-in readers (`kanji.json` in the account's
  folder; each book keeps its newest record, counts are not added). Signing in as another
  reader or signing out clears them from the browser; they come back on sign-in.

### Reader

- New "Known" furigana style (Settings → Reader → Hide furigana style): furigana is hidden
  over words whose kanji you have all met at least 10 times while reading (synced with your
  account), and shown everywhere else; click a word to show it. Only plain hiragana
  readings are hidden: katakana or kanji furigana and unusual readings the author chose
  (マジ over 本気, そら over 宇宙) always show, as do special readings such as きょう over
  今日 and kanji outside 常用/人名用. Kanji met count from the next time a book is opened.
- A "Grammar" Ask AI preset (AI plugin): it goes through the grammar points and
  conjugations of the selection with their dictionary forms. Preset lists you have already
  saved are kept as they are; Settings → AI → "Reset to defaults" adds it to them.

### Manga

- Manga text with [mokuro](https://github.com/kha-white/mokuro): the manga reader lays the
  text of each speech bubble over the page, under the pointer or always (reader settings →
  Page text), so Yomitan can look it up. A book's page shows whether a volume has text;
  accounts with the `import` permission make it on the server ("Make text on the server",
  one volume at a time, about 5 s a page on a CPU) or upload a `.mokuro` file made on
  another computer. Server operators: the optional `mokuro` compose profile (a 2 GB image;
  the models, about 450 MB, go to `DATA_PATH/state/mokuro/models/`), text in
  `state/mokuro/<id>.json`, served as `/calibre/mokuro/<id>.json`.

- Opening a Calibre manga for the first time is much faster: its pages are no longer
  re-zipped and uploaded to the sync folder (a 100 MB volume uploaded 100 MB before it
  opened); each device loads the CBZ from the library instead.

- The manga reader works more like Mihon: pinch, double tap or Ctrl+wheel to zoom, and drag
  a zoomed page around; swipes drag the page along with the finger; scale types (fit screen,
  width, height, original size, smart fit); two-page spreads on screens wider than tall (the
  cover and wide pages stand alone, Shift fixes pairs that are off by one); and a settings
  sheet (gear in the menu) for these, the background (black, gray, white or matched to the
  page), double tap to zoom, keeping the screen on and the page number. Full screen is in the
  menu. The next few pages are decoded ahead, so turning is instant.
- Volumes of a series follow each other, as chapters do in Mihon: turning past the last page
  shows what you finished and the next volume, and turning again (or its button) opens it,
  downloading it first if needed; the same at the first page for the volume before. The menu
  has buttons for both, and the vertical strip ends with the next volume.
- Each series keeps its own reading mode (right to left, left to right or vertical), synced with
  your account, so a webtoon series stays vertical on every device; books outside a series
  open in the last mode chosen.
- Tap zones as in Mihon (settings sheet → Tap zones): L shape, Kindle, Edge, Sides or off, and
  inverted horizontally, vertically or both. By default the sides turn pages and, in the
  vertical strip, taps on the bottom or right scroll down most of a screen and the top or left
  scroll back up (the strip only showed the menu before).

### Visual novels

- Installing a new CONscripter release from the admin panel (Tools → Visual novel engine)
  now only downloads its web build from GitHub into `DATA_PATH/state/engine/`, which nginx
  serves ahead of the built-in engine: no copy of the app, no build, no restart. The
  web container drops it again once an app update ships the same or a newer engine.
  Browsers fetch the engine network-first (kept for offline play) instead of precaching it.
- Game sound no longer hiccups in Firefox (CONscripter v0.25.1 queues its audio ahead instead
  of filling it at the last moment on a busy page).
- CONscripter v0.30.0. Movies play in the player as in CONscripter's own web page: movies
  shown as pictures (which stopped the game before), `mpeghold` prompts, sound with a muted
  fallback when the browser blocks it, the video at the game's size, and Enter, Space or
  Escape to skip a skippable one. The script's `language` command sets the text layer's
  language.

### Fixes

- Switching the interface language while searching the settings (Ctrl+F) runs the search
  again on the translated texts, instead of leaving the earlier matches shown.

## v3.6.0 (2026-10-15)

### Visual novels

- Anki mining checks that a new card's sentence is from the game: the player keeps the last
  500 lines with their voice files (the newest 30 also with their screenshot and sound), and
  the card gets those of the line its Sentence field came from, even when the line has moved
  on by the time the card is noticed. Backlogs can be mined too, the built-in one and
  script-drawn ones: the card gets the line's voice and its screenshot from when it was shown,
  or the backlog's screen for older lines. Cards whose sentence isn't from the game (mined in
  another tab, for example) are left alone.

## v3.5.0 (2026-10-15)

### Visual novels

- Vertical text (e.g. Muramasa) is laid out as columns in the Yomitan overlay
  (`writing-mode: vertical-rl`), so lookups span several characters and the popup opens
  beside the column instead of over it.
- Synced saves (`vnsaves.json`) record the CONscripter version that wrote them. Opening a
  game whose saves come from a newer engine than the server's shows a notice: saves should
  be backward compatible, but an admin can update the engine if one doesn't load.
- CONscripter v0.23.0, which renames its web interface from ONScripter-yuri's `onsyuri*`
  names to `cons*` (`consText`, `g_cons_module`, `cons()`…); the player uses the new names,
  so it needs v0.23.0 or later, and `scripts/conscripter/build.sh` (and the admin panel's
  engine install) refuses older releases. Servers on v3.4.0 or older refuse v0.23.0 the
  same way, so update chimimouryou to get the new engine. Also new in the engine: sprite
  motions keep moving during a screen effect, arrows turn in vertical text, `openurl`,
  `strspoutline`, and global variables (unlocks) are saved at any wait, so auto mode
  keeps them.
- CONscripter v0.19.0. Anki cards get the line's voice file instead of a live recording
  (also for backlog pages; voices inside `.nsa` archives are still recorded), text the game
  has as read before (its kidoku data, also from other devices) no longer counts again,
  Yomitan's scan keys stop auto mode, and the header has toggles for the game's furigana
  and instant text.

### Documentation

- The README has a Features section with new screenshots (Home, Store, a book's page,
  search, highlights, Ask AI, manga, themes, the admin panel) instead of the reader controls
  reference, which stays in upstream's README.
- ARCHITECTURE, CONTRIBUTING, CONFIGURATION and QA brought up to date (plugins,
  Audiobookshelf, Anki, Whisper, offline reading, the book page, visual novel settings).

### Fixes

- Admin panel → Tools → Visual novel engine showed the old version after an install (the
  browser's offline copy answered the version check) and offered to install it again.

## v3.4.0 (2026-10-13)

### Updates

- A page left open across an update reloads itself once when it can no longer load parts
  of the old version, instead of showing a network error until a hard reload.
- Offline, or away from the server's network: the library lists the books already
  downloaded to the browser (with a note and a retry link, retried by itself when the
  connection returns) instead of an error and an empty library, and those books open
  from the browser copy instead of failing to load. Progress made meanwhile uploads
  once the server can be reached again.
- Books on Home (My books and Continue reading, not visual novels) are downloaded to the
  browser in the background while the library is open, so they can be read offline
  without opening them first.

### Visual novels

- Game files kept in the browser for games no longer in the library (removed from the
  server's folder, or deleted on another device) are deleted when the library loads.
- A game's length and difficulty estimate no longer count the name and voice tags at the
  start of lines (`[name|voice/v123.ogg]`) or colour and text size codes; voiced games
  were counted up to half again too long. Games processed before keep their old length
  until processed again; estimate them again for the difficulty.

## v3.3.0 (2026-10-13)

### Setup

- The README starts with a setup guide: a new or an existing Calibre library, on your own
  computer (HTTP sign-in on localhost) or on a server behind HTTPS.
- Signed out where the library needs an account, the library asks you to sign in instead
  of showing "Calibre catalog unavailable (HTTP 401)" and switching to browser storage.
- The plain-HTTP warning in Settings → Account is not shown on localhost, where nothing
  crosses a network.
- The Browser library source is gone from server builds (only the reader-only static build
  has it); a saved Browser choice moves to Calibre. Books stay cached in the browser as
  before.

### Visual novel engine updates

- Admin panel → Tools → Visual novel engine can install a new CONscripter release: the
  server's updater downloads it and rebuilds only the web container. App updates keep an
  engine installed this way when it is newer than the one in the commit.
- Server: `admin/update` also takes `{"engine": "<tag>"}` (only CONscripter's latest
  release is installed).

### Visual novel lookups in backlogs

- Yomitan works in visual novel backlogs: the engine's own and those a game's script draws
  (CONscripter 0.12.0 sends the text of `strsp` sprites whenever the game waits for input),
  and in script menus drawn the same way.
- The text box can be scanned again right after closing a backlog or menu that hid the text
  window, instead of only after the next click.

### Whisper subtitles

- The audiobook and Audiobookshelf players can make their own subtitles: Whisper runs in
  the browser (WebGPU when available, much slower without) and the result is matched to
  the book like a loaded SRT, and can be downloaded. The model (Base, Small or Large v3
  Turbo) downloads once from Hugging Face. Keep the tab open while it works.
- Server: nginx serves `.mjs` files as JavaScript (Whisper's runtime needs it).

## v3.2.0 (2026-10-13)

### Plugins

- Settings → General → Plugins switches optional features on or off for your account;
  every plugin starts off. The AI tools (Ask AI, Story so far, Lorebook, the AI voice
  and the ElevenLabs fallback for Anki cards) are now the "AI tools" plugin: switch it
  on to get them back; while off, their buttons, tabs and settings are hidden.
- New Audiobookshelf plugin: Listen → Audiobookshelf finds the book's audiobook on
  your Audiobookshelf server and streams it, keeping the listening position there
  (a single file out of a folder of several books keeps it in the browser). Books are
  matched by series name and volume, so titles with tags like (MFブックス) and
  audiobooks stored as one folder of volumes are found. With subtitles (an SRT or VTT
  stored next to the audio in Audiobookshelf, or loaded with the CC button) the line
  being read is highlighted, as in the audiobook mode. Sign in
  under Settings → Audiobookshelf. Server: set `AUDIOBOOKSHELF_URL`; nginx forwards
  only Audiobookshelf's API and sign-in, at `/audiobookshelf/`, to signed-in readers.

### Updates

- Admin panel → Tools → Updates has two channels: Stable (the default) updates to
  the latest release, Bleeding edge to the newest commit on main. Server: the
  updater accepts either; deploy.sh's `version.txt` now always names the commit.

### Visual novel engine

- The visual novel player runs CONscripter v0.10.0, taken from its own web release
  (`scripts/conscripter/build.sh` downloads the latest one; our text hook is now part of
  CONscripter). Admin panel → Tools → Visual novel engine shows the installed and the
  latest release.

### Security fixes (AUDIT.md)

- Server: the account, import and difficulty services only answer nginx, which
  sends them a secret (`X-Internal-Token`) that the web container keeps in
  `DATA_PATH/state/internal-token`; their ports are no longer an open back door
  for other processes on the host. Rebuild and restart all containers together.
- Server: the Series and Catalog tools in the admin panel are admin-only in the import
  service itself; an account with only the import permission could reach them
  through a URL nginx didn't match exactly.
- Server: the shared sync folder itself can no longer be deleted or written over
  WebDAV (one DELETE removed every book's data), and nginx's upload folder in it
  (`.tmp`) is no longer reachable. Deleting a book's own folder still works.
- Server: WebDAV MOVEs in the shared sync folder may only rename a file within its
  folder, so a MOVE can no longer write `series.json` or `metadata.json` without the
  series permission.
- Server: a damaged ZIP no longer stops the import queue for good; the file fails
  and the next one is added.
- Server: imports stop below `MIN_FREE_MB` like other uploads (uploads still in
  progress count), and a failed upload no longer leaves a partial file behind.
- Difficulty: uploading the frequency list no longer hangs until nginx times out
  with a 504.
- Accounts: when another account (or nobody) uses the browser, the previous reader's
  progress, statistics and reading goals for Calibre books are removed from it, so
  they are no longer shown to or synced into the next account. They come back from
  the server at the next sign-in.
- Accounts: AI keys typed while signed out are removed when an account signs in,
  instead of being saved to that account.
- Reader: the page only loads images from the server and the cover sites "Find
  details" uses, and fonts and stylesheets from the server, so a book's CSS can no
  longer reach outside hosts.
- Reader: a recap or lorebook update saved while its sync was fetching the server
  copy is no longer overwritten by that sync.
- Server: the sign-in rate limit can no longer be skipped with a trailing slash
  (`/account/api/login/`).
- Server: nginx only believes `X-Forwarded-Proto` from the addresses in
  `REAL_IP_FROM`. **Upgrading:** behind a reverse proxy that terminates HTTPS, set
  `REAL_IP_FROM` (docs/INSTALL.md → HTTPS) or signing in stops working.
- Difficulty: estimate, cancel and frequency list requests must come from the
  reader's own page (Origin check), like imports. Restart the stack with the new
  compose file (the difficulty service now reads `ALLOW_HTTP_ACCOUNTS`).

### Library

- Home and Store are in the top bar in place of "Library"; the logo opens Home.
- Removing a book from Home also takes it off Continue reading until it is read again
  (the shelf has a remove button too).
- The Store sidebar drops the Series and Tags filters (search still finds tags), and
  Books/Series is hidden while the Visual novels filter is on.
- Length filters count books not opened yet when they have a difficulty estimate, and
  100k–300k is split into 100k–150k, 150k–200k and 200k–300k.
- Visual novels can get difficulty estimates, from their scripts. Server: the
  difficulty container mounts `VN_PATH` at `/vn` (read-only).

### Book pages

- Clicking a book in the Store or a cover on Home opens its page instead of reading or
  selecting it: length (with reading time at your speed), progress, difficulty and kanji
  met, publisher, dates, tags and the other books of its series. "Resume" and "Read"
  open the book; a long press or right-click still selects.
- "Find details" on the page searches AniList (books, manga) or VNDB (visual novels)
  and saves the description, genres, score and optionally the cover for everyone
  (`/calibre/sync/metadata.json`). It needs the series permission, now called "Edit
  series and details". Server: the nginx template has a new location for that file.
- "Find details" can also search Jiten (novels, manga, visual novels), with its covers.
  Server: nginx proxies the searches at `/jiten/search` (Jiten's API only allows its own
  site), limited to 20 a minute per address; it needs outbound HTTPS from the web container.
- Details from VNDB replace a visual novel's folder name with its title on the page and
  in the library.

### Visual novels (ONScripter)

- Games from the server's VN folder over 10 MB offer to keep their files in the browser
  (Cache API, HTTPS only) so they start quickly next time; large files show a loading bar.
  The kept files are deleted with the game or when it is removed from Home. Game files
  are held in memory once instead of twice while they load.
- ZIPs of ONScripter games (a folder with `0.txt`, `00.txt`, `nscript.dat`…) open in a
  new player (`/v`) that runs the game in the browser (ONScripter-yuri, WebAssembly).
  Hover the game's own text to look words up with Yomitan: the player lays the page's
  text, invisible, over the characters the engine drew (clicks still go to the game).
  Choices and the system menu's items can be hovered too. The overlay follows the
  engine: it goes when the text does (new page, hidden window, menu or backlog), not on
  clicks, so clicking beside the game to close Yomitan keeps it.
  A panel below the game can show the text too (A button), with ruby as furigana.
  Import them like manga, or add them to Calibre: the catalog now lists them.
- Reading statistics, progress and "Kanji met" count the text as it is read (pages
  read before, or skipped, count once or not at all).
- Saves stay in the browser; for Calibre games they also sync per reader
  (`vnsaves.json` in the account's folder), newest copy of each save file winning.
- Games can also live unpacked in a folder of their own (`VN_PATH`, default
  `DATA_PATH/vn`, one folder per game) instead of Calibre: the catalog lists them in
  the Store, and the player fetches each file only when the game opens it, so nothing
  is downloaded whole or copied to the browser or the sync folder.
- ZIPs of games imported into the Calibre source (Library → Import, `import`
  permission) are unpacked into the visual novel folder instead of Calibre, up to 8 GB
  (Shift JIS file names are read correctly).
- Admin panel → Tools → Catalog rebuilds the catalog on demand.
- The library's Type filter has Visual novels next to Books and Manga.
- Server: nginx compresses `.wasm`.

### Anki mining

- Settings → Anki: with AnkiConnect, cards you add (e.g. with Yomitan) while a book or
  visual novel is open get media: for books the sentence cut from the book's audiobook
  (or, optionally, read by the AI voice when there is none or it lacks the sentence), for visual novels a screenshot and the game's sound since
  your last click. Fields already filled are left alone. Add the site's address to
  AnkiConnect's `webCorsOriginList`.

### Fixes

- Selecting books on Home (long press or right-click) no longer jumps to the Store; the
  shelves show the selection.
- A Calibre manga opened on a device that hadn't cached it yet (already read elsewhere)
  stayed on the loading spinner instead of opening in the manga reader.

### Server

- The account service no longer has `POST /account/api/import-shared` (copying data saved
  while signed out into an account); the app stopped using it, and `STORAGE_ROOT_NAME` is
  no longer read.

### Washi & Sumi redesign

- New look and default themes: Washi (warm paper, ink text, vermilion accent, mincho
  headings) and its dark pair Sumi, also the default pair for "Follow system theme".
  A theme chosen before stays selected; every built-in theme still works, and Sepia,
  Sakura, Nord and Solarized Dark have slightly stronger muted text (WCAG AA).
- Navigation is a flat bar anchored left (ち seal, section links, actions on the
  right); phones get a bottom tab bar.
- Library: covers without card boxes, title and author below, progress only on
  started books, a 読了 seal on finished ones, difficulty as a five-segment meter
  (the number is in the tooltip); quieter filters with counts on the active group.
- Home: today's characters as the main number, the streak, an 18-week reading
  heatmap and larger Continue reading covers with a Resume button.
- Settings: one column of rows instead of cards, switches for on/off settings,
  segmented controls, bordered inputs, collapsible nav groups, search that
  highlights matching rows, a list that drills into sections on phones, a compact
  Account section and a danger zone (clearing zombie statistics now asks first).
- Theme picker is a grid of swatches; the theme editor has a live preview, new
  colours (subtle text, accent hover, focus ring, success/warning, switches,
  progress, cover shadow, difficulty 1–5, heatmap) and warns about low contrast.
  Themes made before keep working: the new colours follow their existing ones.
- Reader panels (companion, search, Ask AI, Listen, notes, selection toolbar) match
  the theme with bordered inputs; the footer shows a hairline of the book's progress.
- Visible keyboard focus everywhere, and reduced motion turns off animations.

- While signed in, the Statistics page and the Home dashboard download the account's
  statistics and reading goals for every book, not only books opened in this browser.

## v3.1.0 (2026-10-12)

### Name and icon

- The app is called Chimimouryou in the tab title, header and installed app, with
  a ち icon in place of ッツ's. "Open Repository" in bug reports links to this fork.

### Difficulty estimates

- New model inputs from the Japanese readability research: the number of common
  words needed for 90/95/98% of a book's words, moving-average type/token ratio,
  relative clauses and predicates per sentence, hiragana share, kanji outside
  常用 and above 教育漢字, and furigana (how much of the kanji has ruby, and
  katakana readings like 本気→マジ). Word origins (和語/漢語) now come from
  UniDic, homographs (事 こと/じ) are looked up by reading, and tables of
  contents, colophons and ads are left out of the text.
- Estimates show a likely range and how many common words cover 95% of the book.
- The library's gauge button is open to every reader: it shows the selected
  books' estimates and how much of their kanji you have already met while
  reading in this browser. Starting estimates still needs the `difficulty`
  permission.
- The model is now called chimi-difficulty (`chimi-difficulty*.onnx`); estimates
  made by the previous model are redone by "Run" (`MODEL_VERSION`
  `chimi-difficulty-1`).

## v3.0.0 and earlier

First public release. Compared with upstream ッツ Ebook Reader:

### Library and server

- **Calibre library as the bookshelf**, served by nginx: a catalog built from
  `metadata.db` (tags, rating, publisher, series from Calibre or guessed from
  volume numbers, unique titles), covers extracted from EPUBs that have none,
  books processed in the browser once and shared through WebDAV.
- **Adding books**: importing a file into the Calibre source queues it for
  `calibredb add`; books whose title names an existing series are offered for it.
  `assign-series.py` writes guessed series into Calibre itself.
- **Library**: Home (learner dashboard, Continue reading, My books) and Store
  (books or series) tabs; filters for reading status, difficulty, series, length,
  tags and type; series in reading order; "Make series"; "Clear progress".
- **Manga**: CBZ and image-only ZIP files, in a page-turning reader (right to
  left, left to right, vertical strip).
- **Difficulty estimates** with Jiten's features and a model distilled from
  jiten.moe's scores, computed on the server on demand, started from the admin panel's Tools tab or for books
  selected in the library. Jiten's word frequency list (`jiten_freq_global.zip`) is bundled
  and can be replaced there.

### Accounts and sync

- **Accounts** (no sign-up; admins add them) with an admin panel (`/admin`,
  linked from Settings → Account: accounts, permissions and server tools) and
  per-account permissions (add books, edit series, difficulty estimates). The
  first start creates `admin` with a temporary password, shown in the deploy
  output and the account service's log until it signs in.
- Admin panel tools: **Series** (puts books without a series into the series
  their titles name and merges duplicate series, after a dry run; backs up
  `metadata.db` first) and **Updates** (compares the server with GitHub's main
  branch; servers set up with `scripts/deploy.sh` update and redeploy themselves
  through `ebook-update`, `UPDATE_REPO`). The updater only installs the current
  head of main and touches the shared state folder as the containers' user, so
  a compromised container can't pick the code root builds or redirect its writes.
- Progress, statistics, reading goals, highlights, recaps and lorebooks sync per
  account; AI settings and themes sync through `settings.json`, reader settings
  separately for phones and larger screens.
- Signing in over plain HTTP is possible with `ALLOW_HTTP_ACCOUNTS=1` (off by
  default; the app warns while it is in use).

### Reader

- **Highlights and notes** (four colours), anchored by character counts and drawn
  with the CSS Custom Highlight API; Markdown export.
- **Search** in the book, furigana ignored, with kana-insensitive and regex options.
- **Ask AI** about a selection (OpenRouter, presets, English or Japanese prompts),
  **Story so far** spoiler-free recaps, a **Lorebook** of characters and places
  (SillyTavern format), an **AI voice** (ElevenLabs) that highlights the line being
  read, and **audiobooks** matched to the text by their subtitles. Default models:
  `~google/gemini-flash-latest` for Ask AI, `~deepseek/deepseek-flash-latest` for
  recaps and the lorebook. Settings → AI has a setup guide for the OpenRouter and
  ElevenLabs keys, an "About you" note added to Ask AI questions (e.g. your level)
  and an AI voice speed. Ask AI presets: Explain, Translate and Nuance.
- **Themes** for the whole app, following the system's light and dark mode, with
  a theme editor and import/export (`themes.md`).
- A settings page with sidebar sections and search.

### Running it

- **Docker**: `docker-compose.yml` (web, account, catalog; optional import and
  difficulty), images for amd64 and arm64 published on tags; `scripts/deploy.sh`
  deploys a checkout to a Proxmox container, an SSH host or the local machine.
  Upstream's reader-only image is `docker-compose.static.yml`.
- **Security**: every location except the app checks access (accounts, trusted
  networks, `PUBLIC_READS`, permissions); `TRUSTED_NETWORKS` is empty by
  default, so signed-out visitors get nothing until you list your networks; synced files are served as downloads
  only; book HTML is sanitized and a Content-Security-Policy allows only the
  site's own scripts; sign-in throttling per username and address; uploads stop
  when the disk is nearly full; security headers.
