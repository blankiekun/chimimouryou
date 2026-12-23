// SPDX-License-Identifier: GPL-3.0-or-later
// chimiscript32/64.dll: reads a packed script out of the running game with the game's own loader,
// whatever the engine. chimihook --script loads it into the game before its first instruction.
//  1 every file read shows the calls it came through; each of those gets a breakpoint
//  2 a call that is given a file's name and leaves new Japanese in memory is a loader
//  3 the game is frozen (its writable memory copied, its other threads paused) and the call is made
//    again with one other name, then with every name found; after each, memory, file positions and
//    threads are put back, so the game goes on from the very moment it was stopped
//  KiriKiri needs no search: the engine gives its plugins a function that opens any file (krkr)
// Out, in the folder CHIMI_SCRIPT_DIR names: N.new and N.old (the memory a file's load changed, and
// what was there), list.txt (set, N, Japanese found, how it went, name), log.txt, and at the end
// done, or none after ten minutes without a loader. script-scan.js (grabbedScript) reads them.
// shortcut: archive paths go through the ANSI code page, so a game in a folder it can't write has
// only the names found in memory; use the wide calls if such a game loses files.
#include <windows.h>
#include <stdio.h>
#include <stdint.h>
#include <objidl.h>
#define MAXN 40000
#define GIVEUP 3000  // rounds of the watchdog, 200 ms each: ten minutes
typedef uintptr_t W;
typedef uint32_t v4 __attribute__((vector_size(16)));
#ifdef _WIN64
#define IP(c) (c)->Rip
#define SP(c) (c)->Rsp
#define NARG 6
#else
#define IP(c) (c)->Eip
#define SP(c) (c)->Esp
#define NARG 9
#endif
#define P 4096
static WCHAR dir[MAX_PATH];
static FILE *lg;
static CRITICAL_SECTION cs;
static volatile int wbusy;
static DWORD worker, wtid;
static DWORD t0;
static volatile int armed, busy, done;
#define LOG(...) \
  (fprintf(lg, "%6lu ", GetTickCount() - t0), fprintf(lg, __VA_ARGS__), fputc('\n', lg), fflush(lg))
// Windows' own text functions (lstrcpyn, MultiByteToWideChar) are what LunaHook hooks: the names
// this DLL handles would come up as the game's lines.
static void copy_text(char *to, const char *from, int size) {
  while (--size > 0 && *from) *to++ = *from++;
  *to = 0;
}
/** UTF-8 to UTF-16; the length with its end, as MultiByteToWideChar gives it. */
static int to_wide(const char *from, WCHAR *to, int size) {
  const BYTE *b = (const BYTE *)from;
  int n = 0;
  while (*b && n < size - 1) {
    unsigned c = *b++;
    int more = c >= 0xf0 ? 3 : c >= 0xe0 ? 2 : c >= 0xc0 ? 1 : 0;
    if (more) c &= 0x3f >> more;
    while (more-- && (*b & 0xc0) == 0x80) c = c << 6 | (*b++ & 0x3f);
    if (c < 0x10000)
      to[n++] = c;
    else if (n < size - 2)
      to[n++] = 0xd7c0 + (c >> 10), to[n++] = 0xdc00 | (c & 0x3ff);
  }
  to[n++] = 0;
  return n;
}
static void to_utf8(const WCHAR *from, char *to, int size) {
  for (int n = 0; *from && n < size - 4; from++, *to = 0) {
    unsigned c = *from;
    if (c >= 0xd800 && c < 0xdc00 && from[1] >= 0xdc00 && from[1] < 0xe000)
      c = 0x10000 + ((c & 0x3ff) << 10) + (*++from & 0x3ff);
    int more = c < 0x80 ? 0 : c < 0x800 ? 1 : c < 0x10000 ? 2 : 3;
    static const BYTE lead[] = {0, 0xc0, 0xe0, 0xf0};
    *to++ = lead[more] | c >> 6 * more, n++;
    while (more--) *to++ = 0x80 | (c >> 6 * more & 0x3f), n++;
  }
  *to = 0;
}
static int rd(const void *p, void *o, SIZE_T n) {
  SIZE_T g;
  return ReadProcessMemory(GetCurrentProcess(), p, o, n, &g) && g == n;
}

// ---- breakpoints
enum { READ = 1, SITE, RET, LINK, BOX, FREE };
typedef struct {
  BYTE *a;
  BYTE old;
  char kind, on;
  int len, hits, named[NARG], tries[NARG], dead, good[NARG];
  char bad[NARG][8];
  short ar[4];
  int nar, once;
  char last[40];
} Bp;
static Bp bp[1200];
static int nbp;
static __thread Bp *rearm;
static BYTE *tried;
static void put(BYTE *a, BYTE v) {
  *(volatile BYTE *)a = v;
  FlushInstructionCache(GetCurrentProcess(), a, 1);
}
static Bp *at(void *a) {
  for (int i = 0; i < nbp; i++)
    if (bp[i].a == a) return bp + i;
  return 0;
}
static Bp *add(void *a, int kind, int len) {
  Bp *b = at(a);
  if (b || nbp == 1200 || !a) return b;
  DWORD o;
  if (!VirtualProtect(a, 1, PAGE_EXECUTE_READWRITE, &o)) return 0;
  b = bp + nbp;
  memset(b, 0, sizeof *b);
  b->a = a;
  b->old = *(BYTE *)a;
  b->kind = kind;
  b->len = len;
  b->on = 1;
  nbp++;
  put(a, 0xcc);
  return b;
}
static void on(Bp *b, int v) {
  if (b->on != v) {
    b->on = v;
    put(b->a, v ? 0xcc : b->old);
  }
}

// ---- the game's own modules
static void imports(HMODULE m);
static struct {
  W lo, hi;
} mod[64];
static int nmod;
static char home[MAX_PATH];
static void modules(void) {
  HMODULE m[400];
  DWORD n = 0;
  static BOOL(WINAPI * en)(HANDLE, HMODULE *, DWORD, DWORD *);
  if (!en) en = (void *)GetProcAddress(GetModuleHandleA("kernelbase"), "K32EnumProcessModules");
  if (!en || !en(GetCurrentProcess(), m, sizeof m, &n)) return;
  int k = 0;
  n /= sizeof *m;
  if (n > 400) n = 400;
  static HMODULE did[400];
  static int nd;
  for (DWORD i = 0; i < n; i++) {
    int j = 0;
    while (j < nd && did[j] != m[i]) j++;
    if (j == nd && nd < 400) {
      did[nd++] = m[i];
      imports(m[i]);
    }
  }
  for (DWORD i = 0; i < n && k < 64; i++) {
    char f[MAX_PATH];
    if (!GetModuleFileNameA(m[i], f, MAX_PATH) || _strnicmp(f, home, strlen(home))) continue;
    IMAGE_NT_HEADERS *h = (void *)((BYTE *)m[i] + ((IMAGE_DOS_HEADER *)m[i])->e_lfanew);
    mod[k].lo = (W)m[i];
    mod[k++].hi = (W)m[i] + h->OptionalHeader.SizeOfImage;
  }
  nmod = k;
}
static int own(W a) {
  for (int i = 0; i < nmod; i++)
    if (a > mod[i].lo && a < mod[i].hi) return 1;
  return 0;
}
static void ret(W r) {
  BYTE c[8];
  if (!own(r - 8)) return;
  memcpy(c + 1, (void *)(r - 7), 7);
  int l = 0;  // the call before a return address, the long forms first; c[8-l] is its first byte
#define M(l) (c[8 - (l) + 1])
  if (c[3] == 0xe8) {
    W t = r + *(int *)(c + 4);
    if (own(t)) l = 5;
  }
  if (!l && c[2] == 0xff && (M(6) == 0x15 || ((M(6) & 0xf8) == 0x90 && M(6) != 0x94))) l = 6;
  if (!l && c[5] == 0xff && (M(3) & 0xf8) == 0x50 && M(3) != 0x54) l = 3;
  if (!l && sizeof(W) == 8 && c[5] == 0x41 && c[6] == 0xff && (c[7] & 0xf8) == 0xd0) l = 3;
  if (!l && c[6] == 0xff &&
      ((M(2) & 0xf8) == 0xd0 || ((M(2) & 0xf8) == 0x10 && M(2) != 0x14 && M(2) != 0x15)))
    l = 2;
  if (!l && c[4] == 0xff && M(4) == 0x54) l = 4;
  if (!l && c[1] == 0xff && M(7) == 0x94) l = 7;
  if (l && !at((void *)(r - l))) add((void *)(r - l), SITE, l);
}
static void frames(CONTEXT *c) {
#ifdef _WIN64
  CONTEXT x = *c;
  for (int i = 0; i < 48 && x.Rip; i++) {
    DWORD64 b;
    RUNTIME_FUNCTION *f = RtlLookupFunctionEntry(x.Rip, &b, 0);
    if (f) {
      void *h;
      DWORD64 e;
      RtlVirtualUnwind(0, b, x.Rip, f, &x, &h, &e, 0);
    } else {
      W q;
      if (!rd((void *)x.Rsp, &q, 8)) break;
      x.Rip = q;
      x.Rsp += 8;
    }
    ret(x.Rip);
  }
#else
  DWORD v[2048], k = 2048;
  {
    DWORD top = (DWORD)((NT_TIB *)NtCurrentTeb())->StackBase;
    if (c->Esp < top && top - c->Esp < (8 << 20)) {
      k = min(2048, (top - c->Esp) / 4);
      memcpy(v, (void *)c->Esp, k * 4);
    } else
      while (k > 64 && !rd((void *)c->Esp, v, k * 4)) k -= 64;
  }
  for (DWORD i = 0, n = 0; i < k && n < 40; i++)
    if (own(v[i])) {
      int o = nbp;
      ret(v[i]);
      n += nbp > o || 1;
    }
  DWORD b = c->Ebp, f[2];
  for (int i = 0; i < 48 && rd((void *)b, f, 8); i++) {
    ret(f[1]);
    if (f[0] <= b) break;
    b = f[0];
  }
#endif
}

