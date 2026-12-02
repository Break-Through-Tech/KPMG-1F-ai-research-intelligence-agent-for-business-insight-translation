"""Regression tests for the human review workflow audit (2026-12-01).

Covers the backend half of each fix: version-bound review and checklist writes (stale-version
submissions), per-version checklist persistence that never counts as approval, and snapshot
integrity for exported files whose numbers include whole-number floats such as 0.0.
The browser half is in tests/ui/review_workflow.test.cjs.
"""
from contextlib import closing
from copy import deepcopy
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Thread
import unittest

from src.brief_store import MAX_CHECKS, BriefConflict, BriefStore
from src.research_demo import DemoHandler, load_demo
from src.research_review import make_review_packet, record_human_decision


def whole_float_envelope():
    """A fixture envelope whose sealed result contains whole-number floats (as real runs do)."""
    envelope = load_demo({'query': 'Not executed'}, 'full')
    result = deepcopy(envelope['result'])
    result.setdefault('provenance', {})['timings_seconds'] = {'context': 0.0, 'retrieval': 2.0, 'total': 3.5}
    envelope['result'] = make_review_packet(result)
    return envelope


def js_round_trip(value):
    """What JSON.parse + JSON.stringify does to numbers: 0.0 becomes 0."""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {key: js_round_trip(item) for key, item in value.items()}
    if isinstance(value, list):
        return [js_round_trip(item) for item in value]
    return value


