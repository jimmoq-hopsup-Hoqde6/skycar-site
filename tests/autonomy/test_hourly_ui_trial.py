"""Trial registry, task isolation and the scheduled two-job handoff."""
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'scripts/autonomy'))
from bounded_coding_pilot import PilotError
import executor_tasks
import hourly_ui_tasks
import recurring_dispatch as dispatch
from test_recurring_dispatch import CANDIDATE, GitHub, MAIN, PROJECT, published, state

FIRST, SECOND = 'customer-refresh-status-v2', 'technician-completion-photo-hint-v1'
READS = ROOT / 'scripts/autonomy/acceptance'


class TrialGitHub(GitHub):
    def __init__(self):
        super().__init__()
        self.original['user'] = {'login': dispatch.REPOSITORY.split('/')[0]}
        self.accepted['head']['ref'] = 'integration/agent-pr-136'
        self.accepted['base']['repo'] = {'full_name': dispatch.REPOSITORY}
        self.original_reviews = deepcopy(self.reviews)
        self.matches = [{'number': 137}]

    def request(self, method, path, body=None):
        if method == 'GET':
            if path == dispatch.PREFIX + '/pulls?state=closed&base=main&head=jimmoq-hopsup-Hoqde6%3Aintegration%2Fagent-pr-136&per_page=2':
                return deepcopy(self.matches)
            if path == dispatch.PREFIX + '/pulls/136/reviews?per_page=100':
                return deepcopy(self.original_reviews)
            if path == dispatch.PREFIX + '/issues/166':
                return {'number': 166, 'state': 'open', 'labels': [
                    {'name': 'agent-approved'}, {'name': 'skycar-task:' + SECOND}]}
        return super().request(method, path, body)


