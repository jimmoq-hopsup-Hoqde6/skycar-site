"""Real ledger recovery with synthetic provider/GitHub evidence; no external calls."""
import base64
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace as NS
import unittest
from unittest.mock import Mock, patch

import test_protected_executor as fixtures
from bounded_coding_pilot import PilotError, REPOSITORY
from executor_github import PREFIX
from executor_ledger import Ledger, validate_state
import pre_session_recovery as recovery

ROOT = Path(__file__).resolve().parents[2]
FAILED, CURRENT = 'a' * 40, '9' * 40
RUN, RECOVERY_RUN = '100', '200'


class EvidenceGitHub(fixtures.FakeGitHub):
    def request(self, method, path, body=None):
        if method == 'GET' and path in self.evidence:
            self.calls.append((method, path, None))
            return deepcopy(self.evidence[path])
        return super().request(method, path, body)


class PreSessionRecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.evidence = self.folder / 'evidence'; self.evidence.mkdir()
        self.log = self.folder / 'coding.log'; self.log.write_bytes(b'fixed reviewed failure\n')
        self.gh = EvidenceGitHub(CURRENT); self.gh.evidence = {}
        self.ledger = Ledger(self.gh, 'proj_test'); self.ledger.initialize()
        self.ledger.claim('month-one-handoff-v1', FAILED, 'b' * 64, 10, RUN,
            owner_acceptance={'decision_id': 'D-011', 'attestation_sha256': 'c' * 64})
        parent, self.before = self.ledger.load()
        self.value = json.loads((ROOT / 'scripts/autonomy/recovery/pre-session-47437169685.json').read_text())
        self.value.update(failed_run_id=RUN, failed_job_id=123, source_sha=FAILED,
            source_tree='f' * 40, project_id='proj_test', fingerprint='b' * 64,
            ledger_parent=parent, owner_acceptance_sha256='c' * 64, artifact_id=456,
            artifact_digest='sha256:' + 'd' * 64,
            log_sha256=hashlib.sha256(self.log.read_bytes()).hexdigest())
        for path in self.value['source_files']:
            raw = ('reviewed ' + path).encode()
            self.value['source_files'][path] = hashlib.sha256(raw).hexdigest()
            self.gh.evidence[PREFIX + '/contents/' + path + '?ref=' + FAILED] = {
                'encoding': 'base64', 'content': base64.b64encode(raw).decode(), 'size': len(raw)}
        approval = {'task': self.value['task_id'], 'sha': FAILED, 'project_id': 'proj_test',
            'budget_cents': 10, 'request_fingerprint': 'b' * 64, 'run_id': RUN,
            'ledger_key': self.value['task_id'] + '@' + FAILED}
        raw = json.dumps(approval).encode(); (self.evidence / 'approval.json').write_bytes(raw)
        self.value['approval_sha256'] = hashlib.sha256(raw).hexdigest()
        self.gh.evidence[PREFIX + '/actions/runs/' + RUN] = {'id': int(RUN), 'status': 'completed',
            'conclusion': 'failure', 'run_attempt': 1, 'head_sha': FAILED, 'head_branch': 'main',
            'path': '.github/workflows/skycar-recurring-worker.yml', 'event': 'workflow_dispatch'}
        self.gh.evidence[PREFIX + '/git/commits/' + FAILED] = {'tree': {'sha': 'f' * 40}}
        jobs = []
        for index, (name, conclusion) in enumerate([('select', 'success'), ('coding', 'failure'),
                ('validation', 'skipped'), ('publisher', 'skipped')]):
            jobs.append({'id': 123 if name == 'coding' else 500 + index, 'name': name,
                'run_id': int(RUN), 'status': 'completed', 'conclusion': conclusion, 'steps': []})
        jobs[1]['steps'] = [{'name': 'Execute one exact standing-authorized task', 'conclusion': 'failure'},
            {'name': 'Preserve bounded evidence even on failure', 'conclusion': 'success'}]
        self.jobs = PREFIX + '/actions/runs/' + RUN + '/jobs?per_page=100'
        self.artifacts = PREFIX + '/actions/runs/' + RUN + '/artifacts?per_page=100'
        self.gh.evidence[self.jobs] = {'total_count': 4, 'jobs': jobs}
        self.gh.evidence[self.artifacts] = {'total_count': 1, 'artifacts': [{'id': 456,
            'name': 'technician-coding-evidence', 'expired': False,
            'digest': self.value['artifact_digest'], 'workflow_run': {'id': int(RUN), 'head_sha': FAILED}}]}
        self.billing = NS(verify=Mock(return_value=fixtures.proof()))
        self.env = {'GITHUB_REPOSITORY': REPOSITORY, 'GITHUB_EVENT_NAME': 'workflow_dispatch',
            'GITHUB_REF': 'refs/heads/main', 'GITHUB_SHA': CURRENT, 'GITHUB_RUN_ATTEMPT': '1',
            'GITHUB_RUN_ID': RECOVERY_RUN, 'SKYCAR_EXECUTOR_ENABLED': 'false',
            'GITHUB_WORKFLOW_REF': REPOSITORY + '/.github/workflows/skycar-technician-executor.yml@refs/heads/main'}

    def run_release(self):
        with patch.dict(os.environ, self.env, clear=True), \
                patch('pre_session_recovery.manifest', return_value=(self.value, 'e' * 64)):
            return recovery.release(self.folder, CURRENT, 'proj_test', RUN,
                self.evidence, self.log, self.gh, self.billing)

    def assert_blocked(self):
        with self.assertRaises(PilotError): self.run_release()
        self.assertEqual(self.ledger.load()[1], self.before)

    def test_valid_reviewed_failure_releases_only_lock_and_keeps_consumed_intent(self):
        result = self.run_release(); state = self.ledger.load()[1]
        self.assertFalse(result['retry_authorized']); self.assertIsNone(state['active'])
        self.assertEqual(state['months'], self.before['months'])
        key = self.before['active']; entry = state['tasks'][key]
        self.assertEqual(entry['phase'], 'released'); self.assertEqual(entry['budget_cents'], 10)
        self.assertNotIn('session_id', entry['release'])
        validate_state(state, 'proj_test')
        self.billing.verify.assert_called_once_with('proj_test', 1, False)
        with self.assertRaises(PilotError):
            self.ledger.claim(self.value['task_id'], '8' * 40, '7' * 64, 1, '300',
                owner_acceptance={'decision_id': 'D-011', 'attestation_sha256': '6' * 64})
        with self.assertRaises(PilotError): self.run_release()

    def test_any_state_or_changes_file_blocks_known_and_unknown_creation(self):
        for name in ('state.json', 'changes.json', 'extra'):
            path = self.evidence / name; path.write_text('{}')
            self.assert_blocked(); path.unlink()

    def test_altered_approval_or_log_bytes_block(self):
        for path in (self.evidence / 'approval.json', self.log):
            raw = path.read_bytes(); path.write_bytes(raw + b'changed')
            self.assert_blocked(); path.write_bytes(raw)

    def test_rerun_wrong_source_or_changed_job_metadata_blocks(self):
        run = self.gh.evidence[PREFIX + '/actions/runs/' + RUN]
        for key, bad in [('run_attempt', 2), ('head_sha', '8' * 40), ('conclusion', 'cancelled')]:
            old = run[key]; run[key] = bad; self.assert_blocked(); run[key] = old
        self.gh.evidence[self.jobs]['jobs'][1]['id'] = 999
        self.assert_blocked()

    def test_wrong_or_expired_artifact_blocks(self):
        artifact = self.gh.evidence[self.artifacts]['artifacts'][0]
        for key, bad in [('id', 999), ('expired', True), ('digest', 'sha256:' + '0' * 64)]:
            old = artifact[key]; artifact[key] = bad; self.assert_blocked(); artifact[key] = old

    def test_changed_reviewed_source_or_ledger_parent_blocks(self):
        self.value['ledger_parent'] = '0' * 40; self.assert_blocked()
        self.value['ledger_parent'] = self.ledger.load()[0]
        self.value['source_files']['scripts/autonomy/bounded_coding_pilot.py'] = '0' * 64
        self.assert_blocked()

    def test_billing_failure_never_releases_or_invokes_coding(self):
        self.billing.verify.side_effect = RuntimeError('simulated billing unavailable')
        with self.assertRaises(RuntimeError): self.run_release()
        self.assertEqual(self.ledger.load()[1], self.before)

    def test_unstopped_or_nonmanual_recovery_context_blocks(self):
        for key, bad in [('SKYCAR_EXECUTOR_ENABLED', 'true'), ('GITHUB_EVENT_NAME', 'schedule'),
                         ('GITHUB_WORKFLOW_REF', REPOSITORY + '/.github/workflows/skycar-recurring-worker.yml@refs/heads/main')]:
            old = self.env[key]; self.env[key] = bad; self.assert_blocked(); self.env[key] = old

    def test_no_tap_environment_cannot_authorize_manual_recovery(self):
        self.gh.environment = Mock(side_effect=PilotError('Reviewers required'))
        self.assert_blocked(); self.gh.environment.assert_called_once_with()

    def test_ledger_change_during_billing_keeps_the_lock(self):
        original = self.value['ledger_parent']
        def billing(*args):
            parent, state = self.ledger.load()
            self.ledger.save(parent, state)  # A sibling append, even with identical data, moves the ref.
            return fixtures.proof()
        self.billing.verify.side_effect = billing
        with self.assertRaises(PilotError): self.run_release()
        self.assertNotEqual(self.ledger.load()[0], original)
        self.assertEqual(self.ledger.load()[1], self.before)

    def test_workflow_has_only_manual_gated_recovery_and_no_coding_credential(self):
        workflow = (ROOT / '.github/workflows/skycar-technician-executor.yml').read_text()
        job = workflow.split('\n  release-pre-session:\n', 1)[1].split('\n  reconcile:\n', 1)[0]
        self.assertIn("inputs.operation == 'release-pre-session'", job)
        self.assertIn('environment: skycar-agent-pilot', job)
        self.assertIn('SKYCAR_OPENAI_BILLING_READ_KEY', job)
        self.assertNotIn('SKYCAR_OPENAI_CODING_KEY', job)
        self.assertNotIn('release-pre-session',
            (ROOT / '.github/workflows/skycar-recurring-worker.yml').read_text())

    def test_manifest_is_committed_schema_closed_and_source_bound(self):
        raw = json.dumps(self.value).encode()
        with patch('pre_session_recovery.policy_digest', return_value='f' * 64), \
                patch('pre_session_recovery.git', return_value=raw):
            value, digest = recovery.manifest(self.folder, CURRENT, RUN)
        self.assertEqual(value, self.value); self.assertEqual(digest, hashlib.sha256(raw).hexdigest())
        for key, bad in [('extra', True), ('version', True), ('artifact_id', True),
                         ('artifact_digest', 'wrong'), ('source_files', {})]:
            value = dict(self.value, **{key: bad})
            with patch('pre_session_recovery.policy_digest'), \
                    patch('pre_session_recovery.git', return_value=json.dumps(value).encode()), \
                    self.assertRaises(PilotError):
                recovery.manifest(self.folder, CURRENT, RUN)


if __name__ == '__main__': unittest.main()
