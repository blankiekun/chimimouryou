// SPDX-License-Identifier: GPL-3.0-or-later
// chimihook: starts a game, injects LunaHook (LunaTranslator, GPL-3.0) into it and prints every
// text line as one JSON object per line on stdout (UTF-8). A separate program from the desktop app
// (it loads the GPL-3.0 LunaHost64.dll in-process), like the bundled Yomitan.
//
// Usage: chimihook.exe [--locale] [--no-hook] [--script <dir>] [--audio <pipe>] <game.exe>
//        chimihook.exe [--audio <pipe>] --attach <pid>
//        chimihook.exe --list
//   --locale  start the game through Locale Remulator (LRProc.exe, LGPL-3.0, beside this exe) with
//             its "Run in Japanese" profile (Windows: Shift JIS games on any system locale).
//   --no-hook start the game but load no LunaHook (the reader hooks it with their own tool):
//             window, input, audio and exit messages as usual, no text.
//   --script  load chimiscript32/64.dll into the game, which reads the game's packed script into the
//             folder <dir> (native/chimiscript.c); the game stands still meanwhile.
//   --audio   Windows: record the game's sound (its process tree; Windows 10 2004+, else the whole
//             system) as PCM s16le mono 24 kHz into the named pipe <pipe>, for Anki clips.
//   --attach  hook a game that is already running, process <pid>, then as for one started here.
//   --list    print the processes with a visible top-level window, one line
//             {"type":"windows","list":[{pid, title, exe}]}, and exit (what --attach picks from).
// A started process that is a launcher (no window of its own while a process it started has one,
// or it exits with one still running) hands over: that process is the game from then on.
// Commands on stdin, one per line: "insert <hook code>" inserts an H-code or R-code into the game
// (Luna_InsertHookCode), answered by {"type":"hookcode","code","ok"}; "shift 1" keeps Shift from the
// game (Yomitan's scan key, while the pointer is on the overlay's text) until "shift 0";
// "mouse <move|ldown|lup|rdown|rup|wheel> <x> <y> [delta]" posts the scaled view's pointer to the
// game's main window (x/y: its client pixels); "front" brings that window to the front; "view 1"
// (the scaled view is on screen) loads chimicursor32/64.dll into the game, which answers its
// cursor and mouse button questions from the view's pointer until "view 0" (or stdin's end).
// Lines: {"type":"text","thread":{pid,addr,ctx,ctx2,hookcode,name},"sentence":"…"}; also "thread"
// (a new thread), "inject", "connect", "disconnect", "error" {message}, "window" {hwnd, xid, title,
// x, y, width, height, frame, active, minimized} (the game's main window, on change; xid: Wine's X11
// window, else 0; x/y/size: its client area in real screen pixels, which is what a window manager's
// frame holds under Wine; frame {x, y, width, height}: on Windows, the part of the window a capture
// shows, title bar included; active: it is the foreground window), "input" (a click on the game's
// window or a key pressed while it is in front, not modifiers or key repeats: where Anki clips
// start; low-level hooks, which may not fire under every Wine), "audio" {mode:
// "process" | "system" | "none"} (with --audio), "script" {state: "reading" | "done" | "none"} (with
// --script) and "exit" last.
// LunaHost64.dll, LunaHook32/64.dll and inject32.exe sit next to it. Same under Wine and Windows.
#include <initguid.h>
#include <windows.h>
#include <tlhelp32.h>
#include <mmdeviceapi.h>
#include <audioclient.h>
#include <stdint.h>
#include <stdio.h>

typedef struct { DWORD processId; uint64_t addr, ctx, ctx2; } ThreadParam;
typedef void (*ProcessEvent)(DWORD);
typedef void (*ThreadEventE)(const wchar_t *, const char *, ThreadParam, BOOLEAN);
typedef void (*ThreadEvent)(const wchar_t *, const char *, ThreadParam);
typedef void (*OutputCb)(const wchar_t *, const char *, ThreadParam, const wchar_t *);
typedef void (*HostInfo)(int, const wchar_t *);
typedef void (*HookInsert)(DWORD, uint64_t, const wchar_t *);
typedef void (*Embed)(const wchar_t *, ThreadParam);
typedef wchar_t *(*I18N)(const wchar_t *);
typedef void (*EmuInfo)(const wchar_t *, const wchar_t *, const wchar_t *);
typedef void (*StartFn)(ProcessEvent, ProcessEvent, ThreadEventE, ThreadEvent, OutputCb, HostInfo, HookInsert, Embed, I18N, EmuInfo);
typedef void (*SettingsFn)(int, int, int, int, BOOLEAN);
typedef void (*PidFn)(DWORD);
typedef BOOLEAN (*NeedFn)(DWORD);
typedef BOOLEAN (*InsertCodeFn)(DWORD, const wchar_t *);

// LRConfig.xml's "Run in Japanese" profile (the copy LunaTranslator ships).
#define LR_JAPANESE L"688d4946-eed5-4983-9915-a0022f0f759c"

static CRITICAL_SECTION out;

// JSON string body, UTF-8.
static void jstr(const wchar_t *s) {
  putchar('"');
  for (; s && *s; s++) {
    wchar_t c = *s;
    if (c == '"' || c == '\\') printf("\\%c", (char)c);
    else if (c < 0x20) printf("\\u%04x", c);
    else {
      int pair = c >= 0xd800 && c < 0xdc00 && s[1];
      char buf[8]; int n = WideCharToMultiByte(CP_UTF8, 0, s, pair ? 2 : 1, buf, 8, 0, 0);
      fwrite(buf, 1, n, stdout);
      if (pair) s++;
    }
  }
  putchar('"');
}

