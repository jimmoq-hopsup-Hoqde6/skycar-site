"""Settlement returns unused reserved budget only after two identical window readings."""
from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock
from test_protected_executor import FakeGitHub, PREFIX
from bounded_coding_pilot import PilotError, REPOSITORY
from executor_ledger import MAX_CENTS, SETTLE_MARGIN_CENTS, Ledger, month_capacity_used, reserve, validate_state
from executor_pipeline import settleable_runs, settlement_reading

PROJECT = 'proj_test'
MONTH = '2099-01'
WINDOW = '2099-01-20T00:00:00+00:00'
T1, T2, T3 = 'technician-command-account-v1', 'auth-workspace-landing-v1', 'other-task-v1'


def finish(state, key, pr, session='sess_x'):
    state['tasks'][key].update(phase='published', artifact_sha256='a' * 64, session_id=session,
                               observed_spend_cents=0, candidate_commit='c' * 40,
                               validation_sha256='d' * 64, draft_pr=pr)
    state['active'] = None
    return validate_state(state, PROJECT)


def published_state():
    """Mirrors December: 187 + 300 reserved and published, 13 cents of ceiling left."""
    state = {'version': 1, 'project_id': PROJECT, 'active': None, 'months': {}, 'tasks': {}}
    keys = []
    for task, sha, cents, run, pr in ((T1, 'a', 187, '1', 136), (T2, 'b', 300, '2', 146)):
        state, key = reserve(state, PROJECT, task, sha * 40, 'f' * 64, cents, run, MONTH)
        state = finish(state, key, pr)
        keys.append(key)
    return state, keys


def reading(spend, tasks, at, window=WINDOW):
    return {'observed_spend_cents': spend, 'window_end_utc': window, 'read_at_utc': at, 'tasks': list(tasks)}


