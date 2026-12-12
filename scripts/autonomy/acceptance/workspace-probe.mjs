// Observations only; trusted Python checks these after byte-exact production validation.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const root = process.env.SKYCAR_CANDIDATE_ROOT || '/workspace';
const {createAuthHandlers} = await import(pathToFileURL(root + '/src/server/auth/http.mjs'));
const input = JSON.parse(readFileSync(0, 'utf8'));
const responses = [];
for (const item of input) {
  const calls = [];
  const detail = 'SENSITIVE-PROVIDER-DETAIL';
  const client = {
    auth: {
      async signInWithPassword() {
        calls.push(['signIn']);
        return {data:{user:{id:item.user}}, error:item.case === 'sign_in_rejected' ? new Error(detail) : null};
      },
      async getUser() {
        calls.push(['getUser']);
        if (item.case === 'session_throw') throw new Error(detail);
        return {error:item.case === 'session_error' ? new Error(detail) : null,
          data:{user:item.case === 'session_missing' ? null : {id:
            item.case === 'session_invalid' ? 'invalid' : item.case === 'session_mismatch' ? item.other : item.user}}};
      },
    },
    from(table) {
      calls.push(['from',table]);
      return {select(fields) {
        calls.push(['select',fields]);
        return {async eq(column,user) {
          calls.push(['eq',column,user]);
          if (item.case === 'role_throw' || item.case === 'explicit_with_role_failure') throw new Error(detail);
          let data = Array.isArray(item.roles) ? item.roles.map(role => ({user_id:item.user,role})) : item.roles;
          if (item.case === 'foreign_row') data = [{user_id:item.other,role:'admin'}];
          if (item.case === 'null_row') data = [null];
          if (item.case === 'missing_role') data = [{user_id:item.user}];
          if (item.case === 'rows_not_array') data = {role:'admin'};
          if (item.case === 'too_many_rows') data = Array.from({length:101},()=>({user_id:item.user,role:'customer'}));
          return {data,error:item.case === 'role_error' ? new Error(detail) : null};
        }};
      }};
    },
  };
  const logs = [];
  const handler = createAuthHandlers({connect:async()=>client}, {logger:{info(v){logs.push(v)},error(v){logs.push(v)}}});
  const body = {email:'synthetic@example.test',password:'synthetic-password'};
  if ('next' in item) body.next = item.next;
  const response = await handler.signIn(new Request('http://localhost/api/v1/auth/sign-in',{
    method:'POST',headers:{origin:'http://localhost','content-type':'application/json'},body:JSON.stringify(body)}));
  if (logs.some(v=>v.includes(detail)||v.includes('synthetic-password'))) throw new Error('Log redaction failed');
  responses.push({case:item.case,nonce:item.nonce,calls,status:response.status,
    headers:{cache:response.headers.get('Cache-Control'),vary:response.headers.get('Vary')},body:await response.json()});
}
process.stdout.write(JSON.stringify({version:1,responses}));