// ---- names
enum { NONE, A8, W16 };
typedef struct {
  int enc, obj;
  W p;
  char s[260];
  int n;
} Name;  // obj: the argument points at an object that holds the string's address at obj-1
static int sj(const BYTE *p) {
  return ((p[0] >= 0x81 && p[0] <= 0x9f) || (p[0] >= 0xe0 && p[0] <= 0xfc)) && p[1] >= 0x40 &&
         p[1] != 0x7f && p[1] != 0xff;
}
static int okc(unsigned c) {
  return c >= 32 && c != '"' && c != '<' && c != '>' && c != '|' && c != '*' && c != '?' &&
         c != 127;
}
static int wide(unsigned c) {
  return c < 127 ? okc(c)
                 : (c >= 0x3000 && c < 0xa000) || (c >= 0xff00 && c < 0xffe0) ||
                       (c >= 0x2010 && c < 0x2700);
}
static int str(W p, Name *o) {
  BYTE b[520];
  int i;
  if (p < 0x10000) return 0;
  SIZE_T g = 0;
  ReadProcessMemory(GetCurrentProcess(), (void *)p, b, 520, &g);
  if (g < 520) {
    g = P - (p & (P - 1));
    if (g >= 520 || !rd((void *)p, b, g)) return 0;
  }
  b[g - 1] = 0;
  if (g < 8) return 0;
  for (i = 0; i < 250 && i < (int)g - 2 && b[i]; i++) {
    if (b[i] < 0x80) {
      if (!okc(b[i])) break;
    } else if (sj(b + i) || (b[i] >= 0xc2 && (b[i + 1] & 0xc0) == 0x80))
      i++;
    else
      break;
  }
  if (i >= 3 && i < 250 && !b[i]) {
    o->enc = A8;
    o->p = p;
    o->n = i;
    memcpy(o->s, b, i + 1);
    return 1;
  }
  if (p & 1) return 0;
  WCHAR *w = (WCHAR *)b;
  for (i = 0; i < 120 && i * 2 < (int)g - 2 && w[i] && wide(w[i]); i++);
  if (i >= 4 && i < 120 && !w[i]) {
    o->enc = W16;
    o->p = p;
    o->n = i;
    to_utf8(w, o->s, 260);
    return 1;
  }
  return 0;
}
static int name(W a, Name *o) {
  memset(o, 0, sizeof *o);
  if (str(a, o)) return 1;
  W q[4];
  if (a < 0x10000 || (a & 3) || !rd((void *)a, q, sizeof q)) return 0;
  for (int i = 0; i < 3; i++)
    if (str(q[i], o)) {
      o->obj = i * sizeof(W) + 1;
      return 1;
    }
  return 0;
}
static const char *ext(const char *s) {
  const char *e = strrchr(s, '.');
  if (!e || strlen(e) > 6 || strlen(e) < 2) return 0;
  for (const char *c = e + 1; *c; c++)
    if (!isalnum((BYTE)*c) && *c != '_') return 0;
  return e;
}
static int isarch(Bp *b, const char *s);
static char poor[8][8];
static int npoor;
static int media(const char *s) {
  if (!strcmp(s, "OggS") || !strcmp(s, "RIFF")) return 1;
  static const char *m =
      " ogg wav mp3 wma opus png jpg jpeg bmp tga gif dds webp psd pimg mpg mpeg avi wmv mp4 webm "
      "ttf otf ico cur dll exe ini sav log fx hlsl ";
  const char *e = ext(s);
  char t[12];
  if (!e) {
    int n = 0;
    for (const BYTE *c = (BYTE *)s; *c; c++) {
      if (*c >= 0x80 && c[1]) {
        c++;
        n++;
      } else if (isalnum(*c))
        n++;
      else if (!strchr("_-\\/. ", *c))
        return 1;
    }
    return n < 3;
  }
  for (int i = 0; i < npoor; i++)
    if (!_stricmp(poor[i], e)) return 1;
  sprintf(t, " %s ", e + 1);
  _strlwr(t);
  return !!strstr(m, t);
}
static char **list;
static int nlist;
static const char *tail(const char *s) {
  const char *t = s;
  for (; *s; s++) {
    if (sj((BYTE *)s))
      s++;
    else if (*s == '\\' || *s == '/')
      t = s + 1;
  }
  return t;
}
static int same(const char *a, const char *b) {
  for (; *a || *b; a++, b++) {
    int x = tolower((BYTE)*a), y = tolower((BYTE)*b);
    if (x == '/') x = '\\';
    if (y == '/') y = '\\';
    if (x != y) return 0;
  }
  return 1;
}
static char arch[64][MAX_PATH];
static int isarch(Bp *b, const char *s) {
  for (int i = 0; i < b->nar; i++)
    if (same(tail(arch[b->ar[i]]), tail(s))) return 1;
  return 0;
}
static uint32_t *seen;
static int at_(const char *s) {
  uint32_t h = 5381;
  for (const char *c = s; *c; c++) {
    int x = tolower((BYTE)*c);
    h = h * 33 ^ (x == '/' ? '\\' : x);
  }
  h &= 65535;
  while (seen[h]) {
    if (same(list[seen[h] - 1], s)) return -1;
    h = (h + 1) & 65535;
  }
  return h;
}
static void keep(const char *s) {
  int h = at_(s);
  if (h < 0 || nlist == MAXN) return;
  list[nlist++] = _strdup(s);
  seen[h] = nlist;
}
static int len8(const BYTE *p, const BYTE *e) {
  int i = 0;
  while (p + i + 1 < e && i < 110 && p[i]) {
    if (p[i] < 0x80) {
      if (!okc(p[i]) || p[i] == ' ' && !i) return 0;
      i++;
    } else if (sj(p + i) || (p[i] >= 0xc2 && (p[i + 1] & 0xc0) == 0x80))
      i += 2;
    else
      return 0;
  }
  return p + i < e && !p[i] && i >= 3 ? i : 0;
}
static char *alt_[4000];
static int nalt;
static void stray(const char *s) {
  for (int i = 0; i < nalt; i++)
    if (same(alt_[i], s)) return;
  if (nalt < 4000) alt_[nalt++] = _strdup(s);
}
static void byext(const BYTE *b, SIZE_T n, const char *x, int enc) {
  int l = strlen(x);
  char s[400];  // strings ending in the extension
  for (SIZE_T i = 0; i + 2 * l + 2 < n; i++) {
    if (b[i] != '.') continue;
    if (enc == A8) {
      if (_strnicmp((char *)b + i, x, l) || b[i + l]) continue;
      SIZE_T j = i;
      while (j && i - j < 120 && b[j - 1] >= 32) j--;
      for (; j < i; j++)
        if (len8(b + j, b + n) == (int)(i - j) + l) break;
      if (j < i) {
        memcpy(s, b + j, i - j + l);
        s[i - j + l] = 0;
        keep(s);
        int k = (4 - ((W)(b + j) & 3)) & 3;
        if (k && j + k < i && len8(b + j + k, b + n) == (int)(i - j - k) + l) stray(s + k);
      }
    } else {
      int k = 0;
      while (k < l && tolower(b[i + 2 * k]) == tolower(x[k]) && !b[i + 2 * k + 1]) k++;
      if (k < l || b[i + 2 * l] || b[i + 2 * l + 1]) continue;
      SIZE_T j = i;
      while (j >= 2 && i - j < 200) {
        WCHAR c = b[j - 2] | b[j - 1] << 8;
        if (!c || !wide(c)) break;
        j -= 2;
      }
      if (j < i) {
        WCHAR w[128];
        int m = (i - j) / 2 + l;
        memcpy(w, b + j, m * 2);
        w[m] = 0;
        to_utf8(w, s, 400);
        keep(s);
        if (((W)(b + j) & 3) == 2 && m > l + 1) {
          to_utf8(w + 1, s, 400);
          stray(s);
        }
      }
    }
  }
}
static const char *only;
static SIZE_T tab, step_;
static void bytable(const BYTE *b, SIZE_T n, const char *x) {
  int l = strlen(x);
  char s[128];  // a table of names a fixed step apart
  for (SIZE_T i = 0; i + l < n; i++) {
    if (tolower(b[i]) != tolower((BYTE)x[0]) || _strnicmp((char *)b + i, x, l) || b[i + l])
      continue;
    for (int st = 16; st < 520; st += 4) {
      int f = 1, r = 1;
      for (int k = 1; k < 4; k++) {
        f &= i + st * (k + 1) < n && len8(b + i + st * k, b + n) > 0;
        r &= i >= (SIZE_T)st * k && len8(b + i - st * k, b + n) > 0;
      }
      if (!f && !r) continue;
      SIZE_T q = i;
      while (q >= (SIZE_T)st && len8(b + q - st, b + n)) q -= st;
      tab = q;
      step_ = st;
      for (; q + 128 < n && len8(b + q, b + n); q += st) {
        strncpy(s, (char *)b + q, 127);
        s[127] = 0;
        if (!only || ext(s) && !_stricmp(ext(s), only)) keep(s);
      }
      break;
    }
  }
}

