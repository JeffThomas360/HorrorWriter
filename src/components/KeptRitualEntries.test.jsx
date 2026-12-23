import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'

const client = vi.hoisted(() => ({}))
vi.mock('../supabaseClient', () => ({ supabase: client }))
vi.mock('./AuthContext', () => ({ useAuth: () => ({ session: { user: { id: 'u-1' } } }) }))
vi.mock('../lib/sealLoader', () => ({ loadSealModules: vi.fn(async () => ({})) }))
vi.mock('../lib/screenContent', () => ({ screenContent: vi.fn(async () => {}) }))
vi.mock('../lib/ritualKeep', () => ({
  listKeptEntries: vi.fn(async () => [{ id: 'v-1', prompt_id: 'p-1', prompt_body: 'A prompt', created_at: '2026-12-01T00:00:00Z' }]),
  restoreKeptEntry: vi.fn(),
  openKeptEntry: vi.fn(),
  keptEntryFile: vi.fn(),
  deleteKeptEntry: vi.fn(),
}))

const { default: KeptRitualEntries } = await import('./KeptRitualEntries')
const { restoreKeptEntry } = await import('../lib/ritualKeep')
const { screenContent } = await import('../lib/screenContent')

const RESULT = { thread_id: 't-1', entry_id: 'e-1', mod_status: 'live', critiques_restored: 2, critiques_skipped: 0 }

beforeEach(() => {
  restoreKeptEntry.mockReset().mockResolvedValue(RESULT)
  screenContent.mockClear()
})
afterEach(() => cleanup())

async function restoreWithCode() {
  render(<KeptRitualEntries />)
  fireEvent.click(await screen.findByRole('button', { name: /^restore/i }))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'CODE' } })
  fireEvent.submit(screen.getByRole('textbox').closest('form'))
}

test('a restored entry is screened again, as /rules says', async () => {
  await restoreWithCode()
  expect(await screen.findByText(/brought back from the dead\./i)).toBeInTheDocument()
  expect(screenContent).toHaveBeenCalledWith(client, 'post', 'e-1')
})

test('nothing is screened when the restore is refused', async () => {
  restoreKeptEntry.mockRejectedValue(new Error('wrong-code'))
  await restoreWithCode()
  expect(await screen.findByText(/doesn't open this entry/i)).toBeInTheDocument()
  expect(screenContent).not.toHaveBeenCalled()
})

test('replies left out with a departed critic are explained truthfully', async () => {
  restoreKeptEntry.mockResolvedValue({ ...RESULT, critiques_skipped: 2 })
  await restoreWithCode()
  expect(await screen.findByText(/2 critiques and replies were left out because their writers, or the writers they answered, have left the site/i)).toBeInTheDocument()
})
