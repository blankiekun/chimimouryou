"""Tests for the API service (server/api/service.py) over real HTTP. Run from the repo root:
python3 -m unittest discover -s server/tests
"""

import http.client
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
import unittest.mock
import urllib.error
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'api'))
import apidb  # noqa: E402

# A plain `import service` would collide with the account service's tests.
spec = importlib.util.spec_from_file_location(
    'api_service', os.path.join(os.path.dirname(__file__), '..', 'api', 'service.py'))
service = importlib.util.module_from_spec(spec)
spec.loader.exec_module(service)

TOKEN = 'internal-test-token'
ACCOUNT_A = 'a' * 32
ACCOUNT_B = 'b' * 32


def catalog_book(book_id, title, authors='', series='', added=0):
    return {'id': book_id, 'key': f'uuid-{book_id}', 'title': title, 'authors': authors, 'series': series,
            'seriesIndex': None, 'seriesInferred': False, 'tags': ['t'], 'rating': None, 'publisher': '',
            'published': None, 'added': added, 'format': 'EPUB', 'vn': False, 'size': 1,
            'file': f'{book_id}/b.epub', 'cover': ''}


class ServiceTestCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = self.tmp.name
        token_file = os.path.join(root, 'internal-token')
        with open(token_file, 'w') as f:
            f.write(TOKEN)
        catalog_file = os.path.join(root, 'catalog.json')
        with open(catalog_file, 'w') as f:
            f.write('{"books": []}')
        values = {
            'API_STATE_DIR': os.path.join(root, 'state', 'api'),
            'ACCOUNT_DATA_DIR': os.path.join(root, 'accounts'),
            'INTERNAL_TOKEN_FILE': token_file,
            'CALIBRE_CATALOG': catalog_file,
            'VERSION': 'test',
            'MIN_FREE_BYTES': 0,
        }
        for name, value in values.items():
            old = getattr(service, name)
            setattr(service, name, value)
            self.addCleanup(setattr, service, name, old)
        quiet = unittest.mock.patch.object(service.Handler, 'log_message', lambda *args: None)
        quiet.start()
        self.addCleanup(quiet.stop)
        service.db = apidb.Database(os.path.join(values['API_STATE_DIR'], 'library.db'))
        self.addCleanup(service.db.connection.close)
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), service.Handler)
        threading.Thread(target=self.server.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def books(self, books):
        return service.db.transaction(lambda c: apidb.upsert_books(c, books, None, 1))

    def book_id(self, key):
        return service.db.query('SELECT id FROM books WHERE key = ?', (key,))[0]['id']

    def request(self, method, path, body=None, account='', headers=None):
        """(status, response headers, body bytes)."""
        # As nginx sends them for a reader on a trusted network.
        all_headers = {'X-Internal-Token': TOKEN, 'X-Trusted-Network': '1'}
        if account:
            all_headers['X-Account-Id'] = account
        if body is not None and not isinstance(body, bytes):
            body = json.dumps(body).encode()
            all_headers['Content-Type'] = 'application/json'
        all_headers.update(headers or {})
        request = urllib.request.Request(f'http://127.0.0.1:{self.server.server_port}{path}', data=body,
                                         method=method, headers={k: v for k, v in all_headers.items() if v is not None})
        try:
            with urllib.request.urlopen(request) as response:
                return response.status, response.headers, response.read()
        except urllib.error.HTTPError as error:
            return error.code, error.headers, error.read()

    def call(self, method, path, body=None, account='', headers=None):
        status, _, data = self.request(method, path, body, account, headers)
        return status, json.loads(data) if data else None


class ReadTest(ServiceTestCase):
    def test_needs_internal_token(self):
        self.assertEqual(self.call('GET', '/api/v1/version', headers={'X-Internal-Token': None})[0], 403)
        self.assertEqual(self.call('GET', '/api/v1/version', headers={'X-Internal-Token': 'wrong'})[0], 403)
        self.assertEqual(self.call('GET', '/api/v1/version'), (200, {'api': 1, 'server': 'test'}))

    def test_bad_account_header(self):
        self.assertEqual(self.call('GET', '/api/v1/version', account='../x')[0], 400)

    def test_catalog_delta(self):
        books = [catalog_book(1, '猫', added=1), catalog_book(2, '犬', added=2)]
        self.books(books)
        status, body = self.call('GET', '/api/v1/catalog?since=0')
        self.assertEqual(status, 200)
        self.assertEqual([b['title'] for b in body['books']], ['犬', '猫'])
        self.assertEqual(body['books'][0]['tags'], ['t'])
        rev = body['rev']
        self.books(books[1:])
        status, body = self.call('GET', f'/api/v1/catalog?since={rev}')
        self.assertEqual([(b['title'], b['deleted']) for b in body['books']], [('猫', True)])
        self.assertGreater(body['rev'], rev)
        self.assertEqual(len(self.call('GET', '/api/v1/catalog?since=0')[1]['books']), 1)
        self.assertEqual(self.call('GET', '/api/v1/catalog?since=-1')[0], 400)
        self.assertEqual(self.call('GET', '/api/v1/catalog?since=x')[0], 400)

    # Catches: lengths missing from the catalog, or a count the builder didn't know (no estimate) given as 0.
    def test_catalog_book_length(self):
        self.books([{**catalog_book(1, '猫'), 'characters': 120000},
                    {**catalog_book(2, '漫画'), 'format': 'CBZ', 'pages': 180}, catalog_book(3, '犬')])
        books = self.call('GET', '/api/v1/catalog?since=0')[1]['books']
        self.assertEqual({b['originalTitle']: (b['characters'], b['pages']) for b in books},
                         {'猫': (120000, None), '漫画': (None, 180), '犬': (None, None)})

    # Bug caught: before the first build the client must see 'being built' (404), not an empty library;
    # an empty library after it must not stay 'being built'.
    def test_catalog_before_first_build(self):
        os.unlink(service.CALIBRE_CATALOG)
        self.assertEqual(self.call('GET', '/api/v1/catalog?since=0'), (404, {'error': 'The library is being built'}))
        with open(service.CALIBRE_CATALOG, 'w') as f:
            f.write('{"books": []}')
        self.assertEqual(self.call('GET', '/api/v1/catalog?since=0'), (200, {'rev': 0, 'db': service.db.file_id(), 'books': []}))

    # Bug caught: no report yet (a fresh install) would be a 500 on the admin page.
    def test_migration_report(self):
        self.assertEqual(self.call('GET', '/api/v1/migration'), (200, {}))
        report = {'applied': True, 'sources': [{'account': '', 'orphans': ['猫']}]}
        apidb.write_atomic(os.path.join(service.API_STATE_DIR, 'migrate-report.json'), json.dumps(report).encode())
        self.assertEqual(self.call('GET', '/api/v1/migration'), (200, report))

    def test_books_search_and_paging(self):
        self.books([catalog_book(1, '吾輩は猫である', series='S', added=1), catalog_book(2, '猫町', added=2),
                    catalog_book(3, '坊っちゃん', series='S', added=3), catalog_book(4, 'こころ', added=4),
                    catalog_book(5, '三四郎', added=5)])

        def titles(query):
            status, body = self.call('GET', '/api/v1/books?' + query)
            self.assertEqual(status, 200)
            return [b['title'] for b in body['books']], body['next']

        self.assertEqual(titles('q=' + urllib.request.quote('猫であ')), (['吾輩は猫である'], None))
        self.assertEqual(titles('q=' + urllib.request.quote('猫')), (['猫町', '吾輩は猫である'], None))
        self.assertEqual(titles('series=S'), (['坊っちゃん', '吾輩は猫である'], None))
        seen, cursor = [], ''
        for _ in range(3):
            page, cursor = titles(f'limit=2&cursor={cursor}' if cursor else 'limit=2')
            seen += page
        self.assertEqual(len(seen), 5)
        self.assertIsNone(cursor)
        self.assertEqual(self.call('GET', '/api/v1/books?limit=0')[0], 400)
        self.assertEqual(self.call('GET', '/api/v1/books?limit=201')[0], 400)
        self.assertEqual(self.call('GET', '/api/v1/books?cursor=x')[0], 400)
        # Exact books by id or unique title (KOReader's Home and Continue reading).
        ids = {b['title']: b['id'] for b in self.call('GET', '/api/v1/books')[1]['books']}
        self.assertEqual(titles(f"ids={ids['こころ']},{ids['吾輩は猫である']}"), (['こころ', '吾輩は猫である'], None))
        self.assertEqual(titles(f"ids={ids['こころ']}&titles=" + urllib.request.quote('猫町')), (['こころ', '猫町'], None))
        self.assertEqual(titles('titles=' + urllib.request.quote('猫町') + '&titles=' + urllib.request.quote('三四郎')),
                         (['三四郎', '猫町'], None))
        self.assertEqual(self.call('GET', '/api/v1/books?ids=1,x')[0], 400)
        self.assertEqual(self.call('GET', '/api/v1/books?ids=' + ','.join(['1'] * 101))[0], 400)
        self.assertEqual(self.call('GET', '/api/v1/books?' + '&'.join(['titles=a'] * 101))[0], 400)

    def test_unknown_route(self):
        self.assertEqual(self.call('GET', '/api/v1/nothing')[0], 404)
        self.assertEqual(self.call('DELETE', '/api/v1/catalog')[0], 405)


class WriteTest(ServiceTestCase):
    def setUp(self):
        super().setUp()
        self.books([catalog_book(1, '猫', added=1)])
        self.book = self.book_id('uuid-1')

    def sync(self, account=''):
        status, body = self.call('GET', '/api/v1/sync?since=0', account=account)
        self.assertEqual(status, 200)
        return body

    # Bug caught: a database restored from a backup, later past a phone's rev: its id must differ, or the
    # phone keeps rows the server lost and never resends them.
    def test_restored_database_has_another_id(self):
        path = service.db.path
        before = self.sync()['db']
        self.assertEqual(self.sync()['db'], before)
        os.rename(path, path + '.old')
        shutil.copy(path + '.old', path)
        self.assertNotEqual(self.sync()['db'], before)

    # Bug caught: PUBLIC_READS lets a stranger read what readers on the trusted network highlighted.
    def test_sync_hides_shared_rows_outside_the_trusted_network(self):
        path = f'/api/v1/books/{self.book}/highlights/h-1'
        self.assertEqual(self.call('PUT', path, {'modified': 1, 'data': {'text': '猫'}})[0], 200)
        status, outside = self.call('GET', '/api/v1/sync?since=0', headers={'X-Trusted-Network': '0'})
        self.assertEqual((status, outside['highlights']), (200, []))
        self.assertEqual(len(self.sync()['highlights']), 1)

    # Bug caught: the browser's mirror keeps the rev of a sync that left shared rows out, so back on the
    # trusted network its `since` is past them and they never arrive.
    def test_sync_outside_the_trusted_network_keeps_the_rev_behind_hidden_rows(self):
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/highlights/h-1',
                                   {'modified': 1, 'data': {'text': '猫'}})[0], 200)
        outside = self.call('GET', '/api/v1/sync?since=0', headers={'X-Trusted-Network': '0'})[1]
        back = self.call('GET', f"/api/v1/sync?since={outside['rev']}")[1]
        self.assertEqual(len(back['highlights']), 1)
        # A database made again still shows (rev below what the browser asks for): it starts over.
        self.assertLess(self.call('GET', '/api/v1/sync?since=999999', headers={'X-Trusted-Network': '0'})[1]['rev'],
                        999999)

    # Ways ?tables= could fail, written before the code:
    # - a table left out comes back in the response, or as an empty list a client takes for "no changes"
    # - a typo silently returns nothing while `rev` moves on, so the client never gets those rows
    # - `rev` differs from a full sync's, or a later full pull from 0 misses the rows left out
    # - a signed-out browser outside the trusted network loses #491's rev behind the hidden rows
    # - no parameter (every client today) changes what it gets
    def test_sync_tables_names_the_tables_and_leaves_rows_for_a_later_pull(self):
        for path, body in ((f'/api/v1/books/{self.book}/highlights/h-1', {'modified': 1, 'data': {'text': '猫'}}),
                           (f'/api/v1/books/{self.book}/progress', {'modified': 2, 'progress': 0.5, 'data': {}})):
            self.assertEqual(self.call('PUT', path, body)[0], 200)
        full = self.sync()
        status, some = self.call('GET', '/api/v1/sync?since=0&tables=progress,statistics')
        self.assertEqual(status, 200)
        self.assertEqual(set(some) - {'rev', 'db'}, {'progress', 'statistics'})
        self.assertEqual((some['rev'], some['progress']), (full['rev'], full['progress']))
        # rev vouches only for the tables asked: a client adding a table starts it from 0.
        self.assertEqual(self.call('GET', f"/api/v1/sync?since={some['rev']}&tables=progress")[1]['progress'], [])
        self.assertEqual(len(self.call('GET', '/api/v1/sync?since=0&tables=highlights')[1]['highlights']), 1)

    def test_sync_refuses_a_table_it_does_not_know(self):
        for tables in ('progress,nope', 'book_docs', ',', 'progress,'):
            self.assertEqual(self.call('GET', f'/api/v1/sync?since=0&tables={tables}')[0], 400, tables)

    def test_sync_tables_outside_the_trusted_network_keeps_the_rev_behind_hidden_rows(self):
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/progress',
                                   {'modified': 1, 'progress': 0.5, 'data': {}})[0], 200)
        outside = self.call('GET', '/api/v1/sync?since=0&tables=progress', headers={'X-Trusted-Network': '0'})[1]
        self.assertEqual(outside['progress'], [])
        back = self.call('GET', f"/api/v1/sync?since={outside['rev']}&tables=progress")[1]
        self.assertEqual(len(back['progress']), 1)

    # Bug caught: a tab whose session died writes its reader's rows into the shared account.
    def test_dead_session_is_refused_not_filed_under_shared(self):
        path = f'/api/v1/books/{self.book}/highlights/h-1'
        body = {'modified': 1, 'data': {'text': '猫'}}
        headers = {'X-Expected-Account': ACCOUNT_A}
        self.assertEqual(self.call('PUT', path, body, headers=headers)[0], 401)
        self.assertEqual(self.call('GET', '/api/v1/sync?since=0', headers=headers)[0], 401)
        self.assertEqual(self.sync()['highlights'], [])
        self.assertEqual(self.call('PUT', path, body, account=ACCOUNT_A, headers=headers)[0], 200)

    def test_progress_round_trip(self):
        status, body = self.call('PUT', f'/api/v1/books/{self.book}/progress',
                                 {'modified': 10, 'progress': 0.5, 'data': {'chapter': 2}}, account=ACCOUNT_A)
        self.assertEqual(status, 200)
        [row] = self.sync(ACCOUNT_A)['progress']
        self.assertEqual(row, {'book': self.book, 'progress': 0.5, 'data': {'chapter': 2}, 'modified': 10,
                               'rev': body['rev']})

    def test_conflict_returns_stored_row(self):
        path = f'/api/v1/books/{self.book}/progress'
        status, body = self.call('PUT', path, {'modified': 20, 'progress': 0.2, 'data': {}})
        self.assertEqual(status, 200)
        rev = body['rev']
        status, body = self.call('PUT', path, {'modified': 10, 'progress': 0.1, 'data': {}})
        self.assertEqual(status, 409)
        self.assertEqual((body['error'], body['row']['modified'], body['row']['progress']),
                         ('Newer on the server', 20, 0.2))
        self.assertEqual(self.call('PUT', path, {'modified': 20, 'progress': 0.3, 'data': {}}), (200, {'rev': rev}))
        self.assertEqual(self.sync()['rev'], rev)

    # Catches the newer-wins check and the write not being one transaction: with devices writing the same
    # row at once, an older position could overwrite a newer one, or two writes could share a rev.
    def test_racing_writes_to_one_row_keep_the_newest(self):
        path = f'/api/v1/books/{self.book}/progress'
        writers = 12
        barrier = threading.Barrier(writers)
        results = {}

        def put(modified):
            barrier.wait()
            results[modified] = self.call('PUT', path, {'modified': modified, 'progress': modified / 100, 'data': {}},
                                          account=ACCOUNT_A)

        threads = [threading.Thread(target=put, args=(modified,)) for modified in range(1, writers + 1)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(results[writers][0], 200)  # the newest always wins
        won = sorted((modified, body['rev']) for modified, (status, body) in results.items() if status == 200)
        revs = [rev for _, rev in won]
        self.assertEqual(revs, sorted(set(revs)))  # unique, and increasing with modified
        for modified, (status, body) in results.items():
            if status != 200:
                self.assertEqual(status, 409)
                self.assertGreater(body['row']['modified'], modified)
        [row] = self.sync(ACCOUNT_A)['progress']
        self.assertEqual((row['modified'], row['progress'], row['rev']), (writers, writers / 100, revs[-1]))

    def test_highlight_tombstone(self):
        path = f'/api/v1/books/{self.book}/highlights/h-1'
        self.assertEqual(self.call('PUT', path, {'modified': 1, 'data': {'text': '猫'}})[0], 200)
        self.assertEqual(self.call('DELETE', path, {'modified': 2})[0], 200)
        [row] = self.sync()['highlights']
        self.assertEqual((row['hid'], row['deleted'], row['data']), ('h-1', True, {}))
        self.assertEqual(self.call('DELETE', path, {'modified': 1})[0], 409)
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/highlights/a%20b', {'modified': 1, 'data': {}})[0],
                         400)

    # Bug caught: a tombstone PUT whole would be stored live, so a deleted highlight comes back elsewhere.
    def test_highlight_put_tombstone(self):
        path = f'/api/v1/books/{self.book}/highlights/h-2'
        tombstone = {'id': 'h-2', 'deleted': True, 'start': 5, 'created': 1}
        self.assertEqual(self.call('PUT', path, {'modified': 3, 'data': tombstone})[0], 200)
        [row] = self.sync()['highlights']
        self.assertEqual((row['deleted'], row['data']), (True, tombstone))
        self.assertEqual(self.call('PUT', path, {'modified': 4, 'data': {'id': 'h-2', 'deleted': False}})[0], 200)
        self.assertFalse(self.sync()['highlights'][0]['deleted'])

    # Bug caught: an older delete overwriting a newer day/goal, or a delete the /sync feed doesn't report.
    def test_statistics_and_goal_tombstones(self):
        for path in (f'/api/v1/books/{self.book}/statistics/2026-10-01', '/api/v1/goals/2026-10-01'):
            self.assertEqual(self.call('PUT', path, {'modified': 10, 'data': {'a': 1}}, account=ACCOUNT_A)[0], 200)
            self.assertEqual(self.call('DELETE', path, {'modified': 20}, account=ACCOUNT_A)[0], 200)
            self.assertEqual(self.call('DELETE', path, {'modified': 5}, account=ACCOUNT_A)[0], 409)
        body = self.sync(ACCOUNT_A)
        for table in ('statistics', 'goals'):
            [row] = body[table]
            self.assertEqual((row['deleted'], row['data'], row['modified']), (True, {}, 20))
        path = '/api/v1/goals/2026-10-01'
        self.assertEqual(self.call('PUT', path, {'modified': 30, 'data': {'b': 2}}, account=ACCOUNT_A)[0], 200)
        self.assertFalse(self.sync(ACCOUNT_A)['goals'][0]['deleted'])

    def test_accounts_are_isolated(self):
        self.call('PUT', f'/api/v1/books/{self.book}/progress', {'modified': 1, 'progress': 0, 'data': {}},
                  account=ACCOUNT_A)
        self.call('PUT', f'/api/v1/books/{self.book}/statistics/2026-10-01', {'modified': 1, 'data': {}})
        self.assertEqual(len(self.sync(ACCOUNT_A)['progress']), 1)
        self.assertEqual(self.sync(ACCOUNT_A)['statistics'], [])
        self.assertEqual(self.sync()['progress'], [])
        self.assertEqual(len(self.sync()['statistics']), 1)
        self.assertEqual(self.sync(ACCOUNT_B)['progress'], [])

    def test_account_docs_need_account(self):
        self.assertEqual(self.call('PUT', '/api/v1/docs/settings', {'modified': 1, 'data': {}}),
                         (403, {'error': 'Needs an account'}))
        self.assertEqual(self.call('PUT', '/api/v1/docs/settings', {'modified': 1, 'data': {'a': 1}},
                                   account=ACCOUNT_A)[0], 200)
        self.assertEqual(self.sync(ACCOUNT_A)['accountDocs'][0]['kind'], 'settings')
        # KOReader reads the settings doc alone (the start of the day), only the account's own.
        self.assertEqual(self.call('GET', '/api/v1/docs/settings', account=ACCOUNT_A)[1]['data'], {'a': 1})
        self.assertEqual(self.call('GET', '/api/v1/docs/settings', account=ACCOUNT_B)[0], 404)
        self.assertEqual(self.call('GET', '/api/v1/docs/settings')[0], 403)
        self.assertEqual(self.call('PUT', '/api/v1/goals/2026-10-01', {'modified': 1, 'data': []},
                                   account=ACCOUNT_A)[0], 200)
        self.assertEqual(self.sync(ACCOUNT_A)['goals'][0]['goalStart'], '2026-10-01')
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/docs/recaps', {'modified': 1, 'data': {}})[0],
                         200)

    # Bug: a kind in sync-kinds.json (the client's list, sync-kinds.test.ts) that a route or the table refuses
    # (404/500): that file never syncs to the server while Drive and folders sync it.
    def test_every_sync_kind_is_written(self):
        with open(os.path.join(os.path.dirname(__file__), '..', 'api', 'sync-kinds.json'), encoding='utf-8') as f:
            kinds = json.load(f)
        book_kinds = [*kinds['bookDocs'].values(), *kinds['mediaDocs'].values()]
        paths = [*(f'books/{self.book}/docs/{kind}' for kind in book_kinds),
                 *(f'docs/{kind}' for kind in kinds['accountDocs'].values()),
                 *(f'games/g/docs/{kind}' for kind in kinds['gameDocs'])]
        for path in paths:
            with self.subTest(path=path):
                self.assertEqual(self.call('PUT', f'/api/v1/{path}', {'modified': 1, 'data': {'p': path}},
                                           account=ACCOUNT_A)[0], 200)
        sync = self.sync(ACCOUNT_A)
        self.assertEqual(sorted(row['kind'] for row in sync['bookDocs']), sorted(book_kinds))
        self.assertEqual(sorted(row['kind'] for row in sync['accountDocs']), sorted(kinds['accountDocs'].values()))
        self.assertEqual(sorted(row['kind'] for row in sync['gameDocs']), sorted(kinds['gameDocs']))

    def test_validation(self):
        body = {'modified': 1, 'data': {}}
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/statistics/2026-1-1', body)[0], 400)
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/docs/other', body)[0], 404)
        self.assertEqual(self.call('PUT', '/api/v1/books/999/docs/recaps', body)[0], 404)
        self.assertEqual(self.call('PUT', '/api/v1/docs/settings', b'{}', account=ACCOUNT_A,
                                   headers={'Content-Type': 'text/plain'})[0], 415)
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/docs/recaps', {'data': {}})[0], 400)
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/docs/recaps', {'modified': 1.5, 'data': {}})[0],
                         400)
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/docs/recaps', [1])[0], 400)
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/docs/recaps', b'{', account=ACCOUNT_A,
                                   headers={'Content-Type': 'application/json'})[0], 400)

    def test_too_large(self):
        import http.client
        connection = http.client.HTTPConnection('127.0.0.1', self.server.server_port)
        connection.putrequest('PUT', f'/api/v1/books/{self.book}/progress')
        for name, value in (('X-Internal-Token', TOKEN), ('Content-Type', 'application/json'),
                            ('Content-Length', str(service.MAX_JSON_BYTES + 1))):
            connection.putheader(name, value)
        connection.endheaders()
        self.assertEqual(connection.getresponse().status, 413)
        connection.close()

    def test_disk_full(self):
        service.MIN_FREE_BYTES = 1 << 62
        self.assertEqual(self.call('PUT', f'/api/v1/books/{self.book}/progress',
                                   {'modified': 1, 'progress': 0, 'data': {}}),
                         (507, {'error': "The server's disk is full"}))
        self.assertEqual(self.sync()['progress'], [])

    def test_series_and_metadata(self):
        self.assertEqual(self.call('PUT', f'/api/v1/series/{self.book}', {'modified': 1, 'series': 'S'},
                                   account=ACCOUNT_A)[0], 200)
        self.assertEqual(self.call('PUT', f'/api/v1/metadata/{self.book}', {'modified': 1, 'data': {'a': 1}})[0], 200)
        self.assertEqual(self.call('PUT', f'/api/v1/metadata/{self.book}', {'modified': 2, 'data': [1]})[0], 400)
        self.assertEqual(self.call('PUT', f'/api/v1/series/{self.book}', {'modified': 2, 'series': 'x' * 201})[0], 400)
        for account in ('', ACCOUNT_A, ACCOUNT_B):
            body = self.sync(account)
            self.assertEqual([row['series'] for row in body['series']], ['S'])
            self.assertEqual([row['data'] for row in body['metadata']], [{'a': 1}])


