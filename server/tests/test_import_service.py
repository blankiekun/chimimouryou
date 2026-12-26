"""Tests for import/service.py with fake calibredb and catalog builder. Run from the repo root:
python3 -m unittest discover -s server/tests
"""
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
import urllib.error
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer

STATE = tempfile.mkdtemp()
FAKE_CALIBREDB = os.path.join(STATE, 'calibredb')
FAKE_BUILDER = os.path.join(STATE, 'builder')
FAKE_CALIBRE_DEBUG = os.path.join(STATE, 'calibre-debug')
BUILDS = os.path.join(STATE, 'builds.log')
ADDS = os.path.join(STATE, 'adds.log')
IDENTIFIERS = os.path.join(STATE, 'identifiers.log')
TOKEN_FILE = os.path.join(STATE, 'internal-token')
with open(TOKEN_FILE, 'w') as f:
    f.write('c0ffee\n')

with open(FAKE_CALIBREDB, 'w') as f:
    f.write(f"""#!{sys.executable}
import sys
import os
args = sys.argv[1:]
broken = os.environ.get('FAKE_CALIBRE_BROKEN', '').split()
if args[2] in broken:  # calibredb's own failure (a lock), not an answer
    sys.exit(1)
if 'list' in args and 'no-book' in broken:
    print('[]')
elif 'add' in args:
    open({ADDS!r}, 'a').write(repr(args[3:]) + '\\n')
    if 'dup' in open(args[3], 'rb').read().decode('latin-1'):
        print('The following books were not added as they already exist in the database')
    elif '--identifier' in args:  # an extension's volume: book 43 from now on carries it
        open({IDENTIFIERS!r}, 'a').write(args[args.index('--identifier') + 1] + '\\n')
        print('Added book ids: 43')
    else:
        print('Added book ids: 42')
elif 'add_format' in args:
    open({ADDS!r}, 'a').write('add_format ' + args[3] + '\\n')
elif 'remove' in args:
    open({ADDS!r}, 'a').write('remove ' + args[-1] + '\\n')
elif 'list' in args and args[args.index('--search') + 1].startswith('identifiers:'):
    wanted = 'chimi:' + args[args.index('--search') + 1].split(':=', 1)[1].rstrip('"')
    import os
    known = open({IDENTIFIERS!r}).read().split() if os.path.exists({IDENTIFIERS!r}) else []
    print('[{{"id": 43, "title": "x"}}]' if wanted in known else '[]')
elif 'list' in args:
    print('[{{"id": 42, "title": "テスト"}}]')
""")
CATALOG = os.path.join(STATE, 'catalog.json')
VN_DIR = os.path.join(STATE, 'vn')
os.makedirs(VN_DIR)
with open(FAKE_BUILDER, 'w') as f:
    f.write(f"""#!/bin/sh
echo build "$@" >> {BUILDS}
echo '{{"books": [{{"vn": true}}, {{}}]}}' > "$2"
""")
with open(FAKE_CALIBRE_DEBUG, 'w') as f:
    f.write(f"""#!{sys.executable}
import json, sys
print('calibre noise')
print(json.dumps({{'assigned': 2, 'merged': 1, 'written': '--apply' in sys.argv}}))
""")
os.chmod(FAKE_CALIBRE_DEBUG, 0o755)
os.chmod(FAKE_CALIBREDB, 0o755)
os.chmod(FAKE_BUILDER, 0o755)
spec = importlib.util.spec_from_file_location(
    'import_service', os.path.join(os.path.dirname(__file__), '..', 'import', 'service.py'))
service = importlib.util.module_from_spec(spec)
# The service reads its settings at import; patch.dict keeps them out of the test files loaded after this one.
with mock.patch.dict(os.environ, IMPORT_STATE_DIR=os.path.join(STATE, 'state'), CALIBREDB=FAKE_CALIBREDB,
                     CATALOG_BUILDER=FAKE_BUILDER, CALIBRE_LIBRARY=STATE,
                     CALIBRE_DEBUG=FAKE_CALIBRE_DEBUG, CATALOG_OUTPUT=CATALOG, VN_DIR=VN_DIR,
                     MIN_FREE_MB='0', INTERNAL_TOKEN_FILE=TOKEN_FILE):
    spec.loader.exec_module(service)


