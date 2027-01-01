import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readRulesAgreement, readRulesAgreements, rulesText, TECHNICIAN_RULES } from '../../src/domain/technician/rules.mjs';

// 20270228090000_care_technician_rules.sql: which version of the rules each technician agreed to, when, and the exact words.
export function verifyTechnicianRules({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const json = statement => JSON.parse(sql(service(statement)).split('\n').filter(Boolean).at(-1));
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql(`select has_table_privilege('${role}','public.care_technician_rule_agreements','select')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'care_technician_rules%' and has_function_privilege('${role}',p.oid,'execute')`), '0');
  }
  const person = role => { const id = randomUUID(); sql(`insert into auth.users(id) values(${q(id)});delete from public.user_roles where user_id=${q(id)};insert into public.user_roles(user_id,role) values(${q(id)},${quote(role)})`); return id; };
  const technician = name => { const user = person('technician'), expert = randomUUID();
    sql(`insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},${quote(name)},'Synthetic rules technician',array['repair'],array['5175'],current_date+60);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`); return { user, expert }; };
  const agree = (user, version = TECHNICIAN_RULES.version, words = rulesText()) => `select public.care_technician_rules_agree(${q(user)},${quote(version)},${quote(words)})`;
  const own = (user, version = TECHNICIAN_RULES.version) => `select public.care_technician_rules_own(${q(user)},${quote(version)})`;

  const tech = technician('Rules Repairs'), other = technician('Rules Waiting'), applicant = person('customer'), admin = person('admin');
  assert.equal(readRulesAgreement(json(own(tech.user))).agreed_at, null);
  const first = json(agree(tech.user)).agreed_at;
  assert.equal(json(agree(tech.user)).agreed_at, first, 'agreeing twice keeps the first date');
  assert.equal(json(own(tech.user)).agreed_at, first);
  assert.equal(sql(`select wording from public.care_technician_rule_agreements where user_id=${q(tech.user)}`), rulesText());
  assert.equal(sql(`select count(*) from public.audit_events where action='care.technician_rules_agreed' and actor_user_id=${q(tech.user)}`), '1');
  // New rules are asked again, and the old agreement stays.
  assert.equal(json(own(tech.user, '2099-01-01')).agreed_at, null);
  json(agree(tech.user, '2099-01-01'));
  assert.equal(sql(`select count(*) from public.care_technician_rule_agreements where user_id=${q(tech.user)}`), '2');

  // An applicant agrees before they are a technician; staff and strangers can't.
  assert.ok(json(agree(applicant)).agreed_at);
  reject(own(applicant), 'FORBIDDEN'); reject(agree(admin), 'FORBIDDEN'); reject(agree(randomUUID()), 'FORBIDDEN');
  reject(agree(other.user, 'soon'), 'check constraint'); reject(agree(other.user, TECHNICIAN_RULES.version, 'yes'), 'check constraint');

  const list = actor => `select public.care_technician_rules_list(${q(actor)},${quote(TECHNICIAN_RULES.version)})`;
  reject(list(tech.user), 'FORBIDDEN');
  const mine = readRulesAgreements(json(list(admin))).filter(item => [tech.expert, other.expert].includes(item.expert_id));
  assert.deepEqual(mine.map(item => [item.business_name, item.agreed_at !== null]), [['Rules Waiting', false], ['Rules Repairs', true]], 'those who still have to agree come first');
}
