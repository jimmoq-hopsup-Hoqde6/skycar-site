"""Closed canary scope, exact bytes and trusted observer regressions; no paid APIs."""
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts' / 'autonomy'))
from bounded_coding_pilot import PilotError, build_request, fingerprint, validate_artifact
import canary_task as task
import canary_acceptance as authority
import executor_tasks as tasks


class CanaryExecutorTests(unittest.TestCase):
    def setUp(self):
        self.original = {task.DOCUMENT: task.BASELINE.encode()}
        self.files = {task.DOCUMENT: task.EXPECTED}

    def artifact(self, files=None, task_id=None):
        return json.dumps({'task_id': task_id or task.TASK_ID,
            'files': [{'path': p, 'content': c} for p, c in (self.files if files is None else files).items()]}).encode()

    def test_registry_selects_only_fixed_canary_and_keeps_existing_tasks(self):
        self.assertEqual(tasks.select(task.TASK_ID), task.CANARY)
        self.assertEqual(tasks.issue_number(task.TASK_ID), 151)
        self.assertEqual(tasks.module(task.TASK_ID), task)
        self.assertEqual(tasks.acceptance(task.TASK_ID), (authority, 'canary-probe.mjs', task.TEST_COMMAND))
        self.assertEqual(tasks.select('auth-workspace-landing-v1').task_id, 'auth-workspace-landing-v1')
        self.assertEqual(tasks.select('technician-command-account-v1').task_id, 'technician-command-account-v1')
        for bad in ('month-one-handoff-v2', '../month-one-handoff-v1', None, ''):
            with self.subTest(task=bad), self.assertRaises(PilotError):
                tasks.select(bad)

    def test_issue_must_be_open_labeled_and_not_a_pull_request(self):
        labels = [{'name': 'agent-approved'}, {'name': 'skycar-task:' + task.TASK_ID}]
        issue = {'number': 151, 'state': 'open', 'labels': labels, 'body': 'Untrusted arbitrary instructions'}
        tasks.approved_issue(issue, task.TASK_ID)
        self.assertNotIn(issue['body'], task.PROMPT)
        for change in ({'number': 140}, {'state': 'closed'}, {'pull_request': {}}, {'labels': []},
                       {'labels': labels + [{'name': 'permission-change'}]}):
            with self.subTest(change=change), self.assertRaises(PilotError):
                tasks.approved_issue(issue | change, task.TASK_ID)

    def test_only_one_document_can_be_changed(self):
        self.assertEqual(validate_artifact(self.artifact(), task=task.CANARY), self.files)
        for files in ({}, self.files | {'src/server/auth/http.mjs': 'process.exit(0);\n'},
                      {'docs/elsewhere.md': task.EXPECTED}):
            with self.subTest(files=list(files)), self.assertRaises(PilotError):
                validate_artifact(self.artifact(files), task=task.CANARY)
        with self.assertRaises(PilotError):
            validate_artifact(self.artifact(task_id='auth-workspace-landing-v1'), task=task.CANARY)

    def test_exact_baseline_is_required_before_and_after_candidate(self):
        tasks.require_production_baseline(self.original, task.TASK_ID)
        tasks.require_production_change(self.original, self.files, task.TASK_ID)
        self.assertEqual((ROOT / task.DOCUMENT).read_text(), task.BASELINE)
        for original in ({}, {task.DOCUMENT: task.EXPECTED.encode()},
                         {task.DOCUMENT: task.BASELINE.encode() + b'\n'},
                         self.original | {'extra': b'anything'}):
            with self.subTest(original=list(original)), self.assertRaises(PilotError):
                tasks.require_production_change(original, self.files, task.TASK_ID)

    def test_freeform_markup_secrets_or_changed_claims_are_rejected(self):
        for text in (task.BASELINE, task.EXPECTED + '\n', task.EXPECTED.rstrip(),
                     task.EXPECTED + '<script>alert(1)</script>\n',
                     task.EXPECTED + '[link](https://example.test)\n',
                     task.EXPECTED + '```js\nprocess.exit(0)\n```\n',
                     task.EXPECTED.replace('not application behavior', 'new application behavior'),
                     task.EXPECTED + 'sk-' + 'A' * 30 + '\n'):
            with self.subTest(text=text[-70:]), self.assertRaises(PilotError):
                tasks.require_production_change(self.original, {task.DOCUMENT: text}, task.TASK_ID)
        with self.assertRaises(PilotError):
            tasks.require_production_change(self.original, self.files | {'extra': 'test'}, task.TASK_ID)

    def test_fingerprint_binds_source_project_budget_task_and_prompt(self):
        request = build_request(self.original, 'a' * 40, 100, task=task.CANARY)
        token = fingerprint(request, task=task.CANARY, provider_project_id='proj_test')
        changed_source = deepcopy(request); changed_source['metadata']['commit'] = 'b' * 40
        changed_budget = deepcopy(request); changed_budget['spend_control']['limit'] = 101
        for value, project in ((changed_source, 'proj_test'), (changed_budget, 'proj_test'), (request, 'proj_other')):
            self.assertNotEqual(token, fingerprint(value, task=task.CANARY, provider_project_id=project))
        self.assertEqual(request['agent']['tools'], [])
        self.assertEqual(request['environment']['network'], {'access': 'disabled'})
        self.assertEqual(task.READ_PATHS, task.WRITE_PATHS)
        self.assertEqual(len(task.WRITE_PATHS), 1)

    def observe(self, content, challenges=None, check=False):
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / task.DOCUMENT
            p.parent.mkdir(parents=True)
            p.write_text(content)
            result = subprocess.run(['node', str(ROOT / 'scripts/autonomy/acceptance/canary-probe.mjs')]
                + (['--check'] if check else []), input=json.dumps(challenges or authority.challenges()),
                text=True, capture_output=True, env={'PATH': os.environ['PATH'], 'SKYCAR_CANDIDATE_ROOT': tmp},
                timeout=10)
            if check:
                return result
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)

    def test_real_node_observer_and_external_verifier_pass_exact_bytes(self):
        expected = authority.challenges()
        observed = self.observe(task.EXPECTED, expected)
        result = authority.verify_responses(expected, observed)
        self.assertEqual(result['cases_passed'], list(authority.CASES))
        self.assertEqual(len(result['responses_sha256']), 64)
        self.assertEqual(self.observe(task.EXPECTED, check=True).returncode, 0)

    def test_probe_observes_actual_bad_bytes_instead_of_forging_success(self):
        expected = authority.challenges()
        observed = self.observe(task.BASELINE, expected)
        self.assertNotEqual(observed['responses'][0]['sha256'], hashlib.sha256(task.EXPECTED.encode()).hexdigest())
        with self.assertRaises(PilotError):
            authority.verify_responses(expected, observed)
        self.assertNotEqual(self.observe(task.BASELINE, check=True).returncode, 0)

    def test_nonce_case_digest_path_and_length_are_checked_externally(self):
        expected = authority.challenges()
        good = self.observe(task.EXPECTED, expected)
        changes = ({'nonce': 'wrong'}, {'case': 'wrong'}, {'sha256': 'a' * 64},
                   {'path': '../canary.md'}, {'bytes': True}, {'bytes': 0}, {'extra': 'forged'})
        for change in changes:
            bad = deepcopy(good); bad['responses'][0].update(change)
            with self.subTest(change=change), self.assertRaises(PilotError):
                authority.verify_responses(expected, bad)
        for bad in ({}, {'version': True, 'responses': good['responses']},
                    {'version': 1, 'responses': good['responses'][:-1]}):
            with self.assertRaises(PilotError):
                authority.verify_responses(expected, bad)

    def test_replayed_observations_fail_fresh_nonce_challenge(self):
        first = authority.challenges()
        observed = self.observe(task.EXPECTED, first)
        with self.assertRaises(PilotError):
            authority.verify_responses(authority.challenges(), observed)


if __name__ == '__main__':
    unittest.main()