def epub(marker: str = '') -> bytes:
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as archive:
        archive.writestr('mimetype', 'application/epub+zip')
        archive.writestr('META-INF/container.xml', '<container/>')
        archive.writestr('OEBPS/c.xhtml', f'<p>{marker}</p>')
    return data.getvalue()


class ImportServiceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        os.makedirs(service.queue_dir(), exist_ok=True)
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        cls.base = f'http://127.0.0.1:{cls.server.server_port}'
        threading.Thread(target=cls.server.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True).start()
        threading.Thread(target=service.worker, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def request(self, path, body=None, account='acc1', origin=True, scheme='https', token='c0ffee', admin=False):
        headers = {'Host': 'reader.example', 'X-Forwarded-Proto': scheme, 'X-Internal-Token': token,
                   'X-Account-Admin': '1' if admin else '0'}
        if account:
            headers['X-Account-Id'] = account
        if origin:
            headers['Origin'] = f'{scheme}://reader.example'
        req = urllib.request.Request(self.base + path, data=body, headers=headers,
                                     method='POST' if body is not None else 'GET')
        try:
            with urllib.request.urlopen(req) as response:
                return response.status, json.load(response)
        except urllib.error.HTTPError as error:
            return error.code, json.load(error)

    def wait_for(self, job_id, account='acc1'):
        for _ in range(100):
            _, body = self.request(f'/jobs?ids={job_id}', account=account)
            if body['jobs'] and body['jobs'][0]['state'] not in ('queued', 'adding'):
                return body['jobs'][0]
            time.sleep(0.05)
        self.fail('job did not finish')

    def test_adds_and_rebuilds_catalog(self):
        status, body = self.request('/add?name=%E6%9C%AC.epub', epub())
        self.assertEqual(status, 200)
        job = self.wait_for(body['job']['id'])
        self.assertEqual((job['state'], job['calibreId'], job['title'], job['name']),
                         ('added', 42, 'テスト', '本.epub'))
        self.assertTrue(os.path.exists(BUILDS))
        self.assertEqual(os.listdir(service.queue_dir()), [])

    def test_series_check_and_apply(self):
        status, body = self.request('/series', b'{}', admin=True)
        self.assertEqual((status, body['assigned'], body['written']), (200, 2, False))
        status, body = self.request('/series', b'{"apply": true}', admin=True)
        self.assertEqual((status, body['written']), (200, True))
        self.assertEqual(self.request('/series', b'{}', origin=False, admin=True)[0], 403)

    def test_admin_tools_need_admin(self):
        for path in ('/series', '/catalog', '/remove'):
            self.assertEqual(self.request(path, b'{}')[0], 403)
            # nginx's exact-match admin locations miss these; the service must not see '/series'.
            for variant in (';x', ';', '/'):
                self.assertEqual(self.request(path + variant, b'{}', admin=True)[0], 404)

    def test_duplicate(self):
        _, body = self.request('/add?name=a.epub', epub('dup'))
        self.assertEqual(self.wait_for(body['job']['id'])['state'], 'duplicate')

    def assert_refused(self, name, data):
        queued = set(os.listdir(service.queue_dir()))
        status, body = self.request(f'/add?name={name}', data)
        self.assertEqual(status, 400, body)
        self.assertEqual(set(os.listdir(service.queue_dir())), queued)  # nothing left on disk
        return body

    def test_zip_with_a_broken_file_list_is_refused_and_removed(self):
        # Catches: is_zipfile passing (it reads only the end record), ZipFile raising, a 500 and the file staying.
        broken = epub().replace(b'PK\x01\x02', b'XX\x01\x02')
        for name in ('a.epub', 'a.cbz', 'a.zip'):
            self.assertIn('Not a valid', self.assert_refused(name, broken)['error'])

    def test_zip_with_too_big_a_file_list_is_refused_before_it_is_parsed(self):
        # Catches: the file list parsed before the check (the out-of-memory this limit is for), and a count in the
        # end record that lies, since ZipFile parses by the list's size and ignores the count.
        data = epub()
        end = data.rindex(b'PK\x05\x06')
        lying = data[:end + 8] + (1).to_bytes(2, 'little') * 2 + data[end + 12:]
        with mock.patch.object(service.zipfile, 'ZipFile', side_effect=AssertionError('parsed')):
            with mock.patch.object(service, 'MAX_ZIP_ENTRIES', 2):
                self.assertIn('too many files', self.assert_refused('a.epub', data)['error'])
                self.assertIn('too many files', self.assert_refused('a.zip', data)['error'])
            with mock.patch.object(service, 'MAX_ZIP_DIRECTORY_BYTES', 40):
                self.assertIn('too many files', self.assert_refused('a.epub', lying)['error'])

    def test_zip_at_the_limit_is_accepted(self):
        # Catches: an off-by-one or a limit counted in the wrong unit refusing real archives.
        with mock.patch.object(service, 'MAX_ZIP_ENTRIES', 3):
            _, body = self.request('/add?name=limit.epub', epub())
        self.assertEqual(self.wait_for(body['job']['id'])['state'], 'added')

    def sources_volume(self, identifier):
        def write(path):
            with open(path, 'wb') as f:
                f.write(epub('dup'))
        return service.enqueue_file('acc1', 'v.epub', write, {
            'title': 'v', 'authors': 'a', 'series': 's', 'seriesIndex': 1, 'identifier': identifier, 'tags': 't'})

    def test_volume_calibre_added_before_a_restart_counts_as_added(self):
        # Catches: the retry after a kill between `calibredb add` and the record getting "duplicate" for ever.
        with open(IDENTIFIERS, 'a') as f:
            f.write('chimi:kakuyomu:restarted:1\n')
        job = self.wait_for(self.sources_volume('chimi:kakuyomu:restarted:1')['id'])
        self.assertEqual((job['state'], job['calibreId']), ('added', 43))

    def test_retried_volume_replaces_the_file_calibre_kept(self):
        # Catches: the retry being recorded with this file's chapters while Calibre keeps the earlier file, so
        # the reader's book lacks chapters the work says it has.
        with open(IDENTIFIERS, 'a') as f:
            f.write('chimi:kakuyomu:longer:1\n')
        job = self.wait_for(self.sources_volume('chimi:kakuyomu:longer:1')['id'])
        self.assertEqual((job['state'], job['calibreId']), ('added', 43))
        with open(ADDS) as f:
            self.assertEqual(f.read().splitlines()[-1], 'add_format 43')

    def test_replacing_a_book_when_calibredb_fails(self):
        # Catches: a lock failing add_format and then list too being read as "no such book", adding a copy; a book
        # really gone no longer being added as new.
        name = 'replace.epub'
        with open(os.path.join(service.queue_dir(), name), 'wb') as f:
            f.write(epub())
        job = {'name': name, 'file': name, 'replaceCalibreId': 7}

        def adds():
            with open(ADDS) as f:
                return [line for line in f.read().splitlines() if not line.startswith('add_format')]

        before = adds()
        for broken, state in (('add_format list', 'failed'), ('add_format', 'failed'), ('add_format no-book', 'added')):
            with self.subTest(broken=broken), mock.patch.dict(os.environ, {'FAKE_CALIBRE_BROKEN': broken}):
                self.assertEqual(service.add_book(dict(job))['state'], state)
                self.assertEqual(len(adds()) - len(before), int(state == 'added'))

    def test_identifier_lookup_failing_fails_the_job(self):
        # Catches: a locked library read as "no book carries this identifier": a retried volume recorded as a
        # duplicate, an extension's update added as a second book.
        with mock.patch.dict(os.environ, {'FAKE_CALIBRE_BROKEN': 'list'}):
            job = self.wait_for(self.sources_volume('chimi:kakuyomu:locked:1')['id'])
            self.assertEqual(job['state'], 'failed')
            with open(ADDS) as f:
                before = f.read()
            _, body = self.request('/add?name=w.epub&identifier=chimi:ext:0123456789ab:42:abcdefabcdef:9'
                                   '&title=W%209&series=W&seriesIndex=9', epub())
            self.assertEqual(self.wait_for(body['job']['id'])['state'], 'failed')
        with open(ADDS) as f:
            self.assertEqual(f.read(), before)

    def test_volume_duplicating_another_book_stays_a_duplicate(self):
        # Catches: every same-titled volume being taken for this one, when Calibre has no book with its identifier.
        job = self.wait_for(self.sources_volume('chimi:kakuyomu:other:1')['id'])
        self.assertEqual(job['state'], 'duplicate')

    def test_only_nginx_may_call(self):
        self.assertEqual(self.request('/jobs?ids=x', token='')[0], 403)
        self.assertEqual(self.request('/catalog', b'', token='wrong')[0], 403)
        self.assertEqual(self.request('/jobs?ids=x')[0], 200)

    def test_plain_http_page_may_post_but_no_other_origin(self):
        # Past the origin check: refused for the file type instead.
        self.assertEqual(self.request('/add?name=a.pdf', b'x', scheme='http')[0], 400)
        for origin, scheme in (('https://evil.example', 'http'), ('http://evil.example', 'http'),
                               ('http://reader.example', 'https'), (None, 'http')):
            headers = {'Host': 'reader.example', 'X-Forwarded-Proto': scheme}
            if origin:
                headers['Origin'] = origin
            self.assertFalse(service.httpbase.same_site(headers, set()), (origin, scheme))

    def test_bearer_posts_from_our_apps_over_https_only(self):
        # Catches: the desktop app's import/difficulty writes refused, or a foreign site's let through.
        origins = service.httpbase.cors_origins('')
        for origin, scheme, bearer, allowed in (('http://127.0.0.1:41917', 'https', True, True),
                                                (None, 'https', True, True),
                                                ('http://127.0.0.1:41917', 'http', True, False),
                                                ('https://evil.example', 'https', True, False),
                                                ('http://127.0.0.1:41917', 'https', False, False)):
            headers = {'Host': 'reader.example', 'X-Forwarded-Proto': scheme}
            if origin:
                headers['Origin'] = origin
            if bearer:
                headers['Authorization'] = 'Bearer abc'
            self.assertEqual(service.httpbase.same_site(headers, origins), allowed, (origin, scheme, bearer))

    def test_rejects_bad_requests(self):
        self.assertEqual(self.request('/add?name=a.pdf', b'x')[0], 400)
        self.assertEqual(self.request('/add?name=a.epub', b'not a zip')[0], 400)
        self.assertEqual(self.request('/add?name=a.epub', epub(), account='')[0], 401)
        self.assertEqual(self.request('/add?name=a.epub', epub(), origin=False)[0], 403)

    def test_manga_zip_is_added_as_cbz_with_its_name(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as archive:
            archive.writestr('001.jpg', b'x')
        _, body = self.request('/add?name=%E6%BC%AB%E7%94%BB%201.zip', data.getvalue())
        self.assertEqual(self.wait_for(body['job']['id'])['state'], 'added')
        with open(ADDS) as f:
            args = eval(f.read().splitlines()[-1])  # noqa: S307 - written by the fake above
        self.assertTrue(args[0].endswith('.cbz'))
        self.assertEqual(args[1:], ['--title', '漫画 1'])
        # A generic volume name takes its folder's name; a named one doesn't.
        for name, title in (('%E7%AC%AC01%E5%B7%BB.cbz', 'シリーズ 第01巻'), ('%E6%BC%AB%E7%94%BB%202.cbz', '漫画 2')):
            _, body = self.request(f'/add?name={name}&folder=%E3%82%B7%E3%83%AA%E3%83%BC%E3%82%BA', data.getvalue())
            self.wait_for(body['job']['id'])
            with open(ADDS) as f:
                self.assertEqual(eval(f.read().splitlines()[-1])[1:], ['--title', title])  # noqa: S307
        self.assertEqual(self.request('/add?name=a.cbz', epub())[0], 400)

    def test_extension_volume_replaces_its_book_in_place(self):
        # Catches: an update of an extension's open volume added as a new book (or refused as a duplicate), which
        # would orphan the reader's progress; a malformed or foreign identifier reaching calibredb.
        identifier = 'chimi:ext:0123456789ab:42:abcdefabcdef:2'
        query = f'/add?name=w.epub&identifier={identifier}&title=W%202&series=W&seriesIndex=2'
        for bad in (query.replace(':2&', ':2x&'), query.replace('chimi:ext', 'chimi:syosetu'),
                    query.replace('&title=W%202', ''), query.replace('seriesIndex=2', 'seriesIndex=-1')):
            self.assertEqual(self.request(bad, epub())[0], 400)
        _, body = self.request(query, epub())
        self.assertEqual(self.wait_for(body['job']['id'])['calibreId'], 43)
        with open(ADDS) as f:
            args = eval(f.read().splitlines()[-1])  # noqa: S307
        self.assertEqual(args[1:], ['--title', 'W 2', '--authors', 'Unknown', '--series', 'W', '--series-index', '2',
                                    '--identifier', identifier, '--tags', 'Extension'])
        # The same volume again (new chapters): its file replaced on book 43, nothing added.
        _, body = self.request(query, epub())
        self.assertEqual(self.wait_for(body['job']['id'])['calibreId'], 43)
        with open(ADDS) as f:
            self.assertEqual(f.read().splitlines()[-1], 'add_format 43')

    def test_game_zip_is_unpacked_into_the_vn_folder(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w') as archive:
            for name in ('ゲーム/0.txt', 'ゲーム/arc.nsa', 'ゲーム/bgm/曲.ogg', 'ゲーム/../evil.txt',
                         '__MACOSX/ゲーム/._0.txt', 'readme.txt'):
                archive.writestr(name, b'x')
        adds = os.path.getsize(ADDS) if os.path.exists(ADDS) else 0
        _, body = self.request('/add?name=%E3%83%8E%E3%83%99%E3%83%AB.zip', data.getvalue())
        job = self.wait_for(body['job']['id'])
        self.assertEqual((job['state'], job['title']), ('added', 'ノベル'))
        files = sorted(os.path.relpath(os.path.join(root, name), VN_DIR)
                       for root, _, names in os.walk(VN_DIR) for name in names)
        self.assertEqual(files, ['ノベル/0.txt', 'ノベル/arc.nsa', 'ノベル/bgm/曲.ogg'])
        # Not added to Calibre.
        self.assertEqual(os.path.getsize(ADDS) if os.path.exists(ADDS) else 0, adds)
        _, body = self.request('/add?name=%E3%83%8E%E3%83%99%E3%83%AB.zip', data.getvalue())
        self.assertEqual(self.wait_for(body['job']['id'])['state'], 'duplicate')

    def test_corrupt_game_zip_fails_and_the_queue_goes_on(self):
        data = io.BytesIO()
        with zipfile.ZipFile(data, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('壊れ/0.txt', b'x' * 1000)
        data = bytearray(data.getvalue())
        data[30 + len('壊れ/0.txt'.encode())] = 0xFF  # reserved deflate block type: zlib.error
        _, body = self.request('/add?name=%E5%A3%8A%E3%82%8C.zip', bytes(data))
        self.assertEqual(self.wait_for(body['job']['id'])['state'], 'failed')
        self.assertFalse(os.path.exists(os.path.join(VN_DIR, '壊れ')))
        _, body = self.request('/add?name=next.epub', epub('next'))
        self.assertNotIn(self.wait_for(body['job']['id'])['state'], ('queued', 'adding'))

    def test_refuses_uploads_without_free_space(self):
        with mock.patch.object(service, 'MIN_FREE_BYTES', 1 << 62):
            status, body = self.request('/add?name=full.epub', epub())
        self.assertEqual((status, body['error']), (507, 'Not enough free space on the server'))
        self.assertEqual(os.listdir(service.queue_dir()), [])
        self.assertEqual(service.uploading, {})

    def test_catalog_rebuild(self):
        status, body = self.request('/catalog', b'', admin=True)
        self.assertEqual((status, body), (200, {'books': 2, 'visualNovels': 1}))
        with open(BUILDS) as f:
            self.assertIn('--force', f.read().splitlines()[-1])
        self.assertEqual(self.request('/catalog', b'', origin=False, admin=True)[0], 403)

    # Ways a game's upload fails: an unfinished one listed as a game, a path leaving its folder, bytes
    # doubled or lost when it goes on, another game's folder overwritten, two versions mixed.
    def test_a_game_is_uploaded_in_chunks_and_listed_once_complete(self):
        self.addCleanup(shutil.rmtree, os.path.join(VN_DIR, '紅殻'), True)
        ident = 'a' * 64
        query = f'title=%E7%B4%85%E6%AE%BB&id={ident}'
        send = lambda path, offset, body, **kw: self.request(  # noqa: E731
            f'/games/upload?{query}&path={path}&offset={offset}', body, **kw)[0]
        finish = lambda files: self.request(  # noqa: E731
            '/games/finish', json.dumps({'title': '紅殻', 'id': ident, 'files': files}).encode())

        self.assertEqual(send('disc/game.iso', 0, b'abc'), 200)
        self.assertEqual(send('disc/game.iso', 0, b'abc'), 409)
        self.assertEqual(self.request(f'/games/upload?{query}&size=6'), (200, {'files': {'disc/game.iso': 3}}))
        self.assertEqual(self.request(f'/games/upload?title=%E7%B4%85%E6%AE%BB&id={"b" * 64}')[1], {'files': {}})
        self.assertEqual(self.request(f'/games/upload?{query}', account='acc2')[1], {'files': {}})
        self.assertEqual(finish({'disc/game.iso': 6})[0], 409)
        self.assertFalse(os.path.exists(os.path.join(VN_DIR, '紅殻')))
        self.assertEqual(send('disc/game.iso', 3, b'def'), 200)
        self.assertEqual(send('empty.dat', 0, b''), 200)
        self.assertEqual(finish({'disc/game.iso': 6, 'empty.dat': 0}), (200, {'title': '紅殻'}))
        with open(os.path.join(VN_DIR, '紅殻', 'disc', 'game.iso'), 'rb') as f:
            self.assertEqual(f.read(), b'abcdef')
        self.assertEqual(send('disc/game.iso', 0, b'x'), 409)
        self.assertEqual([name for name in os.listdir(VN_DIR) if name.startswith('.uploading')], [])

    def test_a_game_upload_stays_in_its_folder(self):
        before = sorted(os.listdir(VN_DIR))
        for path in ('../x.exe', '/x.exe', 'a//x.exe', 'a/../../x', 'a%5Cx.exe', '', '.'):
            self.assertEqual(self.request(f'/games/upload?title=G&id={"a" * 64}&path={path}&offset=0', b'x')[0], 400)
        self.assertEqual(self.request('/games/upload?title=G&id=../a&path=x&offset=0', b'x')[0], 400)
        upload = f'/games/upload?title=G&id={"a" * 64}&path=x&offset=0'
        self.assertEqual(self.request(upload, b'x', origin=False)[0], 403)
        self.assertEqual(self.request(upload, b'x', account='')[0], 401)
        with mock.patch.object(service, 'MIN_FREE_BYTES', 1 << 62):
            self.assertEqual(self.request(upload, b'x')[0], 507)
        self.assertEqual(sorted(os.listdir(VN_DIR)), before)

    def test_a_folder_of_installers_is_never_deleted(self):
        disc = os.path.join(VN_DIR, 'Disc', 'iso', 'game.iso')
        os.makedirs(os.path.dirname(disc))
        self.addCleanup(shutil.rmtree, os.path.join(VN_DIR, 'Disc'))
        open(disc, 'w').close()
        game = service.vn_folder_id('Disc')
        status, body = self.request('/remove', json.dumps({'ids': [game]}).encode(), admin=True)
        self.assertEqual((status, body), (200, {'removed': [], 'failed': [game]}))
        self.assertTrue(os.path.exists(disc))

    def test_remove_books_and_games(self):
        os.makedirs(os.path.join(VN_DIR, 'ゲーム'))
        game = service.vn_folder_id('ゲーム')
        status, body = self.request('/remove', json.dumps({'ids': [7, 9, game, -5]}).encode(), admin=True)
        self.assertEqual((status, body), (200, {'removed': [7, 9, game], 'failed': [-5]}))
        self.assertFalse(os.path.exists(os.path.join(VN_DIR, 'ゲーム')))
        with open(ADDS) as f:
            self.assertEqual(f.read().splitlines()[-1], 'remove 7,9')
        # A folder whose name isn't UTF-8 is passed over, not an error.
        os.makedirs(os.path.join(os.fsencode(VN_DIR), b'\x83Q\x81[\x83\x80'), exist_ok=True)
        self.assertEqual(self.request('/remove', json.dumps({'ids': [-5]}).encode(), admin=True),
                         (200, {'removed': [], 'failed': [-5]}))
        for bad in (b'{}', b'{"ids": ["1"]}', b'{"ids": [0]}', b'{"ids": [true]}', b'x'):
            self.assertEqual(self.request('/remove', bad, admin=True)[0], 400)
        self.assertEqual(self.request('/remove', b'{"ids": [1]}', origin=False, admin=True)[0], 403)

    def test_expire_trash_runs_calibre(self):
        with mock.patch.object(service.subprocess, 'run') as run, \
                mock.patch.object(service.time, 'sleep', side_effect=StopIteration):
            run.return_value.returncode = 0
            with self.assertRaises(StopIteration):
                service.expire_trash()
        command = run.call_args[0][0]
        self.assertEqual(command[:2], [FAKE_CALIBRE_DEBUG, '-c'])
        self.assertIn(f'db({STATE!r}).new_api.expire_old_trash()', command[2])

    def test_corrupt_jobs_file_keeps_the_queue(self):
        state = tempfile.mkdtemp()
        with open(os.path.join(state, 'jobs.json'), 'w') as f:
            f.write('{"truncated": ')
        with mock.patch.object(service, 'STATE_DIR', state), mock.patch.object(service, 'jobs', {}):
            self.assertFalse(service.load_jobs())
            self.assertFalse(os.path.exists(service.jobs_path()))
            self.assertEqual(len([n for n in os.listdir(state) if n.startswith('jobs.json.bad-')]), 1)
            self.assertTrue(service.load_jobs())  # missing: nothing queued

    def test_queue_survives_losing_jobs_json(self):
        state = tempfile.mkdtemp()
        with mock.patch.object(service, 'STATE_DIR', state), mock.patch.object(service, 'jobs', {}):
            os.makedirs(service.queue_dir())
            job = {'id': 'abc', 'account': 'ren', 'name': '本.epub', 'file': 'abc.epub',
                   'state': 'adding', 'created': 1, 'updated': 1}
            for name in ('abc.epub', 'stray.epub', 'gone.epub.job'):
                open(os.path.join(service.queue_dir(), name), 'wb').close()
            service.write_job_file(job)
            with open(service.jobs_path(), 'w') as f:
                f.write('{"truncated": ')

            # Unreadable: the job comes back from its file; the stray upload is kept this time.
            self.assertEqual(service.recover_queue(service.load_jobs()), 1)
            self.assertEqual(service.jobs['abc']['state'], 'queued')
            self.assertEqual(service.jobs['abc']['name'], '本.epub')
            service.save_jobs()
            self.assertEqual(sorted(os.listdir(service.queue_dir())),
                             ['abc.epub', 'abc.epub.job', 'stray.epub'])

            # Read again at the next start: the job is kept, the stray upload goes.
            service.jobs.clear()
            self.assertEqual(service.recover_queue(service.load_jobs()), 0)
            self.assertIn('abc', service.jobs)
            self.assertEqual(sorted(os.listdir(service.queue_dir())), ['abc.epub', 'abc.epub.job'])

            service.remove_queued('abc.epub')
            self.assertEqual(os.listdir(service.queue_dir()), [])

    def test_worker_survives_errors(self):
        jobs = {'j': {'state': 'adding'}}
        with mock.patch.object(service, 'jobs', jobs), \
                mock.patch.object(service, 'run_queue', side_effect=OSError('disk full')), \
                mock.patch.object(service.time, 'sleep', side_effect=SystemExit):
            with self.assertRaises(SystemExit):
                service.worker()
        self.assertEqual(jobs['j']['state'], 'queued')

    def test_jobs_are_per_account(self):
        _, body = self.request('/add?name=b.epub', epub())
        job_id = body['job']['id']
        self.wait_for(job_id)
        self.assertEqual(self.request(f'/jobs?ids={job_id}', account='acc2')[1], {'jobs': []})

    def test_helpers(self):
        self.assertEqual(service.parse_added_ids('Added book ids: 12, 13'), [12, 13])
        self.assertEqual(service.parse_added_ids('nothing'), [])
        self.assertEqual(service.clean_name('../../x/\x01本.epub'), '本.epub')
        info = zipfile.ZipInfo('x')
        info.filename = 'ゲーム'.encode('cp932').decode('cp437') + '\\0.txt'
        info.flag_bits = 0
        self.assertEqual(service.zip_name(info), 'ゲーム/0.txt')
        self.assertEqual(service.vn_root(['a/b/0.txt', 'a/0.TXT', 'x.jpg']), 'a/')
        self.assertIsNone(service.vn_root(['x.jpg']))
        self.assertEqual(service.vn_title('.a/b:c.ZIP'), 'a_b_c')


class CreateEmptyLibraryTest(unittest.TestCase):
    """create_empty_library: metadata.db only in a completely empty folder this user may write."""

    def setUp(self):
        self.folder = tempfile.mkdtemp()
        # A calibredb that makes metadata.db where --library-path points, as the real one does.
        fake = os.path.join(self.folder, 'calibredb')
        with open(fake, 'w') as f:
            f.write(f'#!{sys.executable}\nimport sys, os\nopen(os.path.join(sys.argv[2], "metadata.db"), "w")\n')
        os.chmod(fake, 0o755)
        self.calibredb = mock.patch.object(service, 'CALIBREDB', fake)
        self.calibredb.start()
        self.library = os.path.join(self.folder, 'library')
        os.mkdir(self.library)

    def tearDown(self):
        self.calibredb.stop()

    def test_empty_folder_gets_a_library(self):
        with mock.patch('sys.stderr', io.StringIO()) as log:
            self.assertTrue(service.create_empty_library(self.library))
        self.assertTrue(os.path.exists(os.path.join(self.library, 'metadata.db')))
        self.assertIn('made a new, empty Calibre library', log.getvalue())

    def test_folder_with_any_file_is_left_alone(self):
        open(os.path.join(self.library, '.hidden'), 'w').close()
        self.assertFalse(service.create_empty_library(self.library))
        self.assertEqual(os.listdir(self.library), ['.hidden'])

    def test_missing_folder_is_left_alone(self):
        with mock.patch('sys.stderr', io.StringIO()):
            self.assertFalse(service.create_empty_library(os.path.join(self.folder, 'typo')))
        self.assertFalse(os.path.exists(os.path.join(self.folder, 'typo')))

    def test_folder_owned_by_someone_else_is_left_alone(self):
        with mock.patch('os.getuid', return_value=os.getuid() + 1), \
                mock.patch('sys.stderr', io.StringIO()) as log:
            self.assertFalse(service.create_empty_library(self.library))
        self.assertEqual(os.listdir(self.library), [])
        self.assertIn('may not write', log.getvalue())

    def test_read_only_folder_is_left_alone(self):
        with mock.patch('os.access', return_value=False), mock.patch('sys.stderr', io.StringIO()):
            self.assertFalse(service.create_empty_library(self.library))
        self.assertEqual(os.listdir(self.library), [])


if __name__ == '__main__':
    unittest.main()