PNG = b'\x89PNG\r\n\x1a\n' + b'0' * 16


class ClockAheadTest(ServiceTestCase):
    """Writes dated beyond now + 5 minutes. The ways this can fail, listed before the code was written:
    1. A fast device overwrites another device's newer row, or bumps the rev, on every sync (a plain cap did both).
    2. The limit is off by one, refusing a clock within tolerance or letting one past it through.
    3. A row already stored in the future can't be replaced: max(now, stored + 1) writes (writeSyncFile, the
       deletes in writeRows) get refused, or a device re-sending the stored row gets an error instead of 'same'.
    4. A refused game write still changes the zip on disk.
    """

    NOW = 10 ** 12
    DAY = 86_400_000
    LIMIT = 5 * 60 * 1000

    def setUp(self):
        super().setUp()
        clock = unittest.mock.patch.object(service, 'now_ms', lambda: self.NOW)
        clock.start()
        self.addCleanup(clock.stop)
        self.books([catalog_book(1, '猫', added=1)])
        self.book = self.book_id('uuid-1')
        self.path = f'/api/v1/books/{self.book}/progress'

    def put(self, modified, device, path=None):
        return self.call('PUT', path or self.path, {'modified': modified, 'progress': 0.5, 'data': {'by': device}})

    def row(self):
        rows = self.call('GET', '/api/v1/sync?since=0')[1]['progress']
        return rows[0]['data']['by'], rows[0]['modified'], rows[0]['rev']

    def store_future(self, modified):
        """A row from before the limit existed (the API can't make one any more)."""
        service.db.transaction(lambda c: apidb.put_row(c, apidb.Rev(c), 'progress',
                                                       {'account': '', 'book': self.book}, modified,
                                                       {'data': '{"by":"old"}', 'progress': 0}))

    # Bug caught: failure 1, a fast clock's re-sends loop on revs and overwrite the correct device's newer write.
    def test_fast_device_neither_loops_nor_overwrites(self):
        self.assertEqual(self.put(self.NOW, 'right')[0], 200)
        before = self.row()
        for _ in range(3):  # what the client does each sync while its local value stays ahead
            status, body = self.put(self.NOW + self.DAY, 'fast')
            self.assertEqual(status, 422)
            self.assertIn('clock', body['error'])
            self.assertNotIn('row', body)
            self.assertEqual(self.row(), before)
        self.assertEqual(self.put(self.NOW + 1000, 'right')[0], 200)
        self.assertEqual(self.put(self.NOW + self.DAY, 'fast')[0], 422)
        self.assertEqual(self.row()[0], 'right')

    # Bug caught: failure 2, the boundary off by one in either direction.
    def test_limit_boundary(self):
        day = f'/api/v1/books/{self.book}/statistics'
        self.assertEqual(self.put(self.NOW + self.LIMIT, 'd', f'{day}/2026-01-01')[0], 200)
        self.assertEqual(self.put(self.NOW + self.LIMIT + 1, 'd', f'{day}/2026-01-02')[0], 422)

    # Bug caught: failure 3, a stored future row stops being replaceable or re-sendable.
    def test_stored_future_row_stays_writable(self):
        far = self.NOW + self.DAY
        self.store_future(far)
        rev = self.row()[2]
        self.assertEqual(self.put(far, 'fast'), (200, {'rev': rev}))  # 'same', no error and no new rev
        self.assertEqual(self.put(far - 1, 'right')[0], 409)
        self.assertEqual(self.put(far + 2, 'fast')[0], 422)  # further ahead than the leapfrog
        self.assertEqual(self.row(), ('old', far, rev))
        self.assertEqual(self.put(far + 1, 'right')[0], 200)  # max(now, stored + 1)
        self.assertEqual(self.row()[:2], ('right', far + 1))

    # Bug caught: failure 3 for deletes, a tombstone over a stored future row refused, or a fast one let through.
    def test_deletes(self):
        path = f'/api/v1/books/{self.book}/highlights/h'
        self.assertEqual(self.put(self.NOW, 'h', path)[0], 200)
        self.assertEqual(self.call('DELETE', path, {'modified': self.NOW + self.DAY})[0], 422)
        self.assertFalse(self.call('GET', '/api/v1/sync?since=0')[1]['highlights'][0]['deleted'])
        far = self.NOW + self.DAY
        service.db.connection.execute('UPDATE highlights SET modified = ?', (far,))
        self.assertEqual(self.call('DELETE', path, {'modified': far + 1})[0], 200)
        self.assertTrue(self.call('GET', '/api/v1/sync?since=0')[1]['highlights'][0]['deleted'])

    # Bug caught: failure 4, the zip replaced or deleted by a write the row refused.
    def test_refused_game_leaves_the_file(self):
        game, headers = b'PK\x03\x04one', {'Content-Type': 'application/zip'}
        path = '/api/v1/games/g'
        self.assertEqual(self.call('PUT', f'{path}?modified={self.NOW}', game, ACCOUNT_A, headers)[0], 200)
        far = self.NOW + self.DAY
        self.assertEqual(self.call('PUT', f'{path}?modified={far}', b'PK\x03\x04two', ACCOUNT_A, headers)[0], 422)
        self.assertEqual(self.call('DELETE', f'{path}?modified={far}', account=ACCOUNT_A)[0], 422)
        self.assertEqual(self.request('GET', path, account=ACCOUNT_A)[2], game)


