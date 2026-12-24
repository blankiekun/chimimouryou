// A test VN whose scripts are packed: one archive (packed.e2e.mjs writes it), run-length packed
// under a rolling key, read by the game's own loader one scene at a time. It shows the first lines
// of each scene with TextOutW, by itself, and writes each line it showed to shown.txt.
#include <windows.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { char name[48]; unsigned offset, packed, size; } Entry;
static Entry *entries;
static unsigned count;
static HANDLE archive;
static CRITICAL_SECTION lock;
static char *scene;
static wchar_t shown[256];

__declspec(noinline) static int find(const char *name) {
  for (unsigned i = 0; i < count; i++) if (!_stricmp(entries[i].name, name)) return i;
  return -1;
}

__declspec(noinline) static char *unpack(const unsigned char *in, unsigned length, unsigned size) {
  char *out = malloc(size + 1), *to = out;
  unsigned key = 0x5a;
  for (unsigned i = 0; i + 1 < length;) {
    unsigned char times = in[i] ^ key; key = (key * 77 + 13 + i++) & 255;
    unsigned char value = in[i] ^ key; key = (key * 77 + 13 + i++) & 255;
    while (times--) *to++ = value;
  }
  *to = 0;
  return out;
}

__declspec(noinline) static char *load(const char *name) {
  char *text = NULL;
  EnterCriticalSection(&lock);
  int i = find(name);
  if (i >= 0) {
    unsigned char *packed = malloc(entries[i].packed);
    DWORD got;
    SetFilePointer(archive, entries[i].offset, NULL, FILE_BEGIN);
    ReadFile(archive, packed, entries[i].packed, &got, NULL);
    text = unpack(packed, got, entries[i].size);
    free(packed);
  }
  LeaveCriticalSection(&lock);
  return text;
}

__declspec(noinline) static void open(const char *name) { free(scene); scene = load(name); }

// Another thread at work on the heap all the time, as an engine's sound is.
static DWORD WINAPI busy(LPVOID unused) {
  for (int i = 0;; i++) { free(malloc(1000 + i % 5000)); Sleep(5); }
}

static LRESULT CALLBACK proc(HWND hwnd, UINT msg, WPARAM w, LPARAM l) {
  if (msg == WM_DESTROY) PostQuitMessage(0);
  if (msg != WM_PAINT) return DefWindowProcW(hwnd, msg, w, l);
  PAINTSTRUCT ps; HDC dc = BeginPaint(hwnd, &ps);
  TextOutW(dc, 20, 20, shown, lstrlenW(shown));
  EndPaint(hwnd, &ps);
  return 0;
}

static void wait(DWORD ms) {
  for (DWORD end = GetTickCount() + ms; (int)(end - GetTickCount()) > 0; Sleep(10)) {
    MSG msg;
    while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) {
      if (msg.message == WM_QUIT) ExitProcess(0);
      TranslateMessage(&msg); DispatchMessageW(&msg);
    }
  }
}

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, LPWSTR cmd, int show) {
  InitializeCriticalSection(&lock);
  DWORD got;
  archive = CreateFileA("data.pak", GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
  if (archive == INVALID_HANDLE_VALUE) return 1;
  ReadFile(archive, &count, 4, &got, NULL);
  entries = malloc(count * sizeof *entries);
  ReadFile(archive, entries, count * sizeof *entries, &got, NULL);
  for (unsigned i = 0; i < count * sizeof *entries; i++) ((char *)entries)[i] ^= 0x33;
  CreateThread(NULL, 0, busy, NULL, 0, NULL);

  WNDCLASSW wc = {.lpfnWndProc = proc, .hInstance = instance, .lpszClassName = L"packedvn", .hbrBackground = GetStockObject(WHITE_BRUSH)};
  RegisterClassW(&wc);
  HWND hwnd = CreateWindowW(L"packedvn", L"packedvn", WS_OVERLAPPEDWINDOW | WS_VISIBLE, 0, 0, 900, 300, NULL, NULL, instance, NULL);
  lstrcpyW(shown, L"タイトルの画面です");
  // Drawn again until the text hook has come up and its thread is picked.
  for (int i = 0; i < 14; i++) { InvalidateRect(hwnd, NULL, TRUE); wait(1000); }

  FILE *log = fopen("shown.txt", "wb");
  for (unsigned i = 0; i < count; i++) {
    char name[48]; sprintf(name, "scene%03u.scr", i);
    open(name);
    char *line = scene;
    for (int n = 0; line && n < 5; n++) {
      char *end = strchr(line, '\n');
      if (!end) break;
      int length = MultiByteToWideChar(932, 0, line, end - line, shown, 255);
      shown[length] = 0;
      fwrite(line, 1, end - line + 1, log); fflush(log);
      InvalidateRect(hwnd, NULL, TRUE);
      wait(700);
      line = end + 1;
    }
  }
  fclose(log);
  lstrcpyW(shown, L"終わりの画面です");
  InvalidateRect(hwnd, NULL, TRUE);
  for (;;) wait(1000);
}