static void emit(const char *kind, const wchar_t *hookcode, const char *name, ThreadParam tp, const wchar_t *text) {
  EnterCriticalSection(&out);
  wchar_t wname[128]; MultiByteToWideChar(CP_UTF8, 0, name ? name : "", -1, wname, 128);
  printf("{\"type\":\"%s\",\"thread\":{\"pid\":%lu,\"addr\":%llu,\"ctx\":%llu,\"ctx2\":%llu,\"hookcode\":", kind,
         tp.processId, (unsigned long long)tp.addr, (unsigned long long)tp.ctx, (unsigned long long)tp.ctx2);
  jstr(hookcode); printf(",\"name\":"); jstr(wname); printf("}");
  if (text) { printf(",\"sentence\":"); jstr(text); }
  printf("}\n"); fflush(stdout);
  LeaveCriticalSection(&out);
}

static void event(const char *kind, DWORD pid) {
  EnterCriticalSection(&out); printf("{\"type\":\"%s\",\"pid\":%lu}\n", kind, pid); fflush(stdout); LeaveCriticalSection(&out);
}

static void fail(const char *what, DWORD code) {
  EnterCriticalSection(&out);
  printf("{\"type\":\"error\",\"message\":\"%s (error %lu)\"}\n", what, code); fflush(stdout);
  LeaveCriticalSection(&out);
}

static void onConnect(DWORD pid) { event("connect", pid); }
static void onDisconnect(DWORD pid) { event("disconnect", pid); }
static void onCreate(const wchar_t *hc, const char *n, ThreadParam tp, BOOLEAN e) { emit("thread", hc, n, tp, NULL); }
static void onDestroy(const wchar_t *hc, const char *n, ThreadParam tp) {}
static void onOutput(const wchar_t *hc, const char *n, ThreadParam tp, const wchar_t *text) { emit("text", hc, n, tp, text); }
static void onInfo(int type, const wchar_t *log) {}
static void onInsert(DWORD pid, uint64_t addr, const wchar_t *hc) {}
static void onEmbed(const wchar_t *t, ThreadParam tp) {}
static wchar_t *onI18n(const wchar_t *t) { return NULL; }
static void onEmu(const wchar_t *a, const wchar_t *b, const wchar_t *c) {}

static BOOL inject64(HANDLE proc, const wchar_t *dll) {
  SIZE_T size = (wcslen(dll) + 1) * sizeof(wchar_t);
  LPVOID mem = VirtualAllocEx(proc, NULL, size, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE);
  if (!mem || !WriteProcessMemory(proc, mem, dll, size, NULL)) return FALSE;
  HANDLE t = CreateRemoteThread(proc, NULL, 0, (LPTHREAD_START_ROUTINE)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "LoadLibraryW"), mem, 0, NULL);
  if (!t) return FALSE;
  WaitForSingleObject(t, 10000);
  DWORD code = 0; GetExitCodeThread(t, &code); CloseHandle(t);
  return code != 0;
}

static BOOL run(wchar_t *cmd, const wchar_t *cwd, DWORD flags, PROCESS_INFORMATION *pi) {
  STARTUPINFOW si = {sizeof si};
  return CreateProcessW(NULL, cmd, NULL, NULL, FALSE, flags, NULL, cwd, &si, pi);
}

// The game LRProc.exe started (LRProc exits right after): the newest process running <game> that
// started after <since>. NULL after 15 s.
static HANDLE findGame(const wchar_t *game, ULONGLONG since, DWORD *pid) {
  const wchar_t *base = wcsrchr(game, L'\\'); base = base ? base + 1 : game;
  for (int tries = 0; tries < 150; tries++, Sleep(100)) {
    HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    PROCESSENTRY32W pe = {sizeof pe};
    HANDLE found = NULL;
    for (BOOL more = Process32FirstW(snap, &pe); more && !found; more = Process32NextW(snap, &pe)) {
      if (_wcsicmp(pe.szExeFile, base)) continue;
      HANDLE proc = OpenProcess(PROCESS_ALL_ACCESS, FALSE, pe.th32ProcessID);
      if (!proc) continue;
      wchar_t image[MAX_PATH]; DWORD size = MAX_PATH;
      FILETIME created, x1, x2, x3;
      if (QueryFullProcessImageNameW(proc, 0, image, &size) && !_wcsicmp(image, game) &&
          GetProcessTimes(proc, &created, &x1, &x2, &x3) &&
          (((ULONGLONG)created.dwHighDateTime << 32) | created.dwLowDateTime) >= since) {
        found = proc; *pid = pe.th32ProcessID;
      } else CloseHandle(proc);
    }
    CloseHandle(snap);
    if (found) return found;
  }
  return NULL;
}

// The game's process; a launcher's hands over to the game it starts (follow).
static volatile DWORD gamePid;

