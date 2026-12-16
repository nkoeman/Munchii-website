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
  let recipeAttempts=0;
  let extractionAttempts=0;
  let adminConsent=false,cookConsent=false,consentWrites=0,parseCalls=0;
  let feedbackFailure=false;
  const feedback=[{id:'feedback-1',userId:'user-1',displayName:'Nora de Vries',username:'noracooks',reaction:'negative',journeyPoint:'cook_mode_completed',inputType:'voice',feedbackText:'The timer was hard to find.\n<img src=x onerror=alert(1)>',createdAt:'2026-12-16T08:30:00Z',contextId:'recipe-123',appVersion:'1.4.0',buildNumber:'42',language:'en',platform:'ios'},
    {id:'feedback-2',userId:'missing-profile',displayName:'',username:'',reaction:'positive',journeyPoint:'recipe_created',inputType:'reactionOnly',feedbackText:'',createdAt:'2026-12-15T12:00:00Z',contextId:'',appVersion:'',buildNumber:'',language:'nl',platform:'ios'}];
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
    if(path.endsWith('/feedback')){assert.equal(route.request().method(),'GET');if(feedbackFailure)return fulfill(route,{error:'Unable to fetch feedback. Try again.'},500);if(path.includes('/prod/'))return fulfill(route,{items:[],next:null});return fulfill(route,url.searchParams.has('cursor')?{items:[feedback[1]],next:null}:{items:[feedback[0]],next:'feedback-page-2'});}
    if(path.endsWith('/recipes/cooks'))return fulfill(route,{items:[{id:'verified-cook',displayName:'Munchii Test Cook',username:'testcook'}],next:null});
    if(path.endsWith('/recipes/consent')){const body=route.request().postDataJSON();assert.equal(body.authorId,'verified-cook');if(body.action==='grant'){assert.equal(body.version,'1.0');consentWrites++;adminConsent=true;}else assert.equal(body.action,'status');return fulfill(route,{version:'1.0',adminGranted:adminConsent,cookGranted: cookConsent});}
    if(path.endsWith('/recipes/extract')){const body=route.request().postDataJSON();assert.equal(body.authorId,'verified-cook');assert.equal(body.confirmGoogleVision,true);const bytes=Buffer.from(body.image,'base64');assert.equal(bytes.readUInt32BE(16),2400);assert.equal(bytes.readUInt32BE(20),3200);extractionAttempts++;if(extractionAttempts===1)return fulfill(route,{error:'Text extraction failed. Please retry.'},502);return fulfill(route,{text:'Tomato Pasta\n200 grams pasta\n½ tsp salt\nBoil pasta for 10 minutes.',uncertainCount:1,uncertainWords:[{text:'½',confidence:.6,box:{x:.02,y:.09,width:.02,height:.02}}],provider:'google-cloud-vision'});}
    if(path.endsWith('/recipes/parse')){parseCalls++;assert(adminConsent&&cookConsent);const body=route.request().postDataJSON();assert.equal(body.authorId,'verified-cook');assert.equal(typeof body.rawText,'string');assert(!body.images);return fulfill(route,{title:'Tomato Pasta',servings:null,ingredients:[{name:'Pasta',quantity:'200',unit:'g'}],steps:[{instruction:'Boil pasta.',durationMinutes:10}],warnings:[]});}
    if(path.endsWith('/recipes/publish')){const body=route.request().postDataJSON();writes.push({path,body});recipeAttempts++;if(recipeAttempts===1)return fulfill(route,{error:'Photo rejected by moderation.'},422);if(recipeAttempts===2)return fulfill(route,{error:'Recipe service timed out. Retry this draft.'},504);return fulfill(route,{postId:body.post.id});}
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
  const writesBeforeFeedback=writes.length;
  await page.locator('[data-tab=feedback]').click();await page.getByRole('button',{name:'View feedback',exact:true}).waitFor();assert(await page.locator('#search-form').isHidden());assert(await page.locator('#report-filter').isHidden());assert(await page.locator('#feedback-help').isVisible());
  for(const width of [1440,390,320]){
    await page.setViewportSize({width,height:900});await noOverflow();await page.screenshot({path:`test-results/admin-feedback-${width}.png`,fullPage:true});
    await page.getByRole('button',{name:'View feedback',exact:true}).click();await page.locator('#editor-title').getByText('App feedback',{exact:true}).waitFor();
    assert.equal(await page.locator('.feedback-message').textContent(),feedback[0].feedbackText);assert.equal(await page.locator('#editor img').count(),0);assert(await page.locator('#save-editor').isHidden());assert.equal(await page.locator('#confirmation').textContent(),'');
    await page.locator('#editor-fields').getByText('1.4.0',{exact:true}).waitFor();await noOverflow();await page.screenshot({path:`test-results/admin-feedback-detail-${width}.png`,fullPage:true});await page.locator('#cancel-editor').click();
  }
  await page.locator('#next').click();await page.getByRole('cell',{name:'Positive',exact:true}).waitFor();assert(await page.locator('#next').isDisabled());await page.getByRole('button',{name:'View feedback',exact:true}).click();await page.getByText('This user submitted a reaction without a comment.',{exact:true}).waitFor();await page.locator('#cancel-editor').click();
  await page.locator('#previous').click();await page.getByRole('cell',{name:'Negative',exact:true}).waitFor();feedbackFailure=true;await page.locator('#refresh').click();await page.getByText('Unable to fetch feedback. Try again.',{exact:true}).waitFor();feedbackFailure=false;await page.locator('#refresh').click();await page.getByRole('button',{name:'View feedback',exact:true}).waitFor();assert.equal(writes.length,writesBeforeFeedback);
  await page.setViewportSize({width:1440,height:1000});
  await page.locator('[data-tab=blocks]').click();await page.getByRole('cell',{name:'user-1',exact:true}).waitFor();
  await page.locator('#environment').selectOption('prod');await page.locator('#configuration').getByText('test-prod').waitFor();assert(await page.locator('#workspace').isHidden());assert.equal(await page.locator('#results').textContent(),'');
  await login();await page.locator('[data-tab=feedback]').click();await page.getByText('No app feedback in this environment yet.',{exact:true}).waitFor();assert.equal(await page.locator('.feedback-preview').count(),0);await page.locator('[data-tab=users]').click();await page.getByRole('button',{name:'Nora de Vries'}).click();await page.locator('#confirm-project').fill('test-dev');await page.locator('#save-editor').click();await page.getByText('Enter the exact production project ID.').waitFor();
  await page.locator('#confirm-project').fill('test-prod');await page.locator('#save-editor').click();await page.getByText('Changes saved.',{exact:true}).waitFor();assert.equal(writes.at(-1).body.confirmProject,'test-prod');assert(writes.at(-1).path.includes('/prod/'));
  for(const width of [390,320]) {
    await page.setViewportSize({width,height:844});await noOverflow();await page.screenshot({path:`test-results/admin-users-${width}.png`,fullPage:true});
    await page.getByRole('button',{name:'Nora de Vries'}).click();await noOverflow();await page.screenshot({path:`test-results/admin-dialog-${width}.png`,fullPage:true});await page.locator('#cancel-editor').click();
    await page.getByRole('button',{name:'Admin access for nora@example.com',exact:true}).click();await page.locator('#admin-enabled').selectOption('true');await noOverflow();await page.screenshot({path:`test-results/admin-access-${width}.png`,fullPage:true});await page.locator('#cancel-editor').click();
  }
  await page.locator('#search').fill('missing');await page.locator('#search-form').press('Enter');await page.getByText('No matching records.').waitFor();
  await page.locator('[data-tab=recipes]').click();await page.locator('#recipe-author').selectOption('verified-cook');
  const png=await page.evaluate(()=>{const c=document.createElement('canvas');c.width=2400;c.height=3200;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,c.width,c.height);x.fillStyle='black';x.font='40px Arial';x.fillText('Tomato Pasta',50,90);x.fillText('200 grams pasta',50,170);x.fillText('½ tsp salt',50,310);x.fillText('Boil pasta for 10 minutes.',50,390);return c.toDataURL('image/png').split(',')[1];});
  await page.locator('#recipe-scan').setInputFiles({name:'recipe-text.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.locator('#scan-preview').waitFor();await page.locator('#scan-zoom').click();assert.equal(await page.locator('#scan-preview').evaluate(c=>c.width),2400);await noOverflow();await page.locator('#scan-zoom').click();await page.locator('#scan-rotate').click();await page.getByText(/3200 × 2400/).waitFor();await page.locator('#scan-reset').click();
  await page.getByText('Crop image',{exact:true}).click();await page.locator('#scan-left').fill('10');await page.locator('#scan-crop').click();await page.getByText(/2160 × 3200/).waitFor();await page.locator('#scan-reset').click();
  await page.locator('#recipe-text').fill('Keep my notes');page.once('dialog',d=>d.accept());await page.locator('#recipe-ocr').click();await page.getByText('Text extraction failed. Please retry.',{exact:true}).waitFor();assert.equal(await page.locator('#recipe-text').inputValue(),'Keep my notes');assert(await page.locator('#scan-preview').isVisible());
  page.once('dialog',d=>d.accept());await page.locator('#recipe-ocr').click();await page.getByText('Text extracted. Review it against the image before creating a draft.',{exact:true}).waitFor();assert.match(await page.locator('#recipe-text').inputValue(),/Tomato Pasta/i);assert.equal(await page.locator('.scan-words mark').textContent(),'½');
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:900});await noOverflow();await page.screenshot({path:`test-results/admin-scan-${width}.png`,fullPage:true});}
  await page.locator('#recipe-text').fill('Tomato pasta for two. Boil 200 g pasta for 10 minutes.');await page.getByRole('button',{name:'Create draft',exact:true}).click();await page.locator('#recipe-ai-agree').waitFor();
  assert.equal(await page.locator('#recipe-ai-agree').isChecked(),false);assert(await page.locator('#recipe-ai-save').isDisabled());assert.equal(consentWrites,0);assert.equal(parseCalls,0);assert.match(await page.locator('#recipe-text').inputValue(),/Boil 200 g/);await noOverflow();await page.screenshot({path:'test-results/admin-consent-320.png',fullPage:true});
  await page.locator('#recipe-ai-agree').check();await page.locator('#recipe-ai-save').click();await page.getByText('Your consent was saved. The selected Cook still needs to accept OpenAI consent in the app.',{exact:true}).waitFor();assert.equal(consentWrites,1);assert.equal(cookConsent,false);assert.equal(await page.locator('#recipe-ai-save').count(),0);
  await page.getByRole('button',{name:'Create draft',exact:true}).click();await page.getByText('OpenAI consent is needed. See the consent panel in this form. Your recipe has been kept.',{exact:true}).waitFor();assert.equal(parseCalls,0);
  cookConsent=true;await page.getByRole('button',{name:'Create draft',exact:true}).click();await page.locator('#recipe-title').waitFor();assert.equal(parseCalls,1);assert.equal(consentWrites,1);
  assert.equal(await page.locator('#recipe-servings').inputValue(),'1');await page.locator('#recipe-servings').fill('2');
  assert.equal(await page.locator('.recipe-photos img').count(),0);await page.getByRole('button',{name:'Review recipe',exact:true}).click();await page.getByText('Add a title, positive whole-number servings, ingredients, steps and at least one dish photo.').waitFor();
  await page.locator('#recipe-images').setInputFiles({name:'dish.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});await page.locator('.recipe-photos img').waitFor();
  for(const width of [1440,390,320]){await page.setViewportSize({width,height:900});await noOverflow();await page.screenshot({path:`test-results/admin-recipe-${width}.png`,fullPage:true});}
  await page.getByRole('button',{name:'Review recipe',exact:true}).click();await page.getByRole('button',{name:'Publish recipe',exact:true}).click();await page.getByText('Photo rejected by moderation.',{exact:true}).waitFor();
  assert(await page.locator('#recipe-title').isVisible());await page.getByRole('button',{name:'Publish recipe',exact:true}).click();await page.getByText('Recipe service timed out. Retry this draft.',{exact:true}).waitFor();
  assert(await page.locator('#recipe-title').isDisabled());assert.equal(await page.locator('#recipe-back').count(),0);await page.getByRole('button',{name:'Retry publication',exact:true}).click();await page.getByText(/^Recipe published:/).waitFor();
  const publications=writes.filter(w=>w.path.endsWith('/recipes/publish'));assert.equal(publications.length,3);assert.deepEqual(publications[0].body,publications[1].body);assert.deepEqual(publications[1].body,publications[2].body);assert.equal(publications[0].body.post.postType,'originalRecipe');assert.equal(publications[0].body.images.length,1);assert.match(publications[0].body.post.ingredients[0].id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  await page.locator('#logout').click();await page.getByText('Signed out.',{exact:true}).waitFor();assert(await page.locator('#workspace').isHidden());
  assert.deepEqual(errors,[]);
  console.log('PASS: public site isolation; configuration; login; safe text rendering; admin column/grant/revoke/protected accounts; Cook edits; conflicts; report resolution/read-only closure; blocks; prod confirmation; environment reset; empty states; high-resolution scan/crop/rotate; OCR failure recovery and uncertainty review; recipe editing/default servings/photos; moderation rejection and timeout retries; logout; desktop/390px/320px layouts. Firebase/Google Vision/API responses were mocked.');
} finally {await browser.close();}
