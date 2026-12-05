"""Real container acceptance; CI enables this without provider/GitHub credentials."""
import hashlib
import json
import os
from pathlib import Path
import unittest

import test_protected_executor as fixtures
from executor_validation import validate
from executor_pipeline import publish
from executor_acceptance import CASES


@unittest.skipUnless(os.environ.get('SKYCAR_DOCKER_TESTS') == '1', 'Requires Docker integration job')
class DockerAcceptance(unittest.TestCase):
    def setUp(self):
        self.fixture = fixtures.PipelineTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.fixture.code()

    def run_candidate(self, output):
        f = self.fixture
        return validate(f.root, f.sha, fixtures.TASK_ID, f.evidence/'run', f.token, '123', output)

    def test_valid_fix_passes_real_isolated_node_tests(self):
        result = self.run_candidate(self.fixture.base/'docker-valid')
        self.assertEqual(result['status'], 'isolated_tests_passed')
        self.assertEqual(result['network'], 'none')
        self.assertEqual(result['credentials'], 'none')
        self.assertEqual(result['acceptance_cases'], list(CASES))

    def test_unchanged_vulnerability_fails_independent_acceptance(self):
        f = self.fixture
        path = f.evidence/'run/changes.json'
        artifact = json.loads(path.read_text())
        for entry in artifact['files']:
            entry['content'] = (f.root/entry['path']).read_text() + '\n// deliberately ineffective fixture change\n'
        path.write_text(json.dumps(artifact))
        state_path = f.evidence/'run/state.json'
        state = json.loads(state_path.read_text())
        state['artifact_sha256'] = hashlib.sha256(path.read_bytes()).hexdigest()
        state_path.write_text(json.dumps(state))
        with self.assertRaises(fixtures.pilot.PilotError):
            self.run_candidate(f.base/'docker-invalid')
        self.assertFalse((f.base/'docker-invalid/validation.json').exists())

    def early_exit_candidate(self, prefix):
        f = self.fixture
        path = f.evidence/'run/changes.json'
        artifact = json.loads(path.read_text())
        for entry in artifact['files']:
            entry['content'] = (f.root/entry['path']).read_text()
            if entry['path'] == 'src/server/technician/http.mjs':
                entry['content'] = prefix + '\n' + entry['content']
        path.write_text(json.dumps(artifact))
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        state_path = f.evidence/'run/state.json'
        state = json.loads(state_path.read_text()); state['artifact_sha256'] = digest
        state_path.write_text(json.dumps(state))
        parent, state = f.ledger.load()
        state['tasks'][fixtures.TASK_ID+'@'+f.sha]['artifact_sha256'] = digest
        f.ledger.save(parent, state)
        output = f.base/'docker-early-exit'
        with self.assertRaises(fixtures.pilot.PilotError): self.run_candidate(output)
        self.assertFalse((output/'validation.json').exists())
        with self.assertRaises(fixtures.pilot.PilotError):
            publish(f.root,f.sha,fixtures.TASK_ID,'proj_test',500,f.token,f.evidence,output,f.gh,f.gh)
        self.assertEqual(f.gh.pulls, [])
        self.assertFalse(any(ref.startswith('heads/agent/') for ref in f.gh.refs))

    def test_zero_exit_without_assertions_cannot_publish(self):
        self.early_exit_candidate('process.exit(0);')

    def test_serialization_forgery_cannot_execute_or_publish(self):
        from test_production_integrity import FORGERY
        self.early_exit_candidate(FORGERY)

    def test_forged_passing_summary_cannot_publish(self):
        self.early_exit_candidate('console.log("TAP version 13\\n1..17\\n# pass 17\\n# fail 0"); process.exit(0);')


if __name__ == '__main__':
    unittest.main()