// A process's main window: its largest visible unowned top-level window.
typedef struct { DWORD pid; HWND hwnd; LONG area; } Found;
static BOOL CALLBACK findWindow(HWND hwnd, LPARAM data) {
  Found *f = (Found *)data;
  DWORD pid; GetWindowThreadProcessId(hwnd, &pid);
  RECT r;
  if (pid != f->pid || !IsWindowVisible(hwnd) || GetWindow(hwnd, GW_OWNER) || !GetWindowRect(hwnd, &r)) return TRUE;
  LONG area = (r.right - r.left) * (r.bottom - r.top);
  if (area > f->area) { f->hwnd = hwnd; f->area = area; }
  return TRUE;
}

static HWND mainWindow(DWORD pid) {
  Found f = {pid, NULL, 0};
  EnumWindows(findWindow, (LPARAM)&f);
  return f.hwnd;
}

static ULONGLONG startedAt(HANDLE proc) {
  FILETIME created, x1, x2, x3;
  if (!GetProcessTimes(proc, &created, &x1, &x2, &x3)) return 0;
  return ((ULONGLONG)created.dwHighDateTime << 32) | created.dwLowDateTime;
}

// A living process <parent> started (or one those started, 4 deep), started after <since> so a
// reused process id isn't taken for a child: the first with a main window, else with <any> the
// newest. NULL when none.
static HANDLE childOf(DWORD parent, ULONGLONG since, BOOL any, DWORD *pid) {
  static PROCESSENTRY32W all[1024];
  int n = 0;
  HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
  all[0].dwSize = sizeof all[0];
  for (BOOL more = Process32FirstW(snap, &all[0]); more && n < 1023;) {
    all[++n].dwSize = sizeof all[0];
    more = Process32NextW(snap, &all[n]);
  }
  CloseHandle(snap);
  DWORD tree[64] = {parent};
  int count = 1, from = 0;
  HANDLE best = NULL; ULONGLONG bestAt = 0;
  for (int depth = 0; depth < 4 && from < count; depth++) {
    int to = count;
    for (int i = 0; i < n && count < 64; i++) {
      BOOL under = FALSE;
      for (int j = from; j < to; j++) under |= all[i].th32ParentProcessID == tree[j];
      if (!under || all[i].th32ProcessID == GetCurrentProcessId()) continue;
      HANDLE proc = OpenProcess(PROCESS_ALL_ACCESS, FALSE, all[i].th32ProcessID);
      ULONGLONG at = proc ? startedAt(proc) : 0;
      if (!proc || at < since || WaitForSingleObject(proc, 0) == WAIT_OBJECT_0) {
        if (proc) CloseHandle(proc);
        continue;
      }
      tree[count++] = all[i].th32ProcessID;
      if (mainWindow(all[i].th32ProcessID)) {
        if (best) CloseHandle(best);
        *pid = all[i].th32ProcessID;
        return proc;
      }
      if (any && at >= bestAt) {
        if (best) CloseHandle(best);
        best = proc; bestAt = at; *pid = all[i].th32ProcessID;
      } else CloseHandle(proc);
    }
    from = to;
  }
  return best;
}

// A launcher hands over: while the started process shows no window, a process it started that does
// (or, once it has exited, the newest one still running) is the game. Up to 10 s without a window.
static HANDLE follow(HANDLE proc, ULONGLONG since) {
  for (int tries = 0; tries < 50 && !mainWindow(gamePid); tries++, Sleep(200)) {
    BOOL ended = WaitForSingleObject(proc, 0) == WAIT_OBJECT_0;
    DWORD pid = 0;
    HANDLE child = childOf(gamePid, since, ended, &pid);
    if (child) {
      CloseHandle(proc);
      proc = child; gamePid = pid; tries = 0;
    } else if (ended) break;
  }
  return proc;
}

// --list: each process with a visible, titled main window (the shell's and this one's left out).
static BOOL CALLBACK listWindow(HWND hwnd, LPARAM data) {
  int *n = (int *)data;
  DWORD pid; GetWindowThreadProcessId(hwnd, &pid);
  wchar_t title[256] = L"";
  if (*n >= 100 || pid == GetCurrentProcessId() || hwnd == GetShellWindow() || hwnd != mainWindow(pid) ||
      !GetWindowTextW(hwnd, title, 256))
    return TRUE;
  wchar_t image[MAX_PATH] = L""; DWORD size = MAX_PATH;
  HANDLE proc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
  if (proc) { QueryFullProcessImageNameW(proc, 0, image, &size); CloseHandle(proc); }
  printf("%s{\"pid\":%lu,\"title\":", (*n)++ ? "," : "", pid);
  jstr(title); printf(",\"exe\":"); jstr(image); printf("}");
  return TRUE;
}

static volatile BOOL keepShift;

// The game's main window, as watchWindow last saw it (the scaled view's commands).
static volatile HWND gameHwnd;
static void inputEvent(void);
static wchar_t hookDir[MAX_PATH]; // this exe's folder: LunaHook, inject32.exe, chimicursor*.dll

// Shared with chimicursor.dll in the game (its Cursor): the view's pointer on the screen, as the
// game sees it and in real pixels.
typedef struct { volatile LONG on, x, y, buttons, realX, realY; } Cursor;
static Cursor *cursor;
static DWORD cursorPid; // the game process chimicursor was loaded into


static BOOL inject64(HANDLE proc, const wchar_t *dll);
static BOOL run(wchar_t *cmd, const wchar_t *cwd, DWORD flags, PROCESS_INFORMATION *pi);

