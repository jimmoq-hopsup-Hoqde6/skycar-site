"""Security boundaries of the default-off recurring workflow and trusted context."""
from pathlib import Path
import os
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts' / 'autonomy'))
import unittest
from unittest.mock import patch
from bounded_coding_pilot import PilotError, REPOSITORY
from executor_pipeline import workflow_context, require_failed_executor_run
from test_protected_executor import FakeGitHub, PREFIX

ROOT = Path(__file__).resolve().parents[2]
class RecurringWorkflowTests(unittest.TestCase):
    def test_schedule_needs_exact_workflow_first_attempt_and_both_stops(self):
        env = {'GITHUB_REPOSITORY':REPOSITORY,'GITHUB_EVENT_NAME':'schedule',
            'GITHUB_WORKFLOW_REF':REPOSITORY+'/.github/workflows/skycar-recurring-worker.yml@refs/heads/main',
            'GITHUB_REF':'refs/heads/main','GITHUB_SHA':'a'*40,'GITHUB_RUN_ID':'123',
            'GITHUB_RUN_ATTEMPT':'1','SKYCAR_EXECUTOR_ENABLED':'true',
            'SKYCAR_UNATTENDED_ENABLED':'true','SKYCAR_STANDING_AUTHORIZATION':'pending-validation',
            'SKYCAR_GENERATED_BUILD_ATTESTATION':''}
        with patch.dict(os.environ,env,clear=True):
            self.assertEqual(workflow_context('a'*40),'123')
            for key,value in [('GITHUB_WORKFLOW_REF','foreign'),('GITHUB_RUN_ATTEMPT','2'),
                ('SKYCAR_EXECUTOR_ENABLED','false'),('SKYCAR_UNATTENDED_ENABLED','false'),
                ('SKYCAR_STANDING_AUTHORIZATION',''),('SKYCAR_GENERATED_BUILD_ATTESTATION','old')]:
                with self.subTest(key=key), patch.dict(os.environ,{key:value}), self.assertRaises(PilotError):
                    workflow_context('a'*40)

    def test_workflow_has_no_pull_request_trigger_and_validation_has_no_secrets(self):
        raw=(ROOT/'.github/workflows/skycar-recurring-worker.yml').read_text()
        self.assertNotIn('  pull_request:',raw)
        self.assertIn('group: skycar-protected-technician-executor',raw)
        self.assertIn('cancel-in-progress: false',raw)
        self.assertIn("vars.SKYCAR_EXECUTOR_ENABLED == 'true'",raw)
        self.assertIn("vars.SKYCAR_UNATTENDED_ENABLED == 'true'",raw)
        validation=raw.split('\n  validation:\n')[1].split('\n  publisher:\n')[0]
        self.assertNotIn('secrets.',validation)
        self.assertNotIn('contents: write',validation)
        self.assertIn('artifact-ids: ${{ needs.coding.outputs.artifact_id }}',validation)
        self.assertIn('needs: [select, coding, validation]',raw)
        for line in raw.splitlines():
            if 'uses:' in line:self.assertRegex(line,r'@[a-f0-9]{40}$')

    def test_admission_jobs_can_read_environment_and_accepted_head_checks(self):
        raw=(ROOT/'.github/workflows/skycar-recurring-worker.yml').read_text()
        for name in ('select', 'coding'):
            job=raw.split('\n  '+name+':\n',1)[1]
            # Only this job's explicit permission block; no top-level/default grants.
            import re
            job=re.split(r'\n  [a-z]+:\n',job,maxsplit=1)[0]
            permission_block=re.search(r'    permissions:\n((?:      [a-z-]+: [a-z]+\n)+)',job).group(1)
            permissions=dict(re.findall(r'      ([a-z-]+): ([a-z]+)',permission_block))
            with self.subTest(job=name):
                self.assertEqual(permissions['actions'],'read')
                self.assertEqual(permissions['checks'],'read')
                self.assertEqual(permissions['contents'],'read' if name=='select' else 'write')
                self.assertEqual(set(permissions),{'contents','actions','checks','issues','pull-requests'})

    def test_recovery_accepts_only_known_failed_recurring_or_legacy_workflows(self):
        class Failed:
            def request(self,*_args):return self.run
        github=Failed()
        for path,event in [('.github/workflows/skycar-recurring-worker.yml','schedule'),
            ('.github/workflows/skycar-recurring-worker.yml','workflow_dispatch'),
            ('.github/workflows/skycar-technician-executor.yml','workflow_dispatch')]:
            github.run={'id':123,'status':'completed','conclusion':'failure','head_branch':'main',
                        'path':path,'event':event}
            self.assertEqual(require_failed_executor_run(github,'123','124'),github.run)
        github.run=dict(github.run,path='.github/workflows/untrusted.yml')
        with self.assertRaises(PilotError):require_failed_executor_run(github,'123','124')

class TaskIndependentControlTests(unittest.TestCase):
    def test_control_preflight_does_not_prepare_completed_product_baseline(self):
        from contextlib import redirect_stdout, redirect_stderr
        from io import StringIO
        import executor_pipeline as pipeline
        args=['executor_pipeline.py','control-preflight','--sha','a'*40,
              '--project-id','proj_test','--task','technician-command-account-v1']
        with patch('sys.argv',args), patch.object(pipeline,'policy_digest',return_value='d'*64), \
             patch.object(pipeline,'prepare',side_effect=AssertionError('completed baseline')), \
             redirect_stdout(StringIO()) as output:
            self.assertIsNone(pipeline.main())
        self.assertIn('control_preflight_NO_CODING',output.getvalue())

    def test_billing_and_recovery_fail_on_credentials_without_product_preparation(self):
        from contextlib import redirect_stdout, redirect_stderr
        from io import StringIO
        import executor_pipeline as pipeline
        for operation in ('verify-billing','release-reservation','reconcile-reservation','initialize-ledger'):
            args=['executor_pipeline.py',operation,'--sha','a'*40,'--project-id','proj_test']
            with self.subTest(operation=operation), patch('sys.argv',args), \
                 patch.dict(os.environ,{},clear=True), \
                 patch.object(pipeline,'policy_digest',return_value='d'*64), \
                 patch.object(pipeline,'prepare',side_effect=AssertionError('completed baseline')), \
                 redirect_stdout(StringIO()), redirect_stderr(StringIO()), self.assertRaises(SystemExit) as error:
                pipeline.main()
            self.assertEqual(error.exception.code,1)
