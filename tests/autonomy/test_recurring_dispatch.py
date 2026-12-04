"""Read-only selection and durable historical admission; no paid or GitHub writes."""
from copy import deepcopy
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts/autonomy'))
from bounded_coding_pilot import PilotError, REPOSITORY
from executor_github import PREFIX, GitHub as TransportGitHub
import recurring_dispatch as dispatch

MAIN, CANDIDATE, MERGE = 'a' * 40, 'c' * 40, 'd' * 40
TASK = 'technician-command-account-v1'
PROJECT = 'proj_test'


def config(**changes):
    value = {'version': 1, 'enabled': True,
             'tasks': [{'task_id': TASK, 'budget_cents': 10, 'issue': 101}],
             'integrations': [{'draft_pr': 136, 'integration_pr': 137}]}
    value.update(changes)
    return value


def published(task='old-task'):
    return {task + '@' + 'b' * 40: {'phase': 'published', 'draft_pr': 136,
                                   'candidate_commit': CANDIDATE}}


def state(tasks=None, active=None):
    return {'version': 1, 'project_id': PROJECT, 'active': active, 'months': {}, 'tasks': tasks or {}}


class GitHub:
    def __init__(self):
        self.calls = []
        self.original = {'number': 136, 'head': {'sha': CANDIDATE}}
        self.accepted = {'number': 137, 'merged': True, 'state': 'closed', 'draft': False,
                         'base': {'ref': 'main'},
                         'head': {'sha': CANDIDATE, 'repo': {'full_name': REPOSITORY}},
                         'merge_commit_sha': MERGE, 'user': {'login': REPOSITORY.split('/')[0]}}
        self.reviews = [{'id': 1, 'user': {'login': 'moogly88', 'type': 'User'},
                         'state': 'APPROVED', 'commit_id': CANDIDATE}]
        self.comparison = {'status': 'ahead', 'base_commit': {'sha': MERGE},
                           'merge_base_commit': {'sha': MERGE}}
        self.trees = {CANDIDATE: 'f' * 40, 'e' * 40: 'f' * 40}
        self.current_main = MAIN
        self.checks = [{'id': index + 100, 'name': name, 'app': {'slug': 'github-actions'},
                        'head_sha': CANDIDATE, 'status': 'completed', 'conclusion': 'success'}
                       for index, name in enumerate(sorted(dispatch.REQUIRED_CHECKS))]

    def main(self):
        return self.current_main

    def request(self, method, path, body=None):
        self.calls.append((method, path))
        if method != 'GET':
            raise AssertionError('Selector/admission must not write')
        route = path.removeprefix(PREFIX)
        if route == '/pulls/136':
            return deepcopy(self.original)
        if route == '/pulls/137':
            return deepcopy(self.accepted)
        if route == '/pulls/137/reviews?per_page=100':
            return deepcopy(self.reviews)
        if route.startswith('/commits/') and route.endswith('/check-runs?per_page=100'):
            head = route.split('/')[2]
            checks = deepcopy(self.checks)
            # Same logical fixture can represent the separately adopted commit.
            if head == 'e' * 40:
                for check in checks:
                    check['head_sha'] = head
            return {'total_count': len(checks), 'check_runs': checks}
        if route.startswith('/compare/'):
            return deepcopy(self.comparison)
        if route.startswith('/git/commits/'):
            return {'tree': {'sha': self.trees[route.rsplit('/', 1)[-1]]}}
        if route == '/issues/101':
            return {'number': 101, 'state': 'open', 'labels': [
                {'name': 'agent-approved'}, {'name': 'skycar-task:' + TASK}]}
        raise AssertionError('Unexpected read ' + path)


