export function signInError(error) {
  const messages = {
    'auth/unauthorized-domain': 'This website domain is not authorized for the selected Firebase project. Add it in Firebase Authentication > Settings > Authorized domains.',
    'auth/operation-not-allowed': 'This sign-in provider is not enabled in the selected Firebase project.',
    'auth/popup-blocked': 'Your browser blocked the sign-in popup. Allow popups for this website and try again.',
    'auth/popup-closed-by-user': 'The sign-in window was closed before sign-in finished. Please try again.',
    'auth/cancelled-popup-request': 'Another sign-in attempt interrupted this one. Please try again.',
    'auth/account-exists-with-different-credential': 'This account uses a different sign-in provider in the selected project. Sign in with that provider or link the accounts through a trusted account-management process.',
    'auth/network-request-failed': 'Could not reach Firebase. Check your connection and try again.',
    'auth/invalid-credential': 'The email or password is incorrect for the selected environment.',
    'auth/too-many-requests': 'Firebase temporarily blocked further attempts. Wait before trying again.'
  };
  if (typeof error.code === 'string' && error.code.startsWith('auth/')) {
    return `${messages[error.code] || 'Firebase sign-in failed. Check the selected project configuration.'} (${error.code})`;
  }
  return error.message || 'Sign-in failed. Please try again.';
}
