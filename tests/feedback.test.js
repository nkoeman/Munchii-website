import test from 'node:test';
import assert from 'node:assert/strict';
import {Timestamp} from 'firebase-admin/firestore';
import {createApp} from '../server/app.js';

function environment(projectId){
  const records=new Map(),queries=[];
  const profiles=new Map([['users/u1',{displayName:'Nora',publicUsername:'noracooks',email:'PRIVATE_PROFILE_FIELD'}]]);
  for(let i=0;i<52;i++)records.set(`f${String(i).padStart(2,'0')}`,{userId:i===0?'missing':'u1',reaction:['negative','neutral','positive'][i%3],journeyPoint:i%2?'recipe_created':'cook_mode_completed',inputType:i===0?'reactionOnly':i===1?'voice':'text',feedbackText:i===0?undefined:i===1?'Voice transcript\nSecond line':`Comment ${i}`,createdAt:new Timestamp(1800000000,500+Math.floor(i/2)),contextId:'recipe-1',appVersion:'1.2',buildNumber:'12',language:'nl',platform:'ios',internalData:'PRIVATE_FEEDBACK_FIELD'});
  const snap=(id,data)=>({id,data:()=>data});
  const compare=(a,b)=>b[1].createdAt.seconds-a[1].createdAt.seconds||b[1].createdAt.nanoseconds-a[1].createdAt.nanoseconds||b[0].localeCompare(a[0]);
  const db={doc:path=>({path,get:async()=>snap(path,profiles.get(path))}),getAll:async(...refs)=>refs.map(r=>snap(r.path,profiles.get(r.path))),collection:name=>{
    assert.equal(name,'feedback');let maximum,after;const orders=[];
    const query={orderBy:(field,direction)=>{orders.push([String(field),direction]);return query;},limit:n=>{maximum=n;return query;},startAfter:(time,id)=>{after=[id,{createdAt:time}];return query;},get:async()=>{
      queries.push({orders,maximum,after});const sorted=[...records].sort(compare).filter(record=>!after||compare(record,after)>0);
      return {docs:sorted.slice(0,maximum).map(([id,data])=>snap(id,data))};
    }};return query;
  }};
  const auth={verifyIdToken:async token=>{
    if(token===projectId)return {uid:'admin',email:'nielskoeman@gmail.com',email_verified:true};
    if(token==='nonadmin')return {uid:'other',email:'other@example.com',email_verified:true};
    throw Error('wrong project');
  },getUser:async uid=>({uid,email:uid==='admin'?'nielskoeman@gmail.com':'other@example.com',emailVerified:true,metadata:{creationTime:'now'}})};
  return {records,queries,env:{web:{projectId},enabled:true,allowed:new Set(['nielskoeman@gmail.com']),auth,db}};
}
async function setup(t){
  const dev=environment('dev-id'),prod=environment('prod-id');prod.records.clear();
  const server=createApp({dev:dev.env,prod:prod.env},new Set(['http://localhost:8080'])).listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>new Promise(r=>server.close(r)));
  const request=(path,token='dev-id',options={})=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{...options,headers:{...(token?{Authorization:`Bearer ${token}`}:{})},...options});
  return {dev,prod,request};
}
test('feedback is admin-only, environment-specific and has no write endpoint',async t=>{
  const {dev,request}=await setup(t);
  assert.equal((await request('/dev/feedback',null)).status,401);
  assert.equal((await request('/dev/feedback','nonadmin')).status,403);
  assert.equal((await request('/prod/feedback','dev-id')).status,401);
  assert.equal(dev.queries.length,0);
  assert.deepEqual(await (await request('/prod/feedback','prod-id')).json(),{items:[],next:null});
  const response=await request('/dev/feedback/f01','dev-id',{method:'PATCH',headers:{Authorization:'Bearer dev-id',Origin:'http://localhost:8080','Content-Type':'application/json'},body:JSON.stringify({confirmProject:'dev-id',feedbackText:'changed'})});
  assert.equal(response.status,404);assert.equal(dev.records.get('f01').feedbackText,'Voice transcript\nSecond line');
});
test('feedback pagination is newest-first, preserves nanoseconds/ties and survives deletion',async t=>{
  const {dev,request}=await setup(t);
  const firstResponse=await request('/dev/feedback');assert.equal(firstResponse.status,200);assert.equal(firstResponse.headers.get('cache-control'),'no-store');
  const first=await firstResponse.json();assert.equal(first.items.length,50);assert.equal(first.items[0].id,'f51');assert.equal(first.items[1].id,'f50');
  assert.equal(first.items[0].displayName,'Nora');assert.equal(first.items[0].username,'noracooks');assert(!JSON.stringify(first).includes('PRIVATE_'));
  assert.deepEqual(dev.queries[0].orders,[['createdAt','desc'],['__name__','desc']]);assert.equal(dev.queries[0].maximum,51);
  const cursor=JSON.parse(Buffer.from(first.next,'base64url').toString());assert.equal(cursor.nanoseconds,501);
  dev.records.delete(first.items.at(-1).id);
  const second=await (await request('/dev/feedback?cursor='+encodeURIComponent(first.next))).json();
  assert.deepEqual(second.items.map(f=>f.id),['f01','f00']);assert.equal(second.next,null);assert.equal(second.items[0].inputType,'voice');assert.match(second.items[0].feedbackText,/\nSecond line/);
  assert.equal(second.items[1].displayName,'');assert.equal(second.items[1].userId,'missing');assert.equal(second.items[1].feedbackText,'');
  assert.equal((await request('/prod/feedback?cursor='+first.next,'prod-id')).status,400);
});
test('invalid feedback cursors are rejected before querying; full Unicode messages are retained',async t=>{
  const {dev,request}=await setup(t);
  for(const cursor of ['bad-cursor','!!',Buffer.from(JSON.stringify({projectId:'dev-id',id:'../private',seconds:1,nanoseconds:1})).toString('base64url'),Buffer.from(JSON.stringify({projectId:'dev-id',id:'f1',seconds:1,nanoseconds:1000000000})).toString('base64url')])assert.equal((await request('/dev/feedback?cursor='+encodeURIComponent(cursor))).status,400);
  assert.equal(dev.queries.length,0);
  dev.records.get('f51').feedbackText='😊'.repeat(2000);
  const data=await (await request('/dev/feedback')).json();assert.equal(data.items[0].feedbackText,'😊'.repeat(2000));
});
