/**
 * Words for "Where people give up" on Admin → Users: turns the rows from
 * admin_step_funnel() into one line per flow. Pure: no fetching, no React.
 */

const FLOWS = [
  { flow: 'join', label: 'Join', steps: [['opened', 'opened'], ['age_passed', 'age check'], ['method_chosen', 'chose method'], ['finished', 'joined']] },
  { flow: 'publish', label: 'Publish a story', steps: [['opened', 'opened'], ['started', 'started writing'], ['submitted', 'pressed Publish'], ['finished', 'published']] },
  { flow: 'ritual', label: 'Ritual entry', steps: [['opened', 'opened'], ['started', 'started writing'], ['submitted', 'pressed Post'], ['finished', 'posted']] },
  { flow: 'critique', label: 'Critique', steps: [['started', 'started writing'], ['submitted', 'pressed Post'], ['finished', 'posted']] },
  { flow: 'post', label: 'Thread or reply', steps: [['opened', 'opened'], ['started', 'started writing'], ['submitted', 'pressed Post'], ['finished', 'posted']] },
  { flow: 'ticket', label: 'Ticket', steps: [['opened', 'opened'], ['submitted', 'pressed Send'], ['finished', 'sent']] },
]

/** One { flow, label, text } per flow the database returned, in a fixed order. */
export function giveUpRows(funnel) {
  const rows = Array.isArray(funnel) ? funnel : []
  return FLOWS.flatMap(({ flow, label, steps }) => {
    const mine = rows.filter((r) => r.flow === flow)
    if (!mine.length) return []
    const count = (step) => Number(mine.find((r) => r.step === step)?.n) || 0
    return [{ flow, label, text: steps.map(([step, words]) => `${words} ${count(step)}`).join(' · ') }]
  })
}

// The UTC day steps began to be sent. "Finished" comes from real rows that go back
// further, so a longer window would set old stories against steps nobody was counting.
const COUNTING_SINCE = Date.UTC(2026, 11, 23)
const DAY = 24 * 60 * 60 * 1000
const WINDOW = 30

/** How far back to ask for, and how to say it. */
export function giveUpWindow(now = Date.now()) {
  const days = Math.floor((now - COUNTING_SINCE) / DAY) + 1
  return days >= WINDOW
    ? { days: WINDOW, label: 'last 30 days' }
    : { days: Math.max(days, 1), label: 'since Dec 23' }
}
