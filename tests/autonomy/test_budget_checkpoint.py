"""The manual checkpoint cannot create an assignment or refund a released run."""
from copy import deepcopy
from datetime import datetime, timezone
import os
from pathlib import Path
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock, patch

import test_ledger_settlement as fixtures
from test_ledger_settlement import PROJECT, published_state, T1, T2
from bounded_coding_pilot import PilotError, REPOSITORY
from executor_pipeline import checkpoint_budget
from executor_ledger import month_capacity_used, validate_state

UTC = timezone.utc
SHA = 'e' * 40
WORKFLOW = REPOSITORY + '/.github/workflows/skycar-technician-executor.yml@refs/heads/main'


class CheckpointTests(unittest.TestCase):
    def setUp(self):
        self.env = {'GITHUB_SHA': SHA, 'GITHUB_REPOSITORY': REPOSITORY, 'GITHUB_EVENT_NAME': 'workflow_dispatch',
                    'GITHUB_WORKFLOW_REF': WORKFLOW, 'GITHUB_RUN_ID': '55', 'GITHUB_RUN_ATTEMPT': '1',
                    'GITHUB_REF': 'refs/heads/main', 'SKYCAR_EXECUTOR_ENABLED': 'false'}
        self.state, self.keys = published_state()
        # Include a terminal, fully retained 10-cent reservation alongside the two drafts.
        from executor_ledger import reserve
        self.state, hold = reserve(self.state, PROJECT, 'month-one-handoff-v1', 'd' * 40,
                                   'f'*64, 10, '4', '2099-01')
        self.state['active'] = None
        self.state['tasks'][hold].update(phase='released', release={'released_by_run_id':'5',
             'failed_run_conclusion':'failure', 'observed_spend_cents':149, 'limit_cents':500,
             'verified_at_utc':'2099-01-20T01:00:00+00:00', 'session_id':'sess_fixture',
             'session_absent_confirmed':True})
        validate_state(self.state, PROJECT)
        self.initial = deepcopy(self.state)
        factory = fixtures.PipelineReadingTests()
        self.pulls = {'136':factory.pr(136,T1,'2099-01-18T00:00:00Z'),
                      '146':factory.pr(146,T2,'2099-01-18T00:00:00Z')}
        self.gh = NS(main=Mock(return_value=SHA), environment=Mock(),
                     request=lambda method,path:self.pulls[path.rsplit('/',1)[-1]])
        self.billing = NS(window_spend_cents=Mock(return_value=149))
        self.parent = 'a'*40
        self.ledger = NS(load=lambda:(self.parent, deepcopy(self.state)), save=Mock(side_effect=self.save))

    def save(self, parent, updated):
        self.assertEqual(parent, self.parent)
        self.state = validate_state(updated, PROJECT)

    def checkpoint(self, stamp, **env):
        now = datetime.fromisoformat(stamp).replace(tzinfo=UTC)
        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                return now
        with patch.dict(os.environ, self.env | env, clear=True), patch('executor_pipeline.datetime', Clock), \
             patch('executor_pipeline.month_now', return_value=now.strftime('%Y-%m')), \
             patch('executor_pipeline.Ledger', return_value=self.ledger):
            return checkpoint_budget(SHA, PROJECT, self.gh, self.billing)

    def test_two_observations_survive_midnight_and_keep_full_history(self):
        first = self.checkpoint('2099-01-20T22:00')
        self.assertEqual(first['capacity_used_cents'], 497)
        self.assertTrue(first['changed'])
        self.assertFalse(self.checkpoint('2099-01-21T03:59:59')['changed'])
        self.billing.window_spend_cents.assert_called_once()
        second = self.checkpoint('2099-01-21T04:00')
        self.assertEqual(second['capacity_used_cents'], 160)
        calls = self.billing.window_spend_cents.call_args_list
        self.assertEqual(calls[0], calls[1])
        self.assertEqual(second['confirmed_settlement']['tasks'], sorted(self.keys))
        for field in ('tasks','months','active'):
            self.assertEqual(self.state[field], self.initial[field])
        self.assertFalse(self.checkpoint('2099-01-21T05:00')['changed'])
        self.assertEqual(self.ledger.save.call_count, 2)

    def test_changed_cost_or_missing_identity_cannot_release_capacity(self):
        self.checkpoint('2099-01-20T22:00')
        self.billing.window_spend_cents.return_value = 151
        self.assertEqual(self.checkpoint('2099-01-21T04:00')['capacity_used_cents'], 497)
        self.assertFalse(self.checkpoint('2099-01-21T09:59:59')['changed'])
        self.pulls['136']['head']['sha'] = '0'*40
        with self.assertRaises(PilotError):
            self.checkpoint('2099-01-21T10:00')
        self.assertEqual(month_capacity_used(self.state, '2099-01'),497)

    def test_wrong_workflow_live_executor_active_hold_or_provider_failure_never_write(self):
        for env in [{'GITHUB_WORKFLOW_REF':'other'},{'SKYCAR_EXECUTOR_ENABLED':'true'},
                    {'GITHUB_EVENT_NAME':'schedule'},{'GITHUB_RUN_ATTEMPT':'2'}]:
            with self.assertRaises(PilotError):
                self.checkpoint('2099-01-20T02:00', **env)
        self.state['active'] = self.keys[0]
        with self.assertRaises(PilotError):
            self.checkpoint('2099-01-20T02:00')
        self.state['active'] = None
        self.billing.window_spend_cents.side_effect = PilotError('billing unavailable')
        with self.assertRaises(PilotError):
            self.checkpoint('2099-01-20T02:00')
        self.ledger.save.assert_not_called()

    def test_stale_parent_or_moving_main_cannot_overwrite(self):
        self.ledger.save.side_effect = PilotError('non-fast-forward')
        with self.assertRaises(PilotError):
            self.checkpoint('2099-01-20T02:00')
        self.assertEqual(self.state, self.initial)
        self.ledger.save.reset_mock()
        self.gh.main.side_effect = [SHA, 'b'*40]
        with self.assertRaises(PilotError):
            self.checkpoint('2099-01-20T03:00')
        self.ledger.save.assert_not_called()

    def test_workflow_secret_scope_and_review_gate(self):
        path = Path(__file__).resolve().parents[2] / '.github/workflows/skycar-technician-executor.yml'
        job = path.read_text().split('\n  checkpoint-budget:\n')[1].split('\n  release:\n')[0]
        self.assertIn('environment: skycar-agent-pilot', job)
        self.assertIn("vars.SKYCAR_EXECUTOR_ENABLED == 'false'", job)
        self.assertEqual(job.count('secrets.'), 1)
        self.assertIn('secrets.SKYCAR_OPENAI_BILLING_READ_KEY', job)
