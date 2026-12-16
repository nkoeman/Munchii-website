import test from 'node:test';import assert from 'node:assert/strict';
import {recipeOperation} from '../server/recipes.js';
function request(data={}){return {body:{authorId:'cook',rawText:'Pasta',language:'en',confirmProject:'dev-id',...data},get:()=> 'Bearer admin-token',environment:{web:{projectId:'dev-id'},db:{doc:()=>({get:async()=>({get:key=>({accountType:'munchiiCook',isVerified:true,isActive:true}[key])})})}}};}
test('recipe parser forwards admin identity, selected Cook and text only',async()=>{
  let received;await recipeOperation('adminParseRecipe',async(url,options)=>{received={url,options};return {ok:true,status:200,json:async()=>({result:{title:'Pasta'}})};})(request(),{json:data=>assert.equal(data.title,'Pasta')});
  assert.equal(received.url,'https://europe-west1-dev-id.cloudfunctions.net/adminParseRecipe');assert.equal(received.options.headers.Authorization,'Bearer admin-token');assert.deepEqual(JSON.parse(received.options.body),{data:{authorId:'cook',rawText:'Pasta',language:'en'}});
});
test('recipe proxy rejects non-verified authors before forwarding',async()=>{
  const req=request();req.environment.db.doc=()=>({get:async()=>({get:()=>false})});await assert.rejects(recipeOperation('adminPublishRecipe',()=>{throw Error('must not call');})(req,{}),{status:400});
});
test('OCR forwards only the image and explicit Google action to the selected project',async()=>{
  let received;await recipeOperation('adminExtractRecipeText',async(url,options)=>{received={url,options};return {ok:true,status:200,json:async()=>({result:{text:'½ tsp salt'}})};})(request({image:'scan-base64',confirmGoogleVision:true,endpoint:'https://untrusted.example'}),{json:data=>assert.equal(data.text,'½ tsp salt')});
  assert.equal(received.url,'https://europe-west1-dev-id.cloudfunctions.net/adminExtractRecipeText');assert.equal(received.options.headers.Authorization,'Bearer admin-token');assert.deepEqual(JSON.parse(received.options.body),{data:{authorId:'cook',image:'scan-base64',confirmGoogleVision:true}});
});
test('consent proxy cannot forward a forged actor or Cook consent receipt',async()=>{
  let body;await recipeOperation('adminRecipeConsent',async(url,options)=>{assert.equal(url,'https://europe-west1-dev-id.cloudfunctions.net/adminRecipeConsent');body=JSON.parse(options.body);return {ok:true,status:200,json:async()=>({result:{adminGranted:true,cookGranted:false}})};})(request({action:'grant',version:'1.0',uid:'cook',grantedAt:'forged',provider:'other'}),{json:()=>{}});
  assert.deepEqual(body,{data:{authorId:'cook',action:'grant',version:'1.0'}});
});
test('missing deployment and moderation failures remain actionable',async()=>{
  await assert.rejects(recipeOperation('adminParseRecipe',async()=>({status:404}))(request(),{}),{status:503});
  await assert.rejects(recipeOperation('adminPublishRecipe',async()=>({status:400,ok:false,json:async()=>({error:{message:'Photo rejected by moderation.'}})}))(request(),{}),{status:422,message:'Photo rejected by moderation.'});
  await assert.rejects(recipeOperation('adminPublishRecipe',async()=>({status:500,ok:false,json:async()=>({error:{message:'Internal failure.'}})}))(request(),{}),{status:502});
});