/** LoadLibraryW of <name>32.dll or <name>64.dll from hookDir in process `pid` (by its bitness). */
static BOOL injectInto(DWORD pid, const wchar_t *name, BOOL *wow) {
  HANDLE proc = OpenProcess(PROCESS_ALL_ACCESS, FALSE, pid);
  if (!proc) return FALSE;
  *wow = FALSE; IsWow64Process(proc, wow);
  wchar_t path[MAX_PATH], cmd[2048];
  BOOL ok;
  if (!*wow) { swprintf(path, MAX_PATH, L"%ls\\%ls64.dll", hookDir, name); ok = inject64(proc, path); }
  else {
    // A 32-bit game: a 32-bit helper finds its kernel32's LoadLibraryW, and the DLL beside it.
    swprintf(cmd, 2048, L"\"%ls\\inject32.exe\" %lu %ls", hookDir, pid, name);
    PROCESS_INFORMATION p2;
    ok = run(cmd, NULL, 0, &p2);
    if (ok) { WaitForSingleObject(p2.hProcess, 15000); DWORD c = 1; GetExitCodeProcess(p2.hProcess, &c); ok = c == 0; }
  }
  CloseHandle(proc);
  return ok;
}

/** chimicursor in the game, once per game process; false if it couldn't be loaded. */
static BOOL loadCursor(void) {
  DWORD pid = gamePid;
  if (cursor && cursorPid == pid) return TRUE;
  wchar_t name[64];
  swprintf(name, 64, L"Local\\chimicursor-%lu", pid);
  HANDLE map = CreateFileMappingW(INVALID_HANDLE_VALUE, NULL, PAGE_READWRITE, 0, sizeof(Cursor), name);
  if (!map) return FALSE;
  Cursor *next = MapViewOfFile(map, FILE_MAP_WRITE, 0, 0, sizeof(Cursor));
  BOOL wow;
  if (!next || !injectInto(pid, L"chimicursor", &wow)) return FALSE;
  cursor = next; cursorPid = pid;
  return TRUE;
}


// The view's buttons the game has as held (MK_*), and where they were last.
static WPARAM held;
static LPARAM heldAt;

static void viewCommand(BOOL on) {
  if (on && !loadCursor()) {
    EnterCriticalSection(&out); printf("{\"type\":\"error\",\"message\":\"chimicursor not loaded\"}\n"); fflush(stdout); LeaveCriticalSection(&out);
  }
  // Left mid-press, the release went elsewhere: without one the game keeps the button held.
  if (!on && held) {
    if (held & MK_LBUTTON) PostMessageW(gameHwnd, WM_LBUTTONUP, held & MK_RBUTTON, heldAt);
    if (held & MK_RBUTTON) PostMessageW(gameHwnd, WM_RBUTTONUP, 0, heldAt);
    held = 0;
  }
  if (cursor) {
    cursor->buttons = 0;
    cursor->on = on;
  }
}

// The scaled view (desktop scaler.js) draws the game elsewhere and bigger, so its pointer is
// posted to the game as messages. Games that read the cursor (GetCursorPos, DirectInput) see the
// real one instead: shortcut: posted messages only, a SendInput path if such VNs need it.
static void mouseCommand(const char *args) {
  char kind[8]; int x, y, delta = 0;
  HWND hwnd = gameHwnd;
  if (!hwnd || sscanf(args, "%7s %d %d %d", kind, &x, &y, &delta) < 3) return;
  LPARAM at = heldAt = MAKELPARAM(x, y);
  if (cursor && cursorPid == gamePid) {
    POINT p = {x, y}; ClientToScreen(hwnd, &p);
    cursor->realX = p.x; cursor->realY = p.y;
    // Most VNs aren't DPI aware: on a scaled display Windows gives them the cursor in its own
    // smaller pixels (it converts the messages posted below by itself).
    PhysicalToLogicalPointForPerMonitorDPI(hwnd, &p);
    cursor->x = p.x; cursor->y = p.y;
    if (!strcmp(kind, "ldown")) cursor->buttons |= 1;
    else if (!strcmp(kind, "lup")) cursor->buttons &= ~1;
    else if (!strcmp(kind, "rdown")) cursor->buttons |= 2;
    else if (!strcmp(kind, "rup")) cursor->buttons &= ~2;
  }
  if (!strcmp(kind, "move")) PostMessageW(hwnd, WM_MOUSEMOVE, held, at);
  else if (!strcmp(kind, "ldown")) { held |= MK_LBUTTON; PostMessageW(hwnd, WM_LBUTTONDOWN, held, at); inputEvent(); }
  else if (!strcmp(kind, "lup")) { held &= ~MK_LBUTTON; PostMessageW(hwnd, WM_LBUTTONUP, held, at); }
  else if (!strcmp(kind, "rdown")) { held |= MK_RBUTTON; PostMessageW(hwnd, WM_RBUTTONDOWN, held, at); }
  else if (!strcmp(kind, "rup")) { held &= ~MK_RBUTTON; PostMessageW(hwnd, WM_RBUTTONUP, held, at); }
  else if (!strcmp(kind, "wheel")) {
    POINT p = {x, y}; ClientToScreen(hwnd, &p); // the wheel's point is in screen pixels
    PostMessageW(hwnd, WM_MOUSEWHEEL, MAKEWPARAM(held, (short)delta), MAKELPARAM(p.x, p.y));
  }
}

