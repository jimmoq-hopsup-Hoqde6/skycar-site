"""Settling cooled published runs returns unused reserved budget to the month."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import unittest
import test_protected_executor as fixtures
from test_protected_executor import FakeGitHub, PREFIX
from bounded_coding_pilot import PilotError
from executor_ledger import (MAX_CENTS, SETTLE_MARGIN_CENTS, Ledger, month_capacity_used, reserve,
                             validate_state)
from executor_pipeline import settleable_runs

PROJECT = 'proj_test'
MONTH = '2099-01'
T1, T2, T3 = 'technician-command-account-v1', 'auth-workspace-landing-v1', 'other-task-v1'


def published_state():
    """Mirrors December: 187 + 300 reserved and published, 13 cents of ceiling left."""
    state = {'version': 1, 'project_id': PROJECT, 'active': None, 'months': {}, 'tasks': {}}
    keys = []
    for task, sha, cents, run, pr in ((T1, 'a', 187, '1', 136), (T2, 'b', 300, '2', 146)):
        state, key = reserve(state, PROJECT, task, sha * 40, 'f' * 64, cents, run, MONTH)
        state['tasks'][key].update(phase='published', artifact_sha256='a' * 64, session_id='sess_x',
                                   observed_spend_cents=0, candidate_commit='c' * 40,
                                   validation_sha256='d' * 64, draft_pr=pr)
        state['active'] = None
        keys.append(key)
    return validate_state(state, PROJECT), keys


def proof(spend, at='2099-01-20T00:00:00+00:00'):
    return {'observed_spend_cents': spend, 'verified_at_utc': at}


class SettlementLedgerTests(unittest.TestCase):
    def test_unsettled_month_behaves_exactly_as_before(self):
        state, _ = published_state()
        self.assertEqual(month_capacity_used(state, MONTH), 487)
        with self.assertRaises(PilotError):
            reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 14, '3', MONTH)
        new, _ = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 13, '3', MONTH)
        self.assertNotIn('settlements', new)

    def test_settling_returns_unused_budget_and_keeps_history(self):
        state, keys = published_state()
        new, key = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 300, '3', MONTH,
                           settle_keys=keys, settle_proof=proof(40))
        record = new['settlements'][MONTH]
        self.assertEqual(record['tasks'], sorted(keys))
        self.assertEqual(record['observed_spend_cents'], 40)
        self.assertEqual(record['settled_by_run_id'], '3')
        self.assertEqual(new['months'][MONTH], 787)  # full reservation history is kept
        self.assertEqual(month_capacity_used(new, MONTH), 40 + SETTLE_MARGIN_CENTS + 300)
        for k in keys:  # settled entries are untouched
            self.assertEqual(new['tasks'][k], state['tasks'][k])
        self.assertEqual(new['active'], key)

    def test_ceiling_still_applies_after_settlement(self):
        state, keys = published_state()
        # observed 200 + margin 1 + 300 = 501 > 500
        with self.assertRaises(PilotError):
            reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 300, '3', MONTH,
                    settle_keys=keys, settle_proof=proof(200))
        new, _ = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 299, '3', MONTH,
                         settle_keys=keys, settle_proof=proof(200))
        self.assertEqual(month_capacity_used(new, MONTH), MAX_CENTS)

    def test_partial_settlement_counts_unsettled_runs_at_full_cap(self):
        state, keys = published_state()
        new, _ = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 100, '3', MONTH,
                         settle_keys=[keys[0]], settle_proof=proof(30))
        self.assertEqual(month_capacity_used(new, MONTH), 30 + SETTLE_MARGIN_CENTS + 300 + 100)

    def test_only_unsettled_published_runs_of_the_month_settle(self):
        state, keys = published_state()
        reserved, rkey = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 1, '3', MONTH)
        cases = [(reserved, [rkey]), (state, ['nope@' + 'a' * 40]), (state, keys + keys[:1])]
        for i, (base, settle_keys) in enumerate(cases):
            with self.subTest(case=i), self.assertRaises(PilotError):
                reserve(base, PROJECT, 'z-task', 'e' * 40, 'e' * 64, 1, '9', MONTH,
                        settle_keys=settle_keys, settle_proof=proof(10))
        other_month, _ = published_state()
        with self.assertRaises(PilotError):  # wrong month
            reserve(other_month, PROJECT, T3, 'c' * 40, 'e' * 64, 1, '3', '2099-02',
                    settle_keys=keys, settle_proof=proof(10))

    def test_settled_runs_cannot_be_settled_again_and_spend_is_monotonic(self):
        state, keys = published_state()
        first, k3 = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 50, '3', MONTH,
                            settle_keys=[keys[0]], settle_proof=proof(40))
        first['tasks'][k3].update(phase='published', artifact_sha256='a' * 64, session_id='sess_y',
                                  observed_spend_cents=40, candidate_commit='c' * 40,
                                  validation_sha256='d' * 64, draft_pr=150)
        first['active'] = None
        validate_state(first, PROJECT)
        with self.assertRaises(PilotError):  # already settled
            reserve(first, PROJECT, 'x-task', 'f' * 40, 'e' * 64, 1, '4', MONTH,
                    settle_keys=[keys[0]], settle_proof=proof(60))
        with self.assertRaises(PilotError):  # observed spend went backwards
            reserve(first, PROJECT, 'x-task', 'f' * 40, 'e' * 64, 1, '4', MONTH,
                    settle_keys=[keys[1]], settle_proof=proof(39))
        later, _ = reserve(first, PROJECT, 'x-task', 'f' * 40, 'e' * 64, 1, '4', MONTH,
                           settle_keys=[keys[1], k3], settle_proof=proof(70))
        self.assertEqual(later['settlements'][MONTH]['tasks'], [keys[0]] + sorted([keys[1], k3]))
        self.assertEqual(month_capacity_used(later, MONTH), 70 + SETTLE_MARGIN_CENTS + 1)

    def test_invalid_settlement_records_fail_closed(self):
        state, keys = published_state()
        good, _ = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 1, '3', MONTH,
                          settle_keys=keys, settle_proof=proof(40))
        cases = [
            lambda s: s['settlements'][MONTH].update(observed_spend_cents=-1),
            lambda s: s['settlements'][MONTH].update(observed_spend_cents=501),
            lambda s: s['settlements'][MONTH].update(tasks=[]),
            lambda s: s['settlements'][MONTH].update(tasks=keys + keys[:1]),
            lambda s: s['settlements'][MONTH].update(extra=1),
            lambda s: s['settlements'][MONTH].update(settled_by_run_id='x'),
            lambda s: s['settlements'].update({'2099-02': s['settlements'][MONTH]}),
            lambda s: s['settlements'][MONTH]['tasks'].append(s['active']),  # not published
            lambda s: s.update(settlements=[]),
            lambda s: s.update(unknown={}),
            # capacity over the ceiling despite settlement
            lambda s: s['settlements'][MONTH].update(observed_spend_cents=499),
        ]
        for i, change in enumerate(cases):
            bad = deepcopy(good); change(bad)
            with self.subTest(case=i), self.assertRaises(PilotError):
                validate_state(bad, PROJECT)


class SettleableRunsTests(unittest.TestCase):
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

    def pr(self, number, task, sha, created):
        return {'number': number, 'created_at': created, 'head': {'ref': f'agent/{task}/{sha[:12]}'}}

    def test_only_cooled_matching_prs_settle(self):
        state, keys = published_state()
        now = '2099-01-20T00:00:00+00:00'
        gh = self.PullsGitHub({'136': self.pr(136, T1, 'a' * 40, '2099-01-18T23:59:59Z'),
                               '146': self.pr(146, T2, 'b' * 40, '2099-01-19T01:00:00Z')})
        self.assertEqual(settleable_runs(gh, state, MONTH, now), [keys[0]])  # 146 only 23h old
        gh.pulls['146']['created_at'] = '2099-01-19T00:00:00Z'
        self.assertEqual(settleable_runs(gh, state, MONTH, now), sorted(keys))

    def test_mismatched_missing_or_failed_lookups_stay_at_full_cap(self):
        state, keys = published_state()
        now = '2099-01-30T00:00:00+00:00'
        old = '2099-01-01T00:00:00Z'
        for pulls in ({'136': self.pr(999, T1, 'a' * 40, old)},          # number mismatch
                      {'136': self.pr(136, 'other-task', 'a' * 40, old)},  # wrong branch
                      {'136': {'number': 136, 'created_at': 'bad', 'head': {'ref': f'agent/{T1}/x'}}},
                      {'136': self.pr(136, T1, 'a' * 40, '2099-01-01T00:00:00+10:30')},
                      {}):                                                   # lookup failure
            gh = self.PullsGitHub(pulls)
            with self.subTest(pulls=pulls):
                self.assertNotIn(keys[0], settleable_runs(gh, state, MONTH, now))

    def test_already_settled_and_other_months_are_skipped(self):
        state, keys = published_state()
        state, _ = reserve(state, PROJECT, T3, 'c' * 40, 'e' * 64, 1, '3', MONTH,
                           settle_keys=[keys[0]], settle_proof=proof(10))
        old = '2099-01-01T00:00:00Z'
        gh = self.PullsGitHub({'136': self.pr(136, T1, 'a' * 40, old), '146': self.pr(146, T2, 'b' * 40, old)})
        self.assertEqual(settleable_runs(gh, state, MONTH, '2099-01-30T00:00:00+00:00'), [keys[1]])
        self.assertEqual(settleable_runs(gh, state, '2099-02', '2099-02-10T00:00:00+00:00'), [])


class LedgerClaimSettlementTests(unittest.TestCase):
    def test_claim_persists_settlement_and_reservation_together(self):
        gh = FakeGitHub()
        ledger = Ledger(gh, PROJECT)
        ledger.initialize()
        k1 = ledger.claim(T1, 'a' * 40, 'f' * 64, 300, '1')
        for old, new, evidence in (('reserved', 'coded', {'artifact_sha256': 'a' * 64, 'session_id': 'sess_y',
                                                            'observed_spend_cents': 0}),
                                   ('coded', 'publishing', {'candidate_commit': 'c' * 40,
                                                            'validation_sha256': 'd' * 64}),
                                   ('publishing', 'published', {'draft_pr': 136})):
            ledger.advance(k1, 'f' * 64, '1', old, new, **evidence)
        with self.assertRaises(PilotError):
            ledger.claim(T2, 'b' * 40, 'e' * 64, 201, '2')
        k2 = ledger.claim(T2, 'b' * 40, 'e' * 64, 400, '2', settle_keys=[k1],
                          settle_proof={'observed_spend_cents': 25, 'verified_at_utc': 'x'})
        state = ledger.load()[1]
        self.assertEqual(state['active'], k2)
        self.assertEqual(state['settlements'][state['tasks'][k2]['month']]['tasks'], [k1])
        self.assertEqual(month_capacity_used(state, state['tasks'][k2]['month']), 25 + SETTLE_MARGIN_CENTS + 400)


if __name__ == '__main__':
    unittest.main()
