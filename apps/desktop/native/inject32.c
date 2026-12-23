// SPDX-License-Identifier: GPL-3.0-or-later
// 32-bit side of chimihook: inject32 <pid> LunaHook|chimicursor|chimiscript loads <name>32.dll, from this exe's
// own folder, in the 32-bit game <pid>. Only those DLLs, so nothing else can use it to load its
// own (which also makes it look less like malware to antivirus). Exit 0 = loaded.
#include <windows.h>
#include <stdlib.h>
#include <wchar.h>

static const wchar_t *const names[] = {L"LunaHook", L"chimicursor", L"chimiscript"};

int wmain(int argc, wchar_t **argv) {
  const wchar_t *name = NULL;
  if (argc != 3) return 2;
  for (int i = 0; i < 3; i++) if (!wcscmp(argv[2], names[i])) name = names[i];
  if (!name) return 2;

  wchar_t dll[MAX_PATH + 32];
  DWORD length = GetModuleFileNameW(NULL, dll, MAX_PATH);
  wchar_t *slash = wcsrchr(dll, L'\\');
  if (!length || length >= MAX_PATH || !slash) return 7;
  slash[1] = 0;
  wcscat(dll, name); wcscat(dll, L"32.dll");
  if (GetFileAttributesW(dll) == INVALID_FILE_ATTRIBUTES) return 7;

  HANDLE proc = OpenProcess(PROCESS_CREATE_THREAD | PROCESS_QUERY_INFORMATION | PROCESS_VM_OPERATION | PROCESS_VM_WRITE | PROCESS_VM_READ, FALSE, wcstoul(argv[1], 0, 10));
  if (!proc) return 3;
  SIZE_T size = (wcslen(dll) + 1) * sizeof(wchar_t);
  LPVOID mem = VirtualAllocEx(proc, NULL, size, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE);
  if (!mem || !WriteProcessMemory(proc, mem, dll, size, NULL)) return 4;
  HANDLE t = CreateRemoteThread(proc, NULL, 0, (LPTHREAD_START_ROUTINE)GetProcAddress(GetModuleHandleW(L"kernel32.dll"), "LoadLibraryW"), mem, 0, NULL);
  if (!t) return 5;
  WaitForSingleObject(t, 10000);
  DWORD code = 0; GetExitCodeThread(t, &code);
  return code ? 0 : 6;
}
