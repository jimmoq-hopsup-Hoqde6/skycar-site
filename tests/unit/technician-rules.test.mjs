import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readRulesAgreement, readRulesAgreements, rulesText, TECHNICIAN_RULES } from '../../src/domain/technician/rules.mjs';
import { createRulesHandlers, rulesFault } from '../../src/server/technician/rules-http.mjs';

test('changing a word of the rules needs a new version, so everyone is asked again', () => {
  const words = createHash('sha256').update(rulesText()).digest('hex').slice(0, 16);
  // Changed the rules? Set a new version (today's date) in rules.mjs and put both here.
  assert.deepEqual([TECHNICIAN_RULES.version, words], ['2027-01-02', '8e008c49ad2bc27b']);
});

test('the saved words hold every line the technician sees', () => {
  for (const rule of TECHNICIAN_RULES.rules) for (const line of [rule.title, rule.intro, ...rule.never, rule.broken, ...rule.results, rule.end]) assert.ok(rulesText().includes(line), line);
  assert.ok(rulesText().endsWith(TECHNICIAN_RULES.agree));
});

test('only a real date counts as agreed', () => {
  assert.equal(readRulesAgreement({ agreed_at: null }).agreed_at, null);
  for (const bad of [null, {}, { agreed_at: 'yes' }, { agreed_at: true }]) assert.throws(() => readRulesAgreement(bad));
  assert.throws(() => readRulesAgreements([{ agreed_at: null }]));
});

test('agreeing needs the version on the page, this account and the same site', async () => {
  const calls = [], account = '11111111-1111-4111-8111-111111111111', at = '2027-01-02T00:00:00Z';
  const handlers = createRulesHandlers({
    read: async () => ({ account, data: { agreed_at: null } }), agree: async who => { calls.push(who); return { account, data: { agreed_at: at } }; },
    list: async () => { throw rulesFault('FORBIDDEN'); },
  }, { logger: { info() {}, error() {} } });
  const post = (body, { origin = 'https://skycar.test', who = account } = {}) => handlers.agree(new Request('https://skycar.test/api', { method: 'POST', headers: { origin, 'content-type': 'application/json', ...(who && { 'x-skycar-account': who }) }, body: JSON.stringify(body) }));
  const version = TECHNICIAN_RULES.version;
  assert.equal((await post({ version: '2020-01-01' })).status, 409);
  assert.equal((await post({})).status, 400);
  assert.equal((await post({ version }, { who: null })).status, 400);
  assert.equal((await post({ version }, { origin: 'https://evil.test' })).status, 403);
  assert.deepEqual(calls, []);
  const saved = await post({ version });
  assert.equal(saved.status, 200); assert.equal((await saved.json()).data.agreed_at, at); assert.deepEqual(calls, [account]);
  assert.equal((await handlers.read(new Request('https://skycar.test/api'))).headers.get('x-skycar-account'), account);
  assert.equal((await handlers.list(new Request('https://skycar.test/api'))).status, 403);
});
