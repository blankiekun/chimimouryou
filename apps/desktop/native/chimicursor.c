// SPDX-License-Identifier: GPL-3.0-or-later
// chimicursor: loaded into a game by chimihook once the desktop app's scaled view (scaler.js)
// shows it. The view draws the game elsewhere and bigger, so the real pointer is never over the
// game: while the view is on, the game's GetCursorPos / GetPhysicalCursorPos and the mouse
// buttons' GetAsyncKeyState / GetKeyState answer from the view's pointer, which chimihook keeps
// in the shared section "Local\chimicursor-<game pid>" (Cursor below). Off: the real answers.
// Hooked by patching the imports of the game's own modules (not Windows' or Wine's), so nothing
// of the system is rewritten; a module loaded later, or a function found by GetProcAddress, keeps
// the real one (chimihook also posts the view's clicks as window messages).
// Built 32- and 64-bit beside chimihook (scripts/fetch-lunahook.sh). Same under Wine and Windows.
#include <windows.h>
#include <tlhelp32.h>
#include <stdio.h>

// Written by chimihook: on (1 while the view shows the game), where the view's pointer is in
// screen pixels, and its buttons (1 left, 2 right).
typedef struct { volatile LONG on, x, y, buttons; } Cursor;
static Cursor *cursor;

static BOOL(WINAPI *realCursorPos)(POINT *);
static BOOL(WINAPI *realPhysicalCursorPos)(POINT *);
static SHORT(WINAPI *realAsyncKey)(int);
static SHORT(WINAPI *realKeyState)(int);

static BOOL viewOn(void) { return cursor && cursor->on; }

static BOOL WINAPI cursorPos(POINT *pt) {
  if (!viewOn() || !pt) return realCursorPos(pt);
  pt->x = cursor->x; pt->y = cursor->y;
  return TRUE;
}

static BOOL WINAPI physicalCursorPos(POINT *pt) {
  if (!viewOn() || !pt) return realPhysicalCursorPos(pt);
  pt->x = cursor->x; pt->y = cursor->y;
  return TRUE;
}

/** The view's button for a virtual key, or 0 for any other key. */
static LONG button(int vk) { return vk == VK_LBUTTON ? 1 : vk == VK_RBUTTON ? 2 : 0; }

static SHORT WINAPI asyncKey(int vk) {
  if (!viewOn() || !button(vk)) return realAsyncKey(vk);
  return cursor->buttons & button(vk) ? (SHORT)0x8000 : 0;
}

static SHORT WINAPI keyState(int vk) {
  if (!viewOn() || !button(vk)) return realKeyState(vk);
  return cursor->buttons & button(vk) ? (SHORT)0xFF80 : 0;
}

/** Points the import table entries of `base` that hold a real function at its hook. */
static void patchImports(BYTE *base) {
  IMAGE_DOS_HEADER *dos = (IMAGE_DOS_HEADER *)base;
  if (dos->e_magic != IMAGE_DOS_SIGNATURE) return;
  IMAGE_NT_HEADERS *nt = (IMAGE_NT_HEADERS *)(base + dos->e_lfanew);
  IMAGE_DATA_DIRECTORY dir = nt->OptionalHeader.DataDirectory[IMAGE_DIRECTORY_ENTRY_IMPORT];
  if (!dir.VirtualAddress) return;
  const struct { void *real, *hook; } pairs[] = {
    {realCursorPos, cursorPos},
    {realPhysicalCursorPos, physicalCursorPos},
    {realAsyncKey, asyncKey},
    {realKeyState, keyState},
  };
  for (IMAGE_IMPORT_DESCRIPTOR *d = (IMAGE_IMPORT_DESCRIPTOR *)(base + dir.VirtualAddress); d->Name; d++) {
    // By address, so api-set names and ordinals count too.
    for (IMAGE_THUNK_DATA *t = (IMAGE_THUNK_DATA *)(base + d->FirstThunk); t->u1.Function; t++) {
      for (int i = 0; i < 4; i++) {
        if (!pairs[i].real || (void *)t->u1.Function != pairs[i].real) continue;
        DWORD was;
        if (!VirtualProtect(&t->u1.Function, sizeof t->u1.Function, PAGE_READWRITE, &was)) continue;
        t->u1.Function = (ULONG_PTR)pairs[i].hook;
        VirtualProtect(&t->u1.Function, sizeof t->u1.Function, was, &was);
      }
    }
  }
}

/** The game's own modules: not this one, and none under the Windows folder (Wine's or Windows'). */
static DWORD WINAPI hookGame(LPVOID self) {
  wchar_t name[64];
  swprintf(name, 64, L"Local\\chimicursor-%lu", GetCurrentProcessId());
  HANDLE map = OpenFileMappingW(FILE_MAP_READ, FALSE, name);
  if (!map) return 1;
  cursor = MapViewOfFile(map, FILE_MAP_READ, 0, 0, sizeof(Cursor));
  if (!cursor) return 1;
  HMODULE user32 = GetModuleHandleW(L"user32.dll");
  realCursorPos = (void *)GetProcAddress(user32, "GetCursorPos");
  realPhysicalCursorPos = (void *)GetProcAddress(user32, "GetPhysicalCursorPos");
  realAsyncKey = (void *)GetProcAddress(user32, "GetAsyncKeyState");
  realKeyState = (void *)GetProcAddress(user32, "GetKeyState");
  wchar_t windows[MAX_PATH];
  UINT windowsLength = GetWindowsDirectoryW(windows, MAX_PATH);
  HANDLE snap = CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, 0);
  if (snap == INVALID_HANDLE_VALUE) return 1;
  MODULEENTRY32W m = {sizeof m};
  for (BOOL more = Module32FirstW(snap, &m); more; more = Module32NextW(snap, &m)) {
    if (m.hModule == (HMODULE)self) continue;
    if (windowsLength && !_wcsnicmp(m.szExePath, windows, windowsLength)) continue;
    patchImports(m.modBaseAddr);
  }
  CloseHandle(snap);
  return 0;
}

BOOL WINAPI DllMain(HINSTANCE self, DWORD reason, LPVOID unused) {
  // The work waits for the loader lock in its own thread.
  if (reason == DLL_PROCESS_ATTACH) CloseHandle(CreateThread(NULL, 0, hookGame, self, 0, NULL));
  return TRUE;
}
