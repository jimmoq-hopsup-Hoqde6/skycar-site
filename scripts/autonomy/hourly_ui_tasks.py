"""Two reviewed single-file changes for the customer/technician hourly trial."""
import hashlib
import json
from pathlib import Path
import uuid

from bounded_coding_pilot import PilotError, TaskSpec

PROBE = 'hourly-ui-probe.mjs'


class ReviewedEdit:
    def __init__(self, task_id, record):
        self.task_id = task_id
        self.path = record['path']
        self.ISSUE = record['issue']
        self.title = record['title']
        self.before = record['before']
        self.after = record['after']
        self.baseline = record['baseline_sha256']
        self.candidate = record['candidate_sha256']
        self.CASES = (task_id,)
        self.TEST_COMMAND = ('node', '/acceptance/' + PROBE, '--check', task_id)
        prompt = (f'{self.title} on issue #{self.ISSUE}. In {self.path} replace the following '
                  f'exact text once:\n{self.before}\nwith:\n{self.after}\nKeep every other byte. '
                  'Write /workspace/outputs/changes.json with exactly one complete UTF-8 file: '
                  f'{{"task_id":"{task_id}","files":[{{"path":"{self.path}","content":"complete file"}}]}}.')
        self.SPEC = TaskSpec(task_id, (self.path,), (self.path,), prompt)

    def require_production_baseline(self, original):
        if (set(original) != {self.path} or hashlib.sha256(original[self.path]).hexdigest() != self.baseline
                or original[self.path].count(self.before.encode()) != 1):
            raise PilotError('The reviewed UI baseline has changed')

    def require_production_change(self, original, files):
        self.require_production_baseline(original)
        candidate = original[self.path].decode().replace(self.before, self.after, 1)
        if files != {self.path: candidate} or hashlib.sha256(candidate.encode()).hexdigest() != self.candidate:
            raise PilotError('Candidate differs from the reviewed UI change')

    def challenges(self):
        return [{'case': self.task_id, 'nonce': uuid.uuid4().hex}]

    def verify_responses(self, expected, observed):
        challenge, = expected
        result = {'version': 1, 'responses': [{**challenge, 'path': self.path, 'sha256': self.candidate}]}
        if (challenge['case'] != self.task_id or type(observed) is not dict
                or type(observed.get('version')) is not int or observed != result):
            raise PilotError('UI observation differs from the reviewed task or challenge')
        digest = hashlib.sha256(json.dumps(observed, sort_keys=True).encode()).hexdigest()
        return {'cases_passed': list(self.CASES), 'responses_sha256': digest}


manifest = Path(__file__).with_name('acceptance') / 'hourly-ui-tasks.json'
TASKS = {task_id: ReviewedEdit(task_id, record) for task_id, record in json.loads(manifest.read_bytes()).items()}
