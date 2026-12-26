#!/usr/bin/env python3
"""Import queue: adds uploaded books to the Calibre library, one at a time.

Runs as the library owner (the import container) on port 8767 behind nginx at
/calibre/import/api/. nginx only passes requests from accounts with the import
permission (auth_request to the account service) and sets X-Account-Id.
This is the only writer of metadata.db, so uploads from several readers are
queued and added by a single worker with `calibredb add`, then the catalog is
rebuilt so the books show up in the library.

  POST add?name=<file name>   body: the file   -> {"job": {...}}
       An extension's volume (made on a device) adds &identifier=chimi:ext:<repo>:<source>:<work>:<n>&title=
       &authors=&series=&seriesIndex=: the book with that Calibre identifier, if any, gets the file in place
       (same id and uuid, so reading data stays); any import account may replace any chimi:ext: book.
  GET  jobs?ids=a,b                            -> {"jobs": [...]} (own jobs only)
  POST series   {"apply": bool}                -> assign-series.py's plan (admins
       only: X-Account-Admin from the auth response): books without a series put into series, duplicate
       series merged; with apply, metadata.db is backed up, written and the
       catalog rebuilt
  POST catalog                                 -> {"books": n} after a full catalog
       rebuild (admins only)
  POST remove   {"ids": [catalog ids]}         -> {"removed": [...], "failed": [...]}
       (admins only): books go to Calibre's recycle bin (`calibredb remove`), game
       folders (negative ids) are deleted from VN_DIR; then the catalog is rebuilt.
  GET  /games/upload?title=&id=&size=   the sizes of the files already there of a Windows game's
       upload (`id`: a fingerprint of its files); POST with &path=&offset= appends a chunk.
  POST /games/finish {"title", "id", "files": {path: size}}   puts it in VN_DIR once complete.
       Books older than 14 days are emptied from the recycle bin daily (expire_trash).

A ZIP holding an ONScripter game (a script such as 0.txt or nscript.dat) is not
added to Calibre: the worker unpacks its game folder into VN_DIR, named after the
uploaded file, where the catalog lists it as a visual novel.

Job states: queued, adding, added (calibreId, title), duplicate, failed (error).

Sources (sources/api.py, endpoints under /sources/): works fetched from sites and added servers go into this queue
as EPUBs or CBZs, one job per volume, with their Calibre title, series, index, identifier and tag.
Standard library only, plus python3-cryptography for the passwords of added servers. Not part of upstream.
"""
import fcntl
import hashlib
import io
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import uuid
import zipfile
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, urlparse

# httpbase.py (shared request checks) is in the parent folder: /app in the images, server/ here.
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.realpath(__file__))))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(__file__))), 'api'))
sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import httpbase  # noqa: E402
from sources import api as sources  # noqa: E402
from sources.build import PAGE_EXTENSIONS  # noqa: E402

LIBRARY = os.environ.get('CALIBRE_LIBRARY', '/library')
STATE_DIR = os.environ.get('IMPORT_STATE_DIR', '/data/state/import')
CALIBREDB = os.environ.get('CALIBREDB', 'calibredb')
CATALOG_BUILDER = os.environ.get('CATALOG_BUILDER', '/usr/local/bin/build-calibre-catalog')
CATALOG_OUTPUT = os.environ.get('CATALOG_OUTPUT', '/data/state/catalog/catalog.json')
# Shared with assign-series.py, so only one of them writes metadata.db at a time.
WRITE_LOCK = os.path.join(STATE_DIR, 'calibre-write.lock')
PORT = int(os.environ.get('IMPORT_PORT', '8767'))
HOST = os.environ.get('IMPORT_HOST', '127.0.0.1')
# Same switch as the account service: uploads from plain-HTTP pages too.
# Server connect: the standalone app's origins; nginx's auth check took its bearer token.
CORS_ORIGINS = httpbase.cors_origins(os.environ.get('CORS_ORIGINS', ''))
# Made by the web container; nginx sends it as X-Internal-Token, so only nginx can call this service.
INTERNAL_TOKEN_FILE = os.environ.get('INTERNAL_TOKEN_FILE', '/data/state/internal-token')

FORMATS = ('epub', 'htmlz', 'txt', 'cbz', 'zip')
# Manga: queued as .cbz, since Calibre would unpack a .zip looking for a book inside.
MANGA_FORMATS = ('cbz', 'zip')
MAX_BYTES = 300 * 1024 * 1024
# Games are much larger than books; ZIP uploads may be this large if they hold one.
MAX_VN_BYTES = 8 * 1024 * 1024 * 1024
VN_DIR = os.environ.get('VN_DIR', '/vn')
# ONScripter scripts, as in build-catalog.py and lib/data/vn/vn.ts.
VN_SCRIPTS = ('0.txt', '00.txt', 'nscr_sec.dat', 'nscript.___', 'nscript.dat', 'onscript.nt2', 'onscript.nt3')
# Kept free when unpacking a game.
MIN_FREE_BYTES = int(os.environ.get('MIN_FREE_MB', '1024')) * 1024 * 1024
MAX_PENDING_PER_ACCOUNT = 100
# A zip's file list is parsed into memory whatever its bytes (300,000 entries took 169 MB), so uploads are refused above
# these, read from its end record. 200k entries at the largest real ones' 155 bytes each is 31 MB of list; the size is
# checked too because ZipFile parses by it and ignores the count.
MAX_ZIP_ENTRIES = 200_000
MAX_ZIP_DIRECTORY_BYTES = 48 * 1024 * 1024
# A manga file name that is only a volume number (第01巻, Vol.2, 03).
# An extension's volume uploaded by a device: repo key, source id, hash of the work's link, volume.
# The source: a Mangayomi id (a number) or a Manatan source id (a name).
EXT_IDENTIFIER = re.compile(r'chimi:ext:[0-9a-f]{12}:(?:-?\d{1,20}|[a-z0-9-]{1,40}):[0-9a-f]{12}:\d{1,5}')
GENERIC_NAME = re.compile(r'(?:[\W\d_]|[第巻話一二三四五六七八九十]|vol(?:ume)?|v|ch(?:apter)?)*', re.I)
# Finished jobs are kept this long so the uploader can read the outcome.
KEEP_FINISHED_SECONDS = 7 * 24 * 3600
ADD_TIMEOUT_SECONDS = 600
WORKER_RETRY_SECONDS = 30
CALIBRE_DEBUG = os.environ.get('CALIBRE_DEBUG', 'calibre-debug')
ASSIGN_SERIES = os.environ.get('ASSIGN_SERIES', '/app/assign-series.py')
series_busy = threading.Lock()
catalog_busy = threading.Lock()

