import { PASSED, readGate } from './ageGate'

/**
 * Ask someone who isn't signed in to come in. A browser that has never signed in
 * or passed the age check gets the Join screen, so a newcomer with a finished story isn't
 * met by "Sign in with passkey".
 * Either screen has a link to the other.
 */
export function openSignin() {
  const known = readGate() === PASSED || document.cookie.includes('hw_last_email=')
  window.dispatchEvent(new CustomEvent('open-signin', { detail: { mode: known ? 'signin' : 'signup' } }))
}
