// SPDX-License-Identifier: GPL-3.0-or-later
// chimicursor: loaded into a game by chimihook once the desktop app's scaled view (scaler.js)
// shows it. The view draws the game elsewhere and bigger, so the real pointer is never over the
// game: while the view is on, the game's GetCursorPos / GetPhysicalCursorPos and the mouse
// buttons' GetAsyncKeyState / GetKeyState / GetKeyboardState answer from the view's pointer, which chimihook keeps
// in the shared section "Local\chimicursor-<game pid>" (Cursor below). Off: the real answers.
// Hooked by patching the imports of the game's own modules (not Windows' or Wine's), so nothing
// of the system is rewritten; a module loaded later, or a function found by GetProcAddress, keeps
// the real one (chimihook also posts the view's clicks as window messages).
// Built 32- and 64-bit beside chimihook (scripts/fetch-lunahook.sh). Same under Wine and Windows.
#define INITGUID
#define DIRECTINPUT_VERSION 0x0800
#include <windows.h>
#include <dinput.h>
#include <tlhelp32.h>
#include <stdio.h>

// Written by chimihook: on (1 while the view shows the game), where the view's pointer is on the
// screen as the game sees it (x, y: divided by the display's scale for a game that isn't DPI aware)
// and in real pixels (realX, realY), and its buttons (1 left, 2 right).
typedef struct { volatile LONG on, x, y, buttons, realX, realY; } Cursor;
static Cursor *cursor;

static BOOL(WINAPI *realCursorPos)(POINT *);
static BOOL(WINAPI *realPhysicalCursorPos)(POINT *);
static SHORT(WINAPI *realAsyncKey)(int);
static SHORT(WINAPI *realKeyState)(int);
static BOOL(WINAPI *realKeyboardState)(BYTE *);

static BOOL viewOn(void) { return cursor && cursor->on; }

static BOOL WINAPI cursorPos(POINT *pt) {
  if (!viewOn() || !pt) return realCursorPos(pt);
  pt->x = cursor->x; pt->y = cursor->y;
  return TRUE;
}

static BOOL WINAPI physicalCursorPos(POINT *pt) {
  if (!viewOn() || !pt) return realPhysicalCursorPos(pt);
  pt->x = cursor->realX; pt->y = cursor->realY;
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

// The whole key table, the mouse buttons in it (Xuse's engine, 最果てのイマ, reads only this).
static BOOL WINAPI keyboardState(BYTE *keys) {
  BOOL ok = realKeyboardState(keys);
  if (!ok || !viewOn() || !keys) return ok;
  for (int vk = VK_LBUTTON; vk <= VK_RBUTTON; vk++)
    keys[vk] = (keys[vk] & 1) | (cursor->buttons & button(vk) ? 0x80 : 0);
  return ok;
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
    {realKeyboardState, keyboardState},
  };
  for (IMAGE_IMPORT_DESCRIPTOR *d = (IMAGE_IMPORT_DESCRIPTOR *)(base + dir.VirtualAddress); d->Name; d++) {
    // By address, so api-set names and ordinals count too.
    for (IMAGE_THUNK_DATA *t = (IMAGE_THUNK_DATA *)(base + d->FirstThunk); t->u1.Function; t++) {
      for (size_t i = 0; i < sizeof pairs / sizeof *pairs; i++) {
        if (!pairs[i].real || (void *)t->u1.Function != pairs[i].real) continue;
        DWORD was;
        if (!VirtualProtect(&t->u1.Function, sizeof t->u1.Function, PAGE_READWRITE, &was)) continue;
        t->u1.Function = (ULONG_PTR)pairs[i].hook;
        VirtualProtect(&t->u1.Function, sizeof t->u1.Function, was, &was);
      }
    }
  }
}

// DirectInput's mouse (dinput8.dll), which many engines read the buttons from: a device's
// GetDeviceState / GetDeviceData / Acquire, hooked in its class's table of functions (shared by
// every device of the class, so the mouse is told apart by its type). Found by making a mouse of
// our own, for the A and W interfaces both. While the view is on: the view's buttons in place of
// the real ones (the real pointer is on the view), and a mouse that couldn't be acquired (the
// game not in front) reads as acquired, with no motion.
// shortcut: only when the game loaded dinput8 before the view first showed; hook
// DirectInput8Create too if a game loads it later.
typedef struct {
  void **table;
  HRESULT(WINAPI *acquire)(void *);
  HRESULT(WINAPI *state)(void *, DWORD, void *);
  HRESULT(WINAPI *data)(void *, DWORD, DIDEVICEOBJECTDATA *, DWORD *, DWORD);
} Device;
static Device devices[2];

static Device *device(void *dev) {
  for (int i = 0; i < 2; i++)
    if (devices[i].table == *(void ***)dev) return &devices[i];
  return &devices[0];
}

static BOOL isMouse(void *dev) {
  static void *last;
  static BOOL lastMouse;
  if (dev == last) return lastMouse;
  DIDEVCAPS caps = {sizeof caps};
  HRESULT(WINAPI *capabilities)(void *, DIDEVCAPS *) = (*(void ***)dev)[3];
  lastMouse = SUCCEEDED(capabilities(dev, &caps)) && GET_DIDEVICE_TYPE(caps.dwDevType) == DI8DEVTYPE_MOUSE;
  last = dev;
  return lastMouse;
}