class HourlyUITrialTests(unittest.TestCase):
    def test_committed_queue_and_real_observers(self):
        queue = dispatch.read_config(ROOT, subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip())
        batch = [row for row in queue['tasks'] if row['task_id'] in hourly_ui_tasks.TASKS]
        self.assertEqual([(r['task_id'], r['issue'], r['budget_cents']) for r in batch], [(FIRST, 165, 100), (SECOND, 166, 100)])
        for task_id in (FIRST, SECOND):
            task, probe, command = executor_tasks.acceptance(task_id)
            self.assertEqual(executor_tasks.select(task_id).write_paths, (task.path,))
            raw = (ROOT / task.path).read_bytes()
            digest = hashlib.sha256(raw).hexdigest()
            if digest == task.candidate:
                raw = raw.replace(task.after.encode(), task.before.encode(), 1)
            elif digest != task.baseline:
                # Later product changes invalidate this one-time task.
                with self.assertRaises(PilotError):
                    executor_tasks.require_production_baseline({task.path: raw}, task_id)
                continue
            base = {task.path: raw}
            edited = raw.decode().replace(task.before, task.after, 1)
            executor_tasks.require_production_change(base, {task.path: edited}, task_id)
            with self.assertRaises(PilotError):
                executor_tasks.require_production_change(base, {task.path: edited+' '}, task_id)
            with self.assertRaises(PilotError):
                executor_tasks.require_production_baseline({task.path: edited.encode()}, task_id)
            with tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp)/task.path
                path.parent.mkdir(parents=True)
                path.write_bytes(raw)
                env = dict(os.environ, SKYCAR_CANDIDATE_ROOT=tmp)
                node = ['node', str(READS/probe)]
                self.assertNotEqual(subprocess.run(node + list(command[2:]), env=env, capture_output=True).returncode, 0)
                path.write_text(edited)
                subprocess.run(node + list(command[2:]), env=env, check=True)
                challenge = task.challenges()
                result = json.loads(subprocess.check_output(node, env=env, input=json.dumps(challenge).encode()))
                self.assertEqual(task.verify_responses(challenge, result)['cases_passed'], [task_id])
                with self.assertRaises(PilotError):
                    task.verify_responses(task.challenges(), result)
                with self.assertRaises(PilotError):
                    executor_tasks.acceptance(SECOND if task_id == FIRST else FIRST)[0].verify_responses(challenge, result)

    def test_continuation_requires_the_exact_release_and_native_schedule(self):
        key = 'customer-refresh-status-v1@00c4eb1cdc52f859fe8ef2eecc62ae5c1c407b71'
        original = {'phase': 'released', 'run_id': '47601389467', 'release': {
            'kind': 'reviewed_pre_session_failure', 'released_by_run_id': '47604132109',
            'proof': {'manifest_sha256': 'c2a7a1b62a174b60fc583f110b1325532c887cbb9e49a8b83c3a1085ee28a787'}}}
        history = state()
        gh = TrialGitHub()
        with patch.object(dispatch.Ledger, 'load', return_value=('ref', history)), patch.dict(
                os.environ, GITHUB_EVENT_NAME='schedule'):
            with self.assertRaises(PilotError):
                dispatch.require_recurring_admission(gh, PROJECT, FIRST)
            history['tasks'][key] = original
            dispatch.require_recurring_admission(gh, PROJECT, FIRST)
            with patch.dict(os.environ, GITHUB_EVENT_NAME='workflow_dispatch'), self.assertRaises(PilotError):
                dispatch.require_recurring_admission(gh, PROJECT, FIRST)
            with patch.dict(original['release'], released_by_run_id='999'), self.assertRaises(PilotError):
                dispatch.require_recurring_admission(gh, PROJECT, FIRST)
            history['tasks'][FIRST + '@' + MAIN] = {'phase': 'released'}
            for task in (FIRST, SECOND):
                with self.assertRaises(PilotError):
                    dispatch.require_recurring_admission(gh, PROJECT, task)

    def test_direct_merge_uses_the_reviewed_original_even_if_ci_companion_auto_closes(self):
        gh = TrialGitHub()
        gh.original = dict(deepcopy(gh.accepted), number=136)
        gh.original['head']['ref'] = 'agent/trial/candidate'
        gh.reviews = []  # The companion supplied checks but was never separately approved.
        entry, = published(FIRST).values()
        dispatch._published_integration(gh, entry, MAIN, {}, task_id=FIRST)
        self.assertFalse(any('pulls?' in path for _, path in gh.calls))
        gh.original_reviews = []
        with self.assertRaises(PilotError):
            dispatch._published_integration(gh, entry, MAIN, {}, task_id=FIRST)

    def test_scheduled_selection_waits_for_accepted_first_and_idles_after_second(self):
        config = {'version':1, 'enabled': True, 'integrations':[], 'tasks':[
            {'task_id':FIRST, 'issue':165, 'budget_cents':100}, {'task_id':SECOND, 'issue':166, 'budget_cents':100}]}
        history = state(published(FIRST))
        gh = TrialGitHub()
        env = {'GITHUB_EVENT_NAME':'schedule','GITHUB_REPOSITORY':dispatch.REPOSITORY,
               'GITHUB_REF':'refs/heads/main','GITHUB_RUN_ATTEMPT':'1','GITHUB_RUN_ID':'123','GITHUB_SHA':MAIN,
               'SKYCAR_EXECUTOR_ENABLED':'true','SKYCAR_UNATTENDED_ENABLED':'true'}
        with patch.dict(os.environ, env, clear=True), patch.object(dispatch, 'read_config', return_value=config), \
             patch.object(dispatch,'git',return_value=MAIN.encode()), patch.object(dispatch.Ledger,'load',return_value=('ref',history)), \
             patch('executor_pipeline.prepare',return_value=(None,None,'a'*64)), \
             patch('executor_unattended.require_execution_environment',return_value={'decision_id':'D-011'}):
            gh.matches = []
            with self.assertRaises(PilotError):
                dispatch.select_recurring(ROOT, MAIN, PROJECT, gh, '123')
            gh.matches = [{'number':137}]
            for mutation in ('duplicate','original_review','head','branch','unmerged','review','checks','ancestry'):
                with self.subTest(mutation=mutation):
                    bad = deepcopy(gh)
                    if mutation == 'duplicate': bad.matches *= 2
                    if mutation == 'original_review': bad.original_reviews = []
                    if mutation == 'head': bad.accepted['head']['sha'] = '0'*40
                    if mutation == 'branch': bad.accepted['head']['ref'] = 'unrelated'
                    if mutation == 'unmerged': bad.accepted['merged'] = False
                    if mutation == 'review': bad.reviews[0]['commit_id'] = '0'*40
                    if mutation == 'checks': bad.checks.pop()
                    if mutation == 'ancestry': bad.comparison['status'] = 'behind'
                    with self.assertRaises(PilotError):
                        dispatch.select_recurring(ROOT, MAIN, PROJECT, bad, '123')
            picked = dispatch.select_recurring(ROOT, MAIN, PROJECT, gh, '123')
            self.assertEqual((picked['task'], picked['budget_cents']), (SECOND, 100))
            history['tasks'].update(published(SECOND))
            self.assertEqual(dispatch.select_recurring(ROOT, MAIN, PROJECT, gh, '123')['reason'], 'no_unconsumed_registered_task')
