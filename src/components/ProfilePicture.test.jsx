import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react'
import { test, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../lib/avatar', () => ({ savePicture: vi.fn(), removePicture: vi.fn() }))
vi.mock('../lib/notify', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const { default: ProfilePicture } = await import('./ProfilePicture')
const { savePicture, removePicture } = await import('../lib/avatar')

const file = new File(['x'], 'me.jpg', { type: 'image/jpeg' })
const onChanged = vi.fn()
const show = (hasPicture) => render(<ProfilePicture userId="u-1" hasPicture={hasPicture} onChanged={onChanged} />)

beforeEach(() => {
  savePicture.mockReset().mockResolvedValue()
  removePicture.mockReset().mockResolvedValue()
  onChanged.mockReset().mockResolvedValue()
})
afterEach(() => { cleanup(); vi.restoreAllMocks() })

test('the picker is a real button, and there is nothing to remove yet', () => {
  show(false)
  expect(screen.getByRole('button', { name: 'Add a picture' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Remove picture' })).toBeNull()
})

test('choosing a file saves it and refreshes the profile', async () => {
  show(true)
  fireEvent.change(screen.getByLabelText('Choose a picture'), { target: { files: [file] } })
  expect(await screen.findByText('Picture saved.')).toBeInTheDocument()
  expect(savePicture).toHaveBeenCalledWith('u-1', file)
  expect(onChanged).toHaveBeenCalled()
})

test('a failure is explained beside the picture', async () => {
  savePicture.mockRejectedValue(new Error('We could not open that.'))
  show(false)
  fireEvent.change(screen.getByLabelText('Choose a picture'), { target: { files: [file] } })
  expect(await screen.findByRole('alert')).toHaveTextContent('We could not open that.')
  expect(onChanged).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Add a picture' })).toBeEnabled()
})

test('removing asks first', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  show(true)
  fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }))
  expect(removePicture).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  fireEvent.click(screen.getByRole('button', { name: 'Remove picture' }))
  await waitFor(() => expect(removePicture).toHaveBeenCalledWith('u-1'))
  expect(await screen.findByText('Picture removed.')).toBeInTheDocument()
})
