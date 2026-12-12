"""Closed task dispatch shared by prepare, validation and publisher. No issue-derived prompts."""
from bounded_coding_pilot import PilotError
import technician_tasks as technician
import workspace_task as workspace
import executor_acceptance as technician_acceptance
import workspace_acceptance
import canary_task as canary
import canary_acceptance
import availability_guidance as guidance
import hourly_ui_tasks


def select(task_id):
    if task_id in hourly_ui_tasks.TASKS:
        return hourly_ui_tasks.TASKS[task_id].SPEC
    if task_id == technician.TASK_ID:
        return technician.TECHNICIAN
    if task_id == workspace.TASK_ID:
        return workspace.WORKSPACE
    if task_id == guidance.TASK_ID:
        return guidance.SPEC
    if task_id == canary.TASK_ID:
        return canary.CANARY
    raise PilotError('Task is not in the reviewed registry')


def module(task_id):
    select(task_id)
    if task_id in hourly_ui_tasks.TASKS:
        return hourly_ui_tasks.TASKS[task_id]
    if task_id == guidance.TASK_ID:
        return guidance
    if task_id == canary.TASK_ID:
        return canary
    return workspace if task_id == workspace.TASK_ID else technician


def issue_number(task_id):
    selected = module(task_id)
    return 101 if selected is technician else selected.ISSUE


def approved_issue(issue, task_id=technician.TASK_ID):
    if module(task_id) is technician:
        return technician.approved_issue(issue)
    expected_issue = issue_number(task_id)
    if (type(issue) is not dict or issue.get('number') != expected_issue or 'pull_request' in issue
            or issue.get('state') != 'open' or type(issue.get('labels')) is not list):
        raise PilotError('Expected the open reviewed task issue')
    labels = {x.get('name') for x in issue['labels'] if type(x) is dict and type(x.get('name')) is str}
    if not {'agent-approved', 'skycar-task:' + task_id} <= labels or labels & {
            'production', 'payment', 'customer-data', 'secrets', 'deployment', 'permission-change'}:
        raise PilotError('Task issue lacks explicit reviewed task approval')


def require_production_baseline(original, task_id=technician.TASK_ID):
    return module(task_id).require_production_baseline(original)


def require_production_change(original, files, task_id=technician.TASK_ID):
    return module(task_id).require_production_change(original, files)


def acceptance(task_id):
    selected = module(task_id)
    if task_id in hourly_ui_tasks.TASKS:
        return selected, hourly_ui_tasks.PROBE, selected.TEST_COMMAND
    if selected is guidance:
        return guidance, 'availability-guidance.mjs', guidance.TEST_COMMAND
    if selected is canary:
        return canary_acceptance, 'canary-probe.mjs', canary.TEST_COMMAND
    if selected is workspace:
        return workspace_acceptance, 'workspace-probe.mjs', workspace.TEST_COMMAND
    return technician_acceptance, 'technician-probe.mjs', technician.TEST_COMMAND


def title(task_id):
    if task_id in hourly_ui_tasks.TASKS:
        return hourly_ui_tasks.TASKS[task_id].title
    if module(task_id) is guidance:
        return 'Clarify how dated technician hours are saved'
    if module(task_id) is canary:
        return 'Record month-one draft-only canary handoff'
    return ('Route signed-in accounts to their workspace' if module(task_id) is workspace
            else 'Validate technician command response account')