// ---- memory: a hash of each writable page, and a copy of those with Japanese
typedef struct {
  W page;
  uint32_t h;
  BYTE *old;
} Pg;
static Pg *pg;
static uint32_t cap = 1 << 21;
static W mine[16][2];
static int nmine;
static Pg *slot(W p) {
  uint32_t i = (uint32_t)((p >> 12) * 2654435761u) & (cap - 1);
  while (pg[i].page && pg[i].page != p) i = (i + 1) & (cap - 1);
  return pg + i;
}
static uint32_t hash(const BYTE *b) {
  v4 h = {1, 2, 3, 4}, g = {5, 6, 7, 8};
  const v4 *p = (const v4 *)b;
  for (int i = 0; i < 256; i += 2) {
    h = ((h << 7) | (h >> 25)) + p[i];
    g = ((g << 9) | (g >> 23)) + p[i + 1];
  }
  h = (h << 3) ^ g;
  return h[0] ^ (h[1] * 3) ^ (h[2] * 5) ^ (h[3] * 7);
}
static int japd(const BYTE *b, const BYTE *o, int n) {
#define NEW(k) (!o || memcmp(b + i, o + i, k))
  int s = 0, u = 0, w = 0;
  for (int i = 0; i + 5 < n; i++) {
    BYTE a = b[i], c = b[i + 1];
    if (a == 0x82) {
      if (c >= 0x9f && c <= 0xf1 && b[i + 2] == 0x82 && b[i + 3] >= 0x9f && b[i + 3] <= 0xf1 &&
          NEW(4))
        s++;
    } else if (a == 0xe3 && (c == 0x81 || c == 0x82) && b[i + 3] == 0xe3 &&
               (b[i + 4] == 0x81 || b[i + 4] == 0x82) && NEW(6))
      u++;
    if (c == 0x30 && !(i & 1) && b[i + 3] == 0x30 && a >= 0x41 && a <= 0x96 && b[i + 2] >= 0x41 &&
        b[i + 2] <= 0x96 && NEW(4))
      w++;
  }
  return s > u ? (s > w ? s : w) : (u > w ? u : w);
}  // two kana in a row: pictures have single ones by chance
static int jap(const BYTE *b, int n) { return japd(b, 0, n); }
typedef struct {
  W a;
  int n, j;
} Area;
static Area area[4096];
static int nar;
static BYTE *spare;
static SIZE_T nspare;
static BYTE *copy(void) {
  if (nspare < P) {
    spare = VirtualAlloc(0, 4 << 20, MEM_COMMIT | MEM_RESERVE, PAGE_READONLY);
    DWORD o;
    VirtualProtect(spare, 4 << 20, PAGE_READWRITE, &o);
    nspare = 4 << 20;
  }
  BYTE *r = spare;
  spare += P;
  nspare -= P;
  return r;
}
static int ours(W a) {
  for (int i = 0; i < nmine; i++)
    if (a >= mine[i][0] && a < mine[i][1]) return 1;
  Pg *q;
  return 0;
}
static BYTE *arena;
static SIZE_T narena;
static BYTE *copy2(void) {
  if (narena + P > (sizeof(W) == 8 ? 1024u : 128u) << 20) return 0;
  BYTE *r = arena + narena;
  if (!(narena & 0xfffff)) VirtualAlloc(r, 1 << 20, MEM_COMMIT, PAGE_READWRITE);
  narena += P;
  return r;
}
static void look(int first) {  // notes every page; not first: the changed ones with Japanese go to
                               // area[], old copies stay until settle()
  MEMORY_BASIC_INFORMATION m;
  W a = 0x10000, top = sizeof(W) == 8 ? (W)0x7fffffff0000ull : 0xffff0000u;
  nar = 0;
  while (a < top && VirtualQuery((void *)a, &m, sizeof m)) {
    W e = (W)m.BaseAddress + m.RegionSize;
    if (e <= a) break;
    if (m.State == MEM_COMMIT &&
        (m.Protect == PAGE_READWRITE || m.Protect == PAGE_EXECUTE_READWRITE ||
         m.Protect == PAGE_WRITECOPY || m.Protect == PAGE_EXECUTE_WRITECOPY) &&
        !ours(a) &&
        (m.Type == MEM_PRIVATE || own(a + 1) || m.Type == MEM_MAPPED && m.RegionSize < (64 << 20)))
      for (W c = a; c < e; c += 65536) {
        static BYTE cb[65536] __attribute__((aligned(16)));
        SIZE_T cn = min(65536, e - c);
        if (!rd((void *)c, cb, cn)) continue;
        for (W p = c; p < c + cn; p += P) {
          BYTE *d = cb + (p - c);
          uint32_t h = hash(d);
          Pg *q = slot(p);
          if (q->page && q->h == h) continue;
          int j = jap(d, P);
          q->page = p;
          q->h = h;
          if (!first && j >= 3) {
            if (nar && area[nar - 1].a + area[nar - 1].n + 2 * P >= p) {
              area[nar - 1].n = p + P - area[nar - 1].a;
              area[nar - 1].j += j;
            } else if (nar < 4096) {
              area[nar].a = p;
              area[nar].n = P;
              area[nar++].j = j;
            }
          } else if (j >= 3 || q->old) {
            if (!q->old) q->old = copy2();
            if (q->old) memcpy(q->old, d, P);
          }
        }
      }
    a = e;
  }
}
static int fresh(Area *r) {
  int t = 0;
  for (W p = r->a; p < r->a + r->n; p += P) {
    BYTE *o = slot(p)->old, d[P];
    if (!rd((void *)p, d, P)) continue;
    int j = jap(d, P);
    if (o && j >= 3) j = japd(d, o, P);
    t += j;
  }
  return t;
}  // roughly: Japanese not there before
static void settle(void) {
  for (int i = 0; i < nar; i++)
    for (W p = area[i].a; p < area[i].a + area[i].n; p += P) {
      Pg *q = slot(p);
      if (!q->old) q->old = copy2();
      if (q->old) rd((void *)p, q->old, P);
    }
}
static Area *best(int *f) {
  Area *b = 0;
  *f = 0;
  for (int i = 0; i < nar; i++) {
    int t = area[i].j >= *f ? fresh(area + i) : 0;
    if (t > *f) {
      *f = t;
      b = area + i;
    }
  }
  return b;
}
// ---- frozen: a copy of the game's writable memory (in a section, which costs no address space),
// put back after every call
#include <tlhelp32.h>
typedef struct {
  W a, n, base;
  uint64_t off;
} Rg;
static Rg *rg;
static int nrg;
static HANDLE sec;
static uint64_t secn;
static W *bases;
static int nbases;
static DWORD sus[256];
static HANDLE sth[256];
static int nsus;
static W stk[2], dll[2];
static volatile int incall;
#define WIN (4u << 20)
static int skip(MEMORY_BASIC_INFORMATION *m) {
  W a = (W)m->BaseAddress, e = a + m->RegionSize;
  if (ours(a) || (W)m->AllocationBase == dll[0] || (W)m->AllocationBase == stk[0]) return 1;
  W t = (W)NtCurrentTeb();
  return (a <= t && t < e) || m->Type == MEM_MAPPED;
}
static int rw(MEMORY_BASIC_INFORMATION *m) {
  return m->State == MEM_COMMIT &&
         (m->Protect == PAGE_READWRITE || m->Protect == PAGE_EXECUTE_READWRITE ||
          m->Protect == PAGE_WRITECOPY || m->Protect == PAGE_EXECUTE_WRITECOPY);
}
#define TOP (sizeof(W) == 8 ? (W)0x7fffffff0000ull : (W)0xffff0000u)
#define EACH(m)                                                                  \
  MEMORY_BASIC_INFORMATION m;                                                    \
  for (W a_ = 0x10000, e_; a_ < TOP && VirtualQuery((void *)a_, &m, sizeof m) && \
                           (e_ = (W)m.BaseAddress + m.RegionSize) > a_;          \
       a_ = e_)