lock = threading.Lock()
work = threading.Condition(lock)
jobs: dict[str, dict] = {}
# Uploads still being received (under lock): bytes per account, so checks count them too.
uploading: dict[str, list[int]] = {}
# Folders of game uploads a chunk is being written to
uploading_games: set[str] = set()


def queue_dir():
    return os.path.join(STATE_DIR, 'queue')


def jobs_path():
    return os.path.join(STATE_DIR, 'jobs.json')


def save_jobs():
    """Caller holds `lock`."""
    now = time.time()
    for job_id in [i for i, j in jobs.items()
                   if j['state'] in ('added', 'duplicate', 'failed') and now - j['updated'] > KEEP_FINISHED_SECONDS]:
        del jobs[job_id]
    tmp = jobs_path() + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(jobs, f, ensure_ascii=False)
    os.replace(tmp, jobs_path())


def job_file(file: str) -> str:
    """A queued file's job, written beside it so the queue survives losing jobs.json."""
    return os.path.join(queue_dir(), file + '.job')


def write_job_file(job: dict):
    tmp = job_file(job['file']) + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(job, f, ensure_ascii=False)
    os.replace(tmp, job_file(job['file']))


def remove_queued(file: str):
    for path in (os.path.join(queue_dir(), file), job_file(file)):
        try:
            os.remove(path)
        except OSError:
            pass


def recover_queue(loaded: bool) -> int:
    """Queued files missing from jobs get their job back from its .job file; files without one
    are leftovers of an interrupted upload, removed only when jobs.json was read. Caller holds
    `lock` or runs before the worker. Returns the jobs recovered."""
    known = {j['file'] for j in jobs.values()}
    names = set(os.listdir(queue_dir()))
    recovered = 0
    for name in names:
        if name.endswith(('.job', '.tmp')) or name in known:
            continue
        try:
            with open(job_file(name), encoding='utf-8') as f:
                job = json.load(f)
            if job.get('file') != name or not isinstance(job.get('id'), str):
                raise ValueError('job file does not match')
        except (OSError, ValueError):
            if loaded:
                remove_queued(name)
            continue
        job.update(state='queued', updated=time.time())
        jobs[job['id']] = job
        recovered += 1
    # Job files whose upload is gone, and half-written ones.
    for name in names:
        if name.endswith('.tmp') or (name.endswith('.job') and name[:-4] not in names):
            try:
                os.remove(os.path.join(queue_dir(), name))
            except OSError:
                pass
    return recovered


def load_jobs() -> bool:
    """False when jobs.json exists but couldn't be read (a corrupt one is moved aside):
    the queued files are then kept rather than taken for leftovers."""
    try:
        with open(jobs_path(), encoding='utf-8') as f:
            jobs.update(json.load(f))
    except FileNotFoundError:
        pass
    except (OSError, ValueError, TypeError) as error:
        print(f'jobs.json unreadable, queued files kept: {error!r}', file=sys.stderr)
        jobs.clear()
        if not isinstance(error, OSError):
            try:
                os.replace(jobs_path(), f'{jobs_path()}.bad-{int(time.time())}')
            except OSError:
                pass
        return False
    # A job interrupted by a restart is retried.
    for job in jobs.values():
        if job['state'] == 'adding':
            job['state'] = 'queued'
    return True


def clean_name(name: str) -> str:
    """File name without directories or control characters, keeping its extension."""
    name = os.path.basename(name.replace('\\', '/'))
    name = re.sub(r'[\x00-\x1f\x7f]', '', name).strip()
    return name[-200:]


def zip_list_too_big(path: str) -> bool:
    """Whether the zip's file list is over the limits, without parsing it. _EndRecData is zipfile's own reader of the
    end record, private but needed here: it handles zip64, and no public call stops short of the list."""
    with open(path, 'rb') as f:
        end = zipfile._EndRecData(f)
    return bool(end) and (end[zipfile._ECD_ENTRIES_TOTAL] > MAX_ZIP_ENTRIES
                          or end[zipfile._ECD_SIZE] > MAX_ZIP_DIRECTORY_BYTES)


def check_zip_private_api():
    """Stops the service at start if a new Python changed those private names' meaning: the limits would
    pass everything without a word. There is no public way to read the end record."""
    sample = io.BytesIO()
    with zipfile.ZipFile(sample, 'w') as archive:
        archive.writestr('a', '')
        archive.writestr('b', '')
    end = zipfile._EndRecData(sample)
    # A central directory record is 46 bytes plus the name.
    if not end or end[zipfile._ECD_ENTRIES_TOTAL] != 2 or end[zipfile._ECD_SIZE] != 2 * 47:
        raise RuntimeError(f'zipfile._EndRecData changed in this Python ({end}): update zip_list_too_big')


check_zip_private_api()


def check_book(path: str, ext: str) -> str:
    """Why the file isn't a usable book, or '' if it is."""
    if os.path.getsize(path) == 0:
        return 'The file is empty'
    if ext in ('epub', 'htmlz', 'cbz'):
        if not zipfile.is_zipfile(path):
            return f'Not a valid {ext.upper()} file'
        try:
            if zip_list_too_big(path):
                return 'This archive has too many files'
            with zipfile.ZipFile(path) as archive:
                names = set(archive.namelist())
        except zipfile.BadZipFile:
            return f'Not a valid {ext.upper()} file'
        if ext == 'epub' and 'META-INF/container.xml' not in names:
            return 'Not a valid EPUB file (no META-INF/container.xml)'
        if ext == 'cbz' and not any(n.lower().endswith(PAGE_EXTENSIONS) for n in names):
            return 'Not a manga archive (no images)'
        return ''
    with open(path, 'rb') as f:
        if b'\x00' in f.read(65536):
            return 'Not a text file'
    return ''


