"""D-010 is a distinct, once-ever, explicitly non-independent workspace exception."""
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
import test_ledger_release as recovery
import test_workspace_executor as workspace
from bounded_coding_pilot import PilotError
from executor_build_guard import (WORKSPACE_OWNER_CHECKLIST, owner_acceptance_marker,
                                  require_build_attestation)
from executor_github import PREFIX
from executor_ledger import Ledger, reserve, validate_state
from executor_pipeline import coding_run, prepare, publish
from executor_validation import IMAGE

ROOT = Path(__file__).resolve().parents[2]
TASK = 'auth-workspace-landing-v1'


class WorkspaceGitHub(fixtures.FakeGitHub):
    def request(self, method, path, body=None):
        if method == 'GET' and path == PREFIX+'/issues/140':
            self.calls.append((method, path, body))
            return {'number':140, 'state':'open', 'labels':[{'name':'agent-approved'},
                    {'name':'skycar-task:'+TASK}]}
        return super().request(method, path, body)


def marker(decision='D-010', digest='f'):
    return {'decision_id':decision, 'attestation_sha256':digest*64}


def completed_old_pilot():
    state, key = reserve(fixtures.empty_ledger(), 'proj_test', fixtures.TASK_ID,
                         'a'*40, 'b'*64, 187, '90', '2098-12', marker('D-009'))
    state['tasks'][key].update(phase='published', artifact_sha256='c'*64,
        session_id='sess_old', candidate_commit='d'*40, validation_sha256='e'*64,
        draft_pr=136)
    state['active'] = None
    return validate_state(state, 'proj_test')


class WorkspaceOwnerTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)/'source'; self.root.mkdir()
        config = json.loads((ROOT/'scripts/autonomy/generated-build-policy.json').read_text())
        for path in set(workspace.task.READ_PATHS) | set(config['files']) | {'scripts/autonomy/generated-build-policy.json'}:
            target = self.root/path; target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes((ROOT/path).read_bytes())
        subprocess.run(['git','init','-q',str(self.root)], check=True)
        subprocess.run(['git','-C',str(self.root),'add','.'], check=True)
        subprocess.run(['git','-C',str(self.root),'-c','user.name=Unit',
                        '-c','user.email=unit@example.invalid','commit','-qm','workspace fixture'], check=True)
        self.sha = subprocess.check_output(['git','-C',str(self.root),'rev-parse','HEAD'], text=True).strip()
        _, _, self.token = prepare(self.root, self.sha, TASK, 'proj_test', 300)
        self.context = dict(run_id='123', project_id='proj_test', task_id=TASK,
                            budget_cents=300, request_fingerprint=self.token)
        self.value = json.loads(fixtures.build_attestation(self.root, self.sha))
        self.value.update(self.context, reviewer=fixtures.pilot.REPOSITORY.split('/')[0],
            attestation_type='owner_risk_acceptance', independent_review=False,
            external_integrations_audited=False, decision_id='D-010', draft_only=True,
            max_runs=1, checklist={key:True for key in WORKSPACE_OWNER_CHECKLIST})
        env = dict(GITHUB_REPOSITORY=fixtures.pilot.REPOSITORY, GITHUB_EVENT_NAME='workflow_dispatch',
            GITHUB_REF='refs/heads/main', GITHUB_SHA=self.sha, GITHUB_RUN_ATTEMPT='1',
            GITHUB_RUN_ID='123', SKYCAR_EXECUTOR_ENABLED='true')
        self.env = patch.dict(os.environ, env, clear=True); self.env.start(); self.addCleanup(self.env.stop)
        self.install()
        self.gh = WorkspaceGitHub(self.sha); self.ledger = Ledger(self.gh, 'proj_test'); self.ledger.initialize()
        files = workspace.candidate_files()
        self.raw = json.dumps({'task_id':TASK, 'files':[{'path':p,'content':v} for p,v in files.items()]}).encode()
        self.client, self.sessions = fixtures.fake_client(raw=self.raw); self.client.project='proj_test'
        missing = Exception('missing'); missing.status_code=404
        self.sessions.retrieve.side_effect=[NS(status='idle',environment=NS(id='env_test')), missing]
        self.billing = NS(verify=Mock(side_effect=lambda *a: fixtures.proof()))
        self.evidence = Path(self.tmp.name)/'evidence'
        self.validation = Path(self.tmp.name)/'validation'; self.validation.mkdir()

    def install(self):
        os.environ['SKYCAR_GENERATED_BUILD_ATTESTATION'] = json.dumps(self.value)

    def check(self):
        return require_build_attestation(self.root, self.sha, context=self.context)

    def code(self):
        return coding_run(self.root,self.sha,TASK,'proj_test',300,self.token,
                          self.evidence,self.gh,self.client,self.billing)

    def receipt(self):
        (self.validation/'tests.log').write_bytes(b'fixture')
        (self.validation/'validation.json').write_text(json.dumps({
            'version':2, 'task':TASK, 'sha':self.sha, 'request_fingerprint':self.token,
            'run_id':'123', 'artifact_sha256':hashlib.sha256(self.raw).hexdigest(),
            'status':'isolated_tests_passed', 'test_log_sha256':hashlib.sha256(b'fixture').hexdigest(),
            'image':IMAGE, 'network':'none', 'credentials':'none', 'supervisor':'external-v1',
            'acceptance_cases':list(workspace.authority.CASES)}))

    def test_d010_completes_one_draft_with_truthful_owner_disclosure(self):
        self.check(); self.code(); self.receipt()
        result = publish(self.root,self.sha,TASK,'proj_test',300,self.token,
                         self.evidence,self.validation,self.gh,self.gh)
        self.assertEqual(result['status'], 'draft_pr_created_NOT_APPROVED')
        body = next(b for m,p,b in self.gh.calls if m=='POST' and p==PREFIX+'/pulls')
        self.assertTrue(body['draft']); self.assertIn('D-010', body['body'])
        self.assertIn('independent_review=false', body['body']); self.assertNotIn('D-009', body['body'])
        state = self.ledger.load()[1]
        self.assertEqual(state['tasks'][TASK+'@'+self.sha]['owner_risk_acceptance'], owner_acceptance_marker())
        self.assertFalse(any('/reviews' in p or '/merge' in p for _,p,_ in self.gh.calls))
        for month in ('2099-01','2099-02'):
            with self.subTest(month=month), self.assertRaisesRegex(PilotError,'consumed'):
                reserve(state,'proj_test',TASK,'f'*40,'e'*64,1,'124',month,marker(digest='e'))

    def test_invalid_owner_record_blocks_before_billing_or_paid_session(self):
        original = deepcopy(self.value)
        changes = [dict(decision_id='D-009'), dict(decision_id='D-011'),
            dict(reviewer='moogly88'), dict(independent_review=True), dict(independent_review=0),
            dict(external_integrations_audited=True), dict(external_integrations_audited=0),
            dict(task_id=fixtures.TASK_ID), dict(source_sha='f'*40), dict(policy_sha256='f'*64),
            dict(project_id='proj_other'), dict(run_id='124'), dict(run_id=123),
            dict(request_fingerprint='e'*64), dict(budget_cents=299), dict(budget_cents=301),
            dict(budget_cents=True), dict(budget_cents=0), dict(draft_only=False),
            dict(max_runs=2), dict(max_runs=True), dict(supersedes_run_id='90'), dict(checklist={}),
            dict(expires_at_utc=(datetime.now(timezone.utc)-timedelta(seconds=1)).isoformat()),
            dict(expires_at_utc=(datetime.now(timezone.utc)+timedelta(hours=25)).isoformat())]
        changes += [dict(checklist=dict(original['checklist'], **{key:False})) for key in WORKSPACE_OWNER_CHECKLIST]
        for change in changes:
            with self.subTest(change=change):
                self.value = dict(original, **change); self.install()
                with self.assertRaises(PilotError): self.code()
                self.billing.verify.assert_not_called(); self.sessions.create.assert_not_called()
                self.assertIsNone(self.ledger.load()[1]['active'])

    def test_extra_missing_or_duplicate_fields_cannot_authorize(self):
        original = deepcopy(self.value)
        for field in original:
            self.value = dict(original); self.value.pop(field); self.install()
            with self.subTest(field=field), self.assertRaises(PilotError): self.check()
        self.value = dict(original, unexpected=True); self.install()
        with self.assertRaises(PilotError): self.check()
        os.environ['SKYCAR_GENERATED_BUILD_ATTESTATION'] = json.dumps(original)[:-1]+',"decision_id":"D-010"}'
        with self.assertRaises(PilotError): self.check()

    def test_context_must_bind_every_actual_invocation_field(self):
        for key,value in dict(run_id='124',project_id='proj_other',task_id=fixtures.TASK_ID,
                              budget_cents=299,request_fingerprint='e'*64).items():
            with self.subTest(key=key), self.assertRaises(PilotError):
                require_build_attestation(self.root,self.sha,context=dict(self.context, **{key:value}))

    def test_unchanged_record_is_required_through_publication(self):
        self.code(); self.receipt()
        self.value['expires_at_utc'] = (datetime.now(timezone.utc)+timedelta(hours=2)).isoformat()
        self.install()
        before = len(self.gh.calls)
        with self.assertRaises(PilotError):
            publish(self.root,self.sha,TASK,'proj_test',300,self.token,
                    self.evidence,self.validation,self.gh,self.gh)
        self.assertFalse(any(m!='GET' for m,_,_ in self.gh.calls[before:])); self.assertEqual(self.gh.pulls,[])

    def test_uncertain_session_and_atomic_claim_failure_remain_fail_closed(self):
        self.gh.cas_failure=True
        with self.assertRaises(fixtures.GitHubError): self.code()
        self.sessions.create.assert_not_called()
        self.gh.cas_failure=False
        self.evidence = Path(self.tmp.name)/'uncertain-evidence'
        self.sessions.create.side_effect=TimeoutError('unknown outcome')
        with self.assertRaises(TimeoutError): self.code()
        state = self.ledger.load()[1]
        self.assertIsNotNone(state['active'])
        with self.assertRaises(PilotError):
            reserve(state,'proj_test',TASK,'f'*40,'e'*64,1,'124','2099-01',marker())