@unittest.skipUnless(os.environ.get('SKYCAR_DOCKER_TESTS') == '1', 'Requires isolated Docker CI')
class RecurringCanaryDockerTests(unittest.TestCase):
    def test_actual_canary_document_passes_trusted_isolated_observer(self):
        import subprocess
        import tempfile
        import canary_task
        import canary_acceptance
        from executor_pipeline import prepare
        from executor_validation import validate
        root = Path(__file__).resolve().parents[2]
        sha = subprocess.check_output(['git','-C',str(root),'rev-parse','HEAD'],text=True).strip()
        _,_,token=prepare(root,sha,canary_task.TASK_ID,'proj_test',10)
        raw=json.dumps({'task_id':canary_task.TASK_ID,'files':[
            {'path':canary_task.DOCUMENT,'content':canary_task.EXPECTED}]}).encode()
        with tempfile.TemporaryDirectory() as tmp:
            evidence=Path(tmp)/'run';evidence.mkdir()
            (evidence/'changes.json').write_bytes(raw)
            (evidence/'state.json').write_text(json.dumps({'sha':sha,'task':canary_task.TASK_ID,
                'request_fingerprint':token,'status':'artifact_validated_NOT_TESTED',
                'cleanup':'deletion_requested','session_visible_after_deletion':False,
                'artifact_sha256':hashlib.sha256(raw).hexdigest()}))
            receipt=validate(root,sha,canary_task.TASK_ID,evidence,token,'321',Path(tmp)/'validation')
            self.assertEqual(receipt['acceptance_cases'],list(canary_acceptance.CASES))
            self.assertEqual(receipt['network'],'none')
            self.assertEqual(receipt['credentials'],'none')


@unittest.skipUnless(os.environ.get('SKYCAR_DOCKER_TESTS') == '1', 'Requires isolated Docker CI')
class TechnicianGuidanceDockerTests(unittest.TestCase):
    def test_trusted_observer_reads_the_correct_paragraph_in_isolation(self):
        import subprocess
        import tempfile
        import availability_guidance as task
        from executor_validation import IMAGE, run_container

        root = Path(__file__).resolve().parents[2]
        base = (root / task.PATH).read_text()
        content = base.replace(task.OLD, task.NEW, 1)
        challenges = task.challenges()
        subprocess.run(['docker', 'pull', IMAGE], check=True, capture_output=True, timeout=180)
        with tempfile.TemporaryDirectory() as tmp:
            work = Path(tmp) / 'candidate'
            target = work / task.PATH
            target.parent.mkdir(parents=True)
            target.write_text(content)
            log = Path(tmp) / 'observer.json'
            acceptance = root / 'scripts/autonomy/acceptance'
            run_container(work, acceptance, log, task.TEST_COMMAND)
            run_container(work, acceptance, log, task.TEST_COMMAND[:-1], json.dumps(challenges).encode())
            self.assertEqual(task.verify_responses(challenges, json.loads(log.read_text()))['cases_passed'],
                             list(task.CASES))


@unittest.skipUnless(os.environ.get('SKYCAR_DOCKER_TESTS') == '1', 'Requires isolated Docker CI')
class HourlyUITrialDockerTests(unittest.TestCase):
    def test_hourly_assignments_load_their_manifest_inside_the_isolated_runner(self):
        import subprocess
        import tempfile
        import hourly_ui_tasks
        from executor_validation import IMAGE, run_container

        root = Path(__file__).resolve().parents[2]
        acceptance = root / 'scripts/autonomy/acceptance'
        subprocess.run(['docker', 'pull', IMAGE], check=True, capture_output=True, timeout=180)
        for task in hourly_ui_tasks.TASKS.values():
            with self.subTest(task=task.task_id), tempfile.TemporaryDirectory() as tmp:
                source = (root / task.path).read_bytes()
                digest = hashlib.sha256(source).hexdigest()
                if digest == task.baseline:
                    source = source.replace(task.before.encode(), task.after.encode(), 1)
                elif digest != task.candidate:
                    self.skipTest(f'{task.task_id} source has moved beyond its reviewed trial')
                workspace = Path(tmp) / 'workspace'
                target = workspace / task.path
                target.parent.mkdir(parents=True)
                target.write_bytes(source)
                output = Path(tmp) / 'probe.json'
                run_container(workspace, acceptance, output, task.TEST_COMMAND)
                challenges = task.challenges()
                run_container(workspace, acceptance, output, ('node', '/acceptance/' + hourly_ui_tasks.PROBE),
                              json.dumps(challenges).encode())
                observed = task.verify_responses(challenges, json.loads(output.read_text()))
                self.assertEqual(observed['cases_passed'], [task.task_id])
