import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// 20270208090000: news from Skycar to its technicians.
export function verifyTechnicianNews({ sql, quote }) {
  const q = value => `${quote(value)}::uuid`;
  const service = statement => `begin;set local role service_role;${statement};commit;`;
  const run = statement => sql(service(statement)).split('\n').filter(Boolean).at(-1);
  const reject = (statement, code) => assert.throws(() => sql(service(statement)), error => `${error.message}\n${error.stderr ?? ''}`.includes(code), code);

  for (const role of ['anon', 'authenticated']) {
    for (const action of ['select', 'insert', 'update', 'delete']) assert.equal(sql(`select has_table_privilege('${role}','public.technician_news','${action}')`), 'f');
    assert.equal(sql(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'technician_news%' and has_function_privilege('${role}',p.oid,'execute')`), '0');
  }
  for (const [postcode, area] of [['5000', 'SA'], ['3000', 'VIC'], ['2000', 'NSW'], ['2600', 'ACT'], ['2620', 'NSW'], ['0800', 'NT'], ['4000', 'QLD'], ['6000', 'WA'], ['7000', 'TAS'], ['0100', '']])
    assert.equal(sql(`select public.technician_news_area('${postcode}')`), area, postcode);

  const admin = randomUUID();
  sql(`insert into auth.users(id) values(${q(admin)});insert into public.user_roles(user_id,role) values(${q(admin)},'admin')`);
  const technician = (service, postcodes) => {
    const user = randomUUID(), expert = randomUUID();
    sql(`insert into auth.users(id) values(${q(user)});insert into public.user_roles(user_id,role) values(${q(user)},'technician');
      insert into public.care_experts(id,business_name,description,services,postcodes,insurance_valid_until) values(${q(expert)},'News reader','Synthetic news technician',array['${service}'],array[${postcodes.map(quote)}],current_date+60);
      insert into public.care_technician_accounts(expert_id,user_id) values(${q(expert)},${q(user)})`);
    return user;
  };
  const adelaide = technician('repair', ['5000', '5169']), border = technician('cleaning', ['3000', '2000']), perth = technician('repair', ['6000']);
  const save = (id, { kind = 'update', audience = 'all', areas = [], title = 'A heading', body = 'Some news', link = null, ends = 'null', actor = admin } = {}) =>
    `select public.technician_news_save(${q(actor)},${q(id)},${quote(kind)},${quote(audience)},array[${areas.map(quote)}]::text[],${quote(title)},${quote(body)},${link ? quote(link) : 'null'},${ends})`;
  const read = user => JSON.parse(run(`select public.technician_news_read(${q(user)})`));
  const titles = user => read(user).posts.map(post => post.title);

  const everyone = randomUUID(), local = randomUUID(), ended = randomUUID(), last = randomUUID();
  run(save(everyone, { title: 'For everyone' }));
  run(save(local, { title: 'Paint supplier', kind: 'discount', audience: 'repair', areas: ['SA', 'VIC'], link: 'https://supplier.example/' }));
  assert.deepEqual(titles(adelaide), ['Paint supplier', 'For everyone']);
  assert.deepEqual(titles(border), ['Paint supplier', 'For everyone'], 'one matching area is enough; the trade is a filter on the page');
  assert.deepEqual(titles(perth), ['For everyone']);
  assert.deepEqual(read(adelaide).services, ['repair']);

  // The same post sent twice is published once, and a change keeps its place.
  const before = read(adelaide).posts.at(-1).published_at;
  run(save(everyone, { title: 'For everyone, changed' }));
  assert.deepEqual(titles(adelaide), ['Paint supplier', 'For everyone, changed']);
  assert.equal(read(adelaide).posts.at(-1).published_at, before);

  const today = "(clock_timestamp() at time zone 'Australia/Adelaide')::date";
  run(save(ended, { title: 'Ended', ends: `${today}-1` }));
  run(save(last, { title: 'Last day', ends: today }));
  assert.deepEqual(titles(perth), ['Last day', 'For everyone, changed']);
  assert.equal(JSON.parse(run(`select public.technician_news_list(${q(admin)})`)).length, 4, 'staff still see the ended one');

  for (const bad of [{ kind: 'gossip' }, { audience: 'paint' }, { areas: ['Adelaide'] }, { title: ' ' }, { body: 'x'.repeat(1501) }, { link: 'http://supplier.example' }, { link: 'javascript:alert(1)' }]) reject(save(randomUUID(), bad), 'VALIDATION_FAILED');
  reject(save(randomUUID(), { actor: adelaide }), 'FORBIDDEN');
  reject(`select public.technician_news_list(${q(adelaide)})`, 'FORBIDDEN');
  reject(`select public.technician_news_remove(${q(adelaide)},${q(local)})`, 'FORBIDDEN');
  reject(`select public.technician_news_read(${q(admin)})`, 'FORBIDDEN');

  run(`select public.technician_news_remove(${q(admin)},${q(local)})`);
  run(`select public.technician_news_remove(${q(admin)},${q(local)})`);
  assert.ok(!titles(adelaide).includes('Paint supplier'));
  reject(save(local), 'NOT_FOUND');
  reject(`select public.technician_news_remove(${q(admin)},${q(randomUUID())})`, 'NOT_FOUND');
  assert.equal(sql(`select string_agg(action,',' order by id) from public.audit_events where resource_id=${quote(local)}`), 'technician_news.save,technician_news.remove');

  sql(`update public.care_technician_accounts set active=false where user_id=${q(perth)}`);
  reject(`select public.technician_news_read(${q(perth)})`, 'FORBIDDEN');
}
