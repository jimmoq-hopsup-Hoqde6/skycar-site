"""Non-paying integrated simulator: fake SDK/GitHub, real ledger and Node observations.

This does not claim real GitHub writes, provider billing, hosted sessions or Docker
isolation. The existing Docker suite separately exercises the container boundary.
"""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock, patch

import test_protected_executor as fixtures
from bounded_coding_pilot import PilotError, REPOSITORY
import canary_task as canary
import canary_acceptance
from executor_build_guard import POLICY, STANDING_CHECKLIST, policy_digest, next_month_start
from executor_github import PREFIX
from executor_ledger import Ledger
from executor_pipeline import coding_run, publish
from executor_validation import validate
from recurring_dispatch import CONFIG, select_recurring, require_recurring_admission

ROOT = Path(__file__).resolve().parents[2]
REAL_RUN = subprocess.run


class CanaryGitHub(fixtures.FakeGitHub):
    def request(self, method, path, body=None):
        route = path.removeprefix(PREFIX)
        if method == 'GET' and route == '/issues/151':
            self.calls.append((method, path, deepcopy(body)))
            return {'number': 151, 'state': 'open', 'labels': [
                {'name': 'agent-approved'}, {'name': 'skycar-task:' + canary.TASK_ID}]}
        if method == 'GET' and route == '/environments/skycar-agent-pilot':
            self.calls.append((method, path, deepcopy(body)))
            return {'name': 'skycar-agent-pilot', 'can_admins_bypass': False,
                'protection_rules': [], 'deployment_branch_policy': {'protected_branches': False, 'custom_branch_policies': True}}
        if method == 'GET' and route.startswith('/pulls/') and '?' not in route:
            self.calls.append((method, path, deepcopy(body)))
            number = int(route.rsplit('/', 1)[-1])
            return deepcopy(next(p for p in self.pulls if p['number'] == number))
        return super().request(method, path, body)


class RecurringEndToEndTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)
        self.root = self.folder / 'source'
        self.root.mkdir()
        # Build a complete committed policy fixture from current trusted source,
        # including new integration files not yet committed by the coordinator.
        paths = {p.relative_to(ROOT).as_posix() for p in (ROOT / '.github/workflows').iterdir() if p.is_file()}
        paths |= {p.relative_to(ROOT).as_posix() for p in (ROOT / 'scripts/autonomy').rglob('*')
                  if p.is_file() and p.suffix in ('.py', '.mjs', '.json', '.txt') and p.relative_to(ROOT).as_posix() != POLICY}
        paths |= {'vercel.json', 'docs/autonomy/tasks/auth-workspace-landing-v1.cases.json', canary.DOCUMENT}
        for path in paths:
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((ROOT / path).read_bytes())
        (self.root / CONFIG).write_text(json.dumps({'version': 1, 'enabled': True,
            'tasks': [{'task_id': canary.TASK_ID, 'budget_cents': 10, 'issue': 151}], 'integrations': []}))
        policy_paths = paths - {canary.DOCUMENT}
        policy = {'version': 1, 'repository': REPOSITORY, 'branch_prefix': 'agent/',
            'files': {p: hashlib.sha256((self.root / p).read_bytes()).hexdigest() for p in sorted(policy_paths)}}
        (self.root / POLICY).write_text(json.dumps(policy))
        REAL_RUN(['git', 'init', '-q', str(self.root)], check=True)
        REAL_RUN(['git', '-C', str(self.root), 'add', '.'], check=True)
        REAL_RUN(['git', '-C', str(self.root), '-c', 'user.name=Simulator', '-c',
                  'user.email=simulator@example.invalid', 'commit', '-qm', 'reviewed recurring simulator fixture'], check=True)
        self.sha = subprocess.check_output(['git', '-C', str(self.root), 'rev-parse', 'HEAD'], text=True).strip()
        now = datetime.now(timezone.utc)
        month = now.strftime('%Y-%m')
        standing = {'version': 1, 'attestation_type': 'owner_standing_authorization',
            'decision_id': 'D-011', 'repository': REPOSITORY, 'reviewer': REPOSITORY.split('/')[0],
            'policy_sha256': policy_digest(self.root, self.sha), 'project_id': 'proj_test', 'month': month,
            'allowed_tasks': [canary.TASK_ID], 'max_run_cents': 10, 'draft_only': True,
            'independent_review': False, 'cost_control': 'provider_project_cap_only',
            'checklist': {k: True for k in STANDING_CHECKLIST},
            'verified_at_utc': (now - timedelta(seconds=1)).isoformat(),
            'expires_at_utc': min(now + timedelta(hours=1), next_month_start(month)).isoformat()}
        self.env = {'PATH': os.environ['PATH'], 'GITHUB_REPOSITORY': REPOSITORY,
            'GITHUB_EVENT_NAME': 'schedule', 'GITHUB_REF': 'refs/heads/main', 'GITHUB_SHA': self.sha,
            'GITHUB_RUN_ATTEMPT': '1', 'GITHUB_RUN_ID': '900',
            'GITHUB_WORKFLOW_REF': REPOSITORY + '/.github/workflows/skycar-recurring-worker.yml@refs/heads/main',
            'SKYCAR_EXECUTOR_ENABLED': 'true', 'SKYCAR_UNATTENDED_ENABLED': 'true',
            'SKYCAR_STANDING_AUTHORIZATION': json.dumps(standing)}
        self.gh = CanaryGitHub(self.sha)
        self.ledger = Ledger(self.gh, 'proj_test')
        self.ledger.initialize()
        self.raw = json.dumps({'task_id': canary.TASK_ID,
            'files': [{'path': canary.DOCUMENT, 'content': canary.EXPECTED}]}).encode()
        self.client, self.sessions = fixtures.fake_client(raw=self.raw)
        self.client.project = 'proj_test'
        missing = Exception('simulated confirmed deletion'); missing.status_code = 404
        self.sessions.retrieve.side_effect = [NS(status='idle', environment=NS(id='env_test')), missing]
        self.billing = NS(verify=Mock(side_effect=lambda *args: fixtures.proof()))

    def run_simulated_container(self, workspace, acceptance, log, command, payload=b''):
        # Execute only the fixed trusted canary observer locally. Candidate doc is
        # data, never evaluated. This is not a substitute for the real Docker gate.
        self.assertEqual(command[:2], ('node', '/acceptance/canary-probe.mjs'))
        result = REAL_RUN(['node', str(acceptance / 'canary-probe.mjs'), *command[2:]],
            input=payload, capture_output=True, timeout=15,
            env={'PATH': self.env['PATH'], 'SKYCAR_CANDIDATE_ROOT': str(workspace)})
        log.write_bytes(result.stdout)
        if result.returncode:
            raise PilotError('Simulated container probe failed')

    def test_schedule_selection_codes_validates_publishes_once_and_next_wakeup_is_idle(self):
        with patch.dict(os.environ, self.env, clear=True):
            selected = select_recurring(self.root, self.sha, 'proj_test', self.gh, '900')
            self.assertTrue(selected['ready'])
            evidence = self.folder / 'evidence'
            result = coding_run(self.root, self.sha, selected['task'], selected['project_id'],
                selected['budget_cents'], selected['fingerprint'], evidence, self.gh, self.client, self.billing)
            self.assertEqual(result['status'], 'coded_NOT_TESTED')
            self.sessions.create.assert_called_once()
            self.sessions.stream.assert_called_once()
            self.sessions.delete.assert_called_once_with('sess_test')
            self.assertFalse(json.loads((evidence / 'run/state.json').read_text())['session_visible_after_deletion'])
            # The pull itself is stubbed; the real validator writes and verifies its
            # nonce/hash-bound receipt from the actual trusted Node observer.
            def fake_pull(command, **kwargs):
                if command[:2] == ['docker', 'pull']:
                    return NS(returncode=0)
                return REAL_RUN(command, **kwargs)
            with patch('executor_validation.subprocess.run', side_effect=fake_pull), \
                 patch('executor_validation.run_container', side_effect=self.run_simulated_container):
                receipt = validate(self.root, self.sha, canary.TASK_ID, evidence / 'run',
                    selected['fingerprint'], '900', self.folder / 'validation')
            self.assertEqual(receipt['acceptance_cases'], list(canary_acceptance.CASES))
            result = publish(self.root, self.sha, canary.TASK_ID, 'proj_test', 10, selected['fingerprint'],
                evidence, self.folder / 'validation', self.gh, self.gh)
            self.assertEqual(result['status'], 'draft_pr_created_NOT_APPROVED')
            self.assertEqual(len(self.gh.pulls), 1)
            self.assertTrue(self.gh.pulls[0]['draft'])
            state = self.ledger.load()[1]
            self.assertIsNone(state['active'])
            self.assertEqual(state['tasks'][canary.TASK_ID + '@' + self.sha]['phase'], 'published')
            self.assertEqual(state['months'][datetime.now(timezone.utc).strftime('%Y-%m')], 10)
            with patch.dict(os.environ, {'GITHUB_RUN_ID': '901'}):
                idle = select_recurring(self.root, self.sha, 'proj_test', self.gh, '901')
                self.assertFalse(idle['ready'])
                self.assertEqual(idle['reason'], 'no_unconsumed_registered_task')
            # A distinct assignment is still blocked while this draft awaits
            # actual human review and accepted main integration.
            with self.assertRaisesRegex(PilotError, 'no accepted main integration'):
                require_recurring_admission(self.gh, 'proj_test', 'auth-workspace-landing-v1', integrations=[])
            self.sessions.create.assert_called_once()
            self.assertEqual(len(self.gh.pulls), 1)
            self.assertFalse(any('/merge' in p or '/reviews' in p or '/deployments' in p for _, p, _ in self.gh.calls))

    def test_unknown_session_creation_remains_reserved_and_cannot_retry(self):
        self.sessions.create.side_effect = TimeoutError('simulated provider outcome unknown')
        with patch.dict(os.environ, self.env, clear=True):
            selected = select_recurring(self.root, self.sha, 'proj_test', self.gh, '900')
            with self.assertRaises(TimeoutError):
                coding_run(self.root, self.sha, canary.TASK_ID, 'proj_test', 10, selected['fingerprint'],
                    self.folder / 'uncertain', self.gh, self.client, self.billing)
            state = self.ledger.load()[1]
            self.assertEqual(state['active'], canary.TASK_ID + '@' + self.sha)
            self.assertEqual(state['tasks'][state['active']]['phase'], 'reserved')
            self.assertEqual(state['months'][datetime.now(timezone.utc).strftime('%Y-%m')], 10)
            self.sessions.stream.assert_not_called()
            self.assertEqual(self.gh.pulls, [])
            with patch.dict(os.environ, {'GITHUB_RUN_ID': '901'}), \
                 self.assertRaisesRegex(PilotError, 'active or uncertain'):
                select_recurring(self.root, self.sha, 'proj_test', self.gh, '901')
            self.sessions.create.assert_called_once()


if __name__ == '__main__':
    unittest.main()
