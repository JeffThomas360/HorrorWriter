import { supabase } from '../supabaseClient'
import { isPlaywrightTest } from './testMode'

/**
 * Where people give up: notes that someone reached a step of joining, publishing,
 * entering a Ritual and so on. The step's name only, never what they wrote.
 *
 * The finish is never sent. The Keeper's roll-up reads it from the real row (the
 * account, the story, the entry), which cannot be wrong.
 *
 * The names live in known_steps() in the database, which ignores any it doesn't
 * know; steps.test.js checks the calls in this site against that list.
 *
 * Neither function returns, waits or throws: nothing here may get in the way of the
 * thing it is watching. Off in Playwright test mode, like arrivalApi.js.
 */

const JOIN_KEY = 'hw:join-steps'

// What this page has already sent. The database keeps one row per member, step and
// day anyway; this keeps a call from going out on every keystroke.
const sent = new Set()

const off = () => typeof window === 'undefined' || !supabase || isPlaywrightTest()

function send(fn, flow, step) {
  try {
    Promise.resolve(supabase.rpc(fn, { p_flow: flow, p_step: step })).catch(() => {})
  } catch {
    /* no one to tell */
  }
}

/** A signed-in member reached a step. Nothing is sent for a visitor (no `userId`). */
export function noteStep(userId, flow, step) {
  if (!userId || off()) return
  const key = `${userId}:${flow}:${step}`
  if (sent.has(key)) return
  sent.add(key)
  send('log_member_step', flow, step)
}

/** The Join steps this browser has counted today, or [] when that can't be read. */
function countedToday(day) {
  try {
    const saved = JSON.parse(window.localStorage.getItem(JOIN_KEY))
    return saved?.day === day && Array.isArray(saved.steps) ? saved.steps : []
  } catch {
    return []
  }
}

/**
 * A visitor reached a step of joining. Adds one to today's total: no id, address or
 * device goes with it. This browser remembers the day's steps so a reload isn't a
 * second visit.
 */
export function noteJoinStep(step) {
  if (off()) return
  const day = new Date().toISOString().slice(0, 10)
  const key = `join:${step}:${day}`
  if (sent.has(key)) return
  sent.add(key)
  const steps = countedToday(day)
  if (steps.includes(step)) return
  try {
    window.localStorage.setItem(JOIN_KEY, JSON.stringify({ day, steps: [...steps, step] }))
  } catch {
    /* storage unavailable: `sent` still holds for this page */
  }
  send('tally_step', 'join', step)
}
