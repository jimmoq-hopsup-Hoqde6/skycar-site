"""Fixed issue #140 task; candidate production must equal the reviewed transformation."""
import hashlib
import json
from pathlib import Path
from bounded_coding_pilot import PilotError, TaskSpec

TASK_ID = 'auth-workspace-landing-v1'
ISSUE = 140
RECORD = json.loads((Path(__file__).with_name('workspace-transform.json')).read_text())
PRODUCTION = tuple(RECORD['production'])
WRITE_PATHS = (*PRODUCTION, 'tests/unit/auth-http.test.mjs')
READ_PATHS = (*WRITE_PATHS, 'src/server/http/request-origin.mjs', 'src/server/http/api-boundary.mjs',
              'src/server/supabase/server.ts', 'src/server/auth/routes.ts')
TEST_COMMAND = ('node', '--test', 'tests/unit/auth-http.test.mjs')
PROMPT = '''Implement the exact independently reviewed workspace routing transformation for Skycar issue #140.
The following JSON maps production paths to their FULL exact required UTF-8 content. Copy these
production changes exactly; do not add instrumentation, formatting, extra code or alternate logic.
''' + json.dumps(RECORD['production'], sort_keys=True) + '''
Retain all existing auth tests; add regressions for default customer/technician/admin workspaces,
verified session/account binding, session-scoped role queries, known-role precedence, malformed
roles and provider failure redaction. Preserve safe explicit returns and unsafe-return rejection
before provider work. Do not change permissions, roles, schema, dependencies or other files.
Run node --test tests/unit/auth-http.test.mjs. No installs, credentials, network or delegation.
Write /workspace/outputs/changes.json as exactly {"task_id":"auth-workspace-landing-v1",
"files":[{"path":"relative/path","content":"complete UTF-8 file content"}]}, containing all
four writable files and no others. Return a short test report separately.
'''
WORKSPACE = TaskSpec(TASK_ID, READ_PATHS, WRITE_PATHS, PROMPT)


def require_production_baseline(original):
    for path, digest in RECORD['baseline_sha256'].items():
        if hashlib.sha256(original[path]).hexdigest() != digest:
            raise PilotError('Workspace production baseline requires independent task review')


def require_production_change(original, files):
    require_production_baseline(original)
    for path, content in RECORD['production'].items():
        if files[path] != content:
            raise PilotError('Workspace production differs from the exact reviewed transformation')

    test_path = WRITE_PATHS[-1]
    if not files[test_path].startswith(original[test_path].decode()):
        raise PilotError('Workspace candidate must retain every existing auth test unchanged')