static void locks(int on) {
  static HANDLE h[64];
  static DWORD n;
  static LONG(NTAPI * lk)(ULONG, ULONG *, W *), (NTAPI * ul)(ULONG, W);
  static W ck;
  if (!lk) {
    HMODULE m = GetModuleHandleA("ntdll");
    lk = (void *)GetProcAddress(m, "LdrLockLoaderLock");
    ul = (void *)GetProcAddress(m, "LdrUnlockLoaderLock");
  }
  if (on) {
    lk(0, 0, &ck);
    n = GetProcessHeaps(64, h);
    if (n > 64) n = 64;
    for (DWORD i = 0; i < n; i++) HeapLock(h[i]);
  } else {
    for (DWORD i = n; i--;) HeapUnlock(h[i]);
    ul(0, ck);
  }
}
static struct {
  DWORD id;
  CONTEXT c;
} was[256];
static int nwas;
static W sysm[2][2];
static int idle(HANDLE h) {
  CONTEXT c;
  c.ContextFlags = CONTEXT_CONTROL;
  if (!GetThreadContext(h, &c)) return 1;
  for (int i = 0; i < 2; i++)
    if (IP(&c) >= sysm[i][0] && IP(&c) < sysm[i][1]) return 1;
  return 0;
}
static void others(int stop) {
  if (!stop) {
    for (int i = 0; i < nsus; i++) {
      ResumeThread(sth[i]);
      CloseHandle(sth[i]);
    }
    nsus = 0;
    return;
  }
  if (!sysm[0][0])
    for (int i = 0; i < 2; i++) {
      HMODULE m = GetModuleHandleA(i ? "win32u.dll" : "ntdll.dll");
      if (m) {
        sysm[i][0] = (W)m;
        sysm[i][1] = (W)m + ((IMAGE_NT_HEADERS *)((BYTE *)m + ((IMAGE_DOS_HEADER *)m)->e_lfanew))
                                ->OptionalHeader.SizeOfImage;
      }
    }
  HANDLE q = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
  THREADENTRY32 t = {sizeof t};
  nsus = 0;
  if (Thread32First(q, &t)) do
      if (t.th32OwnerProcessID == GetCurrentProcessId() && t.th32ThreadID != GetCurrentThreadId() &&
          t.th32ThreadID != worker && nsus < 256) {
        HANDLE h = OpenThread(THREAD_SUSPEND_RESUME | THREAD_GET_CONTEXT | THREAD_SET_CONTEXT, 0,
                              t.th32ThreadID);
        if (h) sus[nsus] = t.th32ThreadID, sth[nsus++] = h;
      }
    while (Thread32Next(q, &t));
  CloseHandle(q);
  for (int k = 0;; k++) {
    locks(1);
    for (int i = 0; i < nsus; i++) SuspendThread(sth[i]);
    int busyt = 0;
    for (int i = 0; i < nsus; i++) busyt += !idle(sth[i]);
    locks(0);
    if (!busyt || k == 200 || stop == 2) break;
    for (int i = 0; i < nsus; i++) ResumeThread(sth[i]);
    Sleep(1);
  }
  if (stop == 1) {
    nwas = 0;
    for (int i = 0; i < nsus; i++) {
      was[nwas].c.ContextFlags = CONTEXT_FULL;
      if (GetThreadContext(sth[i], &was[nwas].c)) was[nwas++].id = sus[i];
    }
  } else
    for (int i = 0; i < nsus; i++)
      for (int k = 0; k < nwas; k++)
        if (was[k].id == sus[i]) {
          CONTEXT c;
          c.ContextFlags = CONTEXT_CONTROL;
          if (GetThreadContext(sth[i], &c) && (IP(&c) != IP(&was[k].c) || SP(&c) != SP(&was[k].c)))
            SetThreadContext(sth[i], &was[k].c);
        }
}
static void files(int back);
static int freeze(void) {
  files(0);
  MEMORY_BASIC_INFORMATION k;
  VirtualQuery(&k, &k, sizeof k);
  stk[0] = (W)k.AllocationBase;
  VirtualQuery((void *)freeze, &k, sizeof k);
  dll[0] = (W)k.AllocationBase;
  nrg = nbases = 0;
  secn = 0;
  {
    EACH(m) {
      if (m.State != MEM_FREE && nbases < 65536 &&
          (!nbases || bases[nbases - 1] != (W)m.AllocationBase))
        bases[nbases++] = (W)m.AllocationBase;
      if (!rw(&m) || skip(&m) || nrg == 16384) continue;
      rg[nrg++] = (Rg){a_, e_ - a_, (W)m.AllocationBase, secn};
      secn += (e_ - a_ + 65535) & ~65535ull;
    }
  }
  sec = CreateFileMappingA(INVALID_HANDLE_VALUE, 0, PAGE_READWRITE, secn >> 32, (DWORD)secn, 0);
  if (!sec) return 0;
  for (int i = 0; i < nrg; i++)
    for (W o = 0; o < rg[i].n; o += WIN) {
      SIZE_T n = min(WIN, rg[i].n - o);
      uint64_t f = rg[i].off + o;
      BYTE *v = MapViewOfFile(sec, FILE_MAP_WRITE, f >> 32, (DWORD)f, n);
      if (!v) return 0;
      memcpy(v, (void *)(rg[i].a + o), n);
      UnmapViewOfFile(v);
    }
  return 1;
}
static struct {
  HANDLE h;
  LARGE_INTEGER p;
  int ok;
} fh[64];
static int nfh;
static void files(int back) {
  LARGE_INTEGER z = {0};
  for (int i = 0; i < nfh; i++) {
    if (!back)
      fh[i].ok = SetFilePointerEx(fh[i].h, z, &fh[i].p, FILE_CURRENT);
    else if (fh[i].ok)
      SetFilePointerEx(fh[i].h, fh[i].p, 0, FILE_BEGIN);
  }
}
static void sawfile(HANDLE h) {
  for (int i = 0; i < nfh; i++)
    if (fh[i].h == h) return;
  if (nfh < 64) fh[nfh++].h = h;
}
static void unfreeze(void) {
  CloseHandle(sec);
  sec = 0;
}
static volatile int myfree;
static int isbase(W b) {
  int l = 0, h = nbases;
  while (l < h) {
    int m = (l + h) / 2;
    if (bases[m] < b)
      l = m + 1;
    else
      h = m;
  }
  return l < nbases && bases[l] == b;
}
// after a call: the largest new Japanese text goes to out (new) and out2 (what was there),
// everything is put back
static BYTE *out, *out2;
static int nout, ncur;
static W curend;
static BYTE *cur, *cur2;
static int curj, outj;
static uint32_t sig[4096];
static BYTE sigc[4096];
static int nsig, final;
static int common(void) {
  if (curj < 15) return 0;
  uint32_t h = curj;
  for (int i = 0; i + 1 < ncur; i++)
    if ((cur[i] == 0x82 || cur[i] == 0xe3 || cur[i + 1] == 0x30) &&
        (cur[i] != cur2[i] || cur[i + 1] != cur2[i + 1]))
      h = h * 31 + cur[i] * 257 + cur[i + 1];
  for (int i = 0; i < nsig; i++)
    if (sig[i] == h) {
      if (final) return sigc[i] > 1;
      if (sigc[i] < 9) sigc[i]++;
      return 1;
    }
  if (!final && nsig < 4096) sigc[nsig] = 1, sig[nsig++] = h;
  return 0;
}
#define BUF (12u << 20)
typedef struct {
  W a;
  int n, off, j;
} Pc;
static Pc pc[2048];
static int npc, used_;  // changed pieces: bytes in out/out2, joined by address in pick_()
static void endarea(void) {
  if (curj > 0 && npc < 2048 && used_ + ncur <= BUF) {
    memcpy(out + used_, cur, ncur);
    memcpy(out2 + used_, cur2, ncur);
    pc[npc++] = (Pc){curend - ncur, ncur, used_, curj};
    used_ += ncur;
  }
  ncur = curj = 0;
}
static int bypc(const void *a, const void *b) {
  W x = ((Pc *)a)->a, y = ((Pc *)b)->a;
  return x < y ? -1 : x > y;
}
static void pick_(void) {
  qsort(pc, npc, sizeof *pc, bypc);
  static char gone[2048];
  memset(gone, 0, npc);
  for (;;) {
    int b0 = -1, b1 = 0, bj = 0;
    for (int i = 0; i < npc;) {
      int k = i + 1, j = pc[i].j;
      while (k < npc && pc[k].a <= pc[k - 1].a + pc[k - 1].n + 4 * P) {
        j += pc[k].j;
        k++;
      }
      if (!gone[i] && j > bj) b0 = i, b1 = k, bj = j;
      i = k;
    }
    if (b0 < 0) return;
    ncur = 0;
    for (int i = b0; i < b1 && ncur + pc[i].n <= BUF; i++) {
      memcpy(cur + ncur, out + pc[i].off, pc[i].n);
      memcpy(cur2 + ncur, out2 + pc[i].off, pc[i].n);
      ncur += pc[i].n;
    }
    curj = bj;
    int c = common();
    gone[b0] = 1;
    if (c) continue;
    BYTE *t = out;
    out = cur;
    cur = t;
    t = out2;
    out2 = cur2;
    cur2 = t;
    nout = ncur;
    outj = bj;
    return;
  }
}
static void page(W p, const BYTE *o) {
  const BYTE *n = (BYTE *)p;
  int j = japd(n, o, P);
  while (curend && p > curend && p - curend <= 4 * P && ncur + 2 * P <= BUF &&
         rd((void *)curend, cur + ncur, P)) {
    memcpy(cur2 + ncur, cur + ncur, P);
    ncur += P;
    curend += P;
  }
  if (p != curend || ncur + P > BUF) endarea();
  memcpy(cur + ncur, n, P);
  if (o)
    memcpy(cur2 + ncur, o, P);
  else
    memset(cur2 + ncur, 0, P);
  ncur += P;
  curj += j;
  curend = p + P;
}
static int nkill;
static void newthreads(void) {
  HANDLE q = CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0);
  THREADENTRY32 t = {sizeof t};
  if (Thread32First(q, &t)) do
      if (t.th32OwnerProcessID == GetCurrentProcessId() && t.th32ThreadID != wtid &&
          t.th32ThreadID != worker) {
        int i = 0;
        while (i < nsus && sus[i] != t.th32ThreadID) i++;
        if (i < nsus) continue;
        HANDLE h = OpenThread(THREAD_TERMINATE, 0, t.th32ThreadID);
        if (h) {
          if (nkill++ < 5) LOG("  a thread the call started: %lx", t.th32ThreadID);
          TerminateThread(h, 0);
          CloseHandle(h);
        }
      }
    while (Thread32Next(q, &t));
  CloseHandle(q);
}
static int thaw(void) {
  newthreads();
  files(1);
  outj = nout = ncur = curj = npc = used_ = 0;
  curend = 0;
  int lost = 0;
  for (int i = 0; i < nrg; i++)
    for (W o = 0; o < rg[i].n; o += WIN) {
      SIZE_T n = min(WIN, rg[i].n - o);
      uint64_t f = rg[i].off + o;
      BYTE *v = MapViewOfFile(sec, FILE_MAP_READ, f >> 32, (DWORD)f, n);
      if (!v) {
        lost++;
        continue;
      }
      for (SIZE_T q = 0; q < n; q += P) {
        BYTE *g = (BYTE *)rg[i].a + o + q;
        if (q % 65536 == 0) {
          MEMORY_BASIC_INFORMATION m;
          if (!VirtualQuery(g, &m, sizeof m) || !rw(&m)) {
            lost++;
            q += 65536 - P;
            continue;
          }
          if (n - q >= 65536 && !memcmp(g, v + q, 65536)) {
            q += 65536 - P;
            continue;
          }
        }
        if (memcmp(g, v + q, P)) {
          page((W)g, v + q);
          memcpy(g, v + q, P);
        }
      }
      UnmapViewOfFile(v);
    }
  static W nb[4096];
  static char nt[4096];
  static W dc[1024][2];
  int k = 0, ndc = 0;
  {
    EACH(m) {
      if (m.State == MEM_FREE || ours(a_)) continue;
      if (isbase((W)m.AllocationBase)) {
        if (!rw(&m) || skip(&m)) continue;
        for (W p = a_; p < e_;) {
          int l = 0, h = nrg;
          while (l < h) {
            int x = (l + h) / 2;
            if (rg[x].a + rg[x].n <= p)
              l = x + 1;
            else
              h = x;
          }
          if (l < nrg && rg[l].a <= p) {
            p = rg[l].a + rg[l].n;
            continue;
          }
          W q = l < nrg && rg[l].a < e_ ? rg[l].a : e_;
          for (W z = p; z < q; z += P) page(z, 0);
          if (m.Type == MEM_PRIVATE && ndc < 1024) {
            dc[ndc][0] = p;
            dc[ndc++][1] = q - p;
          }
          p = q;
        }
        continue;
      }
      if (rw(&m))
        for (W p = a_; p < e_; p += P) page(p, 0);
      if ((!k || nb[k - 1] != (W)m.AllocationBase) && k < 4096) {
        nt[k] = m.Type == MEM_PRIVATE ? 1 : m.Type == MEM_MAPPED ? 2 : 0;
        nb[k++] = (W)m.AllocationBase;
      }
    }
  }
  endarea();
  pick_();
  myfree = 1;
  for (int i = 0; i < ndc; i++) VirtualFree((void *)dc[i][0], dc[i][1], MEM_DECOMMIT);
  for (int i = 0; i < k; i++)
    if (nt[i] == 1)
      VirtualFree((void *)nb[i], 0, MEM_RELEASE);
    else if (nt[i] == 2)
      UnmapViewOfFile((void *)nb[i]);
  myfree = 0;
  return lost;
}
static int set;
static HANDLE create(const char *nm) {
  WCHAR p[MAX_PATH + 32];
  wsprintfW(p, L"%s\\%S", dir, nm);
  return CreateFileW(p, GENERIC_WRITE, FILE_SHARE_READ, 0, CREATE_ALWAYS, 0, 0);
}
static void wr(const char *nm, const void *b, DWORD n) {
  DWORD g;
  HANDLE h = create(nm);
  if (h != INVALID_HANDLE_VALUE) {
    WriteFile(h, b, n, &g, 0);
    CloseHandle(h);
  }
}
static HANDLE lh;
static int nfull;
static void save(int k, const char *nm, int f, const char *note) {
  static char p[700];
  DWORD g;
  if (f) {
    wsprintfA(p, "%d.new", k);
    wr(p, out, nout);
    wsprintfA(p, "%d.old", k);
    wr(p, out2, nout);
  }
  if (!lh) lh = create("list.txt");
  nfull += f >= 15;
  wsprintfA(p, "%d\t%d\t%d\t%s\t%s\n", set, k, f, note, nm);
  WriteFile(lh, p, strlen(p), &g, 0);
}

