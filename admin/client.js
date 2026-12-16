import {initializeApp, deleteApp} from 'firebase/app';
import {getAuth, setPersistence, inMemoryPersistence, signInWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, signOut} from 'firebase/auth';
import {createIcons, Users, Flag, MessageSquare, ShieldBan, Search, RefreshCw, LogOut, ChevronLeft, ChevronRight, X} from 'lucide';
import {signInError} from './auth-errors.js';
import {showRecipes,resetRecipes} from './recipes.js';

const $ = id => document.getElementById(id);
const escape = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const formatDate = v => v && !Number.isNaN(new Date(v).getTime()) ? new Date(v).toLocaleString() : 'Not recorded';
const icons = () => createIcons({icons:{Users,Flag,MessageSquare,ShieldBan,Search,RefreshCw,LogOut,ChevronLeft,ChevronRight,X}});
const feedbackJourney=v=>({recipe_created:'Recipe created',cook_mode_completed:'Cook Mode completed'}[v]||'Unknown');
const feedbackReaction=v=>({negative:'Negative',neutral:'Neutral',positive:'Positive'}[v]||'Unknown');
const feedbackInput=v=>({reactionOnly:'Reaction only',text:'Written feedback',voice:'Voice transcript'}[v]||'Unknown');
let config, app, auth, actor, environment = 'dev', tab = 'users', generation = 0, request = 0;
let items = [], cursors = [null], nextCursor = null, selected, editorMode, saving = false, loggingIn = false;
function notice(message) { $('notice').textContent=message; $('notice').hidden=!message; }
function busy(value) {
  $('refresh').disabled=value; $('next').disabled=value||!nextCursor; $('previous').disabled=value||cursors.length===1;
}
async function api(path, options={}) {
  const epoch = generation, active = environment, user = auth?.currentUser;
  if(!user) throw new Error('Sign in to this environment.');
  const token = await user.getIdToken();
  if(epoch!==generation) throw new Error('Environment changed.');
  const response = await fetch(`/admin/api/${active}/${path}`,{...options,headers:{Authorization:`Bearer ${token}`,...(options.body?{'Content-Type':'application/json'}:{})},cache:'no-store'});
  const data = await response.json();
  if(epoch!==generation) throw new Error('Environment changed.');
  if(!response.ok) {
    if(response.status===401||response.status===403) {await resetSession();notice(data.error || 'Please sign in again.');}
    throw Object.assign(new Error(data.error || 'Request failed.'),{status:response.status});
  }
  return data;
}
async function resetSession() {
  resetRecipes();
  generation++; request++; actor=null; items=[]; selected=null;
  $('editor').close(); $('workspace').hidden=true; $('login').hidden=false; $('logout').hidden=true;
  $('results').replaceChildren(); $('password').value='';
  if(auth) await signOut(auth);
}
async function changeEnvironment() {
  await resetSession();
  environment=$('environment').value;
  if(app) await deleteApp(app);
  app=null; auth=null; cursors=[null]; notice('');
  const e=config[environment];
  $('project').textContent=e.projectId || 'Not configured';
  $('environment-badge').textContent=environment==='prod'?'Production':'Development';
  $('environment-badge').className=`badge ${environment==='prod'?'prod':''}`;
  $('configuration').textContent=e.enabled ? e.projectId : 'Environment unavailable. Firebase configuration is required.';
  $('email-login').disabled=!e.enabled; $('google-login').disabled=!e.enabled;
  if(e.enabled) {app=initializeApp(e.firebase,`admin-${environment}`);auth=getAuth(app);await setPersistence(auth,inMemoryPersistence);}
}
async function login(google=false) {
  if(loggingIn||!auth) return;
  loggingIn=true; $('environment').disabled=true; $('email-login').disabled=true; $('google-login').disabled=true; notice('');
  try {
    if(google) await signInWithPopup(auth,new GoogleAuthProvider());
    else await signInWithEmailAndPassword(auth,$('email').value.trim(),$('password').value);
    actor=await api('session');
    $('identity').textContent=auth.currentUser.email;
    $('login').hidden=true;$('workspace').hidden=false;$('logout').hidden=false;$('password').value='';
    tab='users';$('search').value=''; cursors=[null]; updateTabs(); await load();
  } catch(error) {await resetSession(); notice(signInError(error));}
  finally {loggingIn=false;$('environment').disabled=false;$('email-login').disabled=!config[environment].enabled;$('google-login').disabled=!config[environment].enabled;}
}
function updateTabs() {
  document.querySelectorAll('[data-tab]').forEach(b=>{if(b.dataset.tab===tab)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
  document.querySelector('.toolbar').hidden=tab==='recipes';document.querySelector('.pagination').hidden=tab==='recipes';
  $('search-form').hidden=tab==='reports'||tab==='feedback';$('report-filter').hidden=tab!=='reports';$('feedback-help').hidden=tab!=='feedback';
  $('search').placeholder=tab==='blocks'?'Blocking user UID':'Email, UID or @username';
  $('search').setAttribute('aria-label',tab==='blocks'?'Blocking user UID':'Search email, UID or username');
}
async function load() {
  const epoch=generation, serial=++request, activeTab=tab;
  if(tab==='recipes'){$('results').innerHTML='<div id="recipe-root"></div>';await showRecipes($('recipe-root'),{api,project:config[environment].projectId,notice});return;}
  busy(true);notice('');$('results').innerHTML='<div class="empty">Loading...</div>';
  const query=new URLSearchParams();
  if(cursors.at(-1))query.set('cursor',cursors.at(-1));
  if(tab==='reports')query.set('status',$('status').value);
  else if(tab!=='feedback'&&$('search').value.trim())query.set(tab==='blocks'?'user':'search',$('search').value.trim());
  try {
    const data=await api(`${tab}?${query}`);
    if(epoch!==generation||serial!==request||tab!==activeTab)return;
    items=data.items;nextCursor=data.next; render();
    $('page-label').textContent=`Page ${cursors.length} · ${items.length} records`;
  } catch(error) {
    if(epoch!==generation||serial!==request||tab!==activeTab)return;
    items=[];nextCursor=null;notice(error.message);$('results').innerHTML='<div class="empty">Unable to load records.</div>';$('page-label').textContent='';
  } finally {if(epoch===generation&&serial===request)busy(false);}
}
function render() {
  if(!items.length) {$('results').innerHTML=`<div class="empty">${tab==='feedback'?'No app feedback in this environment yet.':'No matching records.'}</div>`;return;}
  let headings, rows;
  if(tab==='users') {
    headings=['User','Account','Admin access','Signed up','Last sign-in',''];
    rows=items.map((u,i)=>`<tr><td><button class="text-button" data-open="${i}">${escape(u.displayName||u.email||u.id)}</button><small>${escape(u.email)}</small><small>${escape(u.username?`@${u.username}`:u.id)}</small></td><td><span class="badge ${u.accountType==='munchiiCook'?'':'neutral'}">${u.accountType==='munchiiCook'?'Munchii Cook':'Regular'}</span>${u.disabled?'<small>Sign-in disabled</small>':''}${!u.hasProfile?'<small>No app profile</small>':''}</td><td>${u.isAdmin?`<span class="badge">Admin</span><small>${u.adminSource==='configured'?'Server-configured':'Granted'}</small>${!u.emailVerified?'<small>Email unverified</small>':''}`:'<span class="muted">Not admin</span>'}</td><td>${escape(formatDate(u.createdAt))}</td><td>${escape(formatDate(u.lastSignIn))}</td><td><div class="row-actions"><button data-open="${i}">Manage</button><button data-access="${i}" aria-label="Admin access for ${escape(u.email||u.id)}">Admin access</button></div></td></tr>`);
  } else if(tab==='reports') {
    headings=['Report','Reported user','Status','Created',''];
    rows=items.map((r,i)=>`<tr><td><button class="text-button" data-open="${i}">${escape(r.reason)}</button><small>${escape(r.contentType)} · ${escape(r.contentId)}</small></td><td>${escape(r.reportedUserId)}<small>Reporter: ${escape(r.reportingUserId)}</small></td><td><span class="badge ${r.status==='open'?'prod':'neutral'}">${escape(r.status)}</span><small>${r.followUp?.assignee?`Assigned: ${escape(r.followUp.assignee)}`:'Unassigned'}</small></td><td>${escape(formatDate(r.createdAt))}</td><td><button data-open="${i}">Review</button></td></tr>`);
  } else if(tab==='feedback') {
    headings=['Submitted','User','Reaction','App moment','Feedback',''];
    rows=items.map((f,i)=>`<tr><td>${escape(formatDate(f.createdAt))}</td><td>${escape(f.displayName||f.userId||'User unavailable')}<small>${escape(f.username?'@'+f.username:f.userId)}</small></td><td><span class="badge ${f.reaction==='negative'?'prod':f.reaction==='positive'?'':'neutral'}">${escape(feedbackReaction(f.reaction))}</span></td><td>${escape(feedbackJourney(f.journeyPoint))}</td><td><span class="feedback-preview">${escape(f.feedbackText||'No written comment')}</span><small>${escape(feedbackInput(f.inputType))}</small></td><td><button data-open="${i}">View feedback</button></td></tr>`);
  } else {
    headings=['Blocking user','Blocked user','Created'];
    rows=items.map(b=>`<tr><td>${escape(b.userId)}</td><td>${escape(b.blockedUserId)}</td><td>${escape(formatDate(b.createdAt))}</td></tr>`);
  }
  $('results').innerHTML=`<div class="table-wrap"><table><thead><tr>${headings.map(h=>`<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
  $('results').querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>openEditor(items[Number(b.dataset.open)]));
  $('results').querySelectorAll('[data-access]').forEach(b=>b.onclick=()=>openEditor(items[Number(b.dataset.access)],'admin'));
}
function details(entries) {return `<dl class="details">${entries.map(([k,v])=>`<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join('')}</dl>`;}
function openEditor(item, mode=tab) {
  selected=item;editorMode=mode;$('editor-error').hidden=true;notice('');
  $('cancel-editor').textContent=mode==='feedback'?'Close':'Cancel';
  if(mode==='feedback'){
    $('editor-title').textContent='App feedback';
    $('editor-fields').innerHTML=details([['User',item.displayName||'Not available'],['UID',item.userId||'Not recorded'],['Username',item.username||'Not recorded'],['Submitted',formatDate(item.createdAt)],['Reaction',feedbackReaction(item.reaction)],['App moment',feedbackJourney(item.journeyPoint)],['Input',feedbackInput(item.inputType)],['Context ID',item.contextId||'Not recorded'],['App version',item.appVersion||'Not recorded'],['Build',item.buildNumber||'Not recorded'],['Language',item.language||'Not recorded'],['Platform',item.platform||'Not recorded'],['Feedback ID',item.id]])+`<section><h3>${item.inputType==='voice'?'Voice transcript':'Feedback'}</h3><p class="feedback-message">${escape(item.feedbackText||'This user submitted a reaction without a comment.')}</p></section>`;
    $('confirmation').replaceChildren();$('save-editor').hidden=true;$('save-editor').disabled=true;$('editor').showModal();return;
  }
  const protectedAdmin=item.adminSource==='configured'||item.id===actor.uid;
  const readOnly=mode==='admin'?(protectedAdmin||(!item.isAdmin&&(!item.emailVerified||item.disabled))):mode==='users'?!item.hasProfile:item.status!=='open';
  $('editor-title').textContent=mode==='admin'?'Admin access':mode==='users'?'Manage user':'Review report';
  $('save-editor').textContent='Save changes';
  if(mode==='admin') {
    $('editor-fields').innerHTML=details([['User',item.displayName||item.email],['UID',item.id],['Email',item.email],['Environment',config[environment].projectId],['Current access',item.isAdmin?'Admin':'Not admin'],['Email verified',item.emailVerified?'Yes':'No']])+`<label>Admin access<select id="admin-enabled" ${readOnly?'disabled':''}><option value="false">Not admin</option><option value="true">Admin</option></select></label>`;
    $('admin-enabled').value=String(!!item.isAdmin);
    if(protectedAdmin) $('editor-fields').insertAdjacentHTML('beforeend','<p class="muted">This administrator\'s access is protected.</p>');
    else if(readOnly) $('editor-fields').insertAdjacentHTML('beforeend','<p class="muted">An enabled account with a verified email is required.</p>');
    const update=()=>{$('save-editor').textContent=$('admin-enabled').value==='true'?'Grant admin access':'Revoke admin access';$('save-editor').disabled=$('admin-enabled').value===String(!!item.isAdmin);};
    $('admin-enabled').onchange=update;
  } else if(mode==='users') {
    $('editor-fields').innerHTML=details([['User',item.displayName||item.email],['UID',item.id],['Email',item.email],['Followers',item.cookFollowerCount],['Last admin',item.lastAdminChange?`${item.lastAdminChange.by} · ${formatDate(item.lastAdminChange.at)}`:'Not recorded']])+`<label>Account type<select id="account-type" ${readOnly?'disabled':''}><option value="regular">Regular user</option><option value="munchiiCook">Munchii Cook</option></select></label><label class="check"><input type="checkbox" id="verified" ${item.isVerified?'checked':''}>Verified Cook badge</label><label class="check"><input type="checkbox" id="active" ${item.isActive?'checked':''}>Active Cook</label><label>Specialties<input id="specialties" value="${escape(item.specialties.join(', '))}" placeholder="Italian, Pasta, Seasonal" maxlength="610"></label>`;
    $('account-type').value=item.accountType==='munchiiCook'?'munchiiCook':'regular';
    const sync=()=>{for(const id of ['verified','active','specialties'])$(id).disabled=readOnly||$('account-type').value!=='munchiiCook';};
    $('account-type').onchange=sync;sync();
  } else {
    $('editor-fields').innerHTML=details([['Report',item.id],['Content',`${item.contentType}: ${item.contentId}`],['Reported user',item.reportedUserId],['Reporter',item.reportingUserId],['Reason',item.reason],['Created',formatDate(item.createdAt)],['Closed',formatDate(item.closedAt)],['Last follow-up',item.followUp?`${item.followUp.updatedBy} · ${formatDate(item.followUp.updatedAt)}`:'Not recorded']])+`<label>Outcome<select id="outcome" ${readOnly?'disabled':''}><option value="open">Open</option><option value="resolved">Resolved</option><option value="dismissed">Dismissed</option></select></label><label>Assigned to<select id="assignee" ${readOnly?'disabled':''}><option value="">Unassigned</option><option value="${escape(actor.uid)}">Me</option>${item.followUp?.assignee&&item.followUp.assignee!==actor.uid?`<option value="${escape(item.followUp.assignee)}">${escape(item.followUp.assignee)}</option>`:''}</select></label><label>Follow-up notes<textarea id="note" maxlength="4000" required ${readOnly?'readonly':''}>${escape(item.followUp?.note||'')}</textarea></label>`;
    $('outcome').value=item.status;$('assignee').value=item.followUp?.assignee||'';
  }
  $('confirmation').innerHTML=readOnly?'':environment==='prod'?`<label>Confirm production project<input id="confirm-project" required autocomplete="off" placeholder="${escape(config.prod.projectId)}"></label>`:`<label class="check"><input id="confirm-write" type="checkbox" required>Confirm changes in development</label>`;
  $('save-editor').hidden=readOnly;$('save-editor').disabled=mode==='admin';$('editor').showModal();
}
async function save(event) {
  event.preventDefault();if(saving||!selected||editorMode==='feedback')return;
  const project=config[environment].projectId;
  if(environment==='prod'&&$('confirm-project').value!==project) {$('editor-error').textContent='Enter the exact production project ID.';$('editor-error').hidden=false;return;}
  const item=selected, epoch=generation;
  const payload=editorMode==='admin'?{enabled:$('admin-enabled').value==='true',accessVersion:item.accessVersion}:editorMode==='users'?{accountType:$('account-type').value,isVerified:$('verified').checked,isActive:$('active').checked,specialties:$('specialties').value.split(',').map(s=>s.trim()).filter(Boolean)}:{status:$('outcome').value,assignee:$('assignee').value,note:$('note').value};
  saving=true;$('save-editor').disabled=true;$('environment').disabled=true;$('logout').disabled=true;$('editor-error').hidden=true;
  try {
    const path=editorMode==='admin'?`users/${encodeURIComponent(item.id)}/admin`:editorMode==='users'?`users/${encodeURIComponent(item.id)}/cook`:`reports/${encodeURIComponent(item.id)}`;
    await api(path,{method:'PATCH',body:JSON.stringify({...payload,version:item.version,confirmProject:project})});
    if(epoch!==generation)return;
    $('editor').close();await load();notice('Changes saved.');
  } catch(error) {if(epoch===generation){$('editor-error').textContent=error.message;$('editor-error').hidden=false;}}
  finally {saving=false;$('save-editor').disabled=false;$('environment').disabled=false;$('logout').disabled=false;}
}
$('login-form').onsubmit=e=>{e.preventDefault();login();};$('google-login').onclick=()=>login(true);
$('environment').onchange=async()=>{$('environment').disabled=true;try{await changeEnvironment();}catch(e){notice(e.message);}finally{$('environment').disabled=false;}};
$('logout').onclick=()=>resetSession().then(()=>notice('Signed out.'));
document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.tab;cursors=[null];$('search').value='';updateTabs();load();});
$('search-form').onsubmit=e=>{e.preventDefault();cursors=[null];load();};
$('status').onchange=()=>{cursors=[null];load();};$('refresh').onclick=()=>load();
$('next').onclick=()=>{if(nextCursor){cursors.push(nextCursor);load();}};$('previous').onclick=()=>{if(cursors.length>1){cursors.pop();load();}};
$('editor-form').onsubmit=save;
for(const id of ['close-editor','cancel-editor'])$(id).onclick=()=>{if(!saving)$('editor').close();};
$('editor').addEventListener('cancel',e=>{if(saving)e.preventDefault();});
icons();
fetch('/admin/api/config',{cache:'no-store'}).then(async r=>{if(!r.ok)throw new Error('Admin service unavailable.');return r.json();}).then(async data=>{config=data;await changeEnvironment();}).catch(e=>{notice(e.message);$('email-login').disabled=true;$('google-login').disabled=true;$('environment').disabled=true;});
