import {FieldPath} from 'firebase-admin/firestore';
import {HttpError, requireValue, documentId} from './policy.js';

export async function recipeCooks(req,res) {
  let query=req.environment.db.collection('users').where('accountType','==','munchiiCook').orderBy(FieldPath.documentId()).limit(51);
  if(req.query.cursor)query=query.startAfter(documentId(req.query.cursor));
  const docs=(await query.get()).docs;
  res.json({items:docs.slice(0,50).filter(d=>d.get('isVerified')===true&&d.get('isActive')!==false).map(d=>({id:d.id,displayName:d.get('displayName')||d.id,username:d.get('publicUsername')||''})),next:docs.length>50?docs[49].id:null});
}
export function recipeOperation(name, fetcher=fetch) {
  return async(req,res)=>{
    const authorId=documentId(req.body.authorId);
    const author=await req.environment.db.doc(`users/${authorId}`).get();
    requireValue(author.get('accountType')==='munchiiCook'&&author.get('isVerified')===true&&author.get('isActive')!==false,400,'Select an active, verified Munchii Cook.');
    const body=name==='adminParseRecipe'?{authorId,rawText:req.body.rawText,language:req.body.language}:name==='adminExtractRecipeText'?{authorId,image:req.body.image,confirmGoogleVision:req.body.confirmGoogleVision}:name==='adminRecipeConsent'?{authorId,action:req.body.action,version:req.body.version}:{authorId,post:req.body.post,images:req.body.images};
    let response;
    try {response=await fetcher(`https://europe-west1-${req.environment.web.projectId}.cloudfunctions.net/${name}`,{
      method:'POST',headers:{Authorization:req.get('authorization'),'Content-Type':'application/json'},body:JSON.stringify({data:body}),signal:AbortSignal.timeout(310000)
    });}catch {throw new HttpError(504,'The recipe service timed out. Keep this draft and retry with the same recipe ID.');}
    if(response.status===404)throw new HttpError(503,'Admin recipe functions have not been deployed to this environment.');
    let data;try {data=await response.json();}catch {throw new HttpError(502,'Recipe service returned an invalid response.');}
    if(data.error||!response.ok)throw new HttpError(response.status>=500?502:response.status===401||response.status===403?400:422,data.error?.message||'Recipe validation or moderation failed.');
    res.json(data.result ?? data.data);
  };
}
