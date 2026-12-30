import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openSignin } from './openSignin'
import { markSignedIn } from './ageGate'

const heard = vi.fn()
const clearCookie = () => { document.cookie = 'hw_last_email=; max-age=0; path=/' }
beforeEach(() => { localStorage.clear(); clearCookie(); heard.mockClear(); window.addEventListener('open-signin', heard) })
afterEach(() => { window.removeEventListener('open-signin', heard); clearCookie() })
const mode = () => heard.mock.calls[0][0].detail.mode

test('a newcomer gets the Join screen', () => {
  openSignin()
  expect(mode()).toBe('signup')
})

test('a browser a member has signed in on gets the sign-in screen', () => {
  markSignedIn()
  openSignin()
  expect(mode()).toBe('signin')
})

test('so does one that has asked for an email link', () => {
  document.cookie = 'hw_last_email=a%40b.c; path=/'
  openSignin()
  expect(mode()).toBe('signin')
})