class TwoReadingSettlementTests(unittest.TestCase):
    def first(self, spend=40):
        state, keys = published_state()
        new, k3 = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 10, '3', MONTH,
                          settle_request=reading(spend, keys, '2099-01-20T01:00:00+00:00'))
        return finish(new, k3, 150, 'sess_3'), keys, k3

    def book(self, state, request, cents=1, task='x-task', sha='f', run='4'):
        return reserve(state, PROJECT, task, sha * 40, 'e' * 64, cents, run, MONTH, settle_request=request)

    def test_unsettled_month_behaves_exactly_as_before(self):
        state, _ = published_state()
        self.assertEqual(month_capacity_used(state, MONTH), 487)
        with self.assertRaises(PilotError):
            reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 14, '3', MONTH)

    def test_first_reading_only_records_a_candidate(self):
        state, keys, _ = self.first()
        self.assertNotIn('settlements', state)
        self.assertEqual(state['settlement_candidates'][MONTH]['tasks'], sorted(keys))
        self.assertEqual(month_capacity_used(state, MONTH), 497)  # still full caps

    def test_identical_second_reading_six_hours_later_settles(self):
        state, keys, _ = self.first()
        new, _ = self.book(state, reading(40, keys, '2099-01-20T07:00:00+00:00'), cents=300)
        record = new['settlements'][MONTH]
        self.assertEqual(record['tasks'], sorted(keys))
        self.assertEqual((record['first_read_at_utc'], record['confirmed_at_utc']),
                         ('2099-01-20T01:00:00+00:00', '2099-01-20T07:00:00+00:00'))
        self.assertNotIn('settlement_candidates', new)
        self.assertEqual(new['months'][MONTH], 797)  # reservation history kept
        self.assertEqual(month_capacity_used(new, MONTH), 40 + SETTLE_MARGIN_CENTS + 10 + 300)
        for k in keys:
            self.assertEqual(new['tasks'][k], state['tasks'][k])

    def test_changed_or_too_early_readings_do_not_settle(self):
        state, keys, _ = self.first()
        changed, _ = self.book(state, reading(41, keys, '2099-01-20T08:00:00+00:00'))
        early, _ = self.book(state, reading(40, keys, '2099-01-20T06:59:59+00:00'))
        for new in (changed, early):
            self.assertNotIn('settlements', new)
            self.assertEqual(month_capacity_used(new, MONTH), 487 + 10 + 1)
        # A late charge restarts the clock; a too-early identical reading keeps the first.
        self.assertEqual(changed['settlement_candidates'][MONTH]['first_read_at_utc'], '2099-01-20T08:00:00+00:00')
        self.assertEqual(early['settlement_candidates'][MONTH]['first_read_at_utc'], '2099-01-20T01:00:00+00:00')

    def test_a_new_window_restarts_the_candidate(self):
        state, keys, _ = self.first()
        new, _ = self.book(state, reading(40, keys, '2099-01-21T07:00:00+00:00', '2099-01-21T00:00:00+00:00'))
        self.assertNotIn('settlements', new)
        self.assertEqual(new['settlement_candidates'][MONTH]['window_end_utc'], '2099-01-21T00:00:00+00:00')

    def test_ceiling_still_applies_after_settlement(self):
        state, keys, _ = self.first(spend=200)
        with self.assertRaises(PilotError):  # 200 + 1 + 10 + 290 = 501
            self.book(state, reading(200, keys, '2099-01-20T08:00:00+00:00'), cents=290)
        new, _ = self.book(state, reading(200, keys, '2099-01-20T08:00:00+00:00'), cents=289)
        self.assertEqual(month_capacity_used(new, MONTH), MAX_CENTS)

    def test_later_eligible_runs_settle_in_a_following_round(self):
        state, keys, k3 = self.first()
        settled, k4 = self.book(state, reading(40, keys + [k3], '2099-01-20T07:00:00+00:00'))
        self.assertEqual(settled['settlements'][MONTH]['tasks'], sorted(keys))
        self.assertEqual(settled['settlement_candidates'][MONTH]['tasks'], [k3])
        settled = finish(settled, k4, 151, 'sess_4')
        window2 = '2099-01-22T00:00:00+00:00'
        r1, k5 = self.book(settled, reading(55, [k3], '2099-01-22T01:00:00+00:00', window2), task='y-task', sha='e', run='5')
        r1 = finish(r1, k5, 152, 'sess_5')
        r2, _ = self.book(r1, reading(55, [k3], '2099-01-22T08:00:00+00:00', window2), task='z-task', sha='d', run='6')
        self.assertEqual(r2['settlements'][MONTH]['tasks'], sorted(keys + [k3]))
        self.assertEqual(r2['settlements'][MONTH]['observed_spend_cents'], 55)

    def settled(self):
        state, keys, k3 = self.first()
        new, k4 = self.book(state, reading(40, keys, '2099-01-20T07:00:00+00:00'))
        return finish(new, k4, 160, 'sess_4'), keys, k3

    def test_regressions_and_invalid_readings_are_refused(self):
        state, keys, k3 = self.settled()
        day = '2099-01-21T00:00:00+00:00'
        bad = [reading(39, [k3], 'r', day),                         # spend went down
               reading(50, [k3], 'r', '2099-01-19T00:00:00+00:00'),  # window went back
               reading(50, keys[:1], 'r', day),                      # already settled
               reading(50, [k3], 'r', '2099-01-21T12:00:00+00:00'),  # not a UTC midnight
               reading(50, ['nope@' + 'a' * 40], 'r', day),
               reading(501, [k3], 'r', day),
               dict(reading(50, [k3], 'r', day), extra=1)]
        for i, request in enumerate(bad):
            with self.subTest(case=i), self.assertRaises(PilotError):
                self.book(state, request, task='q-task', sha='9', run='7')

    def test_invalid_stored_records_fail_closed(self):
        good, keys, k3 = self.settled()
        settled = lambda s: s['settlements'][MONTH]
        cases = [
            lambda s: settled(s).update(observed_spend_cents=-1),
            lambda s: settled(s).update(window_end_utc='2099-01-20T05:00:00+00:00'),
            lambda s: settled(s).update(window_end_utc='2099-02-03T00:00:00+00:00'),
            lambda s: settled(s).update(window_end_utc='2099-01-01T00:00:00+00:00'),
            lambda s: settled(s).update(tasks=[]),
            lambda s: settled(s).pop('confirmed_at_utc'),
            lambda s: settled(s).update(settled_by_run_id='x'),
            lambda s: settled(s)['tasks'].append('nope@' + 'a' * 40),
            lambda s: s.update(settlement_candidates={MONTH: dict(settled(s))}),  # wrong keys
            lambda s: s.update(settlement_candidates={MONTH: {                    # overlaps settled
                'observed_spend_cents': 1, 'window_end_utc': WINDOW, 'first_read_at_utc': 'x',
                'tasks': list(settled(s)['tasks'])}}),
            lambda s: s.update(unknown={}),
            lambda s: settled(s).update(observed_spend_cents=499),               # over the ceiling
        ]
        for i, change in enumerate(cases):
            bad = deepcopy(good); change(bad)
            with self.subTest(case=i), self.assertRaises(PilotError):
                validate_state(bad, PROJECT)