// ---- the call made again
typedef struct {
  Bp *b;
  CONTEXT c;
  BYTE *st;
  SIZE_T nst;
  W seh;
  int arg;
  Name nm;
  int reads;
} Watch;
static Watch wt[16];
static int nw;
static DWORD wt0;
static int narch;
static volatile int looked;
static Watch *tr;
static int ti, tn, tgood, tphase;
static DWORD tt;
static BYTE *nbuf;
static int pick[1300], pgr[1300];
#define STK 32768
static W arg(CONTEXT *c, int j) {
  W v = 0;
#ifdef _WIN64
  if (j < 4) return j == 0 ? c->Rcx : j == 1 ? c->Rdx : j == 2 ? c->R8 : c->R9;
  rd((void *)(c->Rsp + 8 * j), &v, 8);
  return v;
#else
  if (j > 7) return j == 8 ? c->Ecx : c->Edx;
  rd((void *)(c->Esp + 4 * j), &v, 4);
  return v;
#endif
}
static SIZE_T stack(W sp, BYTE *to) {
  W top = (W)((NT_TIB *)NtCurrentTeb())->StackBase;
  SIZE_T n = sp < top && top - sp < STK ? top - sp : STK;
  while (n > 256 && !rd((void *)sp, to, n)) n -= 256;
  return n;
}
static void setarg(CONTEXT *c, int j, W v) {
#ifdef _WIN64
  if (j == 0)
    c->Rcx = v;
  else if (j == 1)
    c->Rdx = v;
  else if (j == 2)
    c->R8 = v;
  else if (j == 3)
    c->R9 = v;
  else
    *(W *)(c->Rsp + 8 * j) = v;
#else
  if (j == 8)
    c->Ecx = v;
  else if (j == 9)
    c->Edx = v;
  else
    *(W *)(c->Esp + 4 * j) = v;
#endif
}
static W teb(W *set) {
#ifdef _WIN64
  return 0;
#else
  NT_TIB *t = (NT_TIB *)NtCurrentTeb();
  if (set) t->ExceptionList = (void *)*set;
  return (W)t->ExceptionList;
#endif
}
static void again(CONTEXT *c, Watch *w, const char *nm) {
  DWORD fl = c->ContextFlags;
  memcpy((void *)SP(&w->c), w->st, w->nst);
  *c = w->c;
  c->ContextFlags = fl;
  teb(&w->seh);
  IP(c) = (W)w->b->a;
  tt = GetTickCount();
  if (!nm || nm == list[0]) return;
  WCHAR *v = (WCHAR *)(nbuf + 512);
  int n = strlen(nm);
  BYTE *s = nbuf + 512;
  if (w->nm.enc == W16)
    n = to_wide(nm, v, 250) - 1;
  else
    memcpy(s, nm, n + 1);
  W a = arg(&w->c, w->arg);
  if (!w->nm.obj) {
    BYTE o[32];  // a std::string of the runtime, short text inside it
    if (sizeof(W) == 4 && rd((void *)a, o, 24) && *(int *)(o + 16) == w->nm.n &&
        *(int *)(o + 20) == 15) {
      memset(nbuf, 0, 32);
      if (n < 16)
        memcpy(nbuf, s, n + 1);
      else
        *(W *)nbuf = (W)s;
      *(int *)(nbuf + 16) = n;
      *(int *)(nbuf + 20) = n < 16 ? 15 : n;
      s = nbuf;
    } else if (sizeof(W) == 8 && rd((void *)a, o, 32) && *(int64_t *)(o + 16) == w->nm.n &&
               *(int64_t *)(o + 24) == 15) {
      memset(nbuf, 0, 32);
      if (n < 16)
        memcpy(nbuf, s, n + 1);
      else
        *(W *)nbuf = (W)s;
      *(int64_t *)(nbuf + 16) = n;
      *(int64_t *)(nbuf + 24) = n < 16 ? 15 : n;
      s = nbuf;
    }
    setarg(c, w->arg, (W)s);
  } else {
    rd((void *)a, nbuf, 128);
    *(W *)(nbuf + w->nm.obj - 1) = (W)s;
    for (int i = 0; i < 64; i += 4)
      if (i != w->nm.obj - 1 && *(int *)(nbuf + i) == w->nm.n) *(int *)(nbuf + i) = n;
    setarg(c, w->arg, (W)nbuf);
  }
}
static void quiet(int q) {
  for (int i = 0; i < nbp; i++)
    if (bp[i].kind == READ || bp[i].kind == SITE)
      on(bp + i, q ? 0 : !bp[i].dead);
    else if (bp[i].kind == FREE)
      on(bp + i, q);
}
static int gs[600], ng, use[600];
static void findnames(Watch *w) {
  nalt = 0;
  ng = 1;
  nlist = 0;
  memset(seen, 0, 65536 * 4);
  keep(w->nm.s);
  const char *x = ext(w->nm.s);
  only = x;
  tab = 0;
  MEMORY_BASIC_INFORMATION m;
  W a = 0x10000, top = sizeof(W) == 8 ? (W)0x7fffffff0000ull : 0xffff0000u;
  for (; a < top && VirtualQuery((void *)a, &m, sizeof m);) {
    W e = (W)m.BaseAddress + m.RegionSize;
    if (e <= a) break;
    if (m.State == MEM_COMMIT && !(m.Protect & (PAGE_GUARD | PAGE_NOACCESS)) && !ours(a) &&
        (m.Type == MEM_PRIVATE || own(a + 1))) {
      if (x) byext((BYTE *)a, e - a, x, w->nm.enc);
      if (w->nm.enc == A8 && !x) bytable((BYTE *)a, e - a, w->nm.s);
    }
    a = e;
  }
  BYTE *b = VirtualAlloc(0, 8 << 20, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
  for (int i = 0; i < w->b->nar; i++) {
    char g[MAX_PATH], h[8];
    strcpy(g, arch[w->b->ar[i]]);
    FILE *f = fopen(g, "rb");
    if (!f) continue;
    SIZE_T n = fread(b, 1, 8 << 20, f);
    fclose(f);
    memcpy(h, b, 8);
    if (x) byext(b, n, x, A8), byext(b, n, x, W16);
    tab = 0;
    if (w->nm.enc == A8) bytable(b, n, tail(w->nm.s));
    SIZE_T o = tab, s = step_;
    if (!tab) {
      const char *t = tail(w->nm.s);
      int l = strlen(t);
      for (o = 16, s = 0; o + l < n && o < 65536 && (_strnicmp((char *)b + o, t, l) || b[o + l]);
           o++);
      if (o + l >= n || o >= 65536) continue;
    }
    if (ng == 1) gs[0] = 1, gs[1] = nlist, ng = 2;
    char *t = strrchr(g, '\\');
    const char *y = ext(g);
    if (!t || !y) continue;
    char pat[MAX_PATH];
    sprintf(pat, "%.*s*%s", (int)(t + 1 - g), g, y);
    WIN32_FIND_DATAA fd;
    HANDLE q = FindFirstFileA(pat, &fd);
    if (q != INVALID_HANDLE_VALUE) {
      do {
        char r[MAX_PATH * 2];
        sprintf(r, "%.*s%s", (int)(t + 1 - g), g, fd.cFileName);
        if (!_stricmp(r, g) || !(f = fopen(r, "rb"))) continue;
        n = fread(b, 1, 8 << 20, f);
        fclose(f);
        if (memcmp(h, b, 8)) continue;
        memset(seen, 0, 65536 * 4);
        for (int q = 0; q < gs[1]; q++) {
          int z = at_(list[q]);
          if (z >= 0) seen[z] = q + 1;
        }
        SIZE_T s1 = s;
        if (!s)
          for (int st = 16; st < 520 && !s1; st += 4)
            if (o + st * 3 + 128 < n && len8(b + o + st, b + n) && len8(b + o + st * 2, b + n) &&
                len8(b + o + st * 3, b + n))
              s1 = st;
        if (!s1) s1 = 1 << 30;
        for (SIZE_T z = o; z + 128 < n && len8(b + z, b + n); z += s1)
          if (!only || ext((char *)b + z) && !_stricmp(ext((char *)b + z), only))
            keep((char *)b + z);
        if (nlist > gs[ng - 1] && ng < 598) gs[ng++] = nlist;
      } while (FindNextFileA(q, &fd));
      FindClose(q);
    }
  }
  if (ng == 1) {
    for (int i = 0; i < nalt; i++) keep(alt_[i]);
    gs[0] = 1, gs[1] = nlist, ng = 2;
  }
  VirtualFree(b, 0, MEM_RELEASE);
  char d[MAX_PATH];
  int l = tail(w->nm.s) - w->nm.s;
  if (l) {
    for (int i = 1; i < nlist; i++)
      if (tail(list[i]) == list[i]) {
        sprintf(d, "%.*s%s", l, w->nm.s, list[i]);
        list[i] = _strdup(d);
      }
  }
}
// ---- a loader given an object that already holds the file's index record: the record is swapped
// with the name
typedef struct {
  W a;
  int n;
} At;
static At *oc, *pt;
static int noc, npt, recm;
static W *recs[4];
static int reco[4], nrec;
static uint32_t *hn;
#define MAXAT 262144
static uint32_t lowh(const char *s, int n) {
  uint32_t h = 5381;
  for (int i = 0; i < n; i++) h = h * 33 ^ tolower((BYTE)s[i]);
  return h;
}
static int byat(const void *a, const void *b) {
  W x = ((At *)a)->a, y = ((At *)b)->a;
  return x < y ? -1 : x > y;
}
static int alike(W a, W b) {
  BYTE x[64], y[64];
  int n = 0;
  if (!rd((void *)a, x, 64) || !rd((void *)b, y, 64)) return -1;
  for (int i = 0; i < 64; i++) n += x[i] == y[i];
  return n;
}
static void records(Watch *w) {
  nrec = recm = 0;
  if (w->nm.enc != A8 || nlist < 2) return;
  if (!oc) {
    SIZE_T z = 2 * MAXAT * sizeof(At) + 4 * MAXN * sizeof(W) + 65536 * 4;
    BYTE *q = VirtualAlloc(0, z, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    if (!q) return;
    mine[nmine][0] = (W)q;
    mine[nmine++][1] = (W)q + z;
    oc = (At *)q;
    pt = oc + MAXAT;
    q += 2 * MAXAT * sizeof(At);
    for (int i = 0; i < 4; i++) recs[i] = (W *)q, q += MAXN * sizeof(W);
    hn = (uint32_t *)q;
  }
  memset(hn, 0, 65536 * 4);
  BYTE lens[128] = {0};
  int ends[256] = {0};
  for (int i = 0; i < nlist; i++) {
    const char *t = tail(list[i]);
    int n = strlen(t);
    if (n < 3 || n > 100) continue;
    uint32_t h = lowh(t, n) & 65535;
    int dup = 0;
    while (hn[h]) {
      if (!_stricmp(tail(list[hn[h] - 1]), t)) {
        dup = 1;
        break;
      }
      h = (h + 1) & 65535;
    }
    if (!dup) hn[h] = i + 1;
    lens[n] = 1;
    ends[tolower((BYTE)t[n - 1])] = 1;
  }
  noc = 0;
  {
    EACH(m) {
      if (!rw(&m) || skip(&m)) continue;
      BYTE *b = (BYTE *)a_;
      SIZE_T n = e_ - a_;
      for (SIZE_T e = 3; e < n; e++)
        if (!b[e] && b[e - 1] && ends[tolower(b[e - 1])])
          for (int l = 3; l <= 100 && (SIZE_T)l <= e && b[e - l] >= 32; l++)
            if (lens[l]) {
              uint32_t h = lowh((char *)b + e - l, l) & 65535;
              for (; hn[h]; h = (h + 1) & 65535) {
                const char *t = tail(list[hn[h] - 1]);
                if (!_strnicmp(t, (char *)b + e - l, l) && !t[l]) {
                  if (noc < MAXAT) oc[noc].a = (W)b + e - l, oc[noc++].n = hn[h] - 1;
                  break;
                }
              }
            }
    }
  }
  qsort(oc, noc, sizeof *oc, byat);
  npt = 0;
  if (noc) {
    EACH(m) {
      if (!rw(&m) || skip(&m)) continue;
      for (W *p = (W *)a_; (W)p < e_; p++) {
        if (*p < oc[0].a || *p > oc[noc - 1].a) continue;
        int l = 0, h = noc;
        while (l < h) {
          int x = (l + h) / 2;
          if (oc[x].a < *p)
            l = x + 1;
          else
            h = x;
        }
        if (l < noc && oc[l].a == *p && npt < MAXAT) pt[npt].a = (W)p, pt[npt++].n = oc[l].n;
      }
    }
  }
  const char *me = tail(list[0]);
  int own_ = 0;
  {
    uint32_t h = lowh(me, strlen(me)) & 65535;
    while (hn[h] && _stricmp(tail(list[hn[h] - 1]), me)) h = (h + 1) & 65535;
    own_ = hn[h] ? hn[h] - 1 : 0;
  }
  W base_ = arg(&w->c, w->arg);
  for (int o = 0; o < 0x200 && nrec < 4; o += sizeof(W)) {
    W q;
    if (!rd((void *)(base_ + o), &q, sizeof q) || q < 0x10000 || own(q)) continue;
    long k = -1;
    At *t = 0;
    int nt = 0;
    for (int i = 0; i < npt && k < 0; i++)
      if (pt[i].n == own_ && pt[i].a >= q && pt[i].a - q < 0x80) k = pt[i].a - q, t = pt, nt = npt;
    for (int i = 0; i < noc && k < 0; i++)
      if (oc[i].n == own_ && oc[i].a >= q && oc[i].a - q < 0x100) k = oc[i].a - q, t = oc, nt = noc;
    if (k < 0) continue;
    W *R = recs[nrec];
    static int best_[MAXN];
    memset(R, 0, MAXN * sizeof(W));
    memset(best_, 255, sizeof best_);
    int got = 0;
    for (int i = 0; i < nt; i++) {
      int x = alike(t[i].a - k, q);
      if (x > best_[t[i].n]) {
        got += !R[t[i].n];
        best_[t[i].n] = x;
        R[t[i].n] = t[i].a - k;
      }
    }
    LOG(" record at +%x, name at %ld in it, %d names have one", o, k, got);
    if (got > 2) reco[nrec++] = o;
  }
}
static BYTE *seenb;
static int nseen, fseen;
static CONTEXT rc;
static BYTE *rst;
static SIZE_T nrst;
static W rseh;
static LONG nread, nr0;
static int64_t own_bytes;  // read by the call with its own name
static int alike_;         // calls with another name that read just as much: they never saw it
static int64_t nbytes;
static char *rname[MAXN];
static long gsum[600];
static int gcnt[600], atret, n1, base;
static long total;
static volatile int broke;
static BYTE *stub;
static int lok;
#define ALT (512 << 10)
static BYTE *alt;
static const char *pname;
static int pend;
static void hop(CONTEXT *c, int what) {
  pend = what;
  IP(c) = (W)stub + 16;
  SP(c) = (W)alt + ALT - 256;
  c->EFlags &= ~0x100;
}
static void go(CONTEXT *c, const char *nm) {
  pname = nm;
  hop(c, 1);
}
static void go_(CONTEXT *c, const char *nm) {
  nr0 = nread;
  nbytes = 0;
  incall = 1;
  if (!recm || nm == list[0]) {
    again(c, tr, nm);
    return;
  }
  again(c, tr, 0);
  if (tr->nm.enc == W16)
    to_wide(nm, (WCHAR *)tr->nm.p, 250);
  else
    memcpy((void *)tr->nm.p, nm, strlen(nm) + 1);
  if (!nrec) return;
  int i;
  const char *t = tail(nm);
  uint32_t h = lowh(t, strlen(t)) & 65535;
  while (hn[h] && _stricmp(tail(rname[hn[h] - 1]), t)) h = (h + 1) & 65535;
  if (!hn[h]) return;
  i = hn[h] - 1;
  W b = arg(&tr->c, tr->arg);
  for (int k = 0; k < nrec; k++)
    if (recs[k][i]) *(W *)(b + reco[k]) = recs[k][i];
}
static void leave(CONTEXT *c, int ok) {
  lok = ok;
  hop(c, 2);
}
static void leave_(CONTEXT *c) {
  int ok = lok;
  DWORD fl = c->ContextFlags;
  memcpy((void *)SP(&rc), rst, nrst);
  *c = rc;
  c->ContextFlags = fl;
  teb(&rseh);
  unfreeze();
  quiet(0);
  if (!ok) {
    const char *x = ext(tr->nm.s);
    if (!atret) copy_text(tr->b->bad[tr->arg], x ? x : "-", 8);
  } else {
    done = 1;
    for (int i = 0; i < nbp; i++)
      if (bp[i].kind != LINK) on(bp + i, 0);
  }
  atret = 0;
  tr = 0;
  nw = 0;
  busy = 0;
  others(0);
}
static void begin(CONTEXT *c, Watch *w, int f) {
  busy = 1;
  MemoryBarrier();
  for (int i = 0; wbusy; i++) {
    if (i == 500) {
      LOG("the watchdog is held up");
      busy = 0;
      nw = 0;
      return;
    }
    Sleep(2);
  }
  others(1);
  findnames(w);
  LOG("loader? %p arg %d enc %d obj %d \"%s\" japanese %d names %d archives %d", w->b->a, w->arg,
      w->nm.enc, w->nm.obj, w->nm.s, f, nlist, w->b->nar);
  tn = 0;
  ti = 0;
  tgood = 0;
  nsig = final = 0;
  tphase = 0;
  broke = 0;
  memset(use, 0, sizeof use), memset(gsum, 0, sizeof gsum), memset(gcnt, 0, sizeof gcnt);
  int k = nlist < 2 ? 0 : gs[1] - 1;
  n1 = k < 16 ? k : 16;
  for (int i = 0; i < n1; i++) pgr[tn] = 0, pick[tn++] = 1 + k * i / n1;
  if (n1)
    n1++, memmove(pick + 1, pick, tn * sizeof *pick), memmove(pgr + 1, pgr, tn * sizeof *pgr),
        pick[0] = pgr[0] = 0, tn++;
  for (int g = 1; g + 1 < ng; g++)
    for (int i = 0; i < 2 && i < gs[g + 1] - gs[g]; i++)
      pgr[tn] = g, pick[tn++] = gs[g] + (gs[g + 1] - gs[g]) * i / 2;
  records(w);
  memcpy(rname, list, nlist * sizeof *list);
  if (!n1 || !freeze()) {
    LOG(" %s", n1 ? "no room for a copy" : "no other names");
    {
      const char *x = ext(w->nm.s);
      copy_text(w->b->bad[w->arg], x ? x : "-", 8);
    }
    nw = 0;
    busy = 0;
    others(0);
    return;
  }
  LOG(" frozen: %d MB in %d regions", (int)(secn >> 20), nrg);
  rc = *c;
  rseh = teb(0);
  nrst = STK;
  nrst = stack(SP(c), rst);
  busy = 1;
  quiet(1);
  tr = w;
  go(c, list[pick[0]]);
}
static void next(CONTEXT *c, const char *note) {
#ifdef _WIN64
  W rax = c->Rax;
#else
  W rax = c->Eax;
#endif
  incall = 0;
  if (broke) others(2), broke = 0;
  int lost = thaw(), f = *note == 'o' ? outj : 0;
  const char *nm = tphase ? list[ti] : list[pick[ti]];
  if (lost) LOG(" %d pieces of memory gone", lost);
  if (tphase == 0) {
    if (ti < n1)
      LOG(" try \"%s\" %s japanese %d, %ld reads %d bytes, eax %p", nm, note, f, nread - nr0,
          (int)nbytes, (void *)rax);
    gsum[pgr[ti]] += f;
    gcnt[pgr[ti]]++;
    if (f >= 15) {
      if (ti) tgood++;
      use[pgr[ti]] = 1;
    }
    if (!ti)
      own_bytes = nbytes, alike_ = 0;
    else
      alike_ += nbytes == own_bytes;
    if (++ti == 1 && *note != 'o' || ti == tn && tgood < 2) {
      // The name also goes by another way (a register, a record looked up before): written over
      // where it stands, which every way leads to.
      MEMORY_BASIC_INFORMATION m;
      if (ti == tn && !recm &&
          (nrec || alike_ >= tn - 1 && own_bytes && VirtualQuery((void *)tr->nm.p, &m, sizeof m) &&
                       rw(&m))) {
        LOG(" again, the name written over, %d records", nrec);
        recm = 1;
        ti = 0;
        tgood = 0;
        nsig = 0;
        memset(use, 0, sizeof use), memset(gsum, 0, sizeof gsum), memset(gcnt, 0, sizeof gcnt);
        go(c, list[pick[0]]);
        return;
      }
      LOG(" no");
      leave(c, 0);
      return;
    }
    if (ti < tn) {
      go(c, list[pick[ti]]);
      return;
    }
    use[0] = 1;
    double est = 0;
    for (int g = 0; g + 1 < ng; g++)
      if (use[g] && gcnt[g]) est += (double)gsum[g] / gcnt[g] * (gs[g + 1] - gs[g]);
    if (est < 4000) {
      LOG(" too little: about %d", (int)est);
      if (npoor < 8 && ext(tr->nm.s)) copy_text(poor[npoor++], ext(tr->nm.s), 8);
      leave(c, 0);
      return;
    }
    int k = 1, u = 0;
    for (int g = 0; g + 1 < ng; g++) {
      u += use[g];
      for (int i = gs[g]; i < gs[g + 1]; i++)
        if (use[g]) list[k++] = list[i];
    }
    memset(seen, 0, 65536 * 4);
    nlist = 0;
    for (int i = 0; i < k; i++) {
      int z = at_(list[i]);
      if (z >= 0) list[nlist++] = list[i], seen[z] = nlist;
    }
    LOG(" yes: %d of %d groups, %d names", u, ng - 1, nlist);
    tphase = 1;
    final = 1;
    ti = 0;
    total = 0;
    nfull = 0;
    go(c, list[0]);
    return;
  }
  if (atret && !ti && f < fseen / 2 && nseen) {
    memcpy(out, seenb, nseen);
    memset(out2, 0, nseen);
    nout = nseen;
    f = fseen;
    note = "ok";
  }
  save(base + ti, nm, f, note);
  total += f;
  if (++ti < nlist) {
    go(c, list[ti]);
    return;
  }
  LOG("%s set %d: %d files, japanese %ld", total >= 8000 && nfull >= 8 ? "done:" : "too little,",
      set, nlist, total);
  base += nlist;
  set++;
  if (!atret && total < 8000 && npoor < 8 && ext(tr->nm.s))
    copy_text(poor[npoor++], ext(tr->nm.s), 8);
  leave(c, total >= 8000 && nfull >= 8);
}

// ---- KiriKiri
typedef struct Exp {
  struct {
    void *q;
    char(__cdecl *narrow)(struct Exp *, const char **, void **, unsigned);
  } *v;
} Exp;
static Exp *ex;
static DWORD etid;
static IStream *(__stdcall *open_)(void *, DWORD);
static void *(__stdcall *mk)(const WCHAR *);
static HHOOK hk;
static int ki;
static LRESULT CALLBACK msg(int code, WPARAM w, LPARAM l) {
  MSG *m = (MSG *)l;
  if (code >= 0 && w == PM_REMOVE && m->message == WM_APP + 771 && ki < nlist) {
    m->message = WM_NULL;
    WCHAR n[300];
    to_wide(list[ki], n, 300);
    void *s = mk(n);
    IStream *f = open_(&s, 0);
    STATSTG t;
    char p[MAX_PATH];
    ULONG g = 0, q;
    if (f) {
      if (!f->lpVtbl->Stat(f, &t, 1) && t.cbSize.QuadPart < (64 << 20)) {
        BYTE *b = malloc(t.cbSize.LowPart + 1);
        while (g < t.cbSize.LowPart &&
               !FAILED(f->lpVtbl->Read(f, b + g, t.cbSize.LowPart - g, &q)) && q)
          g += q;
        sprintf(p, "%d.new", ki);
        wr(p, b, g);
        free(b);
      }
      f->lpVtbl->Release(f);
    }
    save(ki, list[ki], 0, f ? "ok" : "none");
    if (++ki < nlist)
      PostThreadMessageA(etid, WM_APP + 771, 0, 0);
    else {
      done = 1;
      LOG("done: %d files", nlist);
      UnhookWindowsHookEx(hk);
    }
  }
  return CallNextHookEx(hk, code, w, l);
}
static void krkr(void) {
  const char *q[2] = {"IStream * ::TVPCreateIStream(const ttstr &,tjs_uint32)",
                      "tTJSVariantString * ::TJSAllocVariantString(const tjs_char *)"};
  void *f[2] = {0, 0};
  ex->v->narrow(ex, q, f, 2);
  open_ = f[0];
  mk = f[1];
  LOG("krkr open %p string %p", f[0], f[1]);
  if (!open_ || !mk) return;
  nlist = 0;
  memset(seen, 0, 65536 * 4);
  for (int k = 0; k < 2; k++) {
    MEMORY_BASIC_INFORMATION m;
    W a = 0x10000;
    for (; VirtualQuery((void *)a, &m, sizeof m);) {
      W e = (W)m.BaseAddress + m.RegionSize;
      if (e <= a) break;
      if (m.State == MEM_COMMIT && m.Protect == PAGE_READWRITE && m.Type == MEM_PRIVATE &&
              !ours(a) ||
          m.State == MEM_COMMIT && m.Protect == PAGE_EXECUTE_READWRITE && !ours(a)) {
        BYTE *b = malloc(e - a);
        if (b) {
          if (rd((void *)a, b, e - a)) byext(b, e - a, k ? ".ks" : ".scn", W16);
          free(b);
        }
      }
      a = e;
    }
    if (nlist > 2) break;
  }
  {
    static int was;
    LOG("names %d", nlist);
    if (nlist < 3 || nlist != was) {
      was = nlist;
      return;
    }
  }
  hk = SetWindowsHookExA(WH_GETMESSAGE, msg, 0, etid);
  PostThreadMessageA(etid, WM_APP + 771, 0, 0);
}
typedef struct {
  ULONG fl;
  const void *full, *base;
  void *dll;
  ULONG size;
} Note;
static void CALLBACK loaded(ULONG why, const Note *n, void *x) {
  if (why != 1 || ex) return;
  void *p = (void *)GetProcAddress(n->dll, "V2Link");
  if (!p) p = (void *)GetProcAddress(n->dll, "_V2Link@4");
  if (p) add(p, LINK, 0);
}

static volatile int inveh;
static LONG CALLBACK veh_(EXCEPTION_POINTERS *e);
static void imports(HMODULE m);
static LONG CALLBACK veh(EXCEPTION_POINTERS *e) {
  int m = GetCurrentThreadId() == wtid;
  if (m) inveh++;
  LONG r = veh_(e);
  if (m) inveh--;
  return r;
}
static void onread(W h, W n, CONTEXT *c) {
  nread++;
  if (n < 64 || done || tr || ex || busy || GetFileType((HANDLE)h) != FILE_TYPE_DISK) return;
  sawfile((HANDLE)h);
  if (nw && GetCurrentThreadId() == wtid) {
    char f[MAX_PATH];
    if (!looked) {
      looked = 1;
      look(0);
      settle();
    }
    if (GetFinalPathNameByHandleA((HANDLE)h, f, MAX_PATH, 0)) {
      char *g = !strncmp(f, "\\\\?\\", 4) ? f + 4 : f;
      int i;
      for (i = 0; i < narch && strcmp(arch[i], g); i++);
      if (i == narch) {
        if (narch == 64)
          i = -1;
        else
          strcpy(arch[narch++], g);
      }
      for (int k = 0; i >= 0 && k < nw; k++) {
        Bp *b = wt[k].b;
        int q = 0;
        while (q < b->nar && b->ar[q] != i) q++;
        if (q == b->nar && q < 4) b->ar[b->nar++] = i;
      }
    }
    for (int i = 0; i < nw; i++) wt[i].reads++;
  }
  frames(c);
}
static BOOL(WINAPI *rf)(HANDLE, void *, DWORD, DWORD *, OVERLAPPED *);
static BOOL WINAPI myread(HANDLE h, void *b, DWORD n, DWORD *g, OVERLAPPED *o) {
  if (n >= 64 && !incall) {
    CONTEXT c;
    DWORD le = GetLastError();
    c.ContextFlags = CONTEXT_FULL;
    RtlCaptureContext(&c);
    EnterCriticalSection(&cs);
    onread((W)h, n, &c);
    LeaveCriticalSection(&cs);
    SetLastError(le);
  } else {
    nread++;
    if (incall) nbytes += n;
  }
  return rf(h, b, n, g, o);
}
static void imports(HMODULE m) {
  if ((W)m == dll[1]) return;
  BYTE *b = (void *)m;
  IMAGE_NT_HEADERS *h = (void *)(b + ((IMAGE_DOS_HEADER *)b)->e_lfanew);
  IMAGE_DATA_DIRECTORY *d = h->OptionalHeader.DataDirectory + 1;
  if (!d->VirtualAddress) return;
  void *k = GetProcAddress(GetModuleHandleA("kernel32.dll"), "ReadFile");
  for (IMAGE_IMPORT_DESCRIPTOR *i = (void *)(b + d->VirtualAddress); i->Name; i++)
    for (void **t = (void **)(b + i->FirstThunk); *t; t++)
      if (*t == k || *t == (void *)rf) {
        DWORD o;
        if (VirtualProtect(t, sizeof *t, PAGE_READWRITE, &o)) {
          *t = (void *)myread;
          VirtualProtect(t, sizeof *t, o, &o);
        }
      }
}
static LONG CALLBACK veh_(EXCEPTION_POINTERS *e) {
  CONTEXT *c = e->ContextRecord;
  DWORD code = e->ExceptionRecord->ExceptionCode, me = GetCurrentThreadId();
  if (code == EXCEPTION_SINGLE_STEP && rearm) {
    EnterCriticalSection(&cs);
    if (rearm->on) put(rearm->a, 0xcc);
    rearm = 0;
    LeaveCriticalSection(&cs);
    return EXCEPTION_CONTINUE_EXECUTION;
  }
  static int nav;
  if (code == EXCEPTION_ACCESS_VIOLATION && nav < 16 &&
      (!tr || !incall || (IP(c) >= dll[1] && IP(c) < dll[1] + 0x400000))) {
    nav++;
    if (IP(c) >= dll[1] && IP(c) < dll[1] + 0x400000)
      LOG("MY FAULT at +%x phase %d ti %d", (int)(IP(c) - dll[1]), tphase, ti);
    LOG("fault in thread %lx (loader's %lx, trial %d, in call %d) at %p, address %p", me, wtid,
        !!tr, incall, (void *)IP(c), (void *)e->ExceptionRecord->ExceptionInformation[1]);
  }
  if (tr && me == wtid &&
      (code == EXCEPTION_ACCESS_VIOLATION || code == 0xE06D7363 ||
       code == EXCEPTION_ILLEGAL_INSTRUCTION || code == EXCEPTION_INT_DIVIDE_BY_ZERO ||
       code == EXCEPTION_PRIV_INSTRUCTION) &&
      incall && !(IP(c) >= dll[1] && IP(c) < dll[1] + 0x400000)) {
    next(c, code == 0xE06D7363 ? "throw" : "fault");
    return EXCEPTION_CONTINUE_EXECUTION;
  }
  if (tr && me == wtid && code == EXCEPTION_BREAKPOINT &&
      e->ExceptionRecord->ExceptionAddress == stub + 16) {
    if (pend == 1)
      go_(c, pname);
    else
      leave_(c);
    return EXCEPTION_CONTINUE_EXECUTION;
  }
  if (tr && me == wtid && code == EXCEPTION_BREAKPOINT &&
      (e->ExceptionRecord->ExceptionAddress == stub ||
       (at(e->ExceptionRecord->ExceptionAddress) &&
        at(e->ExceptionRecord->ExceptionAddress)->kind == BOX))) {
    int st = e->ExceptionRecord->ExceptionAddress == stub;
    if (!st && tgood == 0 && ti < 3) {
      W a = arg(c, sizeof(W) == 8 ? 1 : 2);
      char t[300] = {0};
      WCHAR *w = (void *)a;
      Bp *q = at(e->ExceptionRecord->ExceptionAddress);
      if (!IsBadReadPtr((void *)a, 300)) {
        if (((BYTE *)a)[1])
          copy_text(t, (char *)a, 300);
        else
          WideCharToMultiByte(932, 0, w, -1, t, 300, 0, 0);
      }
      LOG("  message: %s", t);
    }
    next(c, st ? "stuck" : "message");
    return EXCEPTION_CONTINUE_EXECUTION;
  }
  if (code != EXCEPTION_BREAKPOINT) return EXCEPTION_CONTINUE_SEARCH;
  void *a = e->ExceptionRecord->ExceptionAddress;
  Bp *b = at(a);
  if (!b) return EXCEPTION_CONTINUE_SEARCH;
  IP(c) = (W)a;
  EnterCriticalSection(&cs);
  if (b->kind == FREE) {
    if (tr && !myfree && me == wtid) {
      W q;
      rd((void *)SP(c), &q, sizeof q);
      IP(c) = q;
      SP(c) += sizeof(W) == 8 ? 8 : 20;
#ifdef _WIN64
      c->Rax = 0;
#else
      c->Eax = 0;
#endif
      LeaveCriticalSection(&cs);
      return EXCEPTION_CONTINUE_EXECUTION;
    }
  } else if (b->kind == LINK) {
    on(b, 0);
    if (!ex) {
      W v[2];
      rd((void *)SP(c), v, sizeof v);
      ex = (Exp *)(sizeof(W) == 8 ? arg(c, 0) : v[1]);
      etid = me;
      LOG("krkr interface %p", ex);
    }
  } else if (b->kind == READ) {
#ifdef _WIN64
    onread(c->Rcx, c->R8 & 0xffffffff, c);
#else
    W v[4];
    rd((void *)c->Esp, v, 16);
    onread(v[1], v[3], c);
#endif
  } else if (b->kind == SITE && !done && !tr) {
    if (nw && me != wtid) {
      if (GetTickCount() - wt0 < 3000) {
        put(b->a, b->old);
        rearm = b;
        c->EFlags |= 0x100;
        LeaveCriticalSection(&cs);
        return EXCEPTION_CONTINUE_EXECUTION;
      }
      nw = 0;
    }
    int nm = 0;
    for (int j = 0; j < NARG; j++)
      if (b->named[j] * 5 >= b->hits * 3) nm = 1;
    if (++b->hits > (nm ? 3000 : 100)) {
      on(b, 0);
      b->dead = 1;
      LeaveCriticalSection(&cs);
      return EXCEPTION_CONTINUE_EXECUTION;
    }
    if (!armed) {
      for (int j = 0; j < NARG; j++) {
        Name m;
        if (name(arg(c, j), &m) && !strstr(m.s, ":\\")) b->named[j]++;
      }
    } else if (!nw || me == wtid) {
      int made = 0;
      for (int j = 0; j < NARG; j++) {
        Name m;
        if (!name(arg(c, j), &m) || strstr(m.s, ":\\")) continue;
        b->named[j]++;
        copy_text(b->last, m.s, 40);
        if (media(m.s) || b->named[j] * 5 < b->hits * 4 || b->tries[j] >= 98 || nw == 16 || made)
          continue;
        b->tries[j]++;
        const char *x = ext(m.s);
        if (b->good[j] && !tr && b->tries[j] < 99 && !media(m.s) && !isarch(b, m.s) &&
            !same(b->bad[j], x ? x : "-")) {
          static Watch g;
          void *st = g.st;
          g = (Watch){0};
          g.st = st;
          nw = 0;
          g.b = b;
          g.c = *c;
          g.arg = j;
          g.nm = m;
          g.seh = teb(0);
          if (!g.st) g.st = malloc(STK);
          g.nst = STK;
          g.nst = stack(SP(c), g.st);
          wtid = me;
          b->tries[j]--;
          begin(c, &g, b->good[j]);
          LeaveCriticalSection(&cs);
          return EXCEPTION_CONTINUE_EXECUTION;
        }
        if (!nw) {
          wtid = me;
          looked = 0;
          wt0 = GetTickCount();
        }
        b->nar = 0;
        Watch *w = wt + nw++;
        w->b = b;
        w->c = *c;
        w->arg = j;
        w->nm = m;
        w->reads = 0;
        w->seh = teb(0);
        if (!w->st) w->st = malloc(STK);
        w->nst = STK;
        w->nst = stack(SP(c), w->st);
        add((BYTE *)a + b->len, RET, 0);
        Bp *r = at((BYTE *)a + b->len);
        if (r) on(r, 1);
        made = 1;
      }
    }
  } else if (b->kind == RET && !nw && !tr)
    on(b, 0);
  if ((nw || tr) && me == wtid &&
      (BYTE *)a == (tr ? tr : wt + nw - 1)->b->a + (tr ? tr : wt + nw - 1)->b->len &&
      SP(c) >= SP(&(tr ? tr : wt + nw - 1)->c)) {  // the watched call is back
    if (tr) {
      next(c, "ok");
      if (tr) {
        LeaveCriticalSection(&cs);
        return EXCEPTION_CONTINUE_EXECUTION;
      }
    } else {
      Watch *w = wt + nw - 1;
      int f = 0;
      if (w->reads) {
        look(0);
        Area *ba = best(&f);
        if (ba && f >= 800) {
          nseen = ba->n < BUF ? ba->n : BUF;
          fseen = f;
          if (!rd((void *)ba->a, seenb, nseen)) nseen = 0;
        }
        if (f >= 120) {
          if (!w->b->good[w->arg])
            LOG("%p arg %d \"%s\": japanese %d", w->b->a, w->arg, w->nm.s, f);
          for (int j = 0; j < NARG; j++)
            if (w->b->named[j] * 5 >= w->b->hits * 3 && w->b->tries[j] < 99)
              w->b->good[j] = f, w->b->tries[j] = 0;
          if (f >= 800)
            for (int j = 0; j < NARG && !tr; j++) {
              Name m;
              if (!w->b->good[j] || (w->b->once >> j & 1) || !name(arg(&w->c, j), &m) ||
                  isarch(w->b, m.s) || media(m.s))
                continue;
              w->b->once |= 1 << j;
              static Watch g;
              void *st = g.st;
              if (!st) st = malloc(STK);
              g = *w;
              g.st = st;
              memcpy(st, w->st, w->nst);
              g.arg = j;
              g.nm = m;
              atret = 1;
              begin(c, &g, f);
              if (tr) {
                LeaveCriticalSection(&cs);
                return EXCEPTION_CONTINUE_EXECUTION;
              }
              atret = 0;
            }
        }
        settle();
        looked = 0;
        if (nw) nw--;  // begin() may have dropped every watch
      } else {
        w->b->tries[w->arg]--;
        w->b->named[w->arg]--;
        nw--;
      }
    }
  } else if (nw && !tr && me == wtid && SP(c) > SP(&wt[nw - 1].c) + 256)
    nw--;  // it left some other way
  put(b->a, b->old);
  if (b->on) {
    rearm = b;
    c->EFlags |= 0x100;
  }
  LeaveCriticalSection(&cs);
  return EXCEPTION_CONTINUE_EXECUTION;
}
static int box;
static DWORD WINAPI work(void *x) {
  for (int i = 0;; i++) {
    if (done || (i > GIVEUP && !tr && !busy)) {
      if (!done) {
        LOG("nothing found");
        EnterCriticalSection(&cs);
        done = 1;
        for (int k = 0; k < nbp; k++) on(bp + k, 0);
        LeaveCriticalSection(&cs);
        wr("none", "", 0);
      } else {
        while (busy || tr) Sleep(50);
        if (lh) CloseHandle(lh);
        wr("done", "", 0);
      }
      return 0;
    }
    wbusy = 1;
    MemoryBarrier();
    if (!busy && !tr) {
      modules();
      if (!i) {
        add(GetProcAddress(GetModuleHandleA("ntdll.dll"), "NtFreeVirtualMemory"), FREE, 0);
        {
          Bp *f = at(GetProcAddress(GetModuleHandleA("ntdll.dll"), "NtFreeVirtualMemory"));
          if (f) on(f, 0);
        }
      }
      if (!box) {
        HMODULE u = GetModuleHandleA("user32.dll");
        if (u && GetModuleHandleA("kernel32.dll")) {
          static const char *q[] = {"MessageBoxA",   "MessageBoxW",         "MessageBoxExA",
                                    "MessageBoxExW", "MessageBoxIndirectA", "MessageBoxIndirectW"};
          for (int k = 0; k < 6; k++) add(GetProcAddress(u, q[k]), BOX, 0);
          add(GetProcAddress(GetModuleHandleA("kernel32.dll"), "ExitProcess"), BOX, 0);
          box = 1;
        }
      }
      if (!armed) {
        look(1);
        armed = 1;
      }
      if (i == 50 && !nread) {
        LOG("no imported reads: breakpoint");
        add((void *)rf, READ, 0);
      }
      if (i % 25 == 24) {
        if (ex && !hk) krkr();
      }
    }
    wbusy = 0;
    if (tr && incall && !ti && !tphase && GetTickCount() - tt > 600) {
      EnterCriticalSection(&cs);
      if (tr && incall && !ti && !tphase) {
        LOG(" the call itself waits for another thread: left alone");
        incall = 0;
        {
          const char *x = ext(tr->nm.s);
          for (int j = 0; j < NARG; j++) copy_text(tr->b->bad[j], x ? x : "-", 8);
        }
        unfreeze();
        tr = 0;
        nw = 0;
        quiet(0);
        busy = 0;
        others(0);
      }
      LeaveCriticalSection(&cs);
    }
    if (tr && incall && (ti || tphase) && GetTickCount() - tt > 2000) {
      HANDLE t = OpenThread(THREAD_ALL_ACCESS, 0, wtid);
      if (t) {
        SuspendThread(t);
        CONTEXT c;
        c.ContextFlags = CONTEXT_CONTROL;
        if (!inveh && GetTickCount() - tt > 2000 && GetThreadContext(t, &c)) {
          LOG("stuck in \"%s\" at %p", ti < nlist ? list[ti] : "?", (void *)IP(&c));
          IP(&c) = (W)stub;
          broke = 1;
          others(0);
          tt = GetTickCount();
          SetThreadContext(t, &c);
        }
        ResumeThread(t);
        CloseHandle(t);
      }
    }
    Sleep(200);
  }
}
BOOL WINAPI DllMain(HINSTANCE h, DWORD r, void *x) {
  if (r != DLL_PROCESS_ATTACH) return TRUE;
  DWORD dn = GetEnvironmentVariableW(L"CHIMI_SCRIPT_DIR", dir, MAX_PATH - 32);
  if (!dn || dn >= MAX_PATH - 32) return FALSE;
  WCHAR p[MAX_PATH];
  wsprintfW(p, L"%s\\log.txt", dir);
  lg = _wfopen(p, L"a")  /* a launcher and its game both write */;
  if (!lg) return FALSE;
  t0 = GetTickCount();
  InitializeCriticalSection(&cs);
  dll[1] = (W)h;
  rf = (void *)GetProcAddress(GetModuleHandleA("kernelbase.dll"), "ReadFile");
  GetModuleFileNameA(0, home, MAX_PATH);
  *(strrchr(home, '\\') + 1) = 0;
  pg = VirtualAlloc(0, cap * sizeof(Pg), MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
  mine[nmine][0] = (W)pg;
  mine[nmine++][1] = (W)(pg + cap);
  SIZE_T z = (sizeof(W) == 8 ? 1024u : 128u);
  arena = VirtualAlloc(0, z << 20, MEM_RESERVE, PAGE_READWRITE);
  mine[nmine][0] = (W)arena;
  mine[nmine++][1] = (W)arena + (z << 20);
  nbuf = VirtualAlloc(0, 65536, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
  mine[nmine][0] = (W)nbuf;
  mine[nmine++][1] = (W)nbuf + 65536;
  alt = VirtualAlloc(0, ALT, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
  mine[nmine][0] = (W)alt;
  mine[nmine++][1] = (W)alt + ALT;
  stub = VirtualAlloc(0, P, MEM_COMMIT | MEM_RESERVE, PAGE_EXECUTE_READWRITE);
  memset(stub, 0xcc, P);
  {
    SIZE_T bz = 5 * (SIZE_T)BUF + 16384 * sizeof(Rg) + 65536 * sizeof(W) + STK + P;
    BYTE *q = VirtualAlloc(0, bz, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
    mine[nmine][0] = (W)q;
    mine[nmine++][1] = (W)q + bz;
    out = q;
    out2 = q + BUF;
    cur = q + 2 * BUF;
    cur2 = q + 3 * (SIZE_T)BUF;
    q += 4 * (SIZE_T)BUF;
    seenb = q;
    q += BUF;
    rg = (void *)q;
    q += 16384 * sizeof(Rg);
    bases = (void *)q;
    q += 65536 * sizeof(W);
    rst = q;
  }
  list = calloc(MAXN, sizeof *list);
  seen = calloc(65536, 4);
  LOG("loaded, %d bit, arena %p", (int)sizeof(W) * 8, arena);
  AddVectoredExceptionHandler(1, veh);
  LONG(NTAPI * reg)(ULONG, void *, void *, void **) =
      (void *)GetProcAddress(GetModuleHandleA("ntdll"), "LdrRegisterDllNotification");
  void *k;
  if (reg) reg(0, loaded, 0, &k);
  CreateThread(0, 0, work, 0, 0, &worker);
  return TRUE;
}