class WorkspaceOwnerLedgerTests(unittest.TestCase):
    def test_completed_d009_history_allows_distinct_d010_once(self):
        old = completed_old_pilot()
        state,key = reserve(old,'proj_test',TASK,'1'*40,'2'*64,300,'123','2099-01',marker())
        validate_state(state,'proj_test')
        self.assertEqual(state['tasks'][next(iter(old['tasks']))],next(iter(old['tasks'].values())))
        self.assertEqual(state['months'],{'2098-12':187,'2099-01':300})
        with self.assertRaises(PilotError):
            reserve(old,'proj_test',fixtures.TASK_ID,'1'*40,'2'*64,1,'123','2099-01',marker('D-009','e'))

    def test_d010_consumed_after_release_even_with_new_month_source_run_marker(self):
        state,key = reserve(fixtures.empty_ledger(),'proj_test',TASK,'1'*40,'2'*64,300,'123','2099-01',marker())
        state = recovery.released(state,key)
        for month in ('2099-01','2099-02'):
            with self.subTest(month=month), self.assertRaisesRegex(PilotError,'consumed'):
                reserve(state,'proj_test',TASK,'3'*40,'4'*64,1,'124',month,marker(digest='e'))
        self.assertEqual(state['months'],{'2099-01':300})

    def test_d010_marker_task_budget_and_no_supersession_are_enforced(self):
        for task,cents,owner in [(fixtures.TASK_ID,300,marker()),(TASK,301,marker()),
                (TASK,300,dict(marker(),supersedes_run_id='90')),(TASK,300,marker('D-009'))]:
            with self.subTest(task=task,cents=cents,owner=owner), self.assertRaises(PilotError):
                reserve(fixtures.empty_ledger(),'proj_test',task,'1'*40,'2'*64,cents,'123','2099-01',owner)

    def test_d010_cannot_exceed_existing_cumulative_reservation_limit(self):
        state = completed_old_pilot()
        state['tasks'][next(iter(state['tasks']))]['budget_cents']=201
        state['months']['2098-12']=201
        with self.assertRaisesRegex(PilotError,'cumulative budget'):
            reserve(state,'proj_test',TASK,'1'*40,'2'*64,300,'123','2098-12',marker())


if __name__=='__main__': unittest.main()