class FileTest(ServiceTestCase):
    def setUp(self):
        super().setUp()
        self.books([catalog_book(1, '猫', added=1)])
        self.book = self.book_id('uuid-1')

    def test_text_round_trip(self):
        import gzip
        text = {'elementHtml': '<p>猫</p>', 'sections': [{'reference': 'a'}], 'styleSheet': 'p{}',
                'blobs': {'x': 'y'}, 'coverImage': 'z'}
        path = f'/api/v1/books/{self.book}/text'
        self.assertEqual(self.request('GET', path)[0], 404)
        self.assertEqual(self.call('PUT', path, gzip.compress(json.dumps(text).encode()),
                                   headers={'Content-Type': 'application/gzip'}), (200, {}))
        status, headers, data = self.request('GET', path)
        self.assertEqual((status, headers['Content-Type'], headers['Content-Encoding']),
                         (200, 'application/json', 'gzip'))
        self.assertEqual(json.loads(gzip.decompress(data)),
                         {'elementHtml': '<p>猫</p>', 'sections': [{'reference': 'a'}], 'styleSheet': 'p{}'})
        self.assertTrue(os.path.exists(apidb.text_path(service.API_STATE_DIR, self.book)))

    def test_text_rejects_bad_gzip_and_bombs(self):
        import zlib
        path = f'/api/v1/books/{self.book}/text'
        gzip_headers = {'Content-Type': 'application/gzip'}
        self.assertEqual(self.call('PUT', path, b'not gzip', headers=gzip_headers)[0], 400)
        compressor = zlib.compressobj(1, zlib.DEFLATED, 31)
        chunk = b'\0' * (1 << 20)
        bomb = b''.join(compressor.compress(chunk) for _ in range(300)) + compressor.flush()
        self.assertEqual(self.call('PUT', path, bomb, headers=gzip_headers)[0], 400)
        import gzip
        missing = gzip.compress(json.dumps({'elementHtml': ''}).encode())
        self.assertEqual(self.call('PUT', path, missing, headers=gzip_headers)[0], 400)
        self.assertEqual(self.request('GET', path)[0], 404)

    def test_cover_type_checked(self):
        path = f'/api/v1/books/{self.book}/cover'
        self.assertEqual(self.request('GET', path)[0], 404)
        self.assertEqual(self.call('PUT', path, PNG, headers={'Content-Type': 'image/jpeg'})[0], 415)
        self.assertEqual(self.call('PUT', path, b'<svg/>', headers={'Content-Type': 'image/svg+xml'})[0], 415)
        jpeg = b'\xff\xd8\xff' + b'0' * 16
        self.assertEqual(self.call('PUT', path, jpeg, headers={'Content-Type': 'image/jpeg'})[0], 200)
        self.assertEqual(self.call('PUT', path, PNG, headers={'Content-Type': 'image/png'})[0], 200)
        status, headers, data = self.request('GET', path)
        self.assertEqual((status, headers['Content-Type'], headers['X-Content-Type-Options'], data),
                         (200, 'image/png', 'nosniff', PNG))
        self.assertIn('sandbox', headers['Content-Security-Policy'])
        self.assertEqual(sorted(os.listdir(os.path.join(service.API_STATE_DIR, 'covers'))), [f'{self.book}.png'])

    def test_games_round_trip_and_tombstone(self):
        name = urllib.request.quote('ゲーム/1', safe='')
        game = b'PK\x03\x04' + b'0' * 16
        zip_headers = {'Content-Type': 'application/zip'}
        self.assertEqual(self.call('PUT', f'/api/v1/games/{name}?modified=5', game, ACCOUNT_A, zip_headers)[0], 200)
        self.assertEqual(self.call('PUT', f'/api/v1/games/{name}?modified=4', game, ACCOUNT_A, zip_headers)[0], 409)
        self.assertEqual(self.call('PUT', f'/api/v1/games/{name}?modified=6', b'nope', ACCOUNT_A, zip_headers)[0],
                         415)
        self.assertEqual(self.call('PUT', f'/api/v1/games/{name}', game, ACCOUNT_A, zip_headers)[0], 400)
        status, body = self.call('GET', '/api/v1/games', account=ACCOUNT_A)
        self.assertEqual([(g['name'], g['size'], g['modified']) for g in body['games']], [('ゲーム/1', 20, 5)])
        self.assertEqual(self.request('GET', f'/api/v1/games/{name}', account=ACCOUNT_A)[2], game)
        self.assertEqual(self.request('GET', f'/api/v1/games/{name}', account=ACCOUNT_B)[0], 404)
        file = apidb.game_path(service.ACCOUNT_DATA_DIR, ACCOUNT_A, 'ゲーム/1')
        self.assertTrue(os.path.exists(file))
        self.assertEqual(self.call('DELETE', f'/api/v1/games/{name}?modified=7', account=ACCOUNT_A)[0], 200)
        self.assertFalse(os.path.exists(file))
        self.assertEqual(self.call('GET', '/api/v1/games', account=ACCOUNT_A)[1], {'games': []})
        self.assertEqual(self.request('GET', f'/api/v1/games/{name}', account=ACCOUNT_A)[0], 404)
        [row] = self.call('GET', '/api/v1/sync?since=0', account=ACCOUNT_A)[1]['games']
        self.assertTrue(row['deleted'])
        self.assertEqual(self.call('PUT', '/api/v1/games/%01x?modified=1', game, ACCOUNT_A, zip_headers)[0], 400)

    def test_games_need_account(self):
        self.assertEqual(self.call('GET', '/api/v1/games')[0], 403)
        self.assertEqual(self.call('PUT', '/api/v1/games/g?modified=1', b'PK\x03\x04',
                                   headers={'Content-Type': 'application/zip'})[0], 403)