// Main's commands, one per line on stdin: "insert <hook code>", "shift 0|1", "mouse …", "front",
// "view 0|1".
// host: NULL with --no-hook.
static DWORD WINAPI readCommands(LPVOID host) {
  InsertCodeFn insert = host ? (InsertCodeFn)GetProcAddress((HMODULE)host, "Luna_InsertHookCode") : NULL;
  char line[2048];
  while (fgets(line, sizeof line, stdin)) {
    line[strcspn(line, "\r\n")] = 0;
    wchar_t code[1024];
    if (!strncmp(line, "shift ", 6)) keepShift = line[6] == '1';
    if (!strncmp(line, "mouse ", 6)) mouseCommand(line + 6);
    if (!strcmp(line, "front") && gameHwnd) SetForegroundWindow(gameHwnd);
    if (!strncmp(line, "view ", 5)) viewCommand(line[5] == '1');
    if (strncmp(line, "insert ", 7) || !MultiByteToWideChar(CP_UTF8, 0, line + 7, -1, code, 1024)) continue;
    BOOL ok = insert && insert(gamePid, code);
    EnterCriticalSection(&out);
    printf("{\"type\":\"hookcode\",\"ok\":%s,\"code\":", ok ? "true" : "false"); jstr(code); printf("}\n"); fflush(stdout);
    LeaveCriticalSection(&out);
  }
  // The app is gone: the game back where it was.
  viewCommand(FALSE);
  return 0;
}

// What Chromium's window capture shows of a window on Windows (WebRTC's GetCroppedWindowRect): all of
// it, less the size frame of one that can be resized (its see-through border).
static RECT capturedRect(HWND hwnd) {
  RECT r; GetWindowRect(hwnd, &r);
  if (GetWindowLongW(hwnd, GWL_STYLE) & WS_THICKFRAME) {
    int x = GetSystemMetrics(SM_CXSIZEFRAME), y = GetSystemMetrics(SM_CYSIZEFRAME);
    r.left += x; r.right -= x; r.bottom -= y;
    r.top += GetSystemMetrics(SM_CYBORDER);
  }
  return r;
}

// Says where the game's window is whenever it changes (screenshots for Anki, the overlay), every
// 0.1 s so the overlay follows a moved window.
static DWORD WINAPI watchWindow(LPVOID unused) {
  HWND lastHwnd = NULL; wchar_t lastTitle[256] = L""; RECT last = {0}, lastFrame = {0};
  BOOL lastActive = -1, lastMin = -1;
  for (;; Sleep(100)) {
    Found f = {gamePid, NULL, 0};
    EnumWindows(findWindow, (LPARAM)&f);
    if (!f.hwnd) continue;
    gameHwnd = f.hwnd;
    wchar_t title[256] = L""; GetWindowTextW(f.hwnd, title, 256);
    RECT r; GetClientRect(f.hwnd, &r);
    MapWindowPoints(f.hwnd, NULL, (POINT *)&r, 2);
    RECT frame = capturedRect(f.hwnd);
    BOOL active = GetForegroundWindow() == f.hwnd, minimized = IsIconic(f.hwnd);
    if (f.hwnd == lastHwnd && EqualRect(&r, &last) && EqualRect(&frame, &lastFrame) &&
        active == lastActive && minimized == lastMin && !wcscmp(title, lastTitle)) continue;
    lastHwnd = f.hwnd; last = r; lastFrame = frame;
    lastActive = active; lastMin = minimized; wcscpy(lastTitle, title);
    // winex11's X window for this HWND (absent on Windows).
    ULONGLONG xid = (ULONGLONG)(UINT_PTR)GetPropA(f.hwnd, "__wine_x11_whole_window");
    EnterCriticalSection(&out);
    printf("{\"type\":\"window\",\"hwnd\":%llu,\"xid\":%llu,\"title\":", (ULONGLONG)(UINT_PTR)f.hwnd, xid);
    jstr(title);
    printf(",\"frame\":{\"x\":%ld,\"y\":%ld,\"width\":%ld,\"height\":%ld}", frame.left, frame.top,
           frame.right - frame.left, frame.bottom - frame.top);
    printf(",\"x\":%ld,\"y\":%ld,\"width\":%ld,\"height\":%ld,\"active\":%s,\"minimized\":%s}\n", r.left, r.top,
           r.right - r.left, r.bottom - r.top, active ? "true" : "false", minimized ? "true" : "false");
    fflush(stdout);
    LeaveCriticalSection(&out);
  }
  return 0;
}

// Clicks and keys in the game, for where each line's sound starts (game-media.js).
static void inputEvent(void) {
  EnterCriticalSection(&out); printf("{\"type\":\"input\"}\n"); fflush(stdout); LeaveCriticalSection(&out);
}

static BOOL ofGame(HWND hwnd) {
  DWORD pid = 0;
  if (hwnd) GetWindowThreadProcessId(GetAncestor(hwnd, GA_ROOT), &pid);
  return pid && pid == gamePid;
}

static LRESULT CALLBACK mouseHook(int code, WPARAM w, LPARAM l) {
  // The window under the pointer: a click on the overlay above the game isn't the game's.
  if (code == HC_ACTION && w == WM_LBUTTONDOWN && ofGame(WindowFromPoint(((MSLLHOOKSTRUCT *)l)->pt))) inputEvent();
  return CallNextHookEx(NULL, code, w, l);
}

