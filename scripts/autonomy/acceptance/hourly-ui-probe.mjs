import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const tasks = JSON.parse(readFileSync(new URL('./hourly-ui-tasks.json', import.meta.url), 'utf8'));
const check = process.argv[2] === '--check';
const challenges = check ? [] : JSON.parse(readFileSync(0, 'utf8'));
if (!check) assert.equal(challenges.length, 1);
const id = check ? process.argv[3] : challenges[0].case;
assert.ok(Object.hasOwn(tasks, id));
const task = tasks[id];
const source = readFileSync(join(process.env.SKYCAR_CANDIDATE_ROOT || '/workspace', task.path));
const sha256 = createHash('sha256').update(source).digest('hex');
assert.equal(sha256, task.candidate_sha256);
assert.equal(source.toString('utf8').split(task.after).length, 2);
if (!check) {
  const response = {...challenges[0], path: task.path, sha256};
  process.stdout.write(JSON.stringify({version: 1, responses: [response]}));
}
