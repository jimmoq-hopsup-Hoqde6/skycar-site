"""Offline adversarial tests: no secrets, HTTP, paid ledger or provider access."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts' / 'autonomy'))
from coordinator_lease import Coordinator, CoordinationError, GitRefStore, initial_state

REPO = 'jimmoq-hopsup-Hoqde6/skycar-site'
NOW = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)
SOURCE = 'a' * 40


class MemoryCAS:
    def __init__(self):
        self.state = initial_state(REPO)
        self.revision = '0' * 40
        self.before_cas = None

    def read(self):
        return self.revision, deepcopy(self.state)

    def cas(self, expected, state):
        if self.before_cas:
            callback, self.before_cas = self.before_cas, None
            callback()
        if expected != self.revision:
            raise CoordinationError('CAS conflict')
        self.revision = f'{int(self.revision, 16) + 1:040x}'
        self.state = deepcopy(state)
        return self.revision


class LeaseTests(unittest.TestCase):
    def setUp(self):
        self.store = MemoryCAS()
        self.a = Coordinator(self.store, REPO)
        self.b = Coordinator(self.store, REPO)

    def acquire(self, coordinator=None, cycle='cycle-1', **changes):
        args = dict(cycle=cycle, owner='coordinator-a', task='workspace-140',
                    source_sha=SOURCE, now=NOW, seconds=60)
        args.update(changes)
        return (coordinator or self.a).acquire(**args)

    def stage(self, token, **changes):
        args = dict(source_sha=SOURCE, task='workspace-140', role='qa-tester',
                    content='Observed current source; tests unrun.', now=NOW)
        args.update(changes)
        return self.a.stage_handoff(token, **args)

    def test_competing_initial_claims_have_one_winner(self):
        self.store.before_cas = lambda: self.acquire(self.b, 'cycle-2', owner='coordinator-b')
        with self.assertRaisesRegex(CoordinationError, 'CAS conflict'):
            self.acquire()
        self.assertEqual(self.store.state['lease']['cycle'], 'cycle-2')
        self.assertNotIn('cycle-1', self.store.state['cycles'])

    def test_live_owner_blocks_a_second_claim(self):
        self.acquire()
        with self.assertRaisesRegex(CoordinationError, 'Another coordinator'):
            self.acquire(self.b, 'cycle-2')

    def test_expiry_requires_reconciliation_and_stale_holder_stays_fenced(self):
        old = self.acquire()
        later = NOW + timedelta(seconds=61)
        with self.assertRaisesRegex(CoordinationError, 'explicit reconciliation'):
            self.acquire(self.b, 'cycle-2', now=later)
        with self.assertRaisesRegex(CoordinationError, 'expired'):
            self.stage(old, now=later)
        revision = self.store.revision
        self.b.reconcile_expired(expected_revision=revision, expected_token=old,
                                 evidence_sha256='d' * 64, now=later)
        new = self.acquire(self.b, 'cycle-2', now=later)
        self.assertEqual(new['epoch'], old['epoch'] + 1)
        with self.assertRaisesRegex(CoordinationError, 'Stale'):
            self.stage(old, now=later)
        self.assertEqual(self.store.state['handoffs'], [])

    def test_recovery_requires_exact_snapshot_and_evidence(self):
        token = self.acquire()
        arguments = dict(expected_revision=self.store.revision, expected_token=token,
                         evidence_sha256='d' * 64, now=NOW + timedelta(seconds=61))
        for key, value in [('expected_revision', 'f' * 40), ('evidence_sha256', ''),
                           ('now', NOW), ('expected_token', dict(token, task='other'))]:
            with self.subTest(key=key), self.assertRaises(CoordinationError):
                self.a.reconcile_expired(**dict(arguments, **{key: value}))
        self.assertEqual(self.store.state['recoveries'], [])

    def test_foreign_holder_cannot_release_or_publish(self):
        token = self.acquire()
        for altered in [dict(token, owner='other'), dict(token, epoch=4),
                        dict(token, epoch=True), dict(token, task='other')]:
            with self.assertRaises(CoordinationError):
                self.a.release(altered, now=NOW)
            with self.assertRaises(CoordinationError):
                self.stage(altered)
        self.assertIsNotNone(self.store.state['lease'])

    def test_source_and_task_must_match_claim(self):
        token = self.acquire()
        for changes in [{'source_sha': 'b' * 40}, {'task': 'other'}]:
            with self.assertRaisesRegex(CoordinationError, 'Source or task'):
                self.stage(token, **changes)
        self.assertEqual(self.store.state['handoffs'], [])

    def test_handoff_and_release_are_durable_and_cycle_cannot_replay(self):
        token = self.acquire()
        self.stage(token)
        handoff = self.store.state['handoffs'][0]
        self.assertEqual(handoff['external_delivery'], 'disabled')
        self.assertEqual(handoff['epoch'], token['epoch'])
        with self.assertRaisesRegex(CoordinationError, 'already staged'):
            self.stage(token)
        self.a.release(token, now=NOW)
        self.assertIsNone(self.store.state['lease'])
        with self.assertRaisesRegex(CoordinationError, 'cannot be reused'):
            self.acquire()

    def test_cas_conflict_does_not_publish_or_retry(self):
        token = self.acquire()
        self.store.before_cas = lambda: self.b.release(token, now=NOW)
        with self.assertRaisesRegex(CoordinationError, 'CAS conflict'):
            self.stage(token)
        self.assertEqual(self.store.state['handoffs'], [])

    def test_cross_repository_and_corrupt_state_fail_closed(self):
        with self.assertRaisesRegex(CoordinationError, 'repository mismatch'):
            self.acquire(Coordinator(self.store, 'other/repo'))
        self.store.state['epoch'] = True
        with self.assertRaisesRegex(CoordinationError, 'epoch'):
            self.acquire()

    def test_persisted_handoff_tampering_fails_closed(self):
        token = self.acquire()
        self.stage(token)
        good = deepcopy(self.store.state)
        for changes in [{'content': 'forged'}, {'source_sha': 'b' * 40},
                        {'epoch': 4}, {'cycle': []}, {'external_delivery': 'enabled'},
                        {'recorded_at': 'naive'}]:
            self.store.state = deepcopy(good)
            self.store.state['handoffs'][0].update(changes)
            with self.subTest(changes=changes), self.assertRaises(CoordinationError):
                self.a.release(token, now=NOW)

    def test_bad_history_shapes_schema_and_epoch_reuse_fail_closed(self):
        token = self.acquire()
        good = deepcopy(self.store.state)
        for field, value in [('schema', True), ('handoffs', [None]), ('recoveries', [{}]),
                             ('lease', dict(token, cycle=[]))]:
            self.store.state = deepcopy(good)
            self.store.state[field] = value
            with self.subTest(field=field), self.assertRaises(CoordinationError):
                self.a.release(token, now=NOW)
        self.store.state = deepcopy(good)
        self.store.state['cycles']['old'] = dict(good['cycles']['cycle-1'], status='released')
        with self.assertRaisesRegex(CoordinationError, 'epoch history'):
            self.a.release(token, now=NOW)

    def test_recovery_history_and_handoff_chronology_are_validated(self):
        token = self.acquire()
        self.stage(token)
        self.a.reconcile_expired(expected_revision=self.store.revision, expected_token=token,
            evidence_sha256='d' * 64, now=NOW + timedelta(seconds=61))
        good = deepcopy(self.store.state)
        bad_states = []
        missing = deepcopy(good)
        missing['recoveries'] = []
        bad_states.append(missing)
        duplicate = deepcopy(good)
        duplicate['recoveries'] *= 2
        bad_states.append(duplicate)
        for field, value in [('observed_revision', 'main'), ('recorded_at', NOW.isoformat())]:
            changed = deepcopy(good)
            changed['recoveries'][0][field] = value
            bad_states.append(changed)
        changed = deepcopy(good)
        changed['handoffs'][0]['recorded_at'] = (NOW - timedelta(seconds=1)).isoformat()
        bad_states.append(changed)
        for bad in bad_states:
            self.store.state = bad
            with self.assertRaises(CoordinationError):
                self.acquire(cycle='cycle-2', now=NOW + timedelta(seconds=61))

    def test_time_and_duration_validation(self):
        for changes in [{'now': NOW.replace(tzinfo=None)}, {'seconds': 0}, {'seconds': 1801},
                        {'seconds': True}, {'source_sha': 'main'}]:
            with self.subTest(changes=changes), self.assertRaises(CoordinationError):
                self.acquire(**changes)
        token = self.acquire()
        for instant in [NOW - timedelta(seconds=1), NOW + timedelta(seconds=60)]:
            with self.assertRaises(CoordinationError):
                self.stage(token, now=instant)


class FakeGit:
    def __init__(self):
        self.head = '1' * 40
        self.states = {self.head: initial_state(REPO)}
        self.parents = {}
        self.count = 2
        self.calls = []

    def read_state(self, ref):
        return self.head, deepcopy(self.states[self.head])

    def commit_state(self, parent, text):
        import json
        sha = f'{self.count:040x}'
        self.count += 1
        self.parents[sha] = parent
        self.states[sha] = json.loads(text)
        return sha

    def advance_ref(self, ref, *, expected_sha, new_sha, force):
        self.calls.append((ref, expected_sha, new_sha, force))
        if force or self.head != expected_sha or self.parents[new_sha] != self.head:
            raise CoordinationError('Ref no longer fast-forward')
        self.head = new_sha


class GitAdapterTests(unittest.TestCase):
    def test_sibling_commits_cannot_both_advance_ref(self):
        host = FakeGit()
        store = GitRefStore(host)
        old, state = store.read()
        first = store.cas(old, state)
        with self.assertRaisesRegex(CoordinationError, 'fast-forward'):
            store.cas(old, state)
        self.assertEqual(host.head, first)
        self.assertTrue(all(call[-1] is False for call in host.calls))
        self.assertTrue(all(call[0] == 'refs/notes/skycar-team-coordination-v1' for call in host.calls))


if __name__ == '__main__':
    unittest.main()