def zip_name(info: zipfile.ZipInfo) -> str:
    """A member's path. Japanese archives often hold Shift JIS names without the UTF-8
    flag, which zipfile reads as code page 437."""
    name = info.filename
    if not info.flag_bits & 0x800:
        for encoding in ('utf-8', 'cp932'):
            try:
                name = info.filename.encode('cp437').decode(encoding)
                break
            except UnicodeError:
                pass
    return name.replace('\\', '/')


def vn_root(names: list[str]) -> str | None:
    """The folder holding a game's script ('' or 'Game/'), the shallowest if several."""
    roots = sorted((name[:name.rfind('/') + 1] for name in names
                    if name.rsplit('/', 1)[-1].lower() in VN_SCRIPTS and '__MACOSX/' not in name),
                   key=lambda root: root.count('/'))
    return roots[0] if roots else None


def is_vn_zip(path: str) -> bool:
    try:
        if zip_list_too_big(path):
            return False
        with zipfile.ZipFile(path) as archive:
            return vn_root([zip_name(info) for info in archive.infolist()]) is not None
    except (OSError, zipfile.BadZipFile):
        return False


def vn_title(name: str) -> str:
    """The game's folder name: the uploaded file's name without .zip/.cbz."""
    title = re.sub(r'\.(?:zip|cbz)$', '', name, flags=re.I).strip().lstrip('.')
    # A file name holds 255 bytes, and Japanese takes 3 a character.
    return re.sub(r'[/\\:*?"<>|]', '_', title)[:150].encode()[:240].decode('utf-8', 'ignore') or 'game'


def add_vn(job: dict) -> dict:
    """Unpacks a game's folder from a queued ZIP into VN_DIR/<title>."""
    path = os.path.join(queue_dir(), job['file'])
    title = vn_title(job['name'])
    target = os.path.join(VN_DIR, title)
    if os.path.exists(target):
        return {'state': 'duplicate', 'error': 'Already in the visual novel folder'}
    tmp = os.path.join(VN_DIR, f".importing-{job['id']}")
    try:
        with zipfile.ZipFile(path) as archive:
            members = [(zip_name(info), info) for info in archive.infolist() if not info.is_dir()]
            root = vn_root([name for name, _ in members])
            if root is None:
                return {'state': 'failed', 'error': 'No ONScripter game in this ZIP'}
            files = []
            for name, info in members:
                parts = name[len(root):].split('/')
                # Only the game folder; nothing outside it, no macOS metadata.
                if (not name.startswith(root) or '__MACOSX/' in name or parts[-1].startswith('._')
                        or any(part in ('', '.', '..') for part in parts)):
                    continue
                files.append((parts, info))
            needed = sum(info.file_size for _, info in files)
            if needed > shutil.disk_usage(VN_DIR).free - MIN_FREE_BYTES:
                return {'state': 'failed', 'error': 'Not enough free space for this game'}
            for parts, info in files:
                dest = os.path.join(tmp, *parts)
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                with archive.open(info) as source, open(dest, 'wb') as out:
                    shutil.copyfileobj(source, out, 1 << 20)
        os.rename(tmp, target)
    except (OSError, zipfile.BadZipFile, RuntimeError, zlib.error, EOFError) as error:
        print(f"unpack {job['name']}: {error}", file=sys.stderr)
        return {'state': 'failed', 'error': 'Could not unpack this game'}
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return {'state': 'added', 'title': title}


def parse_added_ids(output: str) -> list[int]:
    """Book ids from `calibredb add` output ("Added book ids: 12, 13")."""
    match = re.search(r'Added book ids?:\s*([\d,\s]+)', output)
    return [int(i) for i in re.findall(r'\d+', match.group(1))] if match else []


def list_book(book_id: int) -> list | None:
    """`calibredb list`'s rows for this id: [] when Calibre has no such book, None when calibredb itself failed."""
    result = subprocess.run(
        [CALIBREDB, '--library-path', LIBRARY, 'list', '--search', f'id:{book_id}',
         '--fields', 'title', '--for-machine'],
        capture_output=True, text=True, timeout=120, check=False)
    if result.returncode:
        return None
    try:
        rows = json.loads(result.stdout)
    except ValueError:
        return None
    return rows if isinstance(rows, list) else None


def book_title(book_id: int) -> str:
    try:
        return list_book(book_id)[0]['title']
    except (IndexError, KeyError, TypeError):
        return ''


