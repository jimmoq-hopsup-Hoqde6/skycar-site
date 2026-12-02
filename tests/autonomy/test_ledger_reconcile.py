"""Owner reconciliation of a failed reservation after its month closed."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock
import test_protected_executor as fixtures
from test_protected_executor import proof
from test_ledger_release import (FAILED_RUN, PROJECT, SESSION, TASK, Denied, Gone, RunsGitHub,
                                 failed_run, marker, release_evidence, reserved_state)
from bounded_coding_pilot import PilotError
from executor_billing import ProviderBilling
from executor_diagnostics import safe_failure
from executor_ledger import Ledger, reserve, validate_state
from executor_pipeline import owner_reconciliation, reconcile_failed_reservation

OWNER = fixtures.pilot.REPOSITORY.split('/')[0]


def next_month(now):
    return (now.replace(day=28) + timedelta(days=10)).replace(day=3, hour=12)


def attestation(now, month, **changes):
    value = {'version': 1, 'attestation_type': 'owner_reservation_reconciliation',
             'repository': fixtures.pilot.REPOSITORY, 'reviewer': OWNER, 'project_id': PROJECT,
             'failed_run_id': FAILED_RUN, 'session_id': SESSION, 'reservation_month': month,
             'pre_run_spend_cents': 187, 'dashboard_sessions_empty': True,
             'verified_at_utc': (now - timedelta(hours=1)).isoformat(),
             'expires_at_utc': (now + timedelta(hours=1)).isoformat()}
    value.update(changes)
    return value


def reconciliation(**changes):
    value = {'reservation_month_final_spend_cents': 187, 'pre_run_spend_cents': 187,
             'owner_reconciliation_sha256': 'c' * 64, 'provider_session_listed': False}
    return dict(value, **changes)


class ReconciledLedgerShapeTests(unittest.TestCase):
    def test_reconciled_release_is_valid_and_keeps_budget(self):
        state, key = reserved_state()
        state['tasks'][key].update(phase='released', release=release_evidence(
            session_absent_confirmed=False, reconciliation=reconciliation()))
        state['active'] = None
        checked = validate_state(state, PROJECT)
        self.assertEqual(checked['months'], {'2099-01': 313})
        with self.assertRaises(PilotError):  # replay of the same task/SHA stays impossible
            reserve(checked, PROJECT, TASK, 'a' * 40, 'f' * 64, 1, '900', '2099-01')

    def test_invalid_reconciliation_shapes_fail_closed(self):
        state, key = reserved_state()
        cases = [
            {'reconciliation': reconciliation(reservation_month_final_spend_cents=188)},
            {'reconciliation': reconciliation(provider_session_listed=True)},
            {'reconciliation': reconciliation(owner_reconciliation_sha256='x')},
            {'reconciliation': reconciliation(extra=1)},
            {'reconciliation': {}},
            {},  # session_absent_confirmed False without reconciliation
        ]
        for i, extra in enumerate(cases):
            bad = deepcopy(state)
            bad['tasks'][key].update(phase='released',
                                     release=release_evidence(session_absent_confirmed=False, **extra))
            bad['active'] = None
            with self.subTest(case=i), self.assertRaises(PilotError):
                validate_state(bad, PROJECT)
        bad = deepcopy(state)  # reconciliation attached to an automatic (True) release
        bad['tasks'][key].update(phase='released', release=release_evidence(reconciliation=reconciliation()))
        bad['active'] = None
        with self.assertRaises(PilotError):
            validate_state(bad, PROJECT)


class ReconcileOperationTests(unittest.TestCase):
    def setUp(self):
        env = {'GITHUB_REPOSITORY': fixtures.pilot.REPOSITORY, 'GITHUB_EVENT_NAME': 'workflow_dispatch',
               'GITHUB_REF': 'refs/heads/main', 'GITHUB_SHA': 'a' * 40, 'GITHUB_RUN_ATTEMPT': '1',
               'GITHUB_RUN_ID': '777', 'SKYCAR_EXECUTOR_ENABLED': 'false'}
        old = {k: os.environ.get(k) for k in env}
        os.environ.update(env)
        self.addCleanup(lambda: [os.environ.pop(k, None) if v is None else os.environ.update({k: v})
                                 for k, v in old.items()])
        self.gh = RunsGitHub(runs={FAILED_RUN: failed_run()})
        self.ledger = Ledger(self.gh, PROJECT)
        self.ledger.initialize()
        self.key = self.ledger.claim(TASK, 'b' * 40, 'f' * 64, 313, FAILED_RUN, owner_acceptance=marker())
        self.month = self.ledger.load()[1]['tasks'][self.key]['month']
        self.now = next_month(datetime.strptime(self.month + '-01', '%Y-%m-%d').replace(tzinfo=timezone.utc))
        self.billing = NS(month_spend_cents=Mock(return_value=187),
                          verify=Mock(return_value=proof(observed_spend_cents=0)))
        self.client = NS(beta=NS(agents=NS(sessions=NS(
            list=Mock(return_value=NS(data=[NS(id='sess_other')], has_more=False)),
            create=Mock(), delete=Mock(), retrieve=Mock()))))
        self.raw = json.dumps(attestation(self.now, self.month))

    def reconcile(self, raw=None, now=None):
        return reconcile_failed_reservation('a' * 40, PROJECT, FAILED_RUN, self.gh, self.billing,
                                            self.client, self.raw if raw is None else raw,
                                            now or self.now)

    def assert_blocked(self, stage, **kwargs):
        with self.assertRaises(Exception) as caught:
            self.reconcile(**kwargs)
        self.assertEqual(safe_failure(caught.exception)['stage'], stage)
        state = self.ledger.load()[1]
        self.assertEqual(state['active'], self.key)
        self.assertEqual(state['tasks'][self.key]['phase'], 'reserved')
        self.assertEqual(state['months'][self.month], 313)

    def test_reconcile_keeps_record_budget_and_consumption(self):
        result = self.reconcile()
        self.assertEqual(result['status'], 'reservation_reconciled_RECORD_KEPT')
        self.assertEqual(result['reservation_month_final_spend_cents'], 187)
        self.billing.month_spend_cents.assert_called_once_with(PROJECT, self.month)
        self.billing.verify.assert_called_once_with(PROJECT, 1, False)
        sessions = self.client.beta.agents.sessions
        sessions.list.assert_called_once_with(limit=100)
        sessions.create.assert_not_called(); sessions.delete.assert_not_called()
        state = self.ledger.load()[1]
        entry = state['tasks'][self.key]
        self.assertIsNone(state['active'])
        self.assertEqual(entry['phase'], 'released')
        self.assertIs(entry['release']['session_absent_confirmed'], False)
        self.assertEqual(entry['release']['reconciliation']['pre_run_spend_cents'], 187)
        self.assertEqual(entry['owner_risk_acceptance'], marker())
        self.assertEqual(state['months'][self.month], 313)

    def test_open_reservation_month_is_refused(self):
        self.assert_blocked('ledger_release', now=self.now.replace(year=int(self.month[:4]),
                                                                  month=int(self.month[5:]), day=27))
        self.billing.month_spend_cents.assert_not_called()

    def test_owner_attestation_must_match_exactly_and_be_current(self):
        bad = [{'failed_run_id': '1'}, {'project_id': 'proj_other'}, {'reservation_month': '2000-01'},
               {'session_id': 'nope'}, {'dashboard_sessions_empty': False}, {'reviewer': 'someone'},
               {'pre_run_spend_cents': 501}, {'pre_run_spend_cents': True}, {'version': 2},
               {'extra': True},
               {'expires_at_utc': (self.now - timedelta(minutes=1)).isoformat()},
               {'verified_at_utc': (self.now - timedelta(hours=30)).isoformat()},
               {'verified_at_utc': (self.now + timedelta(minutes=5)).isoformat()}]
        for changes in bad:
            with self.subTest(changes=changes):
                self.assert_blocked('owner_reconciliation',
                                    raw=json.dumps(attestation(self.now, self.month, **changes)))
        for raw in ('', 'not json', '[]', None):
            with self.subTest(raw=raw):
                self.assert_blocked('owner_reconciliation', raw=raw if raw is not None else '')
        self.client.beta.agents.sessions.list.assert_not_called()
        self.billing.month_spend_cents.assert_not_called()

    def test_session_listing_must_succeed_be_complete_and_omit_the_session(self):
        sessions = self.client.beta.agents.sessions
        for setup in (NS(data=[NS(id=SESSION)], has_more=False), NS(data=[], has_more=True),
                      NS(data=[], has_more=None), Gone(), Denied()):
            sessions.list.side_effect = setup if isinstance(setup, Exception) else None
            sessions.list.return_value = None if isinstance(setup, Exception) else setup
            with self.subTest(setup=setup):
                self.assert_blocked('session_absence')
        self.billing.month_spend_cents.assert_not_called()

    def test_sdk_page_completeness_via_has_next_page(self):
        sessions = self.client.beta.agents.sessions
        sessions.list.return_value = NS(data=[NS(id=SESSION)], has_next_page=lambda: False)
        self.assert_blocked('session_absence')  # listed
        sessions.list.return_value = NS(data=[], has_next_page=lambda: True)
        self.assert_blocked('session_absence')  # incomplete
        sessions.list.return_value = NS(data=[NS(id='sess_other')], has_next_page=lambda: False)
        self.assertEqual(self.reconcile()['status'], 'reservation_reconciled_RECORD_KEPT')

    def test_failed_run_cost_must_be_zero_by_final_month_spend(self):
        self.billing.month_spend_cents.return_value = 188
        self.assert_blocked('billing_verification')
        self.billing.verify.assert_not_called()

    def test_only_a_failed_executor_run_and_current_main(self):
        self.gh.runs[FAILED_RUN] = failed_run(conclusion='success')
        self.assert_blocked('failed_run')
        self.gh.runs[FAILED_RUN] = failed_run()
        self.gh.main_sha = 'c' * 40
        self.assert_blocked('current_main')


class ClosedMonthSpendTests(unittest.TestCase):
    def costs_client(self, value=1.865):
        calls = []
        def costs(**kwargs):
            calls.append(kwargs)
            row = NS(object='organization.costs.result', project_id=PROJECT,
                     amount=NS(currency='usd', value=value))
            return NS(data=[NS(results=[row])], has_more=False, next_page=None)
        client = NS(admin=NS(organization=NS(usage=NS(costs=costs))))
        return client, calls

    def test_closed_month_window_and_rounding(self):
        client, calls = self.costs_client()
        self.assertEqual(ProviderBilling(client).month_spend_cents(PROJECT, '2025-12'), 187)
        start = datetime(2025, 12, 1, tzinfo=timezone.utc).timestamp()
        end = datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp()
        self.assertEqual((calls[0]['start_time'], calls[0]['end_time']), (int(start), int(end)))
        self.assertEqual(calls[0]['project_ids'], [PROJECT])

    def test_open_or_invalid_month_is_refused(self):
        client, calls = self.costs_client()
        current = datetime.now(timezone.utc).strftime('%Y-%m')
        for month in (current, '2025-13', 'nope', '1999-01'):
            with self.subTest(month=month), self.assertRaises(PilotError):
                ProviderBilling(client).month_spend_cents(PROJECT, month)
        self.assertEqual(calls, [])

    def test_owner_reconciliation_digest_is_stable(self):
        now = datetime(2099, 2, 3, 12, tzinfo=timezone.utc)
        value = attestation(now, '2099-01')
        _, a = owner_reconciliation(json.dumps(value), PROJECT, FAILED_RUN, '2099-01', now)
        _, b = owner_reconciliation(json.dumps(dict(reversed(list(value.items())))),
                                    PROJECT, FAILED_RUN, '2099-01', now)
        self.assertEqual(a, b)


if __name__ == '__main__':
    unittest.main()
