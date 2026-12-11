import express from 'express';
import {FieldPath, Timestamp} from 'firebase-admin/firestore';
import {HttpError, requireValue, documentId, authorize, cookPatch, reportPatch} from './policy.js';

const PAGE = 50;
const date = value => value?.toDate?.().toISOString() ?? null;
const version = doc => doc.updateTime?.toDate().toISOString() + ':' + (doc.updateTime?.nanoseconds ?? 0);
function profile(doc, user) {
  const d = doc.data() ?? {};
  return {id: user.uid, email: user.email ?? '', displayName: d.displayName ?? user.displayName ?? '',
    username: d.publicUsername ?? d.username ?? '', createdAt: user.metadata.creationTime,
    lastSignIn: user.metadata.lastSignInTime ?? null, disabled: user.disabled,
    accountType: d.accountType ?? 'regular', isVerified: d.isVerified ?? false, isActive: d.isActive ?? true,
    specialties: d.specialties ?? [], cookFollowerCount: d.cookFollowerCount ?? 0,
    hasProfile: doc.exists, version: doc.exists ? version(doc) : null,
    lastAdminChange: d.lastAdminChange ? {by: d.lastAdminChange.by, at: date(d.lastAdminChange.at)} : null};
}
function report(doc) {
  const d = doc.data(), f = d.adminFollowUp;
  return {id: doc.id, version: version(doc), contentId: d.contentId ?? '', contentType: d.contentType ?? '',
    reportingUserId: d.reportingUserId ?? '', reportedUserId: d.reportedUserId ?? '', reason: d.reason ?? '',
    status: d.status ?? 'unknown', createdAt: date(d.createdAt), closedAt: date(d.closedAt),
    followUp: f ? {assignee: f.assignee, note: f.note, updatedBy: f.updatedBy, updatedAt: date(f.updatedAt)} : null};
}
export function createApp(environments, origins) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); next();});
  app.get('/health', (req,res)=>res.json({ok:true}));
  app.get('/config', (req,res)=>res.json(Object.fromEntries(Object.entries(environments).map(([key,e])=>[key,{enabled:e.enabled, projectId:e.web.projectId, ...(e.enabled ? {firebase:e.web} : {})}]))));
  app.use(express.json({limit:'16kb'}));
  app.use('/:environment', async (req,res,next)=>{
    requireValue(['dev','prod'].includes(req.params.environment),404,'Unknown environment.');
    const e = environments[req.params.environment];
    requireValue(e?.enabled,503,'This environment has not been configured.');
    if (!['GET','HEAD'].includes(req.method)) {
      requireValue(origins.has(req.get('origin')),403,'Request origin is not allowed.');
      requireValue(req.is('application/json'),415,'Use application/json.');
      requireValue(req.body?.confirmProject === e.web.projectId,400,'Confirm the target Firebase project.');
    }
    req.actor = await authorize(e.auth,e.allowed,req.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]);
    req.environment = e;
    next();
  });
  app.get('/:environment/session',(req,res)=>res.json({uid:req.actor.uid, projectId:req.environment.web.projectId}));
  app.get('/:environment/users',async (req,res)=>{
    const {auth,db} = req.environment;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    requireValue(search.length <= 254,400,'Search is too long.');
    let users, next = null;
    if (search) {
      try {
        if (search.startsWith('@')) {
          const docs = await db.collection('users').where('searchUsernameLowercase','==',search.slice(1).toLowerCase()).limit(PAGE).get();
          users = docs.empty ? [] : (await auth.getUsers(docs.docs.map(d=>({uid:d.id})))).users;
        } else users = [await (search.includes('@') ? auth.getUserByEmail(search) : auth.getUser(documentId(search)))];
      } catch (e) {if (e.code === 'auth/user-not-found') users = []; else throw e;}
    } else {
      const cursor = typeof req.query.cursor === 'string' ? req.query.cursor : undefined;
      requireValue(!cursor || cursor.length < 4096,400,'Invalid cursor.');
      const list = await auth.listUsers(PAGE,cursor); users = list.users; next = list.pageToken ?? null;
    }
    const docs = users.length ? await db.getAll(...users.map(u=>db.doc(`users/${documentId(u.uid)}`))) : [];
    res.json({items:users.map((u,i)=>profile(docs[i],u)), next});
  });
  app.patch('/:environment/users/:id/cook', async (req,res)=>{
    const {db} = req.environment, id = documentId(req.params.id);
    const ref = db.doc(`users/${id}`);
    await db.runTransaction(async tx=>{
      const doc = await tx.get(ref);
      const deletion = await tx.get(db.doc(`accountDeletionJobs/${id}`));
      requireValue(doc.exists,404,'The user has no app profile.');
      requireValue(!deletion.exists,409,'Account deletion is in progress or completed.');
      requireValue(req.body.version === version(doc),409,'This user changed. Reload before saving.');
      tx.update(ref,{...cookPatch(req.body,doc.data()),lastAdminChange:{by:req.actor.uid,at:Timestamp.now(),action:'cook-settings'}});
    });
    res.json({ok:true});
  });
  app.get('/:environment/reports',async (req,res)=>{
    const {db} = req.environment;
    let query = db.collection('reports');
    const status = req.query.status ?? 'open';
    requireValue(['all','open','resolved','dismissed'].includes(status),400,'Invalid report filter.');
    if(status !== 'all') query = query.where('status','==',status);
    query = query.orderBy(FieldPath.documentId()).limit(PAGE+1);
    if(req.query.cursor) query = query.startAfter(documentId(req.query.cursor));
    const docs = (await query.get()).docs;
    res.json({items:docs.slice(0,PAGE).map(report),next:docs.length > PAGE ? docs[PAGE-1].id : null});
  });
  app.patch('/:environment/reports/:id',async (req,res)=>{
    const {db} = req.environment, ref = db.doc(`reports/${documentId(req.params.id)}`);
    await db.runTransaction(async tx=>{
      const doc = await tx.get(ref);
      requireValue(doc.exists,404,'Report not found.');
      requireValue(req.body.version === version(doc),409,'This case changed. Reload before saving.');
      tx.update(ref,reportPatch(req.body,doc.data(),req.actor.uid,Timestamp.now()));
    });
    res.json({ok:true});
  });
  app.get('/:environment/blocks',async (req,res)=>{
    const {db} = req.environment, uid = req.query.user ? documentId(req.query.user) : null;
    let query = uid ? db.collection(`users/${uid}/blockedUsers`) : db.collectionGroup('blockedUsers');
    query = query.orderBy(FieldPath.documentId()).limit(PAGE+1);
    if(req.query.cursor) {
      const cursor = req.query.cursor;
      requireValue(typeof cursor === 'string' && /^users\/[^/]+\/blockedUsers\/[^/]+$/.test(cursor),400,'Invalid cursor.');
      requireValue(!uid || cursor.split('/')[1] === uid,400,'Cursor belongs to another user.');
      query = query.startAfter(db.doc(cursor));
    }
    const docs = (await query.get()).docs;
    res.json({items:docs.slice(0,PAGE).filter(d=>/^users\/[^/]+\/blockedUsers\/[^/]+$/.test(d.ref.path)).map(d=>({id:d.ref.path, userId:d.ref.path.split('/')[1],blockedUserId:d.id,createdAt:date(d.get('createdAt'))})),next:docs.length > PAGE ? docs[PAGE-1].ref.path : null});
  });
  app.use((req,res)=>res.status(404).json({error:'Not found.'}));
  app.use((error,req,res,next)=>{
    if(error instanceof HttpError) return res.status(error.status).json({error:error.message});
    if(error.type === 'entity.parse.failed') return res.status(400).json({error:'Invalid JSON.'});
    if(error.type === 'entity.too.large') return res.status(413).json({error:'Request is too large.'});
    console.error('Admin request failed', {code:String(error.code ?? 'unknown')});
    res.status(500).json({error:'The request failed. Check server access and Firebase configuration, then retry.'});
  });
  return app;
}