class RecurringConfigTests(unittest.TestCase):
    def test_closed_schema_registry_and_reviewed_issue(self):
        self.assertEqual(dispatch.validate_config(config()), config())
        cases = [config(enabled=1), config(version=True), config(tasks='all'), config(extra='prompt'),
                 config(tasks=[{'task_id': TASK, 'budget_cents': True, 'issue': 101}]),
                 config(tasks=[{'task_id': TASK, 'budget_cents': 301, 'issue': 101}]),
                 config(tasks=[{'task_id': TASK, 'budget_cents': 10, 'issue': 140}]),
                 config(tasks=[{'task_id': 'unreviewed', 'budget_cents': 10, 'issue': 101}]),
                 config(tasks=config()['tasks'] * 2), config(integrations=[{'draft_pr': 136, 'integration_pr': True}]),
                 config(integrations=[{'draft_pr': 136, 'integration_pr': 136}])]
        for value in cases:
            with self.subTest(value=value), self.assertRaises(PilotError):
                dispatch.validate_config(value)

    def test_mapping_cannot_ambiguously_reassign_a_draft(self):
        with self.assertRaises(PilotError):
            dispatch.integrations_map([{'draft_pr': 136, 'integration_pr': 137},
                                       {'draft_pr': 136, 'integration_pr': 140}])

    def test_workflow_outputs_are_single_line_and_whitelisted(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'output'
            dispatch.write_outputs(output, {'ready': False, 'reason': 'queue_disabled'})
            self.assertEqual(output.read_text(), 'ready=false\nreason=queue_disabled\n')
            with self.assertRaises(PilotError):
                dispatch.write_outputs(output, {'ready': False, 'reason': 'x\nready=true'})


class RecurringAdmissionTests(unittest.TestCase):
    def setUp(self):
        self.gh = GitHub()

    def test_historical_admission_uses_the_real_client_path_guard(self):
        fixture = self.gh
        class ReadTransport:
            def open(self, request, timeout):
                self_url = urlsplit(request.full_url)
                path = self_url.path + ('?' + self_url.query if self_url.query else '')
                if path == PREFIX + '/branches/main':
                    value = {'protected': True, 'commit': {'sha': MAIN}}
                else:
                    value = fixture.request(request.get_method(), path)
                return BytesIO(json.dumps(value).encode())
        client = TransportGitHub('test-credential')
        client._opener = ReadTransport()
        with patch('recurring_dispatch.Ledger.load', return_value=('1' * 40, state(published()))):
            dispatch.require_recurring_admission(client, PROJECT, TASK)
        self.assertIn(('GET', PREFIX + '/compare/' + MERGE + '...' + MAIN), fixture.calls)

    def admit(self, value, **kwargs):
        with patch.object(dispatch.Ledger, 'load', return_value=('0' * 40, value)):
            return dispatch.require_recurring_admission(self.gh, PROJECT, TASK, **kwargs)

    def test_empty_ledger_admits_without_writing(self):
        self.assertEqual(self.admit(state())['tasks'], {})
        self.assertEqual(self.gh.calls, [])

    def test_task_intent_consumed_across_source_month_and_release(self):
        for phase in ('reserved', 'coded', 'publishing', 'published', 'released'):
            value = state({TASK + '@' + '1' * 40: {'phase': phase, 'month': '2026-11'}})
            with self.subTest(phase=phase), self.assertRaisesRegex(PilotError, 'permanently consumed'):
                self.admit(value)

    def test_active_uncertain_execution_blocks_a_distinct_task(self):
        with self.assertRaisesRegex(PilotError, 'active or uncertain'):
            self.admit(state(published(), active='old-task@' + 'b' * 40))

    def test_historical_released_and_adopted_published_history_is_handled(self):
        tasks = published()
        tasks['old-task@' + '1' * 40] = {'phase': 'released'}
        self.assertEqual(self.admit(state(tasks))['tasks'], tasks)
        self.assertTrue(all(method == 'GET' for method, _ in self.gh.calls))

    def test_committed_mapping_covers_both_historical_adoptions(self):
        historical=self.gh
        workspace=GitHub()
        workspace.original['number']=146
        workspace.original['head']['sha']='9'*40
        workspace.accepted['number']=153
        workspace.accepted['head']['sha']='9'*40
        workspace.accepted['merge_commit_sha']='8'*40
        workspace.reviews[0]['commit_id']='9'*40
        workspace.comparison={'status':'ahead','base_commit':{'sha':'8'*40},'merge_base_commit':{'sha':'8'*40}}
        for check in workspace.checks:check['head_sha']='9'*40
        class Both:
            def main(self):return MAIN
            def request(self,method,path,body=None):
                route=path.removeprefix(PREFIX)
                if route=='/pulls/146':return deepcopy(workspace.original)
                if route=='/pulls/153':return deepcopy(workspace.accepted)
                if route=='/pulls/153/reviews?per_page=100':return deepcopy(workspace.reviews)
                if route.startswith('/commits/'+'9'*40) or route.startswith('/compare/'+'8'*40):
                    return workspace.request(method,path,body)
                return historical.request(method,path,body)
        self.gh=Both()
        tasks=published()
        tasks['workspace-task@'+'b'*40]={'phase':'published','draft_pr':146,'candidate_commit':'9'*40}
        root=Path(__file__).resolve().parents[2]
        mappings=json.loads((root/'scripts/autonomy/recurring-tasks.json').read_text())['integrations']
        pinned=next(m for m in mappings if m['draft_pr']==146)
        self.assertEqual(pinned['reviewed_candidate_commit'],'8f9cecc0bd580a47aa5086376ed840f0392c53b6')
        self.assertEqual(pinned['reviewed_integration_commit'],'4c91b7535c2dc1f141fc79e968e1e985b3d93bf6')
        self.assertEqual(pinned['reviewed_integration_tree'],'89aeccf64ffcf2304742537c02f069ca4b7fdc2c')
        # The generic two-adoption fixture uses its own unchanged candidate trees.
        mappings=[{k:m[k] for k in ('draft_pr','integration_pr')} for m in mappings]
        self.admit(state(tasks),integrations=mappings)
        with self.assertRaisesRegex(PilotError,'accepted main integration'):
            self.admit(state(tasks),integrations=[m for m in mappings if m['draft_pr']!=146])
        workspace.reviews=[]
        with self.assertRaisesRegex(PilotError,'formal approval'):
            self.admit(state(tasks),integrations=mappings)

    def test_unmerged_draft_blocks_a_distinct_next_assignment(self):
        self.gh.accepted['merged'] = False
        with self.assertRaisesRegex(PilotError, 'accepted main integration'):
            self.admit(state(published()))

    def test_missing_adoption_mapping_does_not_guess(self):
        with self.assertRaisesRegex(PilotError, 'accepted main integration'):
            self.admit(state(published()), integrations=[])

    def test_changed_published_draft_identity_blocks(self):
        self.gh.original['head']['sha'] = 'e' * 40
        with self.assertRaisesRegex(PilotError, 'draft identity'):
            self.admit(state(published()))

    def test_only_explicit_reviewed_main_update_triple_may_change_full_tree(self):
        self.gh.accepted['head']['sha']='e'*40
        self.gh.reviews[0]['commit_id']='e'*40
        self.gh.trees['e'*40]='0'*40
        record={'draft_pr':136,'integration_pr':137,
                'reviewed_candidate_commit':CANDIDATE,
                'reviewed_integration_commit':'e'*40,
                'reviewed_integration_tree':'0'*40}
        self.admit(state(published()),integrations=[record])
        for key in ('reviewed_candidate_commit','reviewed_integration_commit','reviewed_integration_tree'):
            with self.subTest(key=key), self.assertRaisesRegex(PilotError,'explicit reviewed pin'):
                self.admit(state(published()),integrations=[dict(record,**{key:'1'*40})])
        self.gh.reviews[0]['commit_id']=CANDIDATE
        with self.assertRaisesRegex(PilotError,'formal approval'):
            self.admit(state(published()),integrations=[record])

    def test_partial_malformed_or_extra_main_update_pins_are_rejected(self):
        base={'draft_pr':136,'integration_pr':137}
        good=dict(base,reviewed_candidate_commit=CANDIDATE,
                  reviewed_integration_commit='e'*40,reviewed_integration_tree='0'*40)
        for value in (dict(base,reviewed_candidate_commit=CANDIDATE),
                      dict(good,reviewed_integration_tree='bad'),dict(good,extra=True)):
            with self.subTest(value=value), self.assertRaises(PilotError):
                dispatch.integrations_map([value])

    def test_adopted_different_commit_requires_identical_candidate_tree(self):
        self.gh.accepted['head']['sha'] = 'e' * 40
        self.gh.reviews[0]['commit_id'] = 'e' * 40
        self.admit(state(published()))
        self.gh.trees['e' * 40] = '0' * 40
        with self.assertRaisesRegex(PilotError, 'candidate tree'):
            self.admit(state(published()))

    def test_missing_wrong_head_bot_or_owner_review_does_not_approve(self):
        cases = [[], [dict(self.gh.reviews[0], commit_id='0' * 40)],
                 [dict(self.gh.reviews[0], user={'login': 'moogly88', 'type': 'Bot'})],
                 [dict(self.gh.reviews[0], user={'login': REPOSITORY.split('/')[0], 'type': 'User'})],
                 [dict(self.gh.reviews[0], state='DISMISSED')]]
        for reviews in cases:
            self.gh.reviews = reviews
            with self.subTest(reviews=reviews), self.assertRaises(PilotError):
                self.admit(state(published()))

    def test_later_requested_changes_or_dismissal_invalidates_old_approval(self):
        original = deepcopy(self.gh.reviews[0])
        for outcome in ('CHANGES_REQUESTED', 'DISMISSED'):
            self.gh.reviews = [original, dict(original, id=2, state=outcome)]
            with self.subTest(outcome=outcome), self.assertRaises(PilotError):
                self.admit(state(published()))

    def test_formal_review_by_pr_author_is_not_independent(self):
        self.gh.accepted['user']['login'] = 'moogly88'
        with self.assertRaisesRegex(PilotError, 'review account'):
            self.admit(state(published()))

    def test_missing_or_incomplete_review_history_blocks(self):
        self.gh.reviews *= 100
        with self.assertRaisesRegex(PilotError, 'review history|Review history'):
            self.admit(state(published()))

    def test_missing_required_application_check_blocks(self):
        self.gh.checks.pop()
        with self.assertRaisesRegex(PilotError, 'required application/integration checks'):
            self.admit(state(published()))

    def test_failed_skipped_or_pending_latest_required_check_blocks(self):
        original = deepcopy(self.gh.checks[0])
        for change in ({'conclusion': 'failure'}, {'conclusion': 'skipped'},
                       {'status': 'in_progress', 'conclusion': None}):
            self.gh.checks[0] = dict(original, **change)
            with self.subTest(change=change), self.assertRaisesRegex(PilotError, 'GitHub Actions check'):
                self.admit(state(published()))

    def test_old_generated_skips_do_not_hide_latest_success_or_failure(self):
        latest = deepcopy(self.gh.checks[0])
        self.gh.checks += [dict(latest, id=1, conclusion='skipped'),
            dict(latest, id=2, name='care-entry-ui', conclusion='skipped')]
        self.admit(state(published()))
        self.gh.checks += [dict(latest, id=1000, conclusion='failure')]
        with self.assertRaisesRegex(PilotError, 'GitHub Actions check'):
            self.admit(state(published()))

    def test_wrong_head_or_app_cannot_supply_passing_check(self):
        original = deepcopy(self.gh.checks[0])
        self.gh.checks[0]['head_sha'] = '0' * 40
        with self.assertRaisesRegex(PilotError, 'check identity'):
            self.admit(state(published()))
        self.gh.checks[0] = dict(original, app={'slug': 'manual-status-app'})
        with self.assertRaisesRegex(PilotError, 'required application/integration checks'):
            self.admit(state(published()))

    def test_manual_status_spoof_does_not_override_real_failed_check(self):
        self.gh.checks[0]['conclusion'] = 'failure'
        self.gh.checks += [dict(self.gh.checks[0], id=1000, conclusion='success',
                               app={'slug': 'manual-status-app'})]
        with self.assertRaisesRegex(PilotError, 'GitHub Actions check'):
            self.admit(state(published()))

    def test_incomplete_paginated_or_invalid_count_check_history_blocks(self):
        original_request = self.gh.request
        for count in (True, 101, len(self.gh.checks) + 1):
            def request(method, path, body=None):
                if '/check-runs?' in path:
                    return {'total_count': count, 'check_runs': deepcopy(self.gh.checks)}
                return original_request(method, path, body)
            with self.subTest(count=count), patch.object(self.gh, 'request', side_effect=request):
                with self.assertRaisesRegex(PilotError, 'check history'):
                    self.admit(state(published()))

    def test_additional_github_action_failure_blocks_even_with_core_green(self):
        self.gh.checks += [dict(self.gh.checks[0], id=1000, name='new-security-check',
                               conclusion='failure')]
        with self.assertRaisesRegex(PilotError, 'GitHub Actions check'):
            self.admit(state(published()))

    def test_merge_must_be_ancestor_of_current_main(self):
        for change in ({'status': 'diverged'}, {'merge_base_commit': {'sha': '0' * 40}},
                       {'base_commit': {'sha': '0' * 40}}):
            self.gh.comparison.update(change)
            with self.subTest(change=change), self.assertRaisesRegex(PilotError, 'ancestor'):
                self.admit(state(published()))

    def test_unresolved_nonpublished_record_blocks_even_if_active_corruptly_missing(self):
        with self.assertRaisesRegex(PilotError, 'Unresolved'):
            self.admit(state({'other@' + 'b' * 40: {'phase': 'coded'}}))


class RecurringSelectionTests(unittest.TestCase):
    def setUp(self):
        self.gh = GitHub()
        self.env = {'SKYCAR_EXECUTOR_ENABLED': 'true', 'SKYCAR_UNATTENDED_ENABLED': 'true',
                    'GITHUB_REPOSITORY': REPOSITORY, 'GITHUB_EVENT_NAME': 'schedule',
                    'GITHUB_REF': 'refs/heads/main', 'GITHUB_SHA': MAIN,
                    'GITHUB_RUN_ATTEMPT': '1', 'GITHUB_RUN_ID': '900'}

    def select(self, configuration=None, value=None, **environment):
        env = dict(self.env, **environment)
        with patch.dict(os.environ, env, clear=True), \
             patch.object(dispatch, 'read_config', return_value=config() if configuration is None else configuration), \
             patch.object(dispatch, 'git', return_value=(MAIN + '\n').encode()), \
             patch.object(dispatch.Ledger, 'load', return_value=('0' * 40, value or state())), \
             patch('executor_pipeline.prepare', return_value=(None, None, 'f' * 64)), \
             patch('executor_unattended.require_execution_environment', return_value={'decision_id': 'D-011'}) as boundary:
            result = dispatch.select_recurring(Path.cwd(), MAIN, PROJECT, self.gh, '900')
            return result, boundary.call_count

    def test_disabled_configuration_is_idle_without_remote_reads(self):
        result, calls = self.select(config(enabled=False))
        self.assertFalse(result['ready']); self.assertEqual(calls, 0)
        self.assertEqual(self.gh.calls, [])

    def test_both_stop_switches_are_required(self):
        for key in ('SKYCAR_EXECUTOR_ENABLED', 'SKYCAR_UNATTENDED_ENABLED'):
            result, calls = self.select(**{key: 'false'})
            self.assertEqual(result['reason'], 'stop_switch'); self.assertEqual(calls, 0)

    def test_registered_fresh_task_derives_exact_request(self):
        result, calls = self.select()
        self.assertEqual(result, {'ready': True, 'reason': 'reviewed_task_ready', 'task': TASK,
            'sha': MAIN, 'fingerprint': 'f' * 64, 'budget_cents': 10, 'project_id': PROJECT})
        self.assertEqual(calls, 1)
        self.assertTrue(all(method == 'GET' for method, _ in self.gh.calls))

    def test_consumed_task_yields_idle_without_authorization_or_model_work(self):
        result, calls = self.select(value=state({TASK + '@' + 'b' * 40: {'phase': 'released'}}))
        self.assertEqual(result['reason'], 'no_unconsumed_registered_task'); self.assertEqual(calls, 0)

    def test_wrong_event_attempt_repository_source_or_run_id_blocks(self):
        for key, bad in [('GITHUB_EVENT_NAME', 'pull_request'), ('GITHUB_RUN_ATTEMPT', '2'),
                         ('GITHUB_REPOSITORY', 'foreign/repo'), ('GITHUB_SHA', 'b' * 40),
                         ('GITHUB_RUN_ID', '901'), ('GITHUB_REF', 'refs/heads/generated')]:
            with self.subTest(key=key), self.assertRaises(PilotError):
                self.select(**{key: bad})

    def test_stale_per_run_authorization_is_not_silently_ignored(self):
        with self.assertRaisesRegex(PilotError, 'explicitly cleared'):
            self.select(SKYCAR_GENERATED_BUILD_ATTESTATION='old D-010 acceptance')

    def test_changed_current_main_blocks(self):
        self.gh.current_main = 'b' * 40
        with self.assertRaisesRegex(PilotError, 'current protected main'):
            self.select()


if __name__ == '__main__':
    unittest.main()
