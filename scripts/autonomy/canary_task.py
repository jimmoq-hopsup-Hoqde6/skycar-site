"""Closed documentation-only canary. It proves plumbing, never app functionality."""
from bounded_coding_pilot import PilotError, TaskSpec

TASK_ID = 'month-one-handoff-v1'
ISSUE = 151
DOCUMENT = 'docs/autonomy/tasks/month-one-canary.md'
BASELINE = '# Skycar month-one canary handoff\n\nStatus: pending unattended draft-only canary.\n'
EXPECTED = '''# Skycar month-one canary handoff

Task: month-one-handoff-v1
Purpose: Verify unattended draft-only delivery plumbing.

## Next preparation tasks

- M1-P01: Refresh the current source and reconcile existing work.
- M1-Q01: Update the evidence and regression matrix.
- M1-A05: Compile only reviewed, ready executable assignments.

## Boundaries

This canary changes documentation only, not application behavior.
This document does not approve paid execution.
No merge, deployment, payment, role change or customer message is authorized.
AI review does not replace independent human approval.
'''
READ_PATHS = WRITE_PATHS = (DOCUMENT,)
TEST_COMMAND = ('node', '/acceptance/canary-probe.mjs', '--check')
PROMPT = '''Complete the bounded Skycar unattended-delivery plumbing canary for issue #151.
This is documentation only; do not implement or claim a product feature.
Replace docs/autonomy/tasks/month-one-canary.md with the exact following UTF-8
text, including the final newline. No edits to any other path are permitted.
''' + EXPECTED + '''
The controller validates the exact bytes in a credential-free, network-disabled
container. Do not run installations, network, shell commands or delegation.
Write /workspace/outputs/changes.json as exactly {"task_id":"month-one-handoff-v1",
"files":[{"path":"docs/autonomy/tasks/month-one-canary.md","content":"complete exact text"}]}.
No credentials, external tools, publication, approval, merge or deployment.
'''
CANARY = TaskSpec(TASK_ID, READ_PATHS, WRITE_PATHS, PROMPT)


def require_production_baseline(original):
    if (type(original) is not dict or set(original) != set(READ_PATHS)
            or original.get(DOCUMENT) != BASELINE.encode('utf-8')):
        raise PilotError('Canary baseline changed; a new reviewed task is required')


def require_production_change(original, files):
    require_production_baseline(original)
    if type(files) is not dict or files != {DOCUMENT: EXPECTED}:
        raise PilotError('Canary must contain only the exact reviewed documentation change')
