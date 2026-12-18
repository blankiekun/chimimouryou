# Boxedwine VN player with text hooks: lead hand-off

You are leading a new track in chimimouryou: play an unconverted Windows visual novel `.exe` in the browser, offline, through Boxedwine, and feed its dialogue into the same text pipeline CONscripter games use (overlay that Yomitan scans, stats, Anki mining). No per-game conversion step. CONscripter stays the path for converted games; this track is the catch-all for everything else.

Research was done on 2026-10-26; nothing has been built yet. Every file reference below was read on that date. Numbers marked _estimate_ were not measured.

## Repos

| Path                              | What                                                                                                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `~/Projects/boxedwine`            | Upstream Boxedwine clone (`danoon2/Boxedwine`, commit `8ab37e7`, GPL v2). Wine 11 on an emulated x86 Linux, compiled to wasm.                                  |
| `~/Projects/dc00-scripts`         | `0xDC00/scripts` (MIT; `PC_HCode.js` carries a GPL v3 header). Frida text-hook scripts: 179 PC titles (94 x86, 42 x64), engine libs, Textractor H-code loader. |
| `~/Projects/dc00-agent`           | `0xDC00/agent`: README only. Its app is Electron + Frida and cannot run in a browser; reuse the scripts, not the agent.                                        |
| `~/Projects/chimimouryou`         | This repo. VN player lives in `apps/web/static/vn/` and the `/v` route.                                                                                        |
| `~/Projects/blankiekun.github.io` | Static site; `cons/player.html` is a near-copy of chimimouryou's player with the same hook contract.                                                           |

## What already exists

### Boxedwine web build

- **Build:** `cd project/emscripten && make jit` (single-threaded wasm JIT) or `make multiThreadedJit`; `make release` is the interpreter (`project/emscripten/makefile:16,48-55,91-97`). Emscripten is installed at `~/emsdk`; CI pins 5.0.7 (`BUILD.md:101`).
- **The wasm JIT is done upstream** (changeLog 26R2; `source/emulation/cpu/wasm/`). It has per-block modules merged into groups and is CI-tested (`Jenkinsfile:479,487,608-611`). It can record a per-game JIT cache: `?jit-record=true`, then "Save JIT Cache", then the Binaryen pipeline, then replay (`project/emscripten/buildInstructions.md`). `README.md` and `docs/CPUemulation.md` still say there's no web JIT; they are stale.
- **Browser floor for the JIT builds:** Chrome 137+, Firefox 131+, Safari 18.4+ (wasm exnref plus SIMD). Multi-threaded builds also need COOP/COEP headers.
- **Wine:** an i386 Wine 11 ELF build on TinyCore 15, downloaded as a filesystem zip. The web variant is about 99.5 MB. Build tooling is in `tools/buildWine/` (patches in `patches/`, profiles in `wine_builds.json`). D3D9 and older go to WebGL via `tools/d3dToWebGL`.
- **Launch:** URL params parsed in `project/emscripten/boxedwine-shell.js` (~160+), e.g. `?root=…&app=…&p=GAME.EXE`. Other params are `overlay=`, `storage=memory|hostfolder` and `auto=false` (drag-drop to d:). Full list in `buildFlags.txt`.
- **Guest-to-host channel:** emulated code runs `push idx; int $0x9b` to call native X11 handlers. The decoder is at `source/emulation/cpu/decoder.cpp:3877-3886`, dispatch at `source/emulation/cpu/common/common_other.cpp:39-46`, and the handler table at `source/x11/x11common.cpp` ~3140-3328. Handlers read arguments with `cpu->peek32`. To get text to JS, use the `EM_JS` / `MAIN_THREAD_ASYNC_EM_ASM` pattern (`source/kernel/devs/devcdrom.cpp:98`).
- **Guest memory is a paged soft MMU, not flat.** Read it through the kmemory API (`include/kmemory.h:139-143`), never by raw pointer.
- **Breakpoint precedent:** emulated x86 debug registers (`source/kernel/kthread.cpp:919` `hasHardwareBreakpointAt`). The game can see these and there are only 4, so don't use them for hooks.
- **Text is rasterized inside the guest:** Wine renders glyphs with guest FreeType, and only bitmaps reach `x11_PutImage` (`x11common.cpp:1603`). Nothing on the host sees strings today.

### dc00 scripts: the Frida API they use

Count of uses across PC scripts and libs. This list is the whole surface the compat layer must provide:

- `Memory.scanSync` 997
- `Interceptor.attach` 778
- `Breakpoint.add` 72
- `this.context.<reg>`: for x86, `eax ecx edx ebx esi edi esp`
- reads: `readUtf8String` / `readUtf16String` / `readShiftJisString` / `readCString` / `readByteArray`, `ptr()`
- `Process.enumerateModules`, `Module.findExportByName`
- `trans.send(handler, delay)`: joins fragments into lines (see `PC_HCode.js` `mainHandler`)

Useful entry points:

- `libPCKiriKiriZ.js`: pattern scan in `textrender.dll`, then `Breakpoint.add`.
- `PC_AIO.js`: detects the game by a memory signature, then loads its script.
- `PC_HCode.js`: Textractor H-codes (`/HS8@6E300:PJADVJP.bin`), opening the large community code database.
- KiriKiriZ titles with scripts: Senren Banka, 9-nine, Nekopara Vol 1.

### chimimouryou text contract

The engine calls global functions on the iframe's `window`. There's no postMessage. Chimimouryou paths are under `apps/web/`:

