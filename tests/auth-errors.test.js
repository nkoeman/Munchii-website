import test from 'node:test';
import assert from 'node:assert/strict';
import {signInError} from '../admin/auth-errors.js';

test('domain failures identify the Firebase setting and error code',()=>{
  const message=signInError({code:'auth/unauthorized-domain'});
  assert.match(message,/Authorized domains/);
  assert.match(message,/auth\/unauthorized-domain/);
});
test('unknown Firebase errors show their code, not raw provider details',()=>{
  const message=signInError({code:'auth/internal-error',message:'sensitive provider details'});
  assert.match(message,/auth\/internal-error/);
  assert(!message.includes('sensitive provider details'));
});
test('server access-denial messages are preserved',()=>{
  assert.equal(signInError(new Error('Not an administrator.')),'Not an administrator.');
});