class StoreTests(unittest.TestCase):
    def setUp(self):
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / 'library.sqlite3'
        self.store = BriefStore(self.path)
        self.envelope = load_demo({'query': 'Not executed'}, 'full')

    def tick(self, lib, key, checked=True, **overrides):
        args = {'version_id': lib['version']['id'], 'fingerprint': lib['version']['fingerprint'],
                'key': key, 'checked': checked} | overrides
        return self.store.check(lib['brief']['id'], **args)

    # ---- 1. Stale-version submissions ----
    def test_review_for_a_version_that_is_not_current_is_refused(self):
        v1 = self.store.save(self.envelope)['library']
        v2 = self.store.save(self.envelope, brief_id=v1['brief']['id'], expected_version=v1['version']['id'])['library']
        # The stale drawer offered v2's form while v1 was shown; the backend can only refuse what is not
        # current, so a v1 decision (or v1's fingerprint on v2) must never be stored.
        with self.assertRaises(BriefConflict):
            self.store.review(v1['brief']['id'], version_id=v1['version']['id'], fingerprint=v1['version']['fingerprint'],
                              reviewer='R', decision='approve')
        with self.assertRaises(BriefConflict):
            self.store.review(v1['brief']['id'], version_id=v2['version']['id'], fingerprint='0' * 64,
                              reviewer='R', decision='approve')
        self.assertEqual(self.store.load(v1['brief']['id'], v1['version']['id'])['library']['reviews'], [])
        self.assertEqual(self.store.load(v1['brief']['id'])['library']['reviews'], [])

    def test_checklist_write_for_a_stale_or_altered_version_is_refused(self):
        v1 = self.store.save(self.envelope)['library']
        self.tick(v1, 'quote-support')
        self.store.save(self.envelope, brief_id=v1['brief']['id'], expected_version=v1['version']['id'])
        with self.assertRaises(BriefConflict):
            self.tick(v1, 'model-review')
        current = self.store.load(v1['brief']['id'])['library']
        with self.assertRaises(BriefConflict):
            self.tick(current, 'model-review', fingerprint=v1['version']['fingerprint'] if
                      v1['version']['fingerprint'] != current['version']['fingerprint'] else '0' * 64)
        archived = self.store.update(v1['brief']['id'], expected_version=current['version']['id'], archived=True)['library']
        with self.assertRaises(BriefConflict):
            self.tick(archived, 'model-review')

    # ---- 2. Checklist persistence, separate from approval ----
    def test_checklist_persists_per_version_and_latest_tick_wins(self):
        lib = self.store.save(self.envelope)['library']
        self.tick(lib, 'quote-support')
        self.tick(lib, 'model-review')
        state = self.tick(lib, 'model-review', checked=False)
        self.assertEqual({k: v['checked'] for k, v in state['checks'].items()}, {'quote-support': True, 'model-review': False})
        reopened = BriefStore(self.path).load(lib['brief']['id'])['library']  # restart
        self.assertEqual({k: v['checked'] for k, v in reopened['checks'].items()}, {'quote-support': True, 'model-review': False})
        v2 = self.store.save(self.envelope, brief_id=lib['brief']['id'], expected_version=lib['version']['id'])['library']
        self.assertEqual(v2['checks'], {}, 'a new version starts with an empty checklist')
        old = self.store.load(lib['brief']['id'], lib['version']['id'])['library']
        self.assertTrue(old['checks']['quote-support']['checked'], 'the old version keeps its own checklist')

    def test_a_complete_checklist_is_never_approval(self):
        lib = self.store.save(self.envelope)['library']
        for key in ('quote-support', 'model-review', 'business-assumptions'):
            self.tick(lib, key)
        loaded = self.store.load(lib['brief']['id'])
        self.assertEqual(loaded['library']['reviews'], [])
        self.assertFalse(loaded['result']['approved'])
        self.assertEqual(loaded['result']['human_review']['status'], 'pending')
        self.assertEqual(self.store.list()[0]['review_status'], 'pending')
        approved = self.store.review(lib['brief']['id'], version_id=lib['version']['id'],
                                     fingerprint=lib['version']['fingerprint'], reviewer='R', decision='approve')
        self.assertEqual(self.store.list()[0]['review_status'], 'approve')
        self.assertEqual(len(approved['library']['checks']), 3)

    def test_checklist_history_is_append_only_and_tampering_is_detected(self):
        lib = self.store.save(self.envelope)['library']
        self.tick(lib, 'quote-support')
        with closing(sqlite3.connect(self.path)) as db, db:
            with self.assertRaises(sqlite3.DatabaseError):
                db.execute('UPDATE review_checks SET checked=0')
            with self.assertRaises(sqlite3.DatabaseError):
                db.execute('DELETE FROM review_checks')
            db.execute('INSERT INTO review_checks(version_id,check_key,checked,created_at,fingerprint) VALUES(?,?,?,?,?)',
                       (lib['version']['id'], 'forged', 1, 'now', '0' * 64))
        with self.assertRaises(ValueError):
            self.store.load(lib['brief']['id'])

    def test_checklist_input_is_validated(self):
        lib = self.store.save(self.envelope)['library']
        for key, checked in (('', True), ('x' * 301, True), (None, True), ('quote-support', 'yes'), ('quote-support', 1)):
            with self.assertRaises(ValueError):
                self.tick(lib, key, checked=checked)
        for index in range(MAX_CHECKS):
            self.tick(lib, f'item-{index}')
        self.tick(lib, 'item-0', checked=False)  # an existing item can still change
        with self.assertRaises(ValueError):
            self.tick(lib, 'one-too-many')

    def test_imported_snapshot_cannot_bring_its_own_checklist_or_reviews(self):
        lib = self.store.save(self.envelope)['library']
        self.tick(lib, 'quote-support')
        exported = self.store.load(lib['brief']['id'])
        exported['library']['checks']['model-review'] = {'checked': True, 'updated_at': 'x'}
        imported = self.store.save(exported)['library']
        self.assertEqual(imported['checks'], {})
        self.assertEqual(imported['reviews'], [])

    # ---- 3. Snapshot integrity ----
    def test_whole_number_floats_survive_save_and_load(self):
        envelope = whole_float_envelope()
        saved = self.store.save(envelope)
        self.assertEqual(saved['result']['provenance']['timings_seconds']['context'], 0.0)
        self.assertIsInstance(saved['result']['provenance']['timings_seconds']['context'], float)


