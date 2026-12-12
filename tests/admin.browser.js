import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';

const base=process.env.TEST_BASE_URL || 'http://localhost:8080';
await mkdir('test-results',{recursive:true});
const browser=await chromium.launch();
const errors=[];
try {
  const publicPage=await browser.newPage();
  const requests=[];
  publicPage.on('request',r=>requests.push(r.url()));
  await publicPage.goto(base+'/');
  assert.equal(new URL(publicPage.url()).pathname,'/');
  assert(!requests.some(u=>u.includes('/admin/')||u.includes('googleapis')));
  assert.equal(await publicPage.locator('a[href="/admin"]').count(),0);
  await publicPage.goto(base+'/admin');
  const liveConfig=await(await publicPage.request.get(base+'/admin/api/config')).json();
  await publicPage.locator('#configuration').getByText(liveConfig.dev.enabled?liveConfig.dev.projectId:'Environment unavailable. Firebase configuration is required.').waitFor();
  assert.equal(await publicPage.locator('#email-login').isDisabled(),!liveConfig.dev.enabled);
  await publicPage.screenshot({path:'test-results/admin-unconfigured.png'});
  for(const path of ['/server/index.js','/.env','/package.json','/.secrets/dev.json']) assert.notEqual((await publicPage.request.get(base+path)).status(),200);
  await publicPage.close();

  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  page.on('pageerror',e=>errors.push(e.message));
  const writes=[];
  let conflict=false;
  const users=[{id:'user-1',displayName:'Nora de Vries',email:'nora@example.com',username:'noracooks',createdAt:'2026-12-01T12:00:00Z',lastSignIn:'2026-12-10T12:00:00Z',accountType:'regular',isVerified:false,isActive:true,specialties:[],cookFollowerCount:12,hasProfile:true,version:'v1'},
    {id:'user-2',displayName:'<img src=x onerror=alert(1)>',email:'cook@example.com',username:'weeknight',createdAt:'2026-11-01T12:00:00Z',accountType:'munchiiCook',isVerified:true,isActive:true,specialties:['Pasta'],cookFollowerCount:100,hasProfile:true,version:'v1'}];
  Object.assign(users[0],{emailVerified:true,isAdmin:false,adminSource:null,accessVersion:null});
  Object.assign(users[1],{emailVerified:true,isAdmin:true,adminSource:'configured',accessVersion:null});
  let reports=[{id:'r1',contentType:'recipe',contentId:'recipe-123',reportedUserId:'user-2',reportingUserId:'user-1',reason:'inappropriateContent',status:'open',createdAt:'2026-12-10T12:00:00Z',closedAt:null,version:'v1',followUp:null}];
  const fulfill=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  await page.route('https://identitytoolkit.googleapis.com/**',async route=>{
    const project=route.request().url().includes('prod-key')?'test-prod':'test-dev';
    const token=[{alg:'RS256',typ:'JWT'},{sub:'admin',user_id:'admin',aud:project,iss:`https://securetoken.google.com/${project}`,email:'nielskoeman@gmail.com',email_verified:true,iat:Math.floor(Date.now()/1000),exp:Math.floor(Date.now()/1000)+3600,firebase:{sign_in_provider:'password'}}].map(o=>Buffer.from(JSON.stringify(o)).toString('base64url')).join('.')+'.fixture';
    const user={localId:'admin',email:'nielskoeman@gmail.com',emailVerified:true,providerUserInfo:[{providerId:'password',email:'nielskoeman@gmail.com'}]};
    if(route.request().url().includes('accounts:lookup'))return fulfill(route,{users:[user]});
    return fulfill(route,{...user,idToken:token,refreshToken:'fixture',expiresIn:'3600',registered:true});
  });
  await page.route('**/admin/api/**',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(path.endsWith('/config'))return fulfill(route,Object.fromEntries(['dev','prod'].map(env=>[env,{enabled:true,projectId:`test-${env}`,firebase:{projectId:`test-${env}`,apiKey:`${env}-key`,appId:`1:123:web:${env}`,authDomain:`test-${env}.firebaseapp.com`}}])));
    if(path.endsWith('/session'))return fulfill(route,{uid:'admin',projectId:path.includes('/prod/')?'test-prod':'test-dev'});
    if(route.request().method()==='PATCH') {
      const body=route.request().postDataJSON();
      if(conflict)return fulfill(route,{error:'This record changed. Reload before saving.'},409);
      writes.push({path,body});
      if(path.endsWith('/admin'))Object.assign(users[0],{isAdmin:body.enabled,adminSource:body.enabled?'delegated':null,accessVersion:'a1'});
      if(path.includes('/reports/'))reports=reports.map(r=>({...r,status:body.status,closedAt:body.status==='open'?null:new Date().toISOString(),followUp:{note:body.note,assignee:body.assignee,updatedBy:'admin',updatedAt:new Date().toISOString()}}));
      return fulfill(route,{ok:true});
    }
    if(path.endsWith('/users'))return fulfill(route,{items:url.searchParams.get('search')==='missing'?[]:users,next:null});
    if(path.endsWith('/reports'))return fulfill(route,{items:reports.filter(r=>url.searchParams.get('status')==='all'||r.status===url.searchParams.get('status')),next:null});
    if(path.endsWith('/blocks'))return fulfill(route,{items:[{id:'users/user-1/blockedUsers/user-2',userId:'user-1',blockedUserId:'user-2',createdAt:'2026-12-10T10:00:00Z'}],next:null});
    throw Error('Unexpected test request '+path);
  });
  const login=async()=>{
    await page.locator('#email').fill('nielskoeman@gmail.com');await page.locator('#password').fill('test-password');await page.locator('#email-login').click();await page.getByRole('button',{name:'Nora de Vries'}).waitFor();
  };
  const noOverflow=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  await page.goto(base+'/admin');await page.locator('#configuration').getByText('test-dev').waitFor();
  await login();await noOverflow();
  assert.equal(await page.locator('#results img').count(),0);
  assert.equal(await page.getByRole('columnheader',{name:'Admin access',exact:true}).count(),1);
  await page.getByRole('button',{name:'Admin access for cook@example.com',exact:true}).click();
  assert(await page.locator('#save-editor').isHidden());assert(await page.locator('#admin-enabled').isDisabled());await page.locator('#cancel-editor').click();
  await page.getByRole('button',{name:'Admin access for nora@example.com',exact:true}).click();
  await page.locator('#admin-enabled').selectOption('true');await page.locator('#confirm-write').check();await page.locator('#save-editor').click();
  await page.getByText('Changes saved.',{exact:true}).waitFor();assert.equal(writes.at(-1).body.enabled,true);assert(writes.at(-1).path.endsWith('/admin'));
  await page.getByText('Granted',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Admin access for nora@example.com',exact:true}).click();
  await page.locator('#admin-enabled').selectOption('false');await page.locator('#confirm-write').check();await page.locator('#save-editor').click();
  await page.getByText('Changes saved.',{exact:true}).waitFor();assert.equal(writes.at(-1).body.enabled,false);
  writes.length=0;
  await page.screenshot({path:'test-results/admin-users-desktop.png',fullPage:true});
  await page.getByRole('button',{name:'Nora de Vries'}).click();
  await page.locator('#account-type').selectOption('munchiiCook');await page.locator('#verified').check();await page.locator('#specialties').fill('Pasta, Italian');await page.locator('#confirm-write').check();await page.locator('#save-editor').click();
  await page.getByText('Changes saved.',{exact:true}).waitFor();
  assert.equal(writes[0].body.accountType,'munchiiCook');assert.equal(writes[0].body.confirmProject,'test-dev');
  conflict=true;await page.getByRole('button',{name:'Nora de Vries'}).click();await page.locator('#confirm-write').check();await page.locator('#save-editor').click();await page.locator('#editor-error').getByText('This record changed. Reload before saving.').waitFor();await page.locator('#cancel-editor').click();conflict=false;
  await page.locator('[data-tab=reports]').click();await page.getByRole('button',{name:'Review',exact:true}).click();
  await page.locator('#assignee').selectOption('admin');await page.locator('#note').fill('Reviewed the report and contacted the reporter.');await page.locator('#outcome').selectOption('resolved');await page.locator('#confirm-write').check();
  await page.screenshot({path:'test-results/admin-report-desktop.png',fullPage:true});
  await page.locator('#save-editor').click();await page.getByText('Changes saved.',{exact:true}).waitFor();
  await page.locator('#status').selectOption('resolved');await page.getByRole('button',{name:'Review',exact:true}).click();assert(await page.locator('#save-editor').isHidden());await page.locator('#cancel-editor').click();
  await page.locator('[data-tab=blocks]').click();await page.getByRole('cell',{name:'user-1',exact:true}).waitFor();
  await page.locator('#environment').selectOption('prod');await page.locator('#configuration').getByText('test-prod').waitFor();assert(await page.locator('#workspace').isHidden());assert.equal(await page.locator('#results').textContent(),'');
  await login();await page.getByRole('button',{name:'Nora de Vries'}).click();await page.locator('#confirm-project').fill('test-dev');await page.locator('#save-editor').click();await page.getByText('Enter the exact production project ID.').waitFor();
  await page.locator('#confirm-project').fill('test-prod');await page.locator('#save-editor').click();await page.getByText('Changes saved.',{exact:true}).waitFor();assert.equal(writes.at(-1).body.confirmProject,'test-prod');assert(writes.at(-1).path.includes('/prod/'));
  for(const width of [390,320]) {
    await page.setViewportSize({width,height:844});await noOverflow();await page.screenshot({path:`test-results/admin-users-${width}.png`,fullPage:true});
    await page.getByRole('button',{name:'Nora de Vries'}).click();await noOverflow();await page.screenshot({path:`test-results/admin-dialog-${width}.png`,fullPage:true});await page.locator('#cancel-editor').click();
    await page.getByRole('button',{name:'Admin access for nora@example.com',exact:true}).click();await page.locator('#admin-enabled').selectOption('true');await noOverflow();await page.screenshot({path:`test-results/admin-access-${width}.png`,fullPage:true});await page.locator('#cancel-editor').click();
  }
  await page.locator('#search').fill('missing');await page.locator('#search-form').press('Enter');await page.getByText('No matching records.').waitFor();
  await page.locator('#logout').click();await page.getByText('Signed out.',{exact:true}).waitFor();assert(await page.locator('#workspace').isHidden());
  assert.deepEqual(errors,[]);
  console.log('PASS: public site isolation; configuration; login; safe text rendering; admin column/grant/revoke/protected accounts; Cook edits; conflicts; report resolution/read-only closure; blocks; prod confirmation; environment reset; empty states; logout; desktop/390px/320px layouts. Firebase/API mutations were mocked.');
} finally {await browser.close();}