class PipelineReadingTests(unittest.TestCase):
    class PullsGitHub(FakeGitHub):
        def __init__(self, pulls, **kwargs):
            super().__init__(**kwargs); self.pulls = pulls

        def request(self, method, path, body=None):
            route = path.removeprefix(PREFIX)
            if method == 'GET' and route.startswith('/pulls/'):
                pr = self.pulls.get(route.rsplit('/', 1)[-1])
                if pr is None:
                    raise RuntimeError('404')
                return pr
            return super().request(method, path, body)

    def pr(self, number, task, created):
        sha = 'a' if number == 136 else 'b'
        return {'number': number, 'created_at': created, 'base': {'ref': 'main'},
                'head': {'ref': f'agent/{task}/{sha * 12}', 'sha': 'c' * 40,
                         'repo': {'full_name': REPOSITORY}}}

    def test_window_ends_at_utc_midnight_and_cutoff_is_24h_before(self):
        state, keys = published_state()
        gh = self.PullsGitHub({'136': self.pr(136, T1, '2099-01-19T00:00:00Z'),
                               '146': self.pr(146, T2, '2099-01-19T00:00:01Z')})
        billing = NS(window_spend_cents=Mock(return_value=33))
        at = '2099-01-20T09:30:00+00:00'
        result = settlement_reading(gh, billing, PROJECT, state, at, clock=lambda: datetime.fromisoformat(at))
        self.assertEqual(result, {'observed_spend_cents': 33, 'window_end_utc': WINDOW,
                                  'read_at_utc': '2099-01-20T09:30:00+00:00', 'tasks': [keys[0]]})
        start, end = billing.window_spend_cents.call_args.args[1:]
        self.assertEqual((start.isoformat(), end.isoformat()), ('2099-01-01T00:00:00+00:00', WINDOW))

    def test_no_reading_on_the_first_or_without_eligible_runs(self):
        state, _ = published_state()
        billing = NS(window_spend_cents=Mock(return_value=1))
        gh = self.PullsGitHub({})
        self.assertIsNone(settlement_reading(gh, billing, PROJECT, state, '2099-01-01T12:00:00+00:00'))
        self.assertIsNone(settlement_reading(gh, billing, PROJECT, state, '2099-01-20T12:00:00+00:00'))
        billing.window_spend_cents.assert_not_called()

    def test_mismatched_or_failed_pr_lookups_stay_at_full_cap(self):
        state, keys = published_state()
        cutoff = datetime(2099, 1, 29, tzinfo=timezone.utc)
        old = '2099-01-01T00:00:00Z'
        for pulls in ({'136': self.pr(999, T1, old)}, {'136': self.pr(136, 'other-task', old)},
                      {'136': {'number': 136, 'created_at': 'bad', 'head': {'ref': f'agent/{T1}/x'}}},
                      {'136': self.pr(136, T1, '2099-01-01T00:00:00+10:30')}, {}):
            with self.subTest(pulls=pulls):
                self.assertNotIn(keys[0], settleable_runs(self.PullsGitHub(pulls), state, MONTH, cutoff))


class LedgerClaimSettlementTests(unittest.TestCase):
    def test_claim_persists_reading_and_reservation_together(self):
        ledger = Ledger(FakeGitHub(), PROJECT)
        ledger.initialize()
        k1 = ledger.claim(T1, 'a' * 40, 'f' * 64, 300, '1')
        for old, new, evidence in (('reserved', 'coded', {'artifact_sha256': 'a' * 64, 'session_id': 'sess_y',
                                                            'observed_spend_cents': 0}),
                                   ('coded', 'publishing', {'candidate_commit': 'c' * 40,
                                                            'validation_sha256': 'd' * 64}),
                                   ('publishing', 'published', {'draft_pr': 136})):
            ledger.advance(k1, 'f' * 64, '1', old, new, **evidence)
        month = ledger.load()[1]['tasks'][k1]['month']
        k2 = ledger.claim(T2, 'b' * 40, 'e' * 64, 100, '2',
                          settle_request=reading(25, [k1], 'r1', month + '-02T00:00:00+00:00'))
        state = ledger.load()[1]
        self.assertEqual(state['active'], k2)
        self.assertEqual(state['settlement_candidates'][month]['tasks'], [k1])
        self.assertNotIn('settlements', state)


if __name__ == '__main__':
    unittest.main()