def replace_book(job: dict) -> dict | None:
    """A followed work's open volume: its EPUB replaced on the same Calibre book (same id and uuid, so reading data
    stays) and its timestamp (the catalog's `added`) moved to now, so devices fetch it again. None when Calibre
    no longer has the book: it is then added as a new one. Any other failure (a brief lock) mustn't add a copy."""
    book_id = str(job['replaceCalibreId'])
    library = [CALIBREDB, '--library-path', LIBRARY]
    with open(WRITE_LOCK, 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        result = subprocess.run(library + ['add_format', book_id, os.path.join(queue_dir(), job['file'])],
                                capture_output=True, text=True, timeout=ADD_TIMEOUT_SECONDS, check=False)
        if result.returncode:
            print(f"calibredb add_format {book_id}: {(result.stdout + result.stderr).strip()[-500:]}", file=sys.stderr)
            if list_book(int(book_id)) == []:
                return None
            return {'state': 'failed', 'error': 'Calibre could not add this file'}
        now = time.strftime('%Y-%m-%dT%H:%M:%S+00:00', time.gmtime())
        result = subprocess.run(library + ['set_metadata', book_id, '--field', f'timestamp:{now}'],
                                capture_output=True, text=True, timeout=ADD_TIMEOUT_SECONDS, check=False)
    if result.returncode:
        print(f"calibredb set_metadata {book_id}: {result.stderr.strip()[-500:]}", file=sys.stderr)
    return {'state': 'added', 'calibreId': int(book_id), 'title': book_title(int(book_id))}


def book_with_identifier(identifier: str) -> int | None:
    """The Calibre book carrying exactly this chimi: identifier (`identifiers:"=chimi:=<value>"`); None when
    Calibre has none. Raises when calibredb itself failed (a locked library), which the worker records as a
    failed job: read as "no such book", a volume would be added twice or called a duplicate."""
    value = identifier.split(':', 1)[1]
    result = subprocess.run(
        [CALIBREDB, '--library-path', LIBRARY, 'list', '--search', f'identifiers:"=chimi:={value}"',
         '--fields', 'title', '--for-machine'],
        capture_output=True, text=True, timeout=120, check=False)
    try:
        if result.returncode:
            raise ValueError
        rows = json.loads(result.stdout)
        return int(rows[0]['id']) if rows else None
    except (ValueError, IndexError, KeyError, TypeError):
        raise RuntimeError(f'calibredb list for {identifier} failed: {result.stderr.strip()[-500:]}') from None


def add_book(job: dict) -> dict:
    """Runs calibredb add for one queued file; returns the fields to update."""
    # An extension's volume from a device: the book it updates, found by identifier (the worker is the only writer).
    if job.get('identifier', '').startswith('chimi:ext:') and not job.get('replaceCalibreId'):
        if (found := book_with_identifier(job['identifier'])) is not None:
            job['replaceCalibreId'] = found
    if job.get('replaceCalibreId') and (replaced := replace_book(job)):
        return replaced
    path = os.path.join(queue_dir(), job['file'])
    command = [CALIBREDB, '--library-path', LIBRARY, 'add', path]
    if job.get('series'):  # a Sources volume
        command += ['--title', job['title'], '--authors', job['authors'], '--series', job['series'],
                    '--series-index', str(job['seriesIndex']), '--identifier', job['identifier'],
                    '--tags', job['tags']]
    elif path.endswith('.cbz'):  # Comics rarely carry metadata; the queued name is a job id.
        title = job['name'].rsplit('.', 1)[0]
        # 第01巻.cbz in two series' folders would be duplicates: the folder names the series.
        if job.get('folder') and GENERIC_NAME.fullmatch(title):
            title = f"{job['folder']} {title}"
        command += ['--title', title]
    with open(WRITE_LOCK, 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        result = subprocess.run(
            command,
            capture_output=True, text=True, timeout=ADD_TIMEOUT_SECONDS, check=False)
    output = f'{result.stdout}\n{result.stderr}'
    ids = parse_added_ids(output)
    if ids:
        return {'state': 'added', 'calibreId': ids[0], 'title': book_title(ids[0])}
    if 'already exist' in output:
        # A retry after a restart between Calibre's add and its record: this volume is in, but the record will
        # say this file's chapters, and it may hold more than the file Calibre kept.
        if job.get('identifier') and (found := book_with_identifier(job['identifier'])) is not None:
            job['replaceCalibreId'] = found
            return replace_book(job) or {'state': 'failed', 'error': 'Calibre could not add this file'}
        return {'state': 'duplicate', 'error': 'Already in the Calibre library'}
    print(f"calibredb add {job['name']}: {output.strip()[-500:]}", file=sys.stderr)
    return {'state': 'failed', 'error': 'Calibre could not add this file'}


def create_empty_library(library: str = LIBRARY) -> bool:
    """A completely empty LIBRARY_PATH becomes a new Calibre library (calibredb makes metadata.db),
    so a new install needs no hand-run calibredb. Anything else is left alone: a folder with any
    file in it, one this user doesn't own (Docker makes a missing, maybe mistyped, path as root)
    or a read-only one. Returns whether it made the library."""
    try:
        if os.listdir(library):
            return False
        owner = os.stat(library).st_uid
    except OSError as error:
        print(f'LIBRARY_PATH: {error}', file=sys.stderr)
        return False
    if owner != os.getuid() or not os.access(library, os.W_OK):
        print(f'LIBRARY_PATH is an empty folder this service may not write (owner uid {owner}, '
              f'running as uid {os.getuid()}), so no Calibre library was made there. Check the path; '
              'for a new library, create the folder yourself (mkdir) owned by PUID, or run calibredb '
              '(docs/INSTALL.md).', file=sys.stderr)
        return False
    try:
        result = subprocess.run([CALIBREDB, '--library-path', library, 'list'],
                                capture_output=True, text=True, timeout=120, check=False)
    except (OSError, subprocess.SubprocessError) as error:
        print(f'Making a Calibre library in LIBRARY_PATH failed: {error}', file=sys.stderr)
        return False
    if not os.path.exists(os.path.join(library, 'metadata.db')):
        print(f'Making a Calibre library in LIBRARY_PATH failed: {result.stderr.strip()[-500:]}',
              file=sys.stderr)
        return False
    print('=' * 72, file=sys.stderr)
    print('LIBRARY_PATH was an empty folder: made a new, empty Calibre library in it (metadata.db).',
          file=sys.stderr)
    print('Add books with Import in the library. Calibre can open this folder too.', file=sys.stderr)
    print('=' * 72, file=sys.stderr)
    return True


def rebuild_catalog(force=False) -> bool:
    try:
        result = subprocess.run([CATALOG_BUILDER, LIBRARY, CATALOG_OUTPUT] + (['--force'] if force else []),
                                capture_output=True, text=True, timeout=1800, check=False)
    except (OSError, subprocess.SubprocessError) as error:
        print(f'catalog build failed: {error}', file=sys.stderr)
        return False
    if result.returncode:
        print(f'catalog build failed: {result.stderr.strip()[-500:]}', file=sys.stderr)
    return not result.returncode


def run_catalog() -> dict:
    """Admin panel → Tools → Catalog: a full rebuild now, rather than at the next interval."""
    if not catalog_busy.acquire(blocking=False):
        raise ApiError(409, 'The catalog is already being rebuilt')
    try:
        if not rebuild_catalog(force=True):
            raise ApiError(500, 'The catalog build failed; see the import service log')
        with open(CATALOG_OUTPUT, encoding='utf-8') as f:
            books = json.load(f)['books']
    finally:
        catalog_busy.release()
    return {'books': len(books), 'visualNovels': sum(1 for book in books if book.get('vn'))}


def finish_batch():
    """Rebuilds the catalog, then reports books added since the last build as added."""
    rebuild_catalog()
    with lock:
        for job in jobs.values():
            if job['state'] == 'unlisted':
                job.update(state='added', updated=time.time())
        save_jobs()


def worker():
    """Runs the queue; an error (e.g. DATA_PATH full) is logged and retried, never ends it."""
    while True:
        try:
            run_queue()
        except Exception as error:  # noqa: BLE001
            print(f'import worker: {error!r}', file=sys.stderr)
            with lock:  # a job that failed to start is tried again
                for job in jobs.values():
                    if job['state'] == 'adding':
                        job['state'] = 'queued'
            time.sleep(WORKER_RETRY_SECONDS)


def run_queue():
    with lock:
        unlisted = any(j['state'] == 'unlisted' for j in jobs.values())
    if unlisted:
        finish_batch()
    while True:
        with work:
            while not (pending := [j for j in jobs.values() if j['state'] == 'queued']):
                work.wait()
            job = min(pending, key=lambda j: j['created'])
            job.update(state='adding', updated=time.time())
            save_jobs()
        try:
            update = add_vn(job) if job.get('kind') == 'vn' else add_book(job)
        except Exception as error:  # noqa: BLE001 - one bad file must not end the worker
            print(f"add {job['name']}: {error!r}", file=sys.stderr)
            update = {'state': 'failed', 'error': 'Calibre could not add this file'}
        remove_queued(job['file'])
        with lock:
            job.update(update, updated=time.time())
            # Added books stay "unlisted" until the catalog, rebuilt once per batch, lists them.
            if job['state'] == 'added':
                job['state'] = 'unlisted'
            batch_done = not any(j['state'] == 'queued' for j in jobs.values()) and \
                any(j['state'] == 'unlisted' for j in jobs.values())
            save_jobs()
        if job.get('sourceJob'):
            try:
                sources.volume_added(job)
            except Exception as error:  # noqa: BLE001 - the queue goes on
                print(f"sources: volume of {job['sourceJob']}: {error!r}", file=sys.stderr)
        if batch_done:
            finish_batch()


def enqueue_file(account: str, name: str, write, extra: dict) -> dict:
    """Queues a file made on the server (Sources): write(path) makes it in the queue folder."""
    job_id = uuid.uuid4().hex
    file = f"{job_id}.{name.rsplit('.', 1)[-1]}"
    try:
        write(os.path.join(queue_dir(), file))
        now = time.time()
        job = {'id': job_id, 'account': account, 'name': name, 'file': file, 'state': 'queued',
               'created': now, 'updated': now, **extra}
        write_job_file(job)
    except BaseException:
        remove_queued(file)
        raise
    with work:
        jobs[job_id] = job
        save_jobs()
        work.notify()
    return job


def start_sources():
    with lock:
        import_jobs = [dict(job) for job in jobs.values() if job.get('sourceJob')]
    sources.start(STATE_DIR, enqueue_file, import_jobs)


# A Windows game's files sent from the import dialog (server-games.ts), in chunks so a disc image
# passes proxies' body limits and goes on where it stopped. They wait in a hidden folder of the
# account's, which the catalog skips, and become VN_DIR/<title> once all are there.
MAX_CHUNK_BYTES = 64 * 1024 * 1024
KEEP_UPLOAD_SECONDS = 7 * 24 * 3600


def upload_dir(account: str, title: str, files_id: str) -> str:
    """`files_id`: the reader's fingerprint of the picked files, so two versions of a game never mix."""
    if not re.fullmatch(r'[0-9a-f]{64}', files_id):
        raise ApiError(400, 'Invalid request')
    key = hashlib.sha256(f'{account}\0{files_id}\0{title}'.encode()).hexdigest()[:32]
    return os.path.join(VN_DIR, f'.uploading-{key}')


def game_folder(title: str) -> str:
    """The folder an upload becomes. Refuses one that exists: nobody's files are overwritten."""
    if not os.path.isdir(VN_DIR) or not os.access(VN_DIR, os.W_OK):
        raise ApiError(400, 'There is no visual novel folder (VN_PATH) to add games to')
    # Windows and SMB shares drop dots and spaces at the end.
    name = vn_title(re.sub(r'[\x00-\x1f\x7f]', '', title)).rstrip('. ') or 'game'
    if os.path.lexists(os.path.join(VN_DIR, name)):
        raise ApiError(409, f'{name} is already on the server')
    return name


def upload_path(folder: str, path: str) -> str:
    parts = path.split('/')
    if any(part in ('', '.', '..') or len(part.encode()) > 255 or re.search(r'[\x00-\x1f\x7f\\]', part)
           for part in parts):
        raise ApiError(400, 'Invalid file name')
    return os.path.join(folder, *parts)


def uploaded_files(folder: str) -> dict[str, int]:
    return {os.path.relpath(os.path.join(root, name), folder): os.path.getsize(os.path.join(root, name))
            for root, _, names in os.walk(folder) for name in names}


def finish_upload(account: str, title: str, files_id: str, files: dict[str, int]) -> dict:
    name = game_folder(title)
    folder = upload_dir(account, title, files_id)
    if not files or uploaded_files(folder) != files:
        raise ApiError(409, 'Some files are missing on the server; add the game again to go on')
    os.utime(folder)  # the catalog's "added"
    os.rename(folder, os.path.join(VN_DIR, name))
    rebuild_catalog()
    try:
        with open(CATALOG_OUTPUT, encoding='utf-8') as f:
            books = json.load(f)['books']
    except (OSError, ValueError, KeyError):
        books = []
    # Another title's namesake gets a suffix there, and the reader goes by the catalog's title.
    return {'title': next((book['title'] for book in books if book.get('id') == vn_folder_id(name)), name)}


def vn_folder_id(name: str) -> int:
    """build-catalog.py's id for a game folder."""
    return -(zlib.crc32(name.encode()) & 0x7fffffff) or -1


def only_game_files(folder: str) -> bool:
    """Whether a folder holds something but no ONScripter script: the owner's own installers and disc images."""
    names = os.listdir(folder)
    inside = [os.path.join(folder, name) for name in names]
    names += [name for path in inside if os.path.isdir(path) for name in os.listdir(path)]
    return bool(names) and not any(name.lower() in VN_SCRIPTS for name in names)


def remove_books(ids: list[int]) -> dict:
    """Library select mode → Delete (admins): takes books and games out of the library."""
    removed, failed = [], []
    books = [i for i in ids if i > 0]
    if books:
        with open(WRITE_LOCK, 'a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            # No --permanent: Calibre keeps them in its recycle bin (.caltrash) for a while.
            result = subprocess.run(
                [CALIBREDB, '--library-path', LIBRARY, 'remove', ','.join(map(str, books))],
                capture_output=True, text=True, timeout=ADD_TIMEOUT_SECONDS, check=False)
        if result.returncode:
            print(f'calibredb remove: {result.stderr.strip()[-500:]}', file=sys.stderr)
            failed += books
        else:
            removed += books
    games = {i for i in ids if i < 0}
    if games and os.path.isdir(VN_DIR):
        for entry in os.scandir(VN_DIR):
            try:
                if entry.name.startswith('.') or vn_folder_id(entry.name) not in games:
                    continue
            except UnicodeEncodeError:  # a non-UTF-8 name: never in the catalog
                continue
            games.discard(vn_folder_id(entry.name))
            try:
                if entry.is_symlink() or not entry.is_dir():
                    raise OSError('not a folder')
                if only_game_files(entry.path):
                    raise OSError('installers and disc images are only deleted on the disk itself')
                shutil.rmtree(entry.path)
                removed.append(vn_folder_id(entry.name))
            except OSError as error:
                print(f'remove game {entry.name}: {error}', file=sys.stderr)
                failed.append(vn_folder_id(entry.name))
    failed += sorted(games)
    if removed:
        rebuild_catalog()
    return {'removed': removed, 'failed': failed}


def expire_trash():
    """Calibre empties its recycle bin of books older than 14 days (the library's
    expire_old_trash_after) only while something opens the library; do it daily."""
    while True:
        try:
            with open(WRITE_LOCK, 'a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                result = subprocess.run(
                    [CALIBRE_DEBUG, '-c',
                     f'from calibre.library import db; db({LIBRARY!r}).new_api.expire_old_trash()'],
                    capture_output=True, text=True, timeout=ADD_TIMEOUT_SECONDS, check=False)
            if result.returncode:
                print(f'expire trash: {result.stderr.strip()[-500:]}', file=sys.stderr)
        except (OSError, subprocess.SubprocessError) as error:
            print(f'expire trash: {error}', file=sys.stderr)
        time.sleep(24 * 3600)


def run_series(apply: bool) -> dict:
    """Runs assign-series.py through Calibre's Python; it takes the write lock itself."""
    if not series_busy.acquire(blocking=False):
        raise ApiError(409, 'A series check is already running')
    try:
        result = subprocess.run(
            [CALIBRE_DEBUG, '-e', ASSIGN_SERIES, '--', '--json'] + (['--apply'] if apply else []),
            capture_output=True, text=True, timeout=ADD_TIMEOUT_SECONDS, check=False)
    except subprocess.TimeoutExpired as error:
        raise ApiError(500, 'The series check took too long; see the import service log') from error
    finally:
        series_busy.release()
    try:
        report = json.loads(result.stdout.strip().splitlines()[-1])
    except (ValueError, IndexError) as error:
        print(f'assign-series: {result.stderr.strip()[-500:]}', file=sys.stderr)
        raise ApiError(500, 'The series check failed; see the import service log') from error
    if report.get('written'):
        threading.Thread(target=rebuild_catalog, daemon=True).start()
    return report


def public_job(job: dict) -> dict:
    # Added books count as "adding" until the catalog lists them.
    state = 'adding' if job['state'] == 'unlisted' else job['state']
    return {key: job[key] for key in ('id', 'name', 'calibreId', 'title', 'error') if key in job} | {'state': state}


ApiError = httpbase.HttpError


class Handler(BaseHTTPRequestHandler):
    server_version = 'calibre-import'
    sys_version = ''

    def account(self) -> str:
        account = self.headers.get('X-Account-Id', '')
        if not account:
            raise ApiError(401, 'Sign in to add books to Calibre')
        return account

    def require_admin(self):
        self.account()
        if self.headers.get('X-Account-Admin') != '1':
            raise ApiError(403, 'Only admins can do this')

    def send(self, status: int, body: dict):
        httpbase.send_json(self, status, body)

    def handle_api(self, handler):
        self.send(200, handler())

    def do_GET(self):  # noqa: N802
        httpbase.guard(self, self.get)

    def do_POST(self):  # noqa: N802
        httpbase.guard(self, self.post)

    def do_DELETE(self):  # noqa: N802
        httpbase.guard(self, self.delete)

    def do_PUT(self):  # noqa: N802
        httpbase.guard(self, self.put)

    def sources_api(self, method: str):
        account = self.account()
        body = {}
        if method == 'GET':
            body = {name: values[0] for name, values in parse_qs(urlparse(self.path).query).items()}
        else:
            self.same_origin()
        if method in ('POST', 'PUT'):
            try:
                body = json.loads(httpbase.read_body(self, 1 << 16) or b'{}')
                if not isinstance(body, dict):
                    raise ValueError
            except ValueError as error:
                raise ApiError(400, 'Invalid request') from error
        try:
            return sources.route(method, self.path.split('?', 1)[0][len('/sources'):], account, body)
        except sources.ApiError as error:
            raise ApiError(error.status, str(error), body={'field': error.field} if error.field else None) from error

    def source_fetch(self):
        """An extension's GET through the server (sources.proxy). The site's bytes are sent as a download that
        can't render or run on this origin; JSON only, so a form on another site can't send it."""
        account = self.account()
        self.same_origin()
        try:
            body = json.loads(httpbase.read_body(self, 1 << 14, ('application/json',)) or b'{}')
            if not isinstance(body, dict):
                raise ValueError
        except ValueError as error:
            raise ApiError(400, 'Invalid request') from error
        try:
            data, kind, final = sources.proxy(account, body)
        except sources.ApiError as error:
            wait = error.body.get('retryAfter')
            raise ApiError(error.status, str(error), headers={'Retry-After': str(wait)} if wait else None,
                           body=error.body) from error
        self.send_response(200)
        self.send_header('Content-Type', 'application/octet-stream')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Content-Disposition', 'attachment')
        self.send_header('Content-Security-Policy', 'sandbox; default-src \'none\'')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Source-Type', kind)
        self.send_header('X-Source-Url', quote(final, safe=":/?#[]@!$&'()*+,;=%~"))
        self.end_headers()
        self.wfile.write(data)

    def send_image(self, image):
        """Sends image(account) -> (bytes, content type): a work's cover or a server's image."""
        try:
            data, kind = image(self.account())
        except sources.ApiError as error:
            raise ApiError(error.status, str(error)) from error
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'private, max-age=86400')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        self.wfile.write(data)

    def delete(self):
        if not httpbase.from_nginx(self.headers, INTERNAL_TOKEN_FILE):
            return self.send(403, {'error': 'Only nginx may call this service'})
        if self.path.startswith('/sources/'):
            return self.handle_api(lambda: self.sources_api('DELETE'))
        return self.send(404, {'error': 'not found'})

    def put(self):
        if not httpbase.from_nginx(self.headers, INTERNAL_TOKEN_FILE):
            return self.send(403, {'error': 'Only nginx may call this service'})
        if self.path.startswith('/sources/'):
            return self.handle_api(lambda: self.sources_api('PUT'))
        return self.send(404, {'error': 'not found'})

    def get(self):
        url = urlparse(self.path)
        if not httpbase.from_nginx(self.headers, INTERNAL_TOKEN_FILE):
            return self.send(403, {'error': 'Only nginx may call this service'})
        if re.fullmatch(r'/sources/covers/\d+', url.path):
            work = int(url.path.rsplit('/', 1)[1])
            return self.send_image(lambda account: sources.cover(work, account))
        if match := re.fullmatch(r'/sources/servers/(\d+)/image', url.path):
            href = parse_qs(url.query).get('href', [''])[0]
            return self.send_image(lambda account: sources.server_image(account, int(match[1]), href))
        if url.path.startswith('/sources/'):
            return self.handle_api(lambda: self.sources_api('GET'))
        if url.path == '/games/upload':
            return self.handle_api(lambda: self.upload_state(url))
        if url.path != '/jobs':
            return self.send(404, {'error': 'not found'})

        def list_jobs():
            account = self.account()
            ids = set(','.join(parse_qs(url.query).get('ids', [])).split(','))
            with lock:
                return {'jobs': [public_job(j) for i, j in jobs.items() if i in ids and j['account'] == account]}

        self.handle_api(list_jobs)

    def post(self):
        url = urlparse(self.path)
        # Not url.path: urlparse drops ';params', so '/series;x' would count as '/series'.
        path = self.path.split('?', 1)[0]
        if not httpbase.from_nginx(self.headers, INTERNAL_TOKEN_FILE):
            return self.send(403, {'error': 'Only nginx may call this service'})
        if path == '/games/upload':
            return self.handle_api(lambda: self.upload_game(url))
        if path == '/games/finish':
            return self.handle_api(self.finish_game)
        if path == '/add':
            return self.handle_api(lambda: self.add(url))
        if path == '/series':
            return self.handle_api(self.series)
        if path == '/catalog':
            return self.handle_api(self.catalog)
        if path == '/remove':
            return self.handle_api(self.remove)
        if path == '/sources/fetch':
            return self.source_fetch()
        if path.startswith('/sources/'):
            return self.handle_api(lambda: self.sources_api('POST'))
        return self.send(404, {'error': 'not found'})

    def same_origin(self):
        if not httpbase.same_site(self.headers, CORS_ORIGINS):
            raise ApiError(403, 'Request from another site')

    def series(self):
        self.require_admin()
        self.same_origin()
        try:
            body = json.loads(httpbase.read_body(self, 1024) or b'{}')
            if not isinstance(body, dict):
                raise ValueError
        except ValueError as error:
            raise ApiError(400, 'Invalid request') from error
        return run_series(bool(body.get('apply')))

    def catalog(self):
        self.require_admin()
        self.same_origin()
        return run_catalog()

    def remove(self):
        self.require_admin()
        self.same_origin()
        try:
            ids = json.loads(httpbase.read_body(self, 1 << 16))['ids']
            if not isinstance(ids, list) or not all(type(i) is int and i for i in ids):
                raise ValueError
        except (ValueError, KeyError, TypeError) as error:
            raise ApiError(400, 'Invalid request') from error
        return remove_books(ids)

    def upload_state(self, url):
        """What is already there of an upload; refuses one that can't finish before its first byte."""
        account = self.account()
        query = parse_qs(url.query)
        title, size = query.get('title', [''])[0], query.get('size', ['0'])[0]
        game_folder(title)
        files = uploaded_files(upload_dir(account, title, query.get('id', [''])[0]))
        if int(size if size.isdecimal() else 0) - sum(files.values()) > shutil.disk_usage(VN_DIR).free - MIN_FREE_BYTES:
            raise ApiError(507, 'Not enough free space on the server')
        return {'files': files}

    def upload_game(self, url):
        """Appends a chunk to a file of an upload; `offset` must be the size it has there."""
        account = self.account()
        self.same_origin()
        query = parse_qs(url.query)
        title, files_id, path, offset = (query.get(key, [''])[0] for key in ('title', 'id', 'path', 'offset'))
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError as error:
            raise ApiError(400, 'Invalid request') from error
        if not 0 <= length <= MAX_CHUNK_BYTES or not offset.isdecimal():
            raise ApiError(400, 'Invalid request')
        game_folder(title)
        folder = upload_dir(account, title, files_id)
        file = upload_path(folder, path)
        if shutil.disk_usage(VN_DIR).free - length < MIN_FREE_BYTES:
            raise ApiError(507, 'Not enough free space on the server')
        with lock:
            if folder in uploading_games:
                raise ApiError(409, 'This game is already being sent')
            uploading_games.add(folder)
        try:
            os.makedirs(os.path.dirname(file), exist_ok=True)
            with open(file, 'ab') as out:
                if out.tell() != int(offset):
                    raise ApiError(409, 'The file changed on the server; add the game again to go on')
                while length:
                    chunk = self.rfile.read(min(length, 1 << 20))
                    if not chunk:
                        raise ApiError(400, 'Upload incomplete')
                    out.write(chunk)
                    length -= len(chunk)
        except OSError as error:
            raise ApiError(507, 'Could not store the file') from error
        finally:
            with lock:
                uploading_games.discard(folder)
        return {}

    def finish_game(self):
        account = self.account()
        self.same_origin()
        try:
            body = json.loads(httpbase.read_body(self, 32 << 20))
            title, files_id, files = body['title'], body['id'], body['files']
            if not isinstance(title, str) or not isinstance(files_id, str) or not isinstance(files, dict):
                raise ValueError
        except (ValueError, KeyError, TypeError) as error:
            raise ApiError(400, 'Invalid request') from error
        return finish_upload(account, title, files_id, files)

    def add(self, url):
        account = self.account()
        self.same_origin()
        name = clean_name(parse_qs(url.query).get('name', [''])[0])
        ext = name.rsplit('.', 1)[-1].lower() if '.' in name else ''
        if ext not in FORMATS:
            raise ApiError(400, 'Only EPUB, HTMLZ, TXT, CBZ and ZIP files can be added')
        ext_volume = self.ext_volume(parse_qs(url.query))
        if ext in MANGA_FORMATS:
            ext = 'cbz'
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError as error:
            raise ApiError(400, 'Invalid request') from error
        if length <= 0:
            raise ApiError(400, 'The file is empty')
        if length > (MAX_VN_BYTES if ext == 'cbz' else MAX_BYTES):
            raise ApiError(413, 'The file is too large')
        with lock:
            pending = len(uploading.get(account, [])) + sum(
                1 for j in jobs.values() if j['account'] == account and j['state'] in ('queued', 'adding'))
            if pending >= MAX_PENDING_PER_ACCOUNT:
                raise ApiError(429, 'Too many books waiting to be added; try again later')
            reserved = sum(sum(sizes) for sizes in uploading.values())
            if shutil.disk_usage(queue_dir()).free - reserved - length < MIN_FREE_BYTES:
                raise ApiError(507, 'Not enough free space on the server')
            uploading.setdefault(account, []).append(length)

        job_id = uuid.uuid4().hex
        file = f'{job_id}.{ext}'
        path = os.path.join(queue_dir(), file)
        remaining = length
        try:
            with open(path, 'wb') as f:
                while remaining:
                    chunk = self.rfile.read(min(remaining, 1 << 20))
                    if not chunk:
                        break
                    f.write(chunk)
                    remaining -= len(chunk)
        except BaseException as error:
            try:
                os.remove(path)
            except OSError:
                pass
            if isinstance(error, OSError):
                raise ApiError(507, 'Could not store the file') from error
            raise
        finally:
            with lock:
                uploading[account].remove(length)
                if not uploading[account]:
                    del uploading[account]
        vn = not remaining and ext == 'cbz' and is_vn_zip(path)
        if remaining:
            problem = 'Upload incomplete'
        elif vn:
            problem = '' if os.access(VN_DIR, os.W_OK) else 'There is no visual novel folder (VN_PATH) to add games to'
        else:
            problem = 'The file is too large' if length > MAX_BYTES else check_book(path, ext)
        if problem:
            os.remove(path)
            raise ApiError(400, problem)

        now = time.time()
        job = {'id': job_id, 'account': account, 'name': name, 'file': file,
               'state': 'queued', 'created': now, 'updated': now}
        if folder := clean_name(parse_qs(url.query).get('folder', [''])[0]):
            job['folder'] = folder
        if vn:
            job['kind'] = 'vn'
        elif ext_volume:
            job.update(ext_volume)

        try:
            write_job_file(job)
        except OSError as error:
            remove_queued(file)
            raise ApiError(507, 'Could not store the file') from error
        with work:
            jobs[job_id] = job
            save_jobs()
            work.notify()
        return {'job': public_job(job)}

    @staticmethod
    def ext_volume(query: dict) -> dict | None:
        """An extension's volume: its Calibre fields from the query, or None for an ordinary upload."""
        identifier = query.get('identifier', [''])[0]
        if not identifier:
            return None
        title, series = (query.get(k, [''])[0].strip()[:500] for k in ('title', 'series'))
        index = query.get('seriesIndex', [''])[0]
        if not EXT_IDENTIFIER.fullmatch(identifier) or not title or not series or not index.isdigit():
            raise ApiError(400, 'Invalid extension volume')
        return {'identifier': identifier, 'title': title, 'series': series, 'seriesIndex': int(index),
                'authors': query.get('authors', [''])[0].strip()[:500] or 'Unknown', 'tags': 'Extension'}

    def log_message(self, fmt, *args):
        sys.stderr.write('%s\n' % (fmt % args))


def main():
    os.makedirs(queue_dir(), exist_ok=True)
    # The new library's empty catalog now, rather than at the catalog service's next run.
    if create_empty_library():
        rebuild_catalog()
    if recover_queue(load_jobs()):
        save_jobs()
    # Games half unpacked when the service stopped.
    if os.path.isdir(VN_DIR) and os.access(VN_DIR, os.W_OK):
        for entry in os.scandir(VN_DIR):
            if entry.name.startswith('.importing-') or (
                    # shortcut: old unfinished uploads go at the next start only, use a timer if they pile up.
                    entry.name.startswith('.uploading-') and time.time() - entry.stat().st_mtime > KEEP_UPLOAD_SECONDS):
                shutil.rmtree(entry.path, ignore_errors=True)
    threading.Thread(target=worker, daemon=True).start()
    threading.Thread(target=expire_trash, daemon=True).start()
    start_sources()
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == '__main__':
    main()