class HttpTests(unittest.TestCase):
    def setUp(self):
        self.folder = TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.store = BriefStore(Path(self.folder.name) / 'library.sqlite3')
        handler = type('LibraryHandler', (DemoHandler,), {'library': self.store})
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.stop)

    def stop(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()

    def raw(self, path, body=None):
        connection = HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        try:
            connection.request('GET' if body is None else 'POST', path, body=body,
                               headers={'Content-Type': 'application/json'})
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()

    def call(self, path, payload=None):
        status, data = self.raw(path, None if payload is None else json.dumps(payload))
        return status, json.loads(data)

    def saved(self):
        status, saved = self.call('/api/briefs', {'envelope': whole_float_envelope()})
        self.assertEqual(status, 200)
        return saved['library']

    def test_checks_route_persists_and_refuses_stale_versions(self):
        lib = self.saved()
        brief, version = lib['brief']['id'], lib['version']
        status, body = self.call(f'/api/briefs/{brief}/checks', {'version_id': version['id'],
            'fingerprint': version['fingerprint'], 'key': 'quote-support', 'checked': True})
        self.assertEqual(status, 200)
        self.assertTrue(body['checks']['quote-support']['checked'])
        self.assertTrue(self.call(f'/api/briefs/{brief}')[1]['library']['checks']['quote-support']['checked'])
        self.assertEqual(self.call(f'/api/briefs/{brief}')[1]['library']['reviews'], [])
        status, v2 = self.call('/api/briefs', {'envelope': whole_float_envelope(), 'brief_id': brief,
                                               'expected_version': version['id']})
        self.assertEqual(status, 200)
        for route, payload in (('checks', {'key': 'quote-support', 'checked': False}),
                               ('reviews', {'reviewer': 'R', 'decision': 'approve'})):
            status, _ = self.call(f'/api/briefs/{brief}/{route}', {'version_id': version['id'],
                                  'fingerprint': version['fingerprint'], **payload})
            self.assertEqual(status, 409, route)
        status, _ = self.call(f'/api/briefs/{brief}/checks', {'version_id': v2['library']['version']['id'],
            'fingerprint': v2['library']['version']['fingerprint'], 'key': 'x', 'checked': 'true'})
        self.assertEqual(status, 400)

    def test_exported_bytes_round_trip_without_weakening_integrity(self):
        lib = self.saved()
        # Export: the UI now downloads the server's own bytes for a saved version.
        status, exported = self.raw(f"/api/briefs/{lib['brief']['id']}?version={lib['version']['id']}")
        self.assertEqual(status, 200)
        self.assertIn(b'"context": 0.0', exported)
        # Import: the UI now sends the file text unchanged inside the request body.
        text = exported.decode()
        status, body = self.raw('/api/briefs', '{"envelope":' + text + '}')
        self.assertEqual(status, 200, body)
        reimported = json.loads(body)['library']
        self.assertEqual(reimported['reviews'], [])
        self.assertEqual(reimported['checks'], {})
        envelope = json.loads(text)
        # The old browser path (JSON.parse + JSON.stringify) still fails closed: integrity is not relaxed.
        status, _ = self.call('/api/briefs', {'envelope': js_round_trip(envelope)})
        self.assertEqual(status, 400)
        # Edited content is still refused.
        edited = deepcopy(envelope)
        edited['result']['summary']['claims'][0]['text'] = 'Edited after review.'
        self.assertEqual(self.raw('/api/briefs', json.dumps({'envelope': edited}))[0], 400)
        # A file claiming approval is still refused.
        forged = deepcopy(envelope)
        forged['result'] = record_human_decision(forged['result'], reviewer='Mallory', decision='approve')
        self.assertEqual(self.raw('/api/briefs', json.dumps({'envelope': forged}))[0], 400)


if __name__ == '__main__':
    unittest.main()
