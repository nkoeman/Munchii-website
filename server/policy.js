export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function requireValue(condition, status, message) {
  if (!condition) throw new HttpError(status, message);
}
export function documentId(value) {
  requireValue(typeof value === 'string' && value.length > 0 && value.length <= 128 && !/[\/\x00-\x1f]/.test(value) && value !== '.' && value !== '..', 400, 'Invalid record ID.');
  return value;
}
export function hasDelegatedAccess(user, grant) {
  return grant?.enabled === true && typeof user.email === 'string'
    && grant.email === user.email.toLowerCase()
    && typeof user.metadata?.creationTime === 'string'
    && grant.userCreatedAt === user.metadata.creationTime;
}
export async function authorize(auth, allowed, token, db) {
  requireValue(token, 401, 'Sign in to this environment.');
  let claims;
  try { claims = await auth.verifyIdToken(token, true); }
  catch { throw new HttpError(401, 'Your session expired or is not valid for this environment.'); }
  requireValue(claims.email_verified === true && typeof claims.email === 'string', 403, 'A verified email is required for administrator access.');
  const current = await auth.getUser(claims.uid);
  requireValue(!current.disabled && current.emailVerified === true && current.email?.toLowerCase() === claims.email.toLowerCase(),403,'Administrator access is no longer valid.');
  if (!allowed.has(claims.email.toLowerCase())) {
    const grant = db ? await db.doc(`adminAccess/${documentId(claims.uid)}`).get() : null;
    requireValue(hasDelegatedAccess(current, grant?.data()),403,'This account is not an administrator in this environment.');
  }
  return {...claims, identityCreatedAt: current.metadata?.creationTime};
}
export function cookPatch(body, current) {
  requireValue(['regular', 'munchiiCook'].includes(body.accountType), 400, 'Choose a valid account type.');
  requireValue(typeof body.isVerified === 'boolean' && typeof body.isActive === 'boolean', 400, 'Invalid Cook settings.');
  requireValue(Array.isArray(body.specialties) && body.specialties.length <= 10 && body.specialties.every(s => typeof s === 'string' && s.trim().length > 0 && s.length <= 60), 400, 'Use up to 10 specialties, each at most 60 characters.');
  const normalize = s => s.toLowerCase().trim().replace(/^@/, '').trim().replace(/\s+/g, ' ');
  const patch = {accountType: body.accountType, isVerified: body.accountType === 'munchiiCook' && body.isVerified,
    isActive: body.isActive, specialties: [...new Set(body.specialties.map(s => s.trim()))]};
  if (body.accountType === 'munchiiCook') Object.assign(patch, {
    displayNameLowercase: normalize(String(current.displayName ?? '')),
    publicUsernameLowercase: normalize(String(current.publicUsername ?? current.publicUsernameLowercase ?? current.username ?? '')),
    specialtiesNormalized: [...new Set(patch.specialties.map(normalize))],
    ...(typeof current.cookPriority === 'number' ? {} : {cookPriority: 0}),
    ...(typeof current.cookFollowerCount === 'number' ? {} : {cookFollowerCount: 0})
  });
  return patch;
}
export function reportPatch(body, current, actor, now) {
  requireValue(['open', 'resolved', 'dismissed'].includes(body.status), 400, 'Invalid report status.');
  requireValue(typeof body.note === 'string' && body.note.trim().length <= 4000, 400, 'Follow-up notes must be at most 4,000 characters.');
  requireValue(['', actor, current.adminFollowUp?.assignee].filter(v=>typeof v === 'string').includes(body.assignee), 400, 'Assign the case to yourself or leave it unassigned.');
  requireValue(current.status === 'open', 409, 'This report is closed. Its retention clock cannot be restarted.');
  requireValue(body.note.trim().length > 0, 400, 'Add a follow-up note before saving.');
  const created = current.createdAt?.toMillis?.();
  requireValue(Number.isFinite(created) && created <= now.toMillis(), 409, 'The report creation date needs manual review.');
  return {status: body.status,
    ...(body.status !== 'open' ? {closedAt: now} : {}),
    adminFollowUp: {assignee: body.assignee, note: body.note.trim(), updatedBy: actor, updatedAt: now}};
}
