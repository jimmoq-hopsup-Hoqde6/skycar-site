"""Closed copy correction for the technician availability form, issue 101."""
import hashlib
import json
import uuid

from bounded_coding_pilot import PilotError, TaskSpec

TASK_ID = 'technician-dated-hours-guidance-v1'
ISSUE = 101
PATH = 'src/features/technician/availability.tsx'
BASE_SHA256 = 'd62d0c7a061fe98f637a6d2c8c4d4dc609eb40c75a1ac73220d4bbfe3777da3d'
RESULT_SHA256 = 'a69d54173a14122966aa6a327333614a7c01c9bb916d56f6868b57b547d8dc6d'
OLD = 'An exception replaces that Adelaide date. A closed day publishes no hours. This screen sends one replacement window per date.'
NEW = ('Set different hours for one Adelaide date. Choose “Closed that day” to publish no hours. '
       'Saving the existing hours keeps all saved windows. Editing the first window replaces them with that window.')
CASES = ('dated_hours_guidance',)
TEST_COMMAND = ('node', '/acceptance/availability-guidance.mjs', '--check')
PROMPT = (f'Correct the Dated exceptions help on the technician availability form for issue #{ISSUE}. '
          f'In {PATH}, replace this paragraph exactly once:\n{OLD}\nwith:\n{NEW}\n'
          'Keep every other byte and all booking, offset, and availability logic intact. '
          'Write /workspace/outputs/changes.json with exactly one complete UTF-8 file, using '
          f'{{"task_id":"{TASK_ID}","files":[{{"path":"{PATH}","content":"complete file"}}]}}. '
          'The trusted controller will check the candidate separately. No installs or external calls.')
SPEC = TaskSpec(TASK_ID, (PATH,), (PATH,), PROMPT)


def require_production_baseline(original):
    if (set(original) != {PATH} or hashlib.sha256(original[PATH]).hexdigest() != BASE_SHA256
            or original[PATH].count(OLD.encode()) != 1):
        raise PilotError('Technician availability baseline changed; review the task again')


def require_production_change(original, files):
    require_production_baseline(original)
    if files != {PATH: original[PATH].decode().replace(OLD, NEW, 1)}:
        raise PilotError('Only the reviewed dated-hours paragraph may change')


def challenges():
    return [{'case': CASES[0], 'nonce': uuid.uuid4().hex}]


def verify_responses(expected, observed):
    wanted = {'version': 1, 'responses': [dict(expected[0], path=PATH, text=NEW, sha256=RESULT_SHA256)]}
    if (type(observed) is not dict or type(observed.get('version')) is not int or observed != wanted):
        raise PilotError('Technician guidance observation differs from the reviewed file')
    return {'cases_passed': list(CASES),
            'responses_sha256': hashlib.sha256(json.dumps(observed, sort_keys=True).encode()).hexdigest()}
