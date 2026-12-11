import test from 'node:test';
import assert from 'node:assert/strict';
import {Timestamp} from 'firebase-admin/firestore';
import {authorize,cookPatch,reportPatch,documentId} from '../server/policy.js';
import {createApp} from '../server/app.js';
import {loadEnvironments} from '../server/firebase.js';

const emails=new Set(['nielskoeman@gmail.com','davidmarkusse@hotmail.com']);
const claims={uid:'admin',email:'nielskoeman@gmail.com',email_verified:true};
const current={uid:'admin',email:claims.email,emailVerified:true,disabled:false};
const authFor=(tokenClaims=claims,user=current)=>({verifyIdToken:async(token,revoked)=>{assert.equal(revoked,true);return tokenClaims;},getUser:async()=>user});
test('only the two verified admin emails are accepted',async()=>{
  for(const email of emails) assert.equal((await authorize(authFor({...claims,email},{...current,email}),emails,'valid')).uid,'admin');
  await assert.rejects(authorize(authFor(),emails,null),{status:401});
  await assert.rejects(authorize(authFor({...claims,email:'other@example.com'}),emails,'valid'),{status:403});
  await assert.rejects(authorize(authFor({...claims,email_verified:false}),emails,'valid'),{status:403});
  await assert.rejects(authorize(authFor(claims,{...current,email:'other@example.com'}),emails,'valid'),{status:403});
  await assert.rejects(authorize(authFor(claims,{...current,disabled:true}),emails,'valid'),{status:403});
  await assert.rejects(authorize(authFor(claims,{...current,emailVerified:false}),emails,'valid'),{status:403});
  await assert.rejects(authorize({...authFor(),verifyIdToken:async()=>{throw Error('revoked');}},emails,'valid'),{status:401});
});
test('configuration fails closed and rejects project overlap and emulator overrides',()=>{
  const envs=loadEnvironments({});assert.equal(envs.dev.enabled,false);assert.equal(envs.prod.enabled,false);
  assert.throws(()=>loadEnvironments({FIREBASE_DEV_PROJECT_ID:'same',FIREBASE_PROD_PROJECT_ID:'same'}));
  assert.throws(()=>loadEnvironments({FIREBASE_AUTH_EMULATOR_HOST:'localhost:9099'}));
});
test('IDs cannot escape a document path',()=>{
  for(const id of ['', '../x','a/b','..','x\ny', 'x'.repeat(129)]) assert.throws(()=>documentId(id),{status:400});
  assert.equal(documentId('user-123'),'user-123');
});
const cook={accountType:'munchiiCook',isVerified:true,isActive:true,specialties:[' Italian ','Pasta']};
test('Cook promotion preserves counts, priorities and unrelated profile data',()=>{
  const patch=cookPatch({...cook,admin:true,cookFollowerCount:0},{displayName:' Chef ',username:'@Cook',cookFollowerCount:17,cookPriority:9});
  assert.equal(patch.accountType,'munchiiCook');assert.equal(patch.displayNameLowercase,'chef');
  assert.deepEqual(patch.specialtiesNormalized,['italian','pasta']);
  assert(!('cookFollowerCount' in patch));assert(!('cookPriority' in patch));assert(!('admin' in patch));
  assert.equal(cookPatch({...cook,accountType:'regular'},{}).isVerified,false);
  assert.throws(()=>cookPatch({...cook,specialties:['']},{}),{status:400});
  assert.throws(()=>cookPatch({...cook,isVerified:'true'},{}),{status:400});
});
const now=Timestamp.fromMillis(100000), createdAt=Timestamp.fromMillis(1000);
const followUp={status:'resolved',note:'Reviewed and contacted the reporter.',assignee:'admin'};
test('report closure uses existing statuses and preserves the retention clock',()=>{
  const patch=reportPatch(followUp,{status:'open',createdAt},'admin',now);
  assert.equal(patch.closedAt,now);assert.equal(patch.adminFollowUp.updatedBy,'admin');
  assert.throws(()=>reportPatch(followUp,{status:'resolved',createdAt,closedAt:now},'admin',now),{status:409});
  assert.throws(()=>reportPatch(followUp,{status:'open'},'admin',now),{status:409});
  assert.throws(()=>reportPatch({...followUp,note:''},{status:'open',createdAt},'admin',now),{status:400});
  assert.throws(()=>reportPatch({...followUp,assignee:'stranger'},{status:'open',createdAt},'admin',now),{status:400});
  assert(!('closedAt' in reportPatch({...followUp,status:'open'},{status:'open',createdAt},'admin',now)));
});