- **Player:** `static/vn/player.js`. It sets `consText(bytes, skipped, boxes)` (:537) and `consOverlay(event)` (:102-127). Anki uses `keepLine` / `ankiTexts` / `ankiShownTexts` / `ankiMedia` (:228-370; screenshots via `canvas.toBlob`, audio via a tapped `AudioNode.connect`).
- **Parent:** `src/routes/v/+page.svelte` `start()` (~298-347) and `onText` (~333-395). Overlay grouping is `overlayLines` (`src/lib/data/vn.ts:337`).
- **Page accumulation:** `newText` (`vn.ts:215`) assumes the engine resends the whole page and the page grows by appending. A hook that emits one line at a time must build up the page itself.
- **No engine abstraction exists.** `findVnRoot` looks for `0.txt`, and the iframe URL is hard-coded.

## Architecture

```
game.exe in Boxedwine (wasm, single-threaded)
  └─ hooked guest address reached ─▶ host hook table (C++) ─▶ JS callback, guest paused
       └─ Frida-compat layer: context regs, memory reads, scans
            └─ dc00 script | H-code | ExtTextOutW fallback ─▶ lines
                 └─ boxedwine player page: consText/consOverlay/keepLine contract
                      └─ /v route: overlay (Yomitan), stats, Anki
```

Hooks live in the emulator, not the guest: a host-side set of addresses. Block decode must end a block at any hooked address and call out before running it. When hooks are added, invalidate decoded or JIT'd blocks covering those addresses.

**Threading decides the design.** dc00 callbacks read memory synchronously at arbitrary pointers, so the guest thread must stay paused until JS returns. In the single-threaded build that's a direct `EM_JS` call. Build everything single-threaded. The multi-threaded build (emulator on a pthread, JS on main) needs a blocking hand-off; leave it for after milestone 4.

## Milestones

Each ends on a done condition you can observe. Finish one before starting the next.

1. **Boot.** Build `make jit` in a copy and serve it locally. Boot one 32-bit VN you own, preferably a KiriKiriZ title from the list above, to its title screen with sound. Make a VN filesystem overlay with Japanese fonts and cp932 NLS if text renders as tofu. _Done:_ title screen, sound, and a click advances text. Note the startup time and frame times next to `make release` for the record.
2. **Tracer bullet.** Hard-code one hook address, found with the dc00 script's pattern in a native run or with x32dbg. On hit, read the register the script reads and `console.log` the decoded string. _Done:_ the console shows the exact line on screen, once per click.
3. **Frida-compat layer.** Implement the API list above in JS on top of a few exported C functions: add/remove hook, read registers, read memory range, list modules. Load `libPCKiriKiriZ.js` (or the game's `PC_*.js`) unmodified, apart from a small `require`/global shim. _Done:_ that script hooks and logs dialogue with no edits to its file.
4. **Into chimimouryou.** Create a Boxedwine player page beside `static/vn/player.html` that implements the existing hook contract. Move the parent-side `onText` + `showText` out of `+page.svelte` into a small text-source interface, and choose the iframe by engine type in `VnInfo`. Synthesize per-character `boxes` (one fake row) until positions exist. _Done:_ hovering the overlay with Yomitan scans the dialogue, stats count it, and an Anki card gets the sentence, screenshot and audio. CONscripter games behave as before; run their `docs/QA.md` VN section.
5. **Coverage.** Port `PC_HCode.js` (H-code parser plus thread filter), add an H-code input field per game, and detect games `PC_AIO.js`-style (exe name or signature leads to a script). _Done:_ a second engine family hooks through an H-code alone.
6. **Fallback.** Patch Wine's `NtGdiExtTextOutW` (win32u) to send strings and positions through a new `int $0x9b` index, using the `tools/buildWine/patches` pipeline. _Done:_ a game that draws dialogue with GDI text shows in the overlay with no script or H-code. Engines that draw their own glyphs won't; that's expected.

## Later, optional

- **Speed:** ship a recorded, Binaryen-optimized JIT cache per game for offline play. Profile per module (game exe vs Wine `.so` vs emulator helpers) with `WASM_PROFILING=1` before any native work. Native "primitives" via a new interrupt table (dsound mixer, dibdrv blits) only for families the profile shows as hot: 1–3 person-weeks each, _estimate_.
- **Size:** a VN-trimmed Wine profile (drop d3d10+, vulkan/DXVK, mshtml, network, printing) via `web_runtime_policy.json`: about 40–60 MB, _estimate_.
- **Ruled out:** compiling Wine itself to wasm and emulating only the game. No prior art, 1+ person-years, and the soft MMU means every pointer crossing would be translated.

## Risks

- **64-bit games:** confirm whether Boxedwine runs x64 guests before promising the 42 x64 scripts.
- **Self-drawn glyphs:** KiriKiri, Siglus and others bypass GDI. Coverage depends on scripts and H-codes.
- **Browser floor:** older Safari/iOS can't run the JIT builds, and iOS Lockdown Mode blocks wasm.
- **Licensing:** Boxedwine is GPL v2 and chimimouryou is BSD-3. Ship Boxedwine as a separate program with its source available. `PC_HCode.js` is GPL v3; keep it in a separately loaded file, and get this checked before release.
- **Hook timing:** check whether the wasm JIT's block cache and grouped modules can be invalidated per address cheaply. If not, hooks are fixed at load, which is fine for scripts that scan on start.