class GameFilesTest(ServiceTestCase):
    def setUp(self):
        super().setUp()
        self.vn_dir = os.path.join(self.tmp.name, 'vn')
        patch = unittest.mock.patch.object(service, 'VN_DIR', self.vn_dir)
        patch.start()
        self.addCleanup(patch.stop)
        os.makedirs(os.path.join(self.vn_dir, 'ゲーム', 'data', 'empty'))
        for path, data in {'game.exe': b'MZ' * 700000, 'data/絵.arc': b'x', 'data/none': b'', '.hidden': b'h'}.items():
            with open(os.path.join(self.vn_dir, 'ゲーム', path), 'wb') as f:
                f.write(data)
        os.utime(os.path.join(self.vn_dir, 'ゲーム', 'game.exe'), (0, 0))  # before 1980, which ZIPs can't hold
        self.books([{**catalog_book(1, 'ゲーム'), 'format': 'GAME', 'vn': True, 'file': 'ゲーム'}, catalog_book(2, '猫')])

    def test_a_game_folder_downloads_as_one_zip(self):
        status, headers, data = self.request('GET', f"/api/v1/books/{self.book_id('uuid-1')}/files.zip")
        self.assertEqual((status, headers['Content-Type']), (200, 'application/zip'))
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            self.assertIsNone(archive.testzip())
            self.assertEqual({name: len(archive.read(name)) for name in archive.namelist()},
                             {'ゲーム/game.exe': 1400000, 'ゲーム/data/絵.arc': 1, 'ゲーム/data/none': 0})

    # A dropped share must not leave a ZIP that looks complete.
    @unittest.skipIf(os.geteuid() == 0, 'root reads any file')
    def test_an_unreadable_file_breaks_the_download_off(self):
        os.chmod(os.path.join(self.vn_dir, 'ゲーム', 'game.exe'), 0)
        with self.assertRaises(http.client.IncompleteRead):
            self.request('GET', f"/api/v1/books/{self.book_id('uuid-1')}/files.zip")

    def test_only_listed_games_have_files(self):
        for path in (f"{self.book_id('uuid-2')}/files.zip", '999/files.zip'):
            self.assertEqual(self.call('GET', f'/api/v1/books/{path}')[0], 404)


if __name__ == '__main__':
    unittest.main()
