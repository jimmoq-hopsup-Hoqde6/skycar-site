"""Actual SQLite persistence/competition tests; no external execution."""
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts' / 'coordination'))
from sequential_queue import Queue, QueueError, initialize


def manifest():
    return {'version': 1, 'batch_id': 'reviewed-batch', 'repository': 'owner/skycar',
            'project_id': 'proj_test', 'review_evidence': 'a' * 64, 'expires_at': 1000,
            'cap_cents': 500, 'prior_reserved_cents': 187,
            'tasks': [{'task_id': 'first', 'source_sha': 'b' * 40, 'fingerprint': 'c' * 64,
                       'budget_cents': 100},
                      {'task_id': 'second', 'source_sha': 'd' * 40, 'fingerprint': 'e' * 64,
                       'budget_cents': 200}]}


def compete(path, worker):
    return Queue(path).claim(worker=worker, source_sha='b' * 40, fingerprint='c' * 64, now=10)


class SequentialQueueTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'queue.db'
        self.queue = initialize(self.path, manifest(), now=1)

    def start(self):
        self.queue.set_stopped(False)

    def claim(self, **overrides):
        args = dict(worker='worker', source_sha='b' * 40, fingerprint='c' * 64, now=10)
        args.update(overrides)
        return self.queue.claim(**args)

    def draft(self, token, **overrides):
        args = dict(pr_number=146, commit_sha='f' * 40, artifact_sha256='a' * 64,
                    cleanup_confirmed=True, now=20)
        args.update(overrides)
        self.queue.record_draft(token, **args)

    def integrate(self, token, **overrides):
        args = dict(reviewed_commit='f' * 40, integration_commit='1' * 40,
                    review_evidence='2' * 64, now=30)
        args.update(overrides)
        self.queue.record_integration(token, **args)

    def test_missing_database_is_not_created(self):
        missing = Path(self.temp.name) / 'missing.db'
        with self.assertRaises(QueueError):
            Queue(missing)
        self.assertFalse(missing.exists())

    def test_explicit_initialization_never_resets_history(self):
        with self.assertRaises(QueueError):
            initialize(self.path, manifest(), now=1)
        self.assertEqual(self.queue.snapshot()['reserved_cents'], 187)

    def test_stopped_by_default_and_strict_stop_type(self):
        with self.assertRaises(QueueError):
            self.claim()
        with self.assertRaises(QueueError):
            self.queue.set_stopped(0)

    def test_actual_process_claim_competition_has_one_winner(self):
        self.start()
        with ProcessPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(compete, [str(self.path)] * 2, ['left', 'right']))
        self.assertEqual(sum(result is not None for result in results), 1)
        self.assertEqual(Queue(self.path).snapshot()['reserved_cents'], 287)

    def test_duplicate_wakeup_never_reissues_work_even_same_worker(self):
        self.start()
        first = self.claim()
        self.assertIsNotNone(first)
        self.assertIsNone(self.claim())
        self.assertIsNone(Queue(self.path).claim(worker='other', source_sha='b' * 40,
                                                fingerprint='c' * 64, now=999))
        self.assertEqual(self.queue.snapshot()['reserved_cents'], 287)

    def test_crash_and_elapsed_time_do_not_unlock_claim(self):
        self.start()
        self.claim()
        reopened = Queue(self.path)
        self.assertEqual(reopened.snapshot()['jobs'][0]['state'], 'claimed')
        with self.assertRaises(QueueError):
            reopened.claim(worker='other', source_sha='b' * 40, fingerprint='c' * 64, now=1001)
        self.assertEqual(reopened.snapshot()['reserved_cents'], 287)

    def test_exact_source_fingerprint_and_expiry_bound(self):
        self.start()
        for overrides in [{'source_sha': 'a' * 40}, {'fingerprint': 'b' * 64},
                          {'now': True}, {'now': 1000}, {'worker': 'bad/worker'}]:
            with self.subTest(overrides=overrides), self.assertRaises(QueueError):
                self.claim(**overrides)
        self.assertEqual(self.queue.snapshot()['reserved_cents'], 187)

    def test_draft_does_not_advance_until_exact_review_and_integration(self):
        self.start()
        token = self.claim()['token']
        self.draft(token)
        self.assertIsNone(self.claim(now=25))
        with self.assertRaises(QueueError):
            self.integrate(token, reviewed_commit='0' * 40)
        self.integrate(token)
        second = self.claim(source_sha='d' * 40, fingerprint='e' * 64, now=40)
        self.assertEqual(second['task']['task_id'], 'second')
        self.assertEqual(self.queue.snapshot()['reserved_cents'], 487)

    def test_completed_outcomes_cannot_be_rewritten(self):
        self.start()
        token = self.claim()['token']
        self.draft(token)
        with self.assertRaises(QueueError):
            self.draft(token, pr_number=147)
        self.integrate(token)
        with self.assertRaises(QueueError):
            self.integrate(token)
        with self.assertRaises(QueueError):
            self.queue.block(token, evidence_sha256='a' * 64)

    def test_unknown_paid_outcome_blocks_following_tasks_and_retains_budget(self):
        self.start()
        token = self.claim()['token']
        self.queue.block(token, evidence_sha256='a' * 64)
        self.assertIsNone(self.claim())
        with self.assertRaises(QueueError):
            self.draft(token)
        self.assertEqual(self.queue.snapshot()['reserved_cents'], 287)

    def test_stop_prevents_claim_but_allows_recording_actual_prior_effects(self):
        self.start()
        token = self.claim()['token']
        self.queue.set_stopped(True)
        self.draft(token, now=2000)
        self.integrate(token, now=2001)
        with self.assertRaises(QueueError):
            self.claim(source_sha='d' * 40, fingerprint='e' * 64)

    def test_cleanup_is_required_and_bool_cannot_be_a_pr_number(self):
        self.start()
        token = self.claim()['token']
        for overrides in [{'cleanup_confirmed': False}, {'cleanup_confirmed': 1},
                          {'pr_number': True}, {'artifact_sha256': 'x' * 64}, {'now': False}]:
            with self.subTest(overrides=overrides), self.assertRaises(QueueError):
                self.draft(token, **overrides)
        self.assertEqual(self.queue.snapshot()['jobs'][0]['state'], 'claimed')

    def test_manifest_invalid_shapes_budgets_and_duplicate_identity(self):
        mutations = [lambda m: m.update(cap_cents=True),
                     lambda m: m.update(prior_reserved_cents=-1),
                     lambda m: m.update(expires_at=True),
                     lambda m: m.update(extra=1),
                     lambda m: m['tasks'][0].update(budget_cents=True),
                     lambda m: m['tasks'][0].update(budget_cents=500),
                     lambda m: m['tasks'][1].update(task_id='first'),
                     lambda m: m['tasks'][0].update(source_sha='branch-name')]
        for index, mutate in enumerate(mutations):
            value = manifest()
            mutate(value)
            path = Path(self.temp.name) / f'invalid-{index}.db'
            with self.subTest(index=index), self.assertRaises(QueueError):
                initialize(path, value, now=1)
            self.assertFalse(path.exists())

    def test_database_manifest_and_event_history_are_immutable(self):
        with sqlite3.connect(self.path) as db:
            for statement in ["UPDATE control SET manifest='{}'", 'DELETE FROM control',
                              'DELETE FROM jobs', 'DELETE FROM events',
                              "UPDATE events SET kind='forged'"]:
                with self.assertRaises(sqlite3.IntegrityError):
                    db.execute(statement)

    def test_terminal_outcome_and_reservation_cannot_be_changed_in_database(self):
        self.start()
        token = self.claim()['token']
        self.queue.block(token, evidence_sha256='a' * 64)
        with sqlite3.connect(self.path) as db:
            for statement in ["UPDATE jobs SET state='queued' WHERE position=0",
                              "UPDATE jobs SET worker='replacement' WHERE position=0",
                              "UPDATE jobs SET token='replacement' WHERE position=0",
                              "UPDATE jobs SET evidence='{}' WHERE position=0",
                              "UPDATE jobs SET task_id='replacement' WHERE position=0"]:
                with self.assertRaises(sqlite3.IntegrityError):
                    db.execute(statement)

    def test_corrupt_or_partial_database_fails_closed(self):
        bad = Path(self.temp.name) / 'bad.db'
        bad.write_text('not sqlite')
        with self.assertRaises(QueueError):
            Queue(bad)
        empty = Path(self.temp.name) / 'empty.db'
        empty.touch()
        with self.assertRaises(QueueError):
            Queue(empty)

    def test_database_is_owner_read_write_only(self):
        self.assertEqual(self.path.stat().st_mode & 0o777, 0o600)

    def test_out_of_order_reservation_is_rejected_on_read(self):
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE jobs SET state='claimed',worker='worker',token=? WHERE position=1",
                       ('a' * 32,))
        with self.assertRaises(QueueError):
            self.queue.snapshot()

    def test_malformed_phase_evidence_is_rejected_on_read(self):
        self.start()
        self.claim()
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE jobs SET state='draft',evidence='{}' WHERE position=0")
        with self.assertRaises(QueueError):
            self.queue.snapshot()

    def test_clock_rollback_cannot_reopen_expired_batch(self):
        self.start()
        token = self.claim(now=900)['token']
        self.draft(token, now=1100)
        self.integrate(token, now=1200)
        with self.assertRaisesRegex(QueueError, 'clock moved backwards'):
            self.claim(source_sha='d' * 40, fingerprint='e' * 64, now=950)

    def test_unclaimed_expiry_is_committed_before_rejection(self):
        self.start()
        with self.assertRaisesRegex(QueueError, 'Batch expired'):
            self.claim(now=1000)
        reopened = Queue(self.path)
        self.assertTrue(reopened.snapshot()['stopped'])
        self.assertEqual(reopened.snapshot()['reserved_cents'], 187)
        # Even manually clearing the stop cannot erase the observed clock.
        reopened.set_stopped(False)
        with self.assertRaisesRegex(QueueError, 'clock moved backwards'):
            reopened.claim(worker='later', source_sha='b' * 40, fingerprint='c' * 64, now=10)
        self.assertTrue(all(job['state'] == 'queued' for job in reopened.snapshot()['jobs']))


if __name__ == '__main__':
    unittest.main()
