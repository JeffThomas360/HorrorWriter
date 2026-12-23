import { test, expect } from 'vitest'
import { giveUpRows, giveUpWindow } from './giveUp'

const row = (flow, step, n) => ({ flow, step, n })

test('each flow reads as one line, in the order a person meets the steps', () => {
  const rows = giveUpRows([
    row('join', 'finished', 11), row('join', 'opened', 40), row('join', 'method_chosen', 22), row('join', 'age_passed', 31),
    row('publish', 'opened', 6), row('publish', 'started', 5), row('publish', 'submitted', 3), row('publish', 'finished', 3),
  ])
  expect(rows).toEqual([
    { flow: 'join', label: 'Join', text: 'opened 40 · age check 31 · chose method 22 · joined 11' },
    { flow: 'publish', label: 'Publish a story', text: 'opened 6 · started writing 5 · pressed Publish 3 · published 3' },
  ])
})

test('the other four flows, as worded', () => {
  const all = (flow, steps) => steps.map((s) => row(flow, s, 1))
  const rows = giveUpRows([
    ...all('ritual', ['opened', 'started', 'submitted', 'finished']),
    ...all('critique', ['started', 'submitted', 'finished']),
    ...all('post', ['opened', 'started', 'submitted', 'finished']),
    ...all('ticket', ['opened', 'submitted', 'finished']),
  ])
  expect(rows.map((r) => `${r.label}: ${r.text}`)).toEqual([
    'Ritual entry: opened 1 · started writing 1 · pressed Post 1 · posted 1',
    'Critique: started writing 1 · pressed Post 1 · posted 1',
    'Thread or reply: opened 1 · started writing 1 · pressed Post 1 · posted 1',
    'Ticket: opened 1 · pressed Send 1 · sent 1',
  ])
})

test('a count of zero is shown, since that is the point', () => {
  expect(giveUpRows([row('ticket', 'opened', 2), row('ticket', 'submitted', 0), row('ticket', 'finished', 0)])[0].text)
    .toBe('opened 2 · pressed Send 0 · sent 0')
})

test('nothing back from the database gives no lines', () => {
  expect(giveUpRows(undefined)).toEqual([])
  expect(giveUpRows([])).toEqual([])
})

// "Finished" is read from real rows and reaches back before steps were counted. Asking for
// 30 days on day one would set a month of published stories against an hour of steps.
test('until there are 30 days of steps, the window starts the day counting did', () => {
  expect(giveUpWindow(Date.UTC(2026, 11, 23, 15))).toEqual({ days: 1, label: 'since Dec 23' })
  expect(giveUpWindow(Date.UTC(2027, 0, 1, 0))).toEqual({ days: 10, label: 'since Dec 23' })
})

test('after that it is the last 30 days', () => {
  expect(giveUpWindow(Date.UTC(2027, 0, 21, 0))).toEqual({ days: 30, label: 'last 30 days' })
  expect(giveUpWindow(Date.UTC(2027, 5, 1, 0))).toEqual({ days: 30, label: 'last 30 days' })
})

test('a clock set before counting began still asks for a day', () => {
  expect(giveUpWindow(Date.UTC(2026, 11, 20)).days).toBe(1)
})
