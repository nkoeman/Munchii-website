import {FieldPath,Timestamp} from 'firebase-admin/firestore';
import {HttpError,documentId,requireValue} from './policy.js';

const PAGE=50;
const text=(value,max=2000)=>typeof value==='string'?value.slice(0,max):'';
const choice=(value,choices)=>choices.includes(value)?value:'unknown';

function cursorValues(cursor,projectId){
  try{
    requireValue(typeof cursor==='string'&&cursor.length<=4096&&/^[A-Za-z0-9_-]+$/.test(cursor),400,'Invalid feedback cursor.');
    const data=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));
    requireValue(data.projectId===projectId&&Number.isSafeInteger(data.seconds)&&Number.isInteger(data.nanoseconds),400,'Invalid feedback cursor.');
    return [new Timestamp(data.seconds,data.nanoseconds),documentId(data.id)];
  }catch{throw new HttpError(400,'Invalid feedback cursor. Refresh the feedback list.');}
}

export async function listFeedback(req,res){
  const {db,web}=req.environment;
  let query=db.collection('feedback').orderBy('createdAt','desc').orderBy(FieldPath.documentId(),'desc').limit(PAGE+1);
  if(req.query.cursor)query=query.startAfter(...cursorValues(req.query.cursor,web.projectId));
  const docs=(await query.get()).docs, page=docs.slice(0,PAGE);
  const ids=[...new Set(page.map(doc=>doc.data()?.userId).filter(id=>{
    try{return documentId(id);}catch{return false;}
  }))];
  const profiles=ids.length?await db.getAll(...ids.map(id=>db.doc(`users/${id}`))):[];
  const users=new Map(ids.map((id,i)=>[id,profiles[i].data()??{}]));
  const items=page.map(doc=>{
    const d=doc.data()??{},user=users.get(d.userId)??{};
    return {id:doc.id,userId:text(d.userId,128),displayName:text(user.displayName,200),username:text(user.publicUsername??user.username,200),
      journeyPoint:choice(d.journeyPoint,['recipe_created','cook_mode_completed']),reaction:choice(d.reaction,['negative','neutral','positive']),
      inputType:choice(d.inputType,['reactionOnly','text','voice']),feedbackText:text(d.feedbackText,4000),contextId:text(d.contextId,512),
      createdAt:d.createdAt instanceof Timestamp?d.createdAt.toDate().toISOString():null,
      appVersion:text(d.appVersion,64),buildNumber:text(d.buildNumber,64),language:text(d.language,32),platform:text(d.platform,32)};
  });
  let next=null;
  if(docs.length>PAGE){
    const last=page.at(-1),time=last.data().createdAt;
    requireValue(time instanceof Timestamp,500,'Feedback contains an invalid submission date.');
    next=Buffer.from(JSON.stringify({projectId:web.projectId,id:last.id,seconds:time.seconds,nanoseconds:time.nanoseconds})).toString('base64url');
  }
  res.json({items,next});
}
