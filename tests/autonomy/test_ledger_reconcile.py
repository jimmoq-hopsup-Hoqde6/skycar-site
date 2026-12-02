"""Owner reconciliation of a failed reservation, anchored to a reviewed recovery manifest."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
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
from executor_pipeline import reconcile_failed_reservation, recovery_manifest

OWNER = fixtures.pilot.REPOSITORY.split('/')[0]
REPO_ROOT = Path(__file__).resolve().parents[2]


def git(root, *args):
    return subprocess.run(['git', '-C', str(root), *args], check=True, capture_output=True,
                          text=True).stdout.strip()


def next_month(now):
    return (now.replace(day=28) + timedelta(days=10)).replace(day=3, hour=12)


def reconciliation(**changes):
    value = {'recovery_manifest_sha256': 'a' * 64, 'owner_reconciliation_sha256': 'c' * 64,
             'provider_session_listed': False,
             'reservation_month_window': ['2099-01-01T00:00:00+00:00', '2099-02-01T00:00:00+00:00'],
             'reservation_month_observed_spend_usd': '1.865',
             'reservation_month_observed_at_utc': '2099-02-03T00:00:00+00:00',
             'pre_run_baseline_cents': 187, 'added_cost_upper_bound_exclusive_usd': '0.005',
             'accepted_added_cost_below_usd': '0.01', 'zero_cost_proven': False}
    return dict(value, **changes)


class ReconciledLedgerShapeTests(unittest.TestCase):
    def released_with(self, **extra):
        state, key = reserved_state()
        state['tasks'][key].update(phase='released', release=release_evidence(
            session_absent_confirmed=False, **extra))
        state['active'] = None
        return state, key

    def test_reconciled_release_is_valid_and_keeps_budget(self):
        state, key = self.released_with(reconciliation=reconciliation())
        checked = validate_state(state, PROJECT)
        self.assertEqual(checked['months'], {'2099-01': 313})
        with self.assertRaises(PilotError):  # replay of the same task/SHA stays impossible
            reserve(checked, PROJECT, TASK, 'a' * 40, 'f' * 64, 1, '900', '2099-01')

    def test_invalid_reconciliation_shapes_fail_closed(self):
        cases = [reconciliation(zero_cost_proven=True), reconciliation(provider_session_listed=True),
                 reconciliation(added_cost_upper_bound_exclusive_usd='0.02'),
                 reconciliation(added_cost_upper_bound_exclusive_usd='0'),
                 reconciliation(accepted_added_cost_below_usd='0.06',
                                added_cost_upper_bound_exclusive_usd='0.06'),
                 reconciliation(reservation_month_observed_spend_usd='nan'),
                 reconciliation(recovery_manifest_sha256='x'), reconciliation(extra=1), {}]
        for i, recon in enumerate(cases):
            state, _ = self.released_with(reconciliation=recon)
            with self.subTest(case=i), self.assertRaises(PilotError):
                validate_state(state, PROJECT)
        state, _ = self.released_with()  # session_absent_confirmed False without reconciliation
        with self.assertRaises(PilotError):
            validate_state(state, PROJECT)


class ReconcileOperationTests(unittest.TestCase):
    def setUp(self):
        self.gh = RunsGitHub(runs={FAILED_RUN: failed_run()})
        self.ledger = Ledger(self.gh, PROJECT)
        self.ledger.initialize()
        self.key = self.ledger.claim(TASK, 'b' * 40, 'f' * 64, 313, FAILED_RUN, owner_acceptance=marker())
        parent, state = self.ledger.load()
        self.month = state['tasks'][self.key]['month']
        self.now = next_month(datetime.strptime(self.month + '-01', '%Y-%m-%d').replace(tzinfo=timezone.utc))
        self.manifest = {
            'version': 1, 'kind': 'skycar_reservation_recovery_manifest',
            'repository': fixtures.pilot.REPOSITORY, 'failed_run_id': FAILED_RUN, 'project_id': PROJECT,
            'task_id': TASK, 'source_sha': 'b' * 40, 'request_fingerprint': 'f' * 64,
            'ledger_key': self.key, 'ledger_parent': parent, 'owner_acceptance_sha256': '1' * 64,
            'budget_cents': 313, 'reservation_month': self.month, 'session_id': SESSION,
            'session_id_source': 'fixture', 'failure': {'stage': 'coding_session'},
            'pre_run_baseline': {'observed_spend_cents': 187, 'rounding': 'ceil_to_cent',
                                 'lower_bound_exclusive_usd': '1.86', 'upper_bound_inclusive_usd': '1.87',
                                 'source_run_id': '1', 'verified_at_utc': 'x'},
            'post_run_observation': {}, 'max_accepted_added_cost_usd': '0.01'}
        old = {k: os.environ.get(k) for k in ('GITHUB_REPOSITORY', 'GITHUB_EVENT_NAME', 'GITHUB_REF',
                                               'GITHUB_SHA', 'GITHUB_RUN_ATTEMPT', 'GITHUB_RUN_ID',
                                               'SKYCAR_EXECUTOR_ENABLED')}
        self.addCleanup(lambda: [os.environ.pop(k, None) if v is None else os.environ.update({k: v})
                                 for k, v in old.items()])
        os.environ.update({'GITHUB_REPOSITORY': fixtures.pilot.REPOSITORY,
                           'GITHUB_EVENT_NAME': 'workflow_dispatch', 'GITHUB_REF': 'refs/heads/main',
                           'GITHUB_RUN_ATTEMPT': '1', 'GITHUB_RUN_ID': '777',
                           'SKYCAR_EXECUTOR_ENABLED': 'false'})
        tmp = tempfile.TemporaryDirectory(); self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.commit_manifest(self.manifest)
        self.observed = {'usd': Decimal('1.865'), 'window_start_utc': 's', 'window_end_utc': 'e',
                         'observed_at_utc': 'o'}
        self.billing = NS(month_observed_spend=Mock(side_effect=lambda *a: dict(self.observed)),
                          verify=Mock(return_value=proof(observed_spend_cents=0)))
        self.client = NS(beta=NS(agents=NS(sessions=NS(
            list=Mock(return_value=NS(data=[NS(id='sess_other')], has_more=False)),
            create=Mock(), delete=Mock(), retrieve=Mock()))))

    def commit_manifest(self, manifest):
        if not (self.root / '.git').exists():
            git(self.root, 'init', '-q')
            git(self.root, 'config', 'user.email', 't@t'); git(self.root, 'config', 'user.name', 't')
        path = self.root / 'scripts' / 'autonomy' / 'recovery' / f'run-{FAILED_RUN}.json'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(manifest, indent=2))
        git(self.root, 'add', '-A'); git(self.root, 'commit', '-q', '-m', 'manifest')
        self.manifest_sha = hashlib.sha256(path.read_bytes()).hexdigest()
        self.point_main_at_head()

    def point_main_at_head(self):
        self.sha = git(self.root, 'rev-parse', 'HEAD')
        self.gh.main_sha = self.sha
        os.environ['GITHUB_SHA'] = self.sha

    def attestation(self, **changes):
        value = {'version': 1, 'attestation_type': 'owner_reservation_reconciliation',
                 'repository': fixtures.pilot.REPOSITORY, 'reviewer': OWNER, 'failed_run_id': FAILED_RUN,
                 'recovery_manifest_sha256': self.manifest_sha, 'dashboard_sessions_empty': True,
                 'accepts_added_cost_below_usd': '0.01',
                 'verified_at_utc': (self.now - timedelta(hours=1)).isoformat(),
                 'expires_at_utc': (self.now + timedelta(hours=1)).isoformat()}
        value.update(changes)
        return json.dumps(value)

    def reconcile(self, raw=None, now=None):
        return reconcile_failed_reservation(self.sha, PROJECT, FAILED_RUN, self.gh, self.billing, self.client,
                                            self.attestation() if raw is None else raw,
                                            root=self.root, now=now or self.now)

    def assert_blocked(self, stage, **kwargs):
        with self.assertRaises(Exception) as caught:
            self.reconcile(**kwargs)
        self.assertEqual(safe_failure(caught.exception)['stage'], stage)
        state = self.ledger.load()[1]
        self.assertEqual(state['active'], self.key)
        self.assertEqual(state['tasks'][self.key]['phase'], 'reserved')
        self.assertEqual(state['months'][self.month], 313)

    def manifest_with(self, **changes):
        value = deepcopy(self.manifest); value.update(changes); return value

    def test_reconcile_records_bounded_unproven_cost_and_keeps_everything(self):
        result = self.reconcile()
        self.assertEqual(result['status'], 'reservation_reconciled_RECORD_KEPT')
        self.assertIs(result['zero_cost_proven'], False)
        self.assertEqual(result['added_cost_upper_bound_exclusive_usd'], '0.005')
        self.billing.month_observed_spend.assert_called_once_with(PROJECT, self.month)
        sessions = self.client.beta.agents.sessions
        sessions.list.assert_called_once_with(limit=100)
        sessions.create.assert_not_called(); sessions.delete.assert_not_called()
        state = self.ledger.load()[1]
        entry = state['tasks'][self.key]
        recon = entry['release']['reconciliation']
        self.assertIsNone(state['active'])
        self.assertEqual(entry['release']['session_id'], SESSION)
        self.assertEqual(recon['recovery_manifest_sha256'], self.manifest_sha)
        self.assertEqual(recon['reservation_month_window'], ['s', 'e'])
        self.assertEqual(recon['reservation_month_observed_spend_usd'], '1.865')
        self.assertIs(recon['zero_cost_proven'], False)
        self.assertEqual(entry['owner_risk_acceptance'], marker())
        self.assertEqual(state['months'][self.month], 313)

    def test_reviewer_substitution_repro_is_blocked(self):
        # Reviewer repro: final spend 400 cents, owner claims baseline 500 and an unrelated
        # session. The owner can no longer supply facts: the legacy fields are rejected,
        # and with a valid attestation the reviewed 187-cent baseline blocks the 400 spend.
        self.observed['usd'] = Decimal('4.00')
        legacy = json.dumps(dict(json.loads(self.attestation()), pre_run_spend_cents=500,
                                 session_id='sess_unrelated'))
        self.assert_blocked('owner_reconciliation', raw=legacy)
        self.assert_blocked('billing_verification')

    def test_manifest_facts_must_match_the_ledger_exactly(self):
        for changes in ({'ledger_parent': 'd' * 40}, {'request_fingerprint': 'e' * 64},
                        {'budget_cents': 312}, {'reservation_month': '2000-01'},
                        {'owner_acceptance_sha256': '2' * 64}, {'project_id': 'proj_other'},
                        {'source_sha': 'c' * 40, 'ledger_key': TASK + '@' + 'c' * 40}):
            self.commit_manifest(self.manifest_with(**changes))
            with self.subTest(changes=changes):
                self.assert_blocked('recovery_manifest')
        self.client.beta.agents.sessions.list.assert_not_called()

    def test_malformed_or_missing_manifest_is_refused(self):
        base = self.manifest['pre_run_baseline']
        bad = [{'session_id': 'nope'}, {'ledger_key': 'x@y'}, {'extra': 1}, {'version': 2},
               {'max_accepted_added_cost_usd': '0.50'}, {'max_accepted_added_cost_usd': '0.00'},
               {'pre_run_baseline': dict(base, lower_bound_exclusive_usd='1.50')},
               {'pre_run_baseline': dict(base, rounding='round_half')},
               {'pre_run_baseline': dict(base, observed_spend_cents=500)},
               {'failed_run_id': '123'}]
        for changes in bad:
            self.commit_manifest(self.manifest_with(**changes))
            with self.subTest(changes=changes):
                self.assert_blocked('recovery_manifest')
        (self.root / 'scripts/autonomy/recovery' / f'run-{FAILED_RUN}.json').unlink()
        git(self.root, 'commit', '-qam', 'remove'); self.point_main_at_head()
        self.assert_blocked('recovery_manifest')

    def test_uncommitted_working_tree_edits_are_ignored(self):
        # Only the manifest at the approved commit counts, never the working tree.
        path = self.root / 'scripts/autonomy/recovery' / f'run-{FAILED_RUN}.json'
        path.write_text(json.dumps(self.manifest_with(max_accepted_added_cost_usd='0.05')))
        self.observed['usd'] = Decimal('1.90')
        self.assert_blocked('billing_verification')

    def test_ledger_change_after_review_is_refused(self):
        parent, state = self.ledger.load()
        self.ledger.save(parent, state)  # any new ledger commit invalidates the reviewed parent
        self.assert_blocked('recovery_manifest')

    def test_ledger_change_during_checks_is_refused(self):
        original = self.billing.verify.return_value
        def verify(*args):
            parent, state = self.ledger.load(); self.ledger.save(parent, state)
            return original
        self.billing.verify.side_effect = verify
        self.assert_blocked('ledger_release')

    def test_owner_attestation_only_attests_the_check(self):
        bad = [{'recovery_manifest_sha256': 'f' * 64}, {'failed_run_id': '1'},
               {'dashboard_sessions_empty': False}, {'reviewer': 'someone'},
               {'accepts_added_cost_below_usd': '0.05'}, {'version': 2}, {'extra': True},
               {'expires_at_utc': (self.now - timedelta(minutes=1)).isoformat()},
               {'verified_at_utc': (self.now - timedelta(hours=30)).isoformat()},
               {'verified_at_utc': (self.now + timedelta(minutes=5)).isoformat()}]
        for changes in bad:
            with self.subTest(changes=changes):
                self.assert_blocked('owner_reconciliation', raw=self.attestation(**changes))
        for raw in ('', 'not json', '[]'):
            with self.subTest(raw=raw):
                self.assert_blocked('owner_reconciliation', raw=raw)
        self.client.beta.agents.sessions.list.assert_not_called()

    def test_rounding_cannot_hide_added_cost(self):
        # 1.861 and 1.869 both round up to 187 cents; the unrounded bound still reports it.
        self.observed['usd'] = Decimal('1.869')
        self.assertEqual(self.reconcile()['added_cost_upper_bound_exclusive_usd'], '0.009')

    def test_added_cost_beyond_bound_or_inconsistent_spend_blocks(self):
        for value in ('1.8701', '1.86', '1.50', '4.00'):
            self.observed['usd'] = Decimal(value)
            with self.subTest(value=value):
                self.assert_blocked('billing_verification')
        self.billing.verify.assert_not_called()

    def test_unended_reservation_month_is_refused(self):
        self.assert_blocked('ledger_release', now=self.now.replace(year=int(self.month[:4]),
                                                                  month=int(self.month[5:]), day=27))
        self.billing.month_observed_spend.assert_not_called()

    def test_session_listing_must_succeed_be_complete_and_omit_the_session(self):
        sessions = self.client.beta.agents.sessions
        for setup in (NS(data=[NS(id=SESSION)], has_more=False), NS(data=[], has_more=True),
                      NS(data=[], has_more=None), NS(data=[], has_next_page=lambda: True), Gone(), Denied()):
            sessions.list.side_effect = setup if isinstance(setup, Exception) else None
            sessions.list.return_value = None if isinstance(setup, Exception) else setup
            with self.subTest(setup=setup):
                self.assert_blocked('session_absence')
        self.billing.month_observed_spend.assert_not_called()

    def test_only_a_failed_executor_run_and_current_main(self):
        self.gh.runs[FAILED_RUN] = failed_run(conclusion='success')
        self.assert_blocked('failed_run')
        self.gh.runs[FAILED_RUN] = failed_run()
        self.gh.main_sha = 'c' * 40
        self.assert_blocked('current_main')


class ReviewedManifestTests(unittest.TestCase):
    def test_committed_manifest_for_run_44838598662(self):
        head = git(REPO_ROOT, 'rev-parse', 'HEAD')
        manifest, _ = recovery_manifest(REPO_ROOT, head, '44838598662')
        self.assertEqual(manifest['ledger_parent'], '4cea51eb3c4140b1403009c1963bb4c216af7006')
        self.assertEqual(manifest['ledger_key'],
                         'technician-command-account-v1@7134f92cfcf458f5f76b1d51e500dd8f2a0e800e')
        self.assertEqual(manifest['request_fingerprint'],
                         '3172ccd6b0e79a6904fa37e50fa024731f84c219f467a6f0e4223c3bac5f7b2a')
        self.assertEqual(manifest['session_id'], 'sess_0b3601bf748c0fc8806b00dc9ece44819aa834774b31465e2f')
        self.assertEqual(manifest['pre_run_baseline']['observed_spend_cents'], 187)
        self.assertEqual(manifest['pre_run_baseline']['source_run_id'], '44830488983')
        self.assertEqual(manifest['max_accepted_added_cost_usd'], '0.01')


class ObservedMonthSpendTests(unittest.TestCase):
    def costs_client(self, value=1.8615):
        calls = []
        def costs(**kwargs):
            calls.append(kwargs)
            row = NS(object='organization.costs.result', project_id=PROJECT,
                     amount=NS(currency='usd', value=value))
            return NS(data=[NS(results=[row])], has_more=False, next_page=None)
        return NS(admin=NS(organization=NS(usage=NS(costs=costs)))), calls

    def test_unrounded_amount_with_explicit_window(self):
        client, calls = self.costs_client()
        observed = ProviderBilling(client).month_observed_spend(PROJECT, '2025-12')
        self.assertEqual(observed['usd'], Decimal('1.8615'))
        self.assertEqual(observed['window_start_utc'], '2025-12-01T00:00:00+00:00')
        self.assertEqual(observed['window_end_utc'], '2026-01-01T00:00:00+00:00')
        self.assertIn('observed_at_utc', observed)
        start = datetime(2025, 12, 1, tzinfo=timezone.utc).timestamp()
        end = datetime(2026, 1, 1, tzinfo=timezone.utc).timestamp()
        self.assertEqual((calls[0]['start_time'], calls[0]['end_time']), (int(start), int(end)))

    def test_unended_or_invalid_month_is_refused(self):
        client, calls = self.costs_client()
        current = datetime.now(timezone.utc).strftime('%Y-%m')
        for month in (current, '2025-13', 'nope', '1999-01'):
            with self.subTest(month=month), self.assertRaises(PilotError):
                ProviderBilling(client).month_observed_spend(PROJECT, month)
        self.assertEqual(calls, [])


if __name__ == '__main__':
    unittest.main()