static BOOL keyHeld[256], keyKept[256];
static LRESULT CALLBACK keyHook(int code, WPARAM w, LPARAM l) {
  if (code == HC_ACTION) {
    DWORD vk = ((KBDLLHOOKSTRUCT *)l)->vkCode & 0xff;
    BOOL down = w == WM_KEYDOWN || w == WM_SYSKEYDOWN;
    // Modifiers are Yomitan's scan keys (and Ctrl a game's skip), held keys repeat.
    BOOL modifier = vk == VK_SHIFT || vk == VK_LSHIFT || vk == VK_RSHIFT || vk == VK_CONTROL || vk == VK_LCONTROL ||
                    vk == VK_RCONTROL || vk == VK_MENU || vk == VK_LMENU || vk == VK_RMENU || vk == VK_LWIN || vk == VK_RWIN;
    if (down && !keyHeld[vk] && !modifier && ofGame(GetForegroundWindow())) inputEvent();
    // A Shift pressed over the overlay's text stays from the game to its release, one the game
    // already has isn't taken from it. Under Wine the overlay still sees it: it's the X server's.
    if (down && !keyHeld[vk])
      keyKept[vk] = keepShift && (vk == VK_SHIFT || vk == VK_LSHIFT || vk == VK_RSHIFT) && ofGame(GetForegroundWindow());
    keyHeld[vk] = down;
    if (keyKept[vk]) return 1;
  }
  return CallNextHookEx(NULL, code, w, l);
}

// Low-level hooks run on the thread that set them, which needs a message loop.
static DWORD WINAPI watchInput(LPVOID unused) {
  SetWindowsHookExW(WH_MOUSE_LL, mouseHook, GetModuleHandleW(NULL), 0);
  SetWindowsHookExW(WH_KEYBOARD_LL, keyHook, GetModuleHandleW(NULL), 0);
  MSG msg;
  while (GetMessageW(&msg, NULL, 0, 0) > 0) DispatchMessageW(&msg);
  return 0;
}

// Process loopback (audioclientactivationparams.h, Windows 10 2004+), declared here: older
// mingw-w64 headers lack it.
typedef struct { DWORD ActivationType; DWORD TargetProcessId; DWORD ProcessLoopbackMode; } LoopbackParams;
typedef HRESULT (WINAPI *ActivateFn)(LPCWSTR, REFIID, PROPVARIANT *, IActivateAudioInterfaceCompletionHandler *, IActivateAudioInterfaceAsyncOperation **);
static const GUID agileObject = {0x94ea2b94, 0xe9cc, 0x49e0, {0xc0, 0xff, 0xee, 0x64, 0xca, 0x8f, 0x5b, 0x90}};

typedef struct { IActivateAudioInterfaceCompletionHandler iface; HANDLE done; } Handler;
static HRESULT STDMETHODCALLTYPE hQuery(IActivateAudioInterfaceCompletionHandler *self, REFIID riid, void **obj) {
  if (IsEqualIID(riid, &IID_IUnknown) || IsEqualIID(riid, &IID_IActivateAudioInterfaceCompletionHandler) || IsEqualIID(riid, &agileObject)) {
    *obj = self; return S_OK;
  }
  *obj = NULL; return E_NOINTERFACE;
}
static ULONG STDMETHODCALLTYPE hRef(IActivateAudioInterfaceCompletionHandler *self) { return 1; } // static lifetime
static HRESULT STDMETHODCALLTYPE hDone(IActivateAudioInterfaceCompletionHandler *self, IActivateAudioInterfaceAsyncOperation *op) {
  SetEvent(((Handler *)self)->done); return S_OK;
}
static IActivateAudioInterfaceCompletionHandlerVtbl handlerVtbl = {hQuery, hRef, hRef, hDone};

// The game's process tree's sound, or NULL (before Windows 10 2004).
static IAudioClient *processClient(void) {
  HMODULE mm = LoadLibraryW(L"Mmdevapi.dll");
  ActivateFn activate = mm ? (ActivateFn)GetProcAddress(mm, "ActivateAudioInterfaceAsync") : NULL;
  if (!activate) return NULL;
  LoopbackParams params = {1 /* PROCESS_LOOPBACK */, gamePid, 0 /* INCLUDE_TARGET_PROCESS_TREE */};
  PROPVARIANT pv; PropVariantInit(&pv);
  pv.vt = VT_BLOB; pv.blob.cbSize = sizeof params; pv.blob.pBlobData = (BYTE *)&params;
  static Handler handler = {{&handlerVtbl}, NULL};
  handler.done = CreateEventW(NULL, FALSE, FALSE, NULL);
  IActivateAudioInterfaceAsyncOperation *op = NULL;
  IAudioClient *client = NULL;
  if (SUCCEEDED(activate(L"VAD\\Process_Loopback", &IID_IAudioClient, &pv, &handler.iface, &op)) &&
      WaitForSingleObject(handler.done, 5000) == WAIT_OBJECT_0) {
    HRESULT hr; IUnknown *unk = NULL;
    if (SUCCEEDED(op->lpVtbl->GetActivateResult(op, &hr, &unk)) && SUCCEEDED(hr) && unk) {
      unk->lpVtbl->QueryInterface(unk, &IID_IAudioClient, (void **)&client);
      unk->lpVtbl->Release(unk);
    }
  }
  if (op) op->lpVtbl->Release(op);
  return client;
}

