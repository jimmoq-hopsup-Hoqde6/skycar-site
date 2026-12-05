"""Verify the next recurring assignment through its production registry and observer."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/autonomy'))
import availability_guidance as task
import executor_tasks as tasks
from bounded_coding_pilot import PilotError
from recurring_dispatch import validate_config


class GuidanceTests(unittest.TestCase):
    def setUp(self):
        raw = (ROOT / task.PATH).read_bytes()
        # The same regression also runs after the approved draft is integrated.
        if hashlib.sha256(raw).hexdigest() == task.RESULT_SHA256:
            raw = raw.replace(task.NEW.encode(), task.OLD.encode(), 1)
        self.original = {task.PATH: raw}
        self.candidate = raw.decode().replace(task.OLD, task.NEW, 1)

    def test_registry_issue_and_reservation(self):
        config = validate_config(json.loads((ROOT / 'scripts/autonomy/recurring-tasks.json').read_bytes()))
        self.assertIn({'task_id': task.TASK_ID, 'issue': 101, 'budget_cents': 100}, config['tasks'])
        self.assertEqual(tasks.select(task.TASK_ID).write_paths, (task.PATH,))
        self.assertEqual(tasks.acceptance(task.TASK_ID)[0], task)
        old = {'number': 101, 'state': 'open', 'labels': [{'name': 'agent-approved'},
               {'name': 'skycar-task:technician-command-account-v1'}]}
        with self.assertRaises(PilotError):
            tasks.approved_issue(old, task.TASK_ID)
        tasks.approved_issue(dict(old, labels=old['labels'] + [{'name': 'skycar-task:' + task.TASK_ID}]), task.TASK_ID)

    def test_change_is_only_the_reviewed_paragraph(self):
        tasks.require_production_change(self.original, {task.PATH: self.candidate}, task.TASK_ID)
        with self.assertRaises(PilotError):
            tasks.require_production_baseline({task.PATH: self.candidate.encode()}, task.TASK_ID)
        for txt in [self.candidate + ' ', self.original[task.PATH].decode(),
                    self.candidate.replace('unchanged ? exception.preserved : [edited]', '[edited]')]:
            with self.assertRaises(PilotError):
                tasks.require_production_change(self.original, {task.PATH: txt}, task.TASK_ID)

    def test_real_observer_matches_exact_candidate_and_fresh_challenge(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / task.PATH
            path.parent.mkdir(parents=True)
            env = dict(os.environ, SKYCAR_CANDIDATE_ROOT=tmp)
            command = ['node', str(ROOT / 'scripts/autonomy/acceptance/availability-guidance.mjs')]
            expected = task.challenges()
            for txt, valid in [(self.candidate, True), (self.original[task.PATH].decode(), False)]:
                path.write_text(txt)
                checked = subprocess.run(command + ['--check'], capture_output=True, env=env)
                self.assertEqual(checked.returncode == 0, valid)
                raw = subprocess.check_output(command, input=json.dumps(expected).encode(), env=env)
                observed = json.loads(raw)
                if valid:
                    self.assertEqual(task.verify_responses(expected, observed)['cases_passed'], list(task.CASES))
                    with self.assertRaises(PilotError):
                        task.verify_responses(task.challenges(), observed)
                else:
                    with self.assertRaises(PilotError):
                        task.verify_responses(expected, observed)
