import {readScan,rotateScan,cropScan,encodeScan,drawScan} from './recipe-scan.js';
import {createIcons,Trash2} from 'lucide';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=id=>document.getElementById(id);
let state=null, busy=false, epoch=0;
function lock(value){document.querySelectorAll('[data-tab],#environment,#logout').forEach(e=>e.disabled=value);}
export function resetRecipes(){epoch++;state=null;busy=false;lock(false);}
window.addEventListener('beforeunload',e=>{if(state?.draft||state?.rawText||state?.scan){e.preventDefault();e.returnValue='';}});
async function photo(file){
  if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>10*1024*1024)throw Error('Use JPEG, PNG or WebP images up to 10 MB.');
  const bitmap=await createImageBitmap(file);
  try {
    if(bitmap.width*bitmap.height>40000000)throw Error('Image exceeds 40 megapixels.');
    const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');canvas.width=Math.round(bitmap.width*scale);canvas.height=Math.round(bitmap.height*scale);
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    const encoded=canvas.toDataURL('image/jpeg',.8);
    if(encoded.length>1500000)throw Error('Photo is too large after compression. Choose a smaller image.');
    return encoded;
  }finally{bitmap.close();}
}
export async function showRecipes(root,{api,project,notice}){
  const current=epoch;
  if(!state)state={cooks:[],authorId:'',rawText:'',language:'en',scan:null,consent:null,draft:null,images:[],postId:crypto.randomUUID(),review:false,locked:false};
  const s=state;
  async function run(fn){if(busy)return;busy=true;lock(true);root.querySelectorAll('button,input,select,textarea').forEach(b=>b.disabled=true);notice('');try{await fn();}catch(e){if(current===epoch)notice(e.message);}finally{if(current===epoch){busy=false;lock(false);render();}}}
  const send=(action,data)=>api(`recipes/${action}`,{method:'POST',body:JSON.stringify({...data,confirmProject:project,authorId:s.authorId})});
  async function checkConsent(){
    const status=await send('consent',{action:'status'});if(current!==epoch)return false;s.consent=status;
    if(status.adminGranted!==true||status.cookGranted!==true){notice('OpenAI consent is needed. See the consent panel in this form. Your recipe has been kept.');return false;}
    return true;
  }
  if(!s.cooks.length){root.innerHTML='<div class="empty">Loading verified Cooks...</div>';let cursor=null;
    try{do{const result=await api(`recipes/cooks${cursor?'?cursor='+encodeURIComponent(cursor):''}`);if(current!==epoch)return;s.cooks.push(...result.items);cursor=result.next;}while(cursor);}catch(e){root.textContent=e.message;return;}}
  function capture(){
    if(!s.draft){if(s.authorId!==$('recipe-author').value)s.consent=null;s.authorId=$('recipe-author').value;s.rawText=$('recipe-text').value;s.language=$('recipe-language').value;return;}
    s.draft.title=$('recipe-title').value;s.draft.servings=Number($('recipe-servings').value);s.draft.description=$('recipe-description').value;
    s.draft.ingredients=[...root.querySelectorAll('[data-ingredient]')].map((e,i)=>({id:s.draft.ingredients[i].id,text:e.value}));
    s.draft.steps=[...root.querySelectorAll('[data-step]')].map((e,i)=>({instruction:e.value,durationMinutes:root.querySelector(`[data-duration="${i}"]`).value?Number(root.querySelector(`[data-duration="${i}"]`).value):null}));
  }
  function validate(){const d=s.draft;if(!d.title.trim()||!Number.isSafeInteger(d.servings)||d.servings<1||!d.ingredients.length||d.ingredients.some(i=>!i.text.trim())||!d.steps.length||d.steps.some(i=>!i.instruction.trim())||!s.images.length)throw Error('Add a title, positive whole-number servings, ingredients, steps and at least one dish photo.');if(d.steps.some(i=>i.durationMinutes!==null&&(!Number.isInteger(i.durationMinutes)||i.durationMinutes<1||i.durationMinutes>10080)))throw Error('Step durations must be whole minutes between 1 and 10080.');}
  function render(){
    if(current!==epoch)return;
    const author=s.cooks.find(c=>c.id===s.authorId);
    root.innerHTML=`<section class="recipe-workspace"><div class="recipe-heading"><h2>New recipe</h2><span class="badge">${s.draft?s.review?'3. Review':'2. Draft':'1. Import'}</span></div><form id="recipe-form">
      ${s.consent&&(!s.consent.adminGranted||!s.consent.cookGranted)?`<section class="recipe-consent notice" aria-labelledby="recipe-consent-title"><h3 id="recipe-consent-title">OpenAI consent</h3>
      ${!s.consent.adminGranted?`<p>Your signed-in admin account needs permission to use OpenAI. This saves consent for your account in ${esc(project)}.</p>
      <label class="check"><input id="recipe-ai-agree" type="checkbox">I agree that Munchii may share my recipe text, photos (including profile photos), voice recordings and other content I submit with OpenAI to help create recipes and check content for safety.</label>
      <p>OpenAI processes this information on behalf of Munchii. If you send voice feedback, this permission also allows OpenAI to transcribe that recording for Munchii. You can choose written feedback instead. <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a></p>
      <button type="button" id="recipe-ai-save" disabled>Save my consent</button>`:'<p>Your admin account has given consent.</p>'}
      ${!s.consent.cookGranted?`<p><strong>${esc(author?.displayName||'The selected Cook')} also needs OpenAI consent.</strong> The Cook must sign in to the Munchii app connected to this environment and accept the OpenAI permission prompt when using recipe creation. You cannot accept it on their behalf. If you are this Cook, saving your own consent here covers your account.</p>`:''}
      <p>Your recipe stays in this tab. Once consent is saved, retry creating the draft or publishing.</p></section>`:''}
      ${!s.draft?`
      <label>Munchii Cook<select id="recipe-author" required><option value="">Select a verified Cook</option>${s.cooks.map(c=>`<option value="${esc(c.id)}" ${c.id===s.authorId?'selected':''}>${esc(c.displayName)} ${c.username?'(@'+esc(c.username)+')':''}</option>`).join('')}</select></label>
      <label>Recipe language<select id="recipe-language"><option value="en" ${s.language==='en'?'selected':''}>English</option><option value="nl" ${s.language==='nl'?'selected':''}>Dutch</option></select></label>
      <div class="scan-review"><div class="scan-source"><label>Recipe-text image<input id="recipe-scan" type="file" accept="image/jpeg,image/png,image/webp"></label>
      ${s.scan?`<p class="muted">${esc(s.scan.name)}<br>${s.scan.canvas.width} × ${s.scan.canvas.height} pixels · Preview can be enlarged</p><div class="scan-preview-wrap"><canvas id="scan-preview" role="img" aria-label="Recipe source image; amber boxes mark uncertain words"></canvas></div>
      <div class="recipe-actions"><button type="button" id="scan-zoom">Enlarge preview</button><button type="button" id="scan-rotate">Rotate 90°</button><button type="button" id="scan-reset">Reset image</button><button type="button" id="scan-remove">Remove image</button></div>
      <details><summary>Crop image</summary><p class="muted">Trim a percentage from each edge to focus on one recipe.</p><div class="scan-crop">${['top','right','bottom','left'].map(edge=>`<label>${edge[0].toUpperCase()+edge.slice(1)} (%)<input id="scan-${edge}" type="number" min="0" max="90" value="0"></label>`).join('')}</div><button type="button" id="scan-crop">Apply crop</button></details>`:''}
      <p class="muted">Extract text sends this image to Google Cloud Vision for processing in the EU. The scan is not saved as a recipe photo.</p><button type="button" id="recipe-ocr" ${s.scan?'':'disabled'}>Extract text</button></div>
      <div class="scan-text"><label>Recipe text<textarea id="recipe-text" maxlength="50000" rows="18" required>${esc(s.rawText)}</textarea></label><p class="muted">Compare with the image and check quantities, units and temperatures before creating a draft. You can also paste text directly.</p>
      ${s.scan?.result?`<div class="scan-findings" role="status">${s.scan.result.uncertainCount?`<strong>Check ${s.scan.result.uncertainCount} uncertain ${s.scan.result.uncertainCount===1?'word':'words'}</strong><p>Amber marks show words to review.${s.scan.result.uncertainCount>100?' Showing the first 100.':''}</p><div class="scan-words">${s.scan.result.uncertainWords.map(w=>`<mark>${esc(w.text)}</mark>`).join(' ')}</div>`:'No low-confidence words were flagged. Please still review the text.'}</div>`:''}</div></div>
      <button class="primary" type="submit" ${!s.cooks.length?'disabled':''}>Create draft</button>`:`
      <p>Author: <strong>${esc(author?.displayName||s.authorId)}</strong></p><p class="muted">Draft in this tab</p>
      ${s.draft.warnings?.length?`<div class="notice">${s.draft.warnings.map(esc).join('<br>')}</div>`:''}
      <fieldset ${s.locked||s.review?'disabled':''}><label>Title<input id="recipe-title" required maxlength="300" value="${esc(s.draft.title)}"></label><label>Servings<input id="recipe-servings" type="number" min="1" step="1" required value="${s.draft.servings||''}"></label><label>Description<textarea id="recipe-description" maxlength="5000">${esc(s.draft.description||'')}</textarea></label>
      <h3>Ingredients</h3>${s.draft.ingredients.map((i,n)=>`<div class="recipe-row"><label>Ingredient ${n+1}<input data-ingredient="${n}" value="${esc(i.text)}" required maxlength="500"></label><button type="button" data-remove-ingredient="${n}" aria-label="Remove ingredient ${n+1}" title="Remove ingredient"><i data-lucide="trash-2"></i></button></div>`).join('')}<button type="button" id="recipe-add-ingredient">Add ingredient</button>
      <h3>Method</h3>${s.draft.steps.map((i,n)=>`<div class="recipe-step"><label>Step ${n+1}<textarea data-step="${n}" required maxlength="5000">${esc(i.instruction)}</textarea></label><label>Minutes (optional)<input type="number" min="1" max="10080" step="1" data-duration="${n}" value="${i.durationMinutes??''}"></label><button type="button" data-remove-step="${n}" aria-label="Remove step ${n+1}" title="Remove step"><i data-lucide="trash-2"></i></button></div>`).join('')}<button type="button" id="recipe-add-step">Add step</button>
      <h3>Dish photos (${s.images.length}/5)</h3><div class="recipe-photos">${s.images.map((image,n)=>`<div><img src="${image}" alt="Dish photo ${n+1}"><button type="button" data-remove-photo="${n}" aria-label="Remove photo ${n+1}" title="Remove photo"><i data-lucide="trash-2"></i></button></div>`).join('')}</div><label>Add dish photos<input id="recipe-images" type="file" accept="image/jpeg,image/png,image/webp" multiple ${s.images.length>=5?'disabled':''}></label></fieldset>
      <div class="recipe-actions">${s.review&&!s.locked?'<button type="button" id="recipe-back">Back to draft</button>':''}<button class="primary" type="submit">${s.review?s.locked?'Retry publication':'Publish recipe':'Review recipe'}</button><button type="button" id="recipe-discard">Discard draft</button></div>`}</form></section>`;
    createIcons({icons:{Trash2}});
    const bind=(id,fn)=>{if($(id))$(id).onclick=fn;};
    if($('recipe-ai-agree'))$('recipe-ai-agree').onchange=()=>{$('recipe-ai-save').disabled=!$('recipe-ai-agree').checked;};
    bind('recipe-ai-save',()=>{if(!$('recipe-ai-agree').checked)return;capture();const version=s.consent.version;run(async()=>{
      const status=await send('consent',{action:'grant',version});if(current!==epoch)return;s.consent=status;
      notice(status.cookGranted?'Your consent was saved. Retry creating the draft or publishing.':'Your consent was saved. The selected Cook still needs to accept OpenAI consent in the app.');
    });});
    if($('recipe-author'))$('recipe-author').onchange=()=>{capture();render();};
    if($('recipe-scan'))$('recipe-scan').onchange=()=>{capture();const file=$('recipe-scan').files[0];if(file)run(async()=>{const scan=await readScan(file);if(current===epoch)s.scan=scan;});};
    const margins=()=>Object.fromEntries(['top','right','bottom','left'].map(edge=>[edge,Number($('scan-'+edge).value)]));
    if(s.scan&&$('scan-preview')){drawScan(s.scan,$('scan-preview'));for(const edge of ['top','right','bottom','left'])$('scan-'+edge).oninput=()=>drawScan(s.scan,$('scan-preview'),margins());}
    bind('scan-zoom',()=>{$('scan-preview').classList.toggle('enlarged');drawScan(s.scan,$('scan-preview'));$('scan-zoom').textContent=$('scan-preview').classList.contains('enlarged')?'Fit preview':'Enlarge preview';});
    bind('scan-rotate',()=>{capture();rotateScan(s.scan);render();});
    bind('scan-reset',()=>{capture();s.scan.canvas=s.scan.original;s.scan.result=null;render();});
    bind('scan-remove',()=>{capture();s.scan=null;render();});
    bind('scan-crop',()=>{capture();const edges=margins();run(async()=>cropScan(s.scan,edges));});
    bind('recipe-ocr',()=>{capture();if(s.rawText.trim()&&!confirm('Replace the current recipe text with a new extraction?'))return;run(async()=>{
      if(!s.authorId)throw Error('Select a verified Munchii Cook.');if(!s.scan)throw Error('Select a recipe-text image.');
      const image=encodeScan(s.scan);notice('Reading recipe text with Google Cloud Vision…');
      const result=await send('extract',{image,confirmGoogleVision:true});if(current!==epoch)return;
      s.scan.result=result;s.rawText=result.text;notice('Text extracted. Review it against the image before creating a draft.');
    });});
    bind('recipe-add-ingredient',()=>{capture();if(s.draft.ingredients.length<100)s.draft.ingredients.push({id:crypto.randomUUID(),text:''});render();});
    bind('recipe-add-step',()=>{capture();if(s.draft.steps.length<100)s.draft.steps.push({instruction:'',durationMinutes:null});render();});
    for(const [selector,field] of [['ingredient','ingredients'],['step','steps'],['photo','images']])root.querySelectorAll(`[data-remove-${selector}]`).forEach(b=>b.onclick=()=>{capture();(field==='images'?s.images:s.draft[field]).splice(Number(b.getAttribute(`data-remove-${selector}`)),1);render();});
    if($('recipe-images'))$('recipe-images').onchange=()=>{capture();const files=[...$('recipe-images').files];run(async()=>{if(files.length+s.images.length>5)throw Error('A recipe can contain up to five photos.');const photos=[];for(const f of files)photos.push(await photo(f));if(current===epoch)s.images.push(...photos);});};
    bind('recipe-back',()=>{s.review=false;render();});
    bind('recipe-discard',()=>{if(confirm('Discard this draft? If a publication timed out, check the Cook profile before starting another recipe.')){resetRecipes();showRecipes(root,{api,project,notice});}});
    $('recipe-form').oninput=()=>{if(!s.locked)capture();};
    $('recipe-form').onsubmit=e=>{e.preventDefault();if(busy)return;capture();run(async()=>{
      if(!s.draft){if(!s.authorId)throw Error('Select a verified Munchii Cook.');if(!await checkConsent())return;const d=await send('parse',{rawText:s.rawText,language:s.language});if(current!==epoch)return;s.draft={...d,servings:d.servings??1,ingredients:(d.ingredients||[]).map(i=>({id:crypto.randomUUID(),text:[i.quantity,i.unit,i.name].filter(Boolean).join(' ')})),steps:(d.steps||[]).map(i=>({instruction:i.instruction,durationMinutes:i.durationMinutes??null}))};s.rawText='';}
      else if(!s.review){validate();s.review=true;}
      else {validate();if(!await checkConsent())return;s.locked=true;const d=s.draft;
        const post={id:s.postId,postType:'originalRecipe',recipeTitle:d.title.trim(),description:d.description||'',caption:d.description||'',servings:d.servings,ingredientNames:d.ingredients.map(i=>i.text.trim()),ingredientCatalog:[],ingredients:d.ingredients.map(i=>({id:i.id,text:i.text.trim()})),steps:d.steps.map((i,n)=>({id:`${s.postId}-step-${n}`,order:n+1,instruction:i.instruction.trim(),...(i.durationMinutes!==null?{durationMinutes:i.durationMinutes}:{})})),stepsPreview:d.steps.map(i=>i.instruction.trim()).join('\n'),imageURLs:[],imagePlaceholders:[]};
        try{const result=await send('publish',{post,images:s.images.map(i=>i.split(',')[1])});if(current!==epoch)return;s.draft=null;s.scan=null;s.images=[];s.review=false;s.locked=false;s.postId=crypto.randomUUID();notice(`Recipe published: ${result.postId}`);}catch(error){if(!error.status||error.status>=500)throw error;s.locked=false;throw error;}}
    });};
  }
  render();
}