// The whole system's sound: the default output's loopback.
static IAudioClient *systemClient(void) {
  IMMDeviceEnumerator *en = NULL; IMMDevice *dev = NULL; IAudioClient *client = NULL;
  if (SUCCEEDED(CoCreateInstance(&CLSID_MMDeviceEnumerator, NULL, CLSCTX_ALL, &IID_IMMDeviceEnumerator, (void **)&en)) &&
      SUCCEEDED(en->lpVtbl->GetDefaultAudioEndpoint(en, eRender, eConsole, &dev)))
    dev->lpVtbl->Activate(dev, &IID_IAudioClient, CLSCTX_ALL, NULL, (void **)&client);
  if (dev) dev->lpVtbl->Release(dev);
  if (en) en->lpVtbl->Release(en);
  return client;
}

static void audioMode(const char *mode) {
  EnterCriticalSection(&out); printf("{\"type\":\"audio\",\"mode\":\"%s\"}\n", mode); fflush(stdout); LeaveCriticalSection(&out);
}

// Records the game's sound into the pipe (main's rolling buffer) until the pipe closes.
static DWORD WINAPI recordAudio(LPVOID pipeName) {
  CoInitializeEx(NULL, COINIT_MULTITHREADED);
  WAVEFORMATEX fmt = {WAVE_FORMAT_PCM, 1, 24000, 48000, 2, 16, 0};
  DWORD flags = AUDCLNT_STREAMFLAGS_LOOPBACK | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
  const char *mode = "process";
  IAudioClient *client = processClient();
  if (!client || FAILED(client->lpVtbl->Initialize(client, AUDCLNT_SHAREMODE_SHARED, flags, 2000000, 0, &fmt, NULL))) {
    if (client) client->lpVtbl->Release(client);
    mode = "system";
    client = systemClient();
    if (client && FAILED(client->lpVtbl->Initialize(client, AUDCLNT_SHAREMODE_SHARED, flags, 2000000, 0, &fmt, NULL))) {
      client->lpVtbl->Release(client); client = NULL;
    }
  }
  IAudioCaptureClient *capture = NULL;
  HANDLE pipe = INVALID_HANDLE_VALUE;
  if (client && SUCCEEDED(client->lpVtbl->GetService(client, &IID_IAudioCaptureClient, (void **)&capture)))
    pipe = CreateFileW((wchar_t *)pipeName, GENERIC_WRITE, 0, NULL, OPEN_EXISTING, 0, NULL);
  if (pipe == INVALID_HANDLE_VALUE || FAILED(client->lpVtbl->Start(client))) { audioMode("none"); return 0; }
  audioMode(mode);
  static short silence[24000];
  for (BOOL ok = TRUE; ok; Sleep(20)) {
    UINT32 frames;
    while (ok && SUCCEEDED(capture->lpVtbl->GetNextPacketSize(capture, &frames)) && frames) {
      BYTE *data; DWORD bufFlags, written;
      if (FAILED(capture->lpVtbl->GetBuffer(capture, &data, &frames, &bufFlags, NULL, NULL))) break;
      // Packets are at most the 0.2 s buffer (4800 frames).
      ok = WriteFile(pipe, bufFlags & AUDCLNT_BUFFERFLAGS_SILENT ? (BYTE *)silence : data, frames * 2, &written, NULL);
      capture->lpVtbl->ReleaseBuffer(capture, frames);
    }
  }
  client->lpVtbl->Stop(client);
  CloseHandle(pipe);
  return 0;
}

// --script: tells when chimiscript starts reading and when it has finished (its files in <dir>).
static DWORD WINAPI watchScript(LPVOID dir) {
  static const char *const files[] = {"list.txt", "done", "none"}, *const states[] = {"reading", "done", "none"};
  for (BOOL said = FALSE;; Sleep(200)) {
    for (int i = said ? 1 : 0; i < 3; i++) {
      wchar_t path[MAX_PATH + 16]; swprintf(path, MAX_PATH + 16, L"%ls\\%hs", (wchar_t *)dir, files[i]);
      if (GetFileAttributesW(path) == INVALID_FILE_ATTRIBUTES) continue;
      EnterCriticalSection(&out); printf("{\"type\":\"script\",\"state\":\"%s\"}\n", states[i]); fflush(stdout); LeaveCriticalSection(&out);
      if (i) return 0;
      said = TRUE;
    }
  }
}

