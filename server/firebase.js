import {readFileSync} from 'node:fs';
import {initializeApp, cert} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';

export function loadEnvironments(env = process.env) {
  if (env.FIREBASE_AUTH_EMULATOR_HOST || env.FIRESTORE_EMULATOR_HOST) throw new Error('Emulator overrides are not allowed in this service.');
  const result = {};
  for (const name of ['dev', 'prod']) {
    const prefix = `FIREBASE_${name.toUpperCase()}_`;
    const web = {projectId: env[prefix+'PROJECT_ID'] || '', apiKey: env[prefix+'API_KEY'] || '',
      authDomain: env[prefix+'AUTH_DOMAIN'] || '', appId: env[prefix+'APP_ID'] || ''};
    const allowed = new Set((env[`ADMIN_${name.toUpperCase()}_EMAILS`] || '').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean));
    let auth, db;
    if (Object.values(web).every(Boolean) && allowed.size) {
      try {
        const serviceAccount = JSON.parse(readFileSync(`/run/admin-secrets/${name}.json`, 'utf8'));
        if (serviceAccount.project_id !== web.projectId) throw new Error('Credential project mismatch');
        const app = initializeApp({credential: cert(serviceAccount), projectId: web.projectId}, name);
        auth = getAuth(app); db = getFirestore(app);
      } catch { console.error(`Admin ${name} disabled: check its configuration and credential file.`); }
    }
    result[name] = {web, allowed, auth, db, enabled: !!auth};
  }
  if (result.dev.web.projectId && result.dev.web.projectId === result.prod.web.projectId) throw new Error('Dev and prod must use different Firebase projects.');
  return result;
}