function fixture() {
  const writes=[];
  const records=new Map([
    ['users/u1',{displayName:'Cook',cookFollowerCount:22,cookPriority:5}],
    ['reports/r1',{status:'open',createdAt}]
  ]);
  const stamp=Timestamp.fromMillis(1000);
  const snapshot=path=>({exists:records.has(path),id:path.split('/').at(-1),data:()=>records.get(path),updateTime:stamp});
  const db={doc:path=>({path}),getAll:async(...refs)=>refs.map(r=>snapshot(r.path)),runTransaction:async fn=>fn({get:async ref=>snapshot(ref.path),update:(ref,patch)=>writes.push({path:ref.path,patch})})};
  const user={uid:'u1',email:'cook@example.com',metadata:{creationTime:'2026-01-01'},passwordHash:'NEVER_RETURN',customClaims:{secret:'NEVER_RETURN'},disabled:false};
  const auth={...authFor(),verifyIdToken:async(token,revoked)=>{assert(revoked);if(token==='prod-token')throw Error('wrong project');return claims;},listUsers:async()=>({users:[user]})};
  return {writes,records,version:`${stamp.toDate().toISOString()}:${stamp.nanoseconds}`,environments:{dev:{web:{projectId:'dev-id'},enabled:true,allowed:emails,auth,db},prod:{web:{projectId:'prod-id'},enabled:false,allowed:emails}}};
}
async function serve(t,fixture) {
  const server=createApp(fixture.environments,new Set(['http://localhost:8080'])).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return (path,options={})=>fetch(`http://127.0.0.1:${server.address().port}${path}`,options);
}
const headers={Authorization:'Bearer dev-token','Content-Type':'application/json',Origin:'http://localhost:8080'};
test('HTTP authentication, project isolation, missing configuration and safe projection',async t=>{
  const f=fixture(), request=await serve(t,f);
  for(const route of ['users','reports','blocks']) assert.equal((await request('/dev/'+route)).status,401);
  assert.equal((await request('/dev/session',{headers:{Authorization:'Bearer prod-token'}})).status,401);
  assert.equal((await request('/prod/session',{headers})).status,503);
  assert.equal((await request('/other/session',{headers})).status,404);
  const response=await request('/dev/users',{headers});assert.equal(response.status,200);
  const data=await response.json();assert.equal(data.items[0].id,'u1');assert(!JSON.stringify(data).includes('NEVER_RETURN'));
  const config=await (await request('/config')).json();assert(!('allowed' in config.dev));assert(!('auth' in config.dev));
});
test('HTTP mutations require origin, project confirmation, current version and live profile',async t=>{
  const f=fixture(), request=await serve(t,f);
  const body={...cook,confirmProject:'dev-id',version:f.version};
  const patch=(b=body,h=headers)=>request('/dev/users/u1/cook',{method:'PATCH',headers:h,body:JSON.stringify(b)});
  assert.equal((await patch(body,{...headers,Origin:'https://evil.example'})).status,403);
  assert.equal((await patch({...body,confirmProject:'prod-id'})).status,400);
  assert.equal((await patch({...body,version:'stale'})).status,409);
  assert.equal(f.writes.length,0);
  assert.equal((await patch()).status,200);assert.equal(f.writes.length,1);
  assert(!('cookFollowerCount' in f.writes[0].patch));
  f.records.set('accountDeletionJobs/u1',{});
  assert.equal((await patch()).status,409);
});
test('HTTP report updates are version checked and reject reopening',async t=>{
  const f=fixture(), request=await serve(t,f);
  const patch=()=>request('/dev/reports/r1',{method:'PATCH',headers,body:JSON.stringify({...followUp,version:f.version,confirmProject:'dev-id'})});
  assert.equal((await patch()).status,200);assert.equal(f.writes[0].patch.status,'resolved');
  assert(f.writes[0].patch.closedAt instanceof Timestamp);
  f.records.set('reports/r1',{status:'resolved',createdAt,closedAt:now});
  assert.equal((await patch()).status,409);assert.equal(f.writes.length,1);
});
