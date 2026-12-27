import test from 'node:test';
import assert from 'node:assert/strict';
import {readTechnicianCommand,readTechnicianCommandResult,readOwnTechnicianQuotes,quotePriceCents,quoteInstant,quoteTimeOptions} from '../../src/domain/technician/commands.mjs';
import {readTechnicianDetail} from '../../src/domain/technician/inbox.mjs';
import {createTechnicianHandlers,technicianFault,requireTechnicianAccount} from '../../src/server/technician/http.mjs';
const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',account='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',quoteId='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const payload={scope_summary:'Inspect and repair the visible bumper scratch.',total_price_cents:49500},times={expires_at:'2030-01-01T00:00:00Z',starts_at:'2030-01-02T00:00:00Z',ends_at:'2030-01-02T02:00:00Z'};
const command={action:'quote',payload};const result={id,action:'quote',state:'quotes_ready',quote_id:quoteId,replayed:false};
const quiet={logger:{info(){},error(){}},origin:{environment:'demo',appOrigin:undefined}};
function request(body=command,headers={},path=`/api/v1/technician/jobs/${id}`){return new Request(`http://localhost${path}`,{method:'POST',headers:{origin:'http://localhost','content-type':'application/json','idempotency-key':quoteId,'x-skycar-account':account,...headers},body:typeof body==='string'?body:JSON.stringify(body)});}
test('technician command accepts documented commands and server-owned identity is not client input',()=>{
 assert.equal(readTechnicianCommand(command),command);assert.deepEqual(readTechnicianCommand({action:'decline',payload:{}}),{action:'decline',payload:{}});
 for(const v of [{...command,actor:account},{...command,id},{action:'confirm',payload:{}},{action:'decline',payload:{reason:'x'}},{...command,payload:{...payload,expert_id:account}}])assert.throws(()=>readTechnicianCommand(v));
});
test('quote entry resolves only real device-local times, including half-hour clock changes',()=>{
 const originalZone=process.env.TZ;
 try {
  process.env.TZ='Australia/Adelaide';
  assert.deepEqual(quoteTimeOptions('2027-10-03T02:30'),[]);
  assert.throws(()=>quoteInstant('2027-10-03T02:30'),/skipped/);
  assert.equal(quoteInstant('2027-10-03T03:30'),'2027-10-02T17:00:00.000Z');

  const repeated='2027-04-04T02:30';
  const first='2027-04-03T16:00:00.000Z',second='2027-04-03T17:00:00.000Z';
  assert.deepEqual(quoteTimeOptions(repeated),[first,second]);
  assert.throws(()=>quoteInstant(repeated),/Choose/);
  assert.throws(()=>quoteInstant(repeated,'2027-04-03T18:00:00.000Z'),/Choose/);
  assert.equal(quoteInstant(repeated,first),first);
  assert.equal(quoteInstant(repeated,second),second);
  assert.equal(quoteInstant('2027-04-04T02:30:00+09:30'),second);

  process.env.TZ='Australia/Lord_Howe';
  assert.deepEqual(quoteTimeOptions('2027-04-04T01:45'),['2027-04-03T14:45:00.000Z','2027-04-03T15:15:00.000Z']);
  assert.deepEqual(quoteTimeOptions('2027-10-03T02:15'),[]);
  process.env.TZ='UTC';
  assert.equal(quoteInstant(repeated),'2027-04-04T02:30:00.000Z');
  assert.equal(quoteInstant('2027-04-04T02:30:45.125'),'2027-04-04T02:30:45.125Z');
  assert.deepEqual(quoteTimeOptions('2027-02-30T10:00'),[]);
 } finally {
  if(originalZone===undefined)delete process.env.TZ;
  else process.env.TZ=originalZone;
 }
});
test('a technician’s price is whole cents and never carries a day or time (D-034)',()=>{
 for(const change of [{scope_summary:'short'},{scope_summary:null},{total_price_cents:1.5},{total_price_cents:0},{total_price_cents:100000001},{total_price_cents:79000001},{total_price_cents:'49500'},{expires_at:times.expires_at},{starts_at:times.starts_at},times])assert.throws(()=>readTechnicianCommand({...command,payload:{...payload,...change}}));
 assert.equal(quotePriceCents('495.00'),49500);assert.equal(quotePriceCents('0.01'),1);assert.equal(quotePriceCents('790000.00'),79000000);for(const v of ['0','1.234','1e3','-4','790000.01','1000000.01'])assert.throws(()=>quotePriceCents(v));assert.equal(quoteInstant('2030-01-01T00:00:00Z'),'2030-01-01T00:00:00.000Z');assert.throws(()=>quoteInstant('bad'));
});
test('command result and own quotes cannot expose another identity or malformed data',()=>{
 assert.equal(readTechnicianCommandResult(result,id,'quote'),result);for(const change of [{id:account},{quote_id:null},{action:'decline'},{replayed:'yes'},{state:'scheduled'},{actor_id:account}])assert.throws(()=>readTechnicianCommandResult({...result,...change},id,'quote'));
 const own={id:quoteId,...payload,...times,currency:'AUD',status:'issued'};assert.equal(readOwnTechnicianQuotes([own]).length,1);
 // D-034: no time until the customer has chosen. Never half a time.
 assert.equal(readOwnTechnicianQuotes([{...own,starts_at:null,ends_at:null}]).length,1);for(const half of [{starts_at:null},{ends_at:null},{expires_at:null}])assert.throws(()=>readOwnTechnicianQuotes([{...own,...half}]));
 // D-011: the technician's own pre-GST price is optional (null on legacy quotes) and below the customer total.
 assert.equal(readOwnTechnicianQuotes([{...own,technician_price_cents:39130},{...own,id:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',technician_price_cents:null}]).length,2);for(const v of [0,49500,79000001,'39130',1.5])assert.throws(()=>readOwnTechnicianQuotes([{...own,technician_price_cents:v}]));for(const v of [[own,own],[{...own,submitted_by_technician:account}],[{...own,status:'paid'}],[{...own,currency:'USD'}],Array.from({length:21},()=>own)])assert.throws(()=>readOwnTechnicianQuotes(v));
 const profile={expert_id:account,business_name:'Synthetic Expert',description:'Synthetic repair specialist.',services:['repair'],postcodes:['5000'],insurance_valid_until:'2030-12-31'};
 const detail={profile,job:{id,kind:'guest',vehicle:'Toyota Corolla',service:'repair',description:'Private scratch',postcode:'5000',state:'review',access:'invited',created_at:'2026-10-04T00:00:00Z',appointment:null,contact:null,photos:[]},own_quotes:[own]};assert.equal(readTechnicianDetail(detail,id),detail);
});
test('command passes exact actor-independent body/key/job and returns canonical private success',async()=>{
 let calls=0;const handlers=createTechnicianHandlers({async command(job,key,body,expected){assert.equal(expected,account);assert.equal(job,id);assert.equal(key,quoteId);assert.deepEqual(body,command);calls++;return {account,data:result};}},quiet);
 const response=await handlers.command(request(),id);assert.equal(calls,1);assert.equal(response.status,200);assert.equal(response.headers.get('X-Skycar-Account'),account);assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert.equal(response.headers.get('Vary'),'Cookie');const value=await response.json();assert.deepEqual(value.data,result);assert.equal(value.meta.requestId,response.headers.get('X-Request-Id'));
});
test('invalid origin/content/key/query/body are denied before any mutation',async()=>{
 let calls=0;const handlers=createTechnicianHandlers({async command(){calls++;}},quiet);
 for(const [req,status] of [[request(command,{origin:'https://evil.test'}),403],[request(command,{'sec-fetch-site':'cross-site'}),403],[request(command,{'content-type':'text/plain'}),400],[request(command,{'idempotency-key':'bad'}),400],[request(command,{'x-skycar-account':'bad'}),400],[request(command,{},`/api/v1/technician/jobs/${id}?actor=other`),400],[request('{'),400],[request({...command,actor:account}),400],[request('x'.repeat(16385)),413]]){const response=await handlers.command(req,id);assert.equal(response.status,status);assert.equal(response.headers.get('vary'),'Cookie');}
 assert.equal(calls,0);
});
test('technician command denials/conflicts/unavailability are private and retryable only for infrastructure',async()=>{
 for(const [code,status] of [['UNAUTHENTICATED',401],['FORBIDDEN',403],['NOT_FOUND',404],['INVALID_TRANSITION',409],['IDEMPOTENCY_CONFLICT',409],['EXPERT_UNAVAILABLE',409],['EXPERT_ACCOUNT_REQUIRED',409],['AVAILABILITY_REQUIRED',409],['AVAILABILITY_SLOT_UNAVAILABLE',409],['UNAVAILABLE',503]]){const h=createTechnicianHandlers({async command(){throw technicianFault(code);}},quiet);const response=await h.command(request(),id);assert.equal(response.status,status);const body=await response.json();assert.equal(body.data,undefined);assert.equal(body.error.retryable,status>=500);assert.equal(response.headers.get('cache-control'),'private, no-store');}
});
test('malformed mutation response fails closed while preserving exact retry safety',async()=>{
 for(const v of [{account:'bad',data:result},{account,data:{...result,id:account}},{account,data:{...result,payout:100}}]){const response=await createTechnicianHandlers({async command(){return v;}},quiet).command(request(),id);assert.equal(response.status,503);assert.equal((await response.json()).data,undefined);}
});

test('session account precondition prevents a switched account from writing a previous draft',()=>{
 assert.doesNotThrow(()=>requireTechnicianAccount(account,account));assert.throws(()=>requireTechnicianAccount(quoteId,account),error=>error.status===403&&error.code==='FORBIDDEN');
});

test('start requires empty payload and an exact in-progress result',async()=>{
 const start={action:'start',payload:{}};const data={id,action:'start',state:'in_progress',quote_id:null,replayed:false};
 assert.deepEqual(readTechnicianCommand(start),start);assert.deepEqual(readTechnicianCommandResult(data,id,'start'),data);
 for(const change of [{state:'scheduled'},{quote_id:quoteId},{action:'complete'},{replayed:'false'}])assert.throws(()=>readTechnicianCommandResult({...data,...change},id,'start'));
 for(const payload of [null,[],{expert_id:account},{evidence:[]}])assert.throws(()=>readTechnicianCommand({action:'start',payload}));
 const h=createTechnicianHandlers({async command(job,key,body,expected){assert.equal(expected,account);assert.equal(job,id);assert.equal(key,quoteId);assert.deepEqual(body,start);return {account,data};}},quiet);
 const response=await h.command(request(start),id);assert.equal(response.status,200);assert.deepEqual((await response.json()).data,data);
});

for(const [action,state] of [['quote','quotes_ready'],['decline','review'],['start','in_progress'],['complete','completed']]){
 const body=action==='quote'?command:{action,payload:{}};
 const data={id,action,state,quote_id:action==='quote'?quoteId:null,replayed:false};
 test(`${action} rejects a different returned account before reading success data`,async()=>{
  let calls=0,dataReads=0;
  const handlers=createTechnicianHandlers({async command(job,key,value,expected){
   calls++;assert.equal(job,id);assert.equal(key,quoteId);assert.deepEqual(value,body);assert.equal(expected,account);
   return {account:quoteId,get data(){dataReads++;return data;}};
  }},quiet);
  const response=await handlers.command(request(body),id);
  assert.equal(calls,1);assert.equal(response.status,403);assert.equal(dataReads,0);
  assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert.equal(response.headers.get('Vary'),'Cookie');assert.equal(response.headers.get('X-Skycar-Account'),null);
  const value=await response.json();assert.equal(value.error.code,'FORBIDDEN');assert.equal(value.error.retryable,false);assert.equal(Object.hasOwn(value,'data'),false);
 });
 test(`${action} preserves a valid same-account response`,async()=>{
  const handlers=createTechnicianHandlers({async command(){return {account,data};}},quiet);
  const response=await handlers.command(request(body),id);
  assert.equal(response.status,200);assert.equal(response.headers.get('X-Skycar-Account'),account);assert.equal(response.headers.get('Cache-Control'),'private, no-store');assert.equal(response.headers.get('Vary'),'Cookie');
  const value=await response.json();assert.deepEqual(value.data,data);assert.equal(value.meta.requestId,response.headers.get('X-Request-Id'));
 });
}