static BOOL unacquired(HRESULT hr) {
  return hr == DIERR_NOTACQUIRED || hr == DIERR_INPUTLOST || hr == DIERR_OTHERAPPHASPRIO;
}

static HRESULT WINAPI deviceAcquire(void *dev) {
  HRESULT hr = device(dev)->acquire(dev);
  return unacquired(hr) && viewOn() && isMouse(dev) ? DI_OK : hr;
}

static HRESULT WINAPI deviceState(void *dev, DWORD size, void *data) {
  HRESULT hr = device(dev)->state(dev, size, data);
  if (!viewOn() || !data || (size != sizeof(DIMOUSESTATE) && size != sizeof(DIMOUSESTATE2)) || !isMouse(dev))
    return hr;
  if (unacquired(hr)) { memset(data, 0, size); hr = DI_OK; }
  if (FAILED(hr)) return hr;
  DIMOUSESTATE *mouse = data;
  mouse->rgbButtons[0] = cursor->buttons & 1 ? 0x80 : 0;
  mouse->rgbButtons[1] = cursor->buttons & 2 ? 0x80 : 0;
  return hr;
}

// shortcut: a press and release both between two reads of the game are lost; count presses in
// Cursor if a game reads seldom.
static HRESULT WINAPI deviceData(void *dev, DWORD size, DIDEVICEOBJECTDATA *rows, DWORD *count, DWORD flags) {
  static LONG given;   // the view's buttons as the game last had them
  static DWORD sequence;
  static __thread int inside;  // Wine's A device calls the W one: only the outer call edits
  DWORD room = count ? *count : 0;
  inside++;
  HRESULT hr = device(dev)->data(dev, size, rows, count, flags);
  inside--;
  if (inside || !viewOn() || !count || size < 16 || !isMouse(dev)) return hr;
  if (unacquired(hr)) { *count = 0; hr = DI_OK; }
  if (FAILED(hr) || !rows || flags & DIGDD_PEEK) return hr;
  // The real buttons' rows out (it is the view they press), the view's changes in.
  DWORD kept = 0;
  for (DWORD i = 0; i < *count; i++) {
    DIDEVICEOBJECTDATA *row = (void *)((BYTE *)rows + i * size);
    if (row->dwSequence > sequence) sequence = row->dwSequence;
    if (row->dwOfs >= DIMOFS_BUTTON0 && row->dwOfs <= DIMOFS_BUTTON7) continue;
    if (kept != i) memmove((BYTE *)rows + kept * size, row, size);
    kept++;
  }
  LONG now = cursor->buttons;
  for (int b = 0; b < 2 && kept < room; b++) {
    if (!((now ^ given) >> b & 1)) continue;
    DIDEVICEOBJECTDATA *row = (void *)((BYTE *)rows + kept++ * size);
    memset(row, 0, size);
    row->dwOfs = DIMOFS_BUTTON0 + b;
    row->dwData = now >> b & 1 ? 0x80 : 0;
    row->dwTimeStamp = GetTickCount();
    row->dwSequence = ++sequence;
    given ^= 1 << b;
  }
  *count = kept;
  return hr;
}

/** Points slots 7 (Acquire), 9 (GetDeviceState) and 10 (GetDeviceData) of a device class at ours. */
static void hookDevice(void **table, Device *slot) {
  for (int i = 0; i < 2; i++)
    if (devices[i].table == table) return;
  DWORD was;
  if (!VirtualProtect(table + 7, 4 * sizeof *table, PAGE_READWRITE, &was)) return;
  *slot = (Device){table, table[7], table[9], table[10]};
  table[7] = deviceAcquire;
  table[9] = deviceState;
  table[10] = deviceData;
  VirtualProtect(table + 7, 4 * sizeof *table, was, &was);
}

static void hookDirectInput(void) {
  HMODULE dinput = GetModuleHandleW(L"dinput8.dll");
  if (!dinput) return;
  HRESULT(WINAPI *create)(HINSTANCE, DWORD, REFIID, void **, void *) = (void *)GetProcAddress(dinput, "DirectInput8Create");
  if (!create) return;
  const IID *kinds[2] = {&IID_IDirectInput8A, &IID_IDirectInput8W};
  for (int i = 0; i < 2; i++) {
    IDirectInput8W *input;
    if (FAILED(create(GetModuleHandleW(NULL), DIRECTINPUT_VERSION, kinds[i], (void **)&input, NULL))) continue;
    IDirectInputDevice8W *mouse;
    if (SUCCEEDED(input->lpVtbl->CreateDevice(input, &GUID_SysMouse, &mouse, NULL))) {
      hookDevice(*(void ***)mouse, &devices[i]);
      mouse->lpVtbl->Release(mouse);
    }
    input->lpVtbl->Release(input);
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
  realKeyboardState = (void *)GetProcAddress(user32, "GetKeyboardState");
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
  hookDirectInput();
  return 0;
}

BOOL WINAPI DllMain(HINSTANCE self, DWORD reason, LPVOID unused) {
  // The work waits for the loader lock in its own thread.
  if (reason == DLL_PROCESS_ATTACH) CloseHandle(CreateThread(NULL, 0, hookGame, self, 0, NULL));
  return TRUE;
}