int wmain(int argc, wchar_t **argv) {
  // Window places in real pixels: without it Windows gives them divided by the display's scale.
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  int arg = 1;
  BOOL locale = FALSE, hook = TRUE; wchar_t *audioPipe = NULL, *script = NULL; DWORD attach = 0;
  if (argc == 2 && !wcscmp(argv[1], L"--list")) {
    int n = 0;
    printf("{\"type\":\"windows\",\"list\":[");
    EnumWindows(listWindow, (LPARAM)&n);
    printf("]}\n");
    return 0;
  }
  for (; arg < argc - 1; arg++) {
    if (!wcscmp(argv[arg], L"--locale")) locale = TRUE;
    else if (!wcscmp(argv[arg], L"--no-hook")) hook = FALSE;
    else if (!wcscmp(argv[arg], L"--script") && arg + 2 < argc) script = argv[++arg];
    else if (!wcscmp(argv[arg], L"--audio") && arg + 2 < argc) audioPipe = argv[++arg];
    else if (!wcscmp(argv[arg], L"--attach") && arg + 2 == argc) attach = wcstoul(argv[++arg], NULL, 10);
    else break;
  }
  if (attach ? arg != argc : arg != argc - 1) {
    fprintf(stderr, "usage: chimihook [--locale] [--no-hook] [--script dir] [--audio pipe] game.exe | [--audio pipe] --attach pid | --list\n");
    return 2;
  }
  InitializeCriticalSection(&out);
  wchar_t dir[MAX_PATH]; GetModuleFileNameW(NULL, dir, MAX_PATH); *wcsrchr(dir, L'\\') = 0;
  wcscpy(hookDir, dir);
  wchar_t path[MAX_PATH]; swprintf(path, MAX_PATH, L"%ls\\LunaHost64.dll", dir);
  HMODULE host = NULL;
  if (hook) {
    host = LoadLibraryW(path);
    if (!host) { fail("LunaHost64.dll didn't load", GetLastError()); return 1; }
    ((SettingsFn)GetProcAddress(host, "Luna_Settings"))(500, 932, 3000, 1000000, TRUE);
    ((StartFn)GetProcAddress(host, "Luna_Start"))(onConnect, onDisconnect, onCreate, onDestroy, onOutput, onInfo, onInsert, onEmbed, onI18n, onEmu);
  }

  wchar_t cmd[2048];
  HANDLE proc; DWORD pid;
  FILETIME now; GetSystemTimeAsFileTime(&now);
  ULONGLONG since = (((ULONGLONG)now.dwHighDateTime << 32) | now.dwLowDateTime) - 10000000; // 1 s slack
  wchar_t game[MAX_PATH], gameDir[MAX_PATH];
  if (!attach) {
    // The game starts in its own folder, as a launcher would.
    GetFullPathNameW(argv[arg], MAX_PATH, game, NULL);
    wcscpy(gameDir, game); *wcsrchr(gameDir, L'\\') = 0;
  }
  BOOL wow;
  if (script) SetEnvironmentVariableW(L"CHIMI_SCRIPT_DIR", script); // the game inherits it
  if (attach) {
    proc = OpenProcess(PROCESS_ALL_ACCESS, FALSE, attach);
    if (!proc) { fail("The game isn't running any more", GetLastError()); return 1; }
    pid = attach;
  } else if (locale) {
    swprintf(cmd, 2048, L"\"%ls\\LRProc.exe\" " LR_JAPANESE L" \"%ls\"", dir, game);
    PROCESS_INFORMATION lr;
    if (!run(cmd, gameDir, 0, &lr)) { fail("Locale Remulator didn't start", GetLastError()); return 1; }
    CloseHandle(lr.hThread); CloseHandle(lr.hProcess);
    proc = findGame(game, since, &pid);
    if (!proc) { fail("The game didn't start through Locale Remulator", 0); return 1; }
    if (script) injectInto(pid, L"chimiscript", &wow);
  } else {
    PROCESS_INFORMATION pi;
    swprintf(cmd, 2048, L"\"%ls\"", game);
    if (!run(cmd, gameDir, script ? CREATE_SUSPENDED : 0, &pi)) { fail("The game didn't start", GetLastError()); return 1; }
    if (script) { injectInto(pi.dwProcessId, L"chimiscript", &wow); ResumeThread(pi.hThread); }
    CloseHandle(pi.hThread); proc = pi.hProcess; pid = pi.dwProcessId;
  }
  gamePid = pid;
  // Started at once: the sound from the game's first moments is kept too. shortcut: a launcher's
  // process tree is recorded, which may lose a game whose launcher exits; restart it on follow if so.
  if (audioPipe) CloseHandle(CreateThread(NULL, 0, recordAudio, audioPipe, 0, NULL));
  CloseHandle(CreateThread(NULL, 0, watchWindow, NULL, 0, NULL));
  CloseHandle(CreateThread(NULL, 0, watchInput, NULL, 0, NULL));
  if (!attach) {
    WaitForInputIdle(proc, 5000);
    Sleep(300);
    proc = follow(proc, since);
    // A launcher handed over: the game itself, a little late.
    if (script && pid != gamePid) injectInto(gamePid, L"chimiscript", &wow);
    pid = gamePid;
  }
  if (script) CloseHandle(CreateThread(NULL, 0, watchScript, script, 0, NULL));

  if (hook) ((PidFn)GetProcAddress(host, "Luna_ConnectProcess"))(pid);
  if (hook && ((NeedFn)GetProcAddress(host, "Luna_CheckIfNeedInject"))(pid)) {
    BOOL wow = FALSE;
    BOOL ok = injectInto(pid, L"LunaHook", &wow);
    EnterCriticalSection(&out);
    printf("{\"type\":\"inject\",\"pid\":%lu,\"bits\":%d,\"ok\":%s}\n", pid, wow ? 32 : 64, ok ? "true" : "false"); fflush(stdout);
    LeaveCriticalSection(&out);
  }
  CloseHandle(CreateThread(NULL, 0, readCommands, host, 0, NULL));
  WaitForSingleObject(proc, INFINITE);
  Sleep(800); // last lines flush
  EnterCriticalSection(&out); printf("{\"type\":\"exit\"}\n"); fflush(stdout); LeaveCriticalSection(&out);
  return 0;
}
