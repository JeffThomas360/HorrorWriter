import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { test, expect, vi, describe, afterEach } from 'vitest'

const StoryCardPreview = (await import('./StoryCardPreview')).default

afterEach(() => cleanup())

describe('StoryCardPreview', () => {
  test('shows the Library card with the writer\'s handle, never an email name', () => {
    render(<StoryCardPreview title="The Lath" lede="Old houses rot." cover="bone" handle="beetlebub" />)
    expect(screen.getByText('The Lath')).toBeInTheDocument()
    expect(screen.getByText('Old houses rot.')).toBeInTheDocument()
    expect(screen.getByText('@beetlebub')).toBeInTheDocument()
    expect(document.querySelector('.book-cover.book-bone')).not.toBeNull()
    expect(document.querySelector('a')).toBeNull()
  })

  test('a new standalone story gets the New ribbon; a series story gets its Vol', () => {
    render(<StoryCardPreview title="One" handle="w" />)
    expect(document.querySelector('.book-ribbon')).toHaveTextContent(/^New$/)
    cleanup()

    // 0-based position 2 = the third story in the series.
    render(<StoryCardPreview title="Three" handle="w" series={{ id: 's1', title: 'The Hollow', position: 2 }} />)
    expect(document.querySelector('.book-ribbon')).toHaveTextContent(/^Vol 3$/)
    expect(screen.queryByText('New')).toBeNull()
    expect(document.querySelector('.book-series')).toHaveTextContent('The Hollow')
  })

  test('picking a cover colour reports it and marks it pressed', () => {
    const onCoverChange = vi.fn()
    render(<StoryCardPreview title="T" handle="w" cover="blood" onCoverChange={onCoverChange} />)
    expect(screen.getByRole('button', { name: 'Blood' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Verdigris' }))
    expect(onCoverChange).toHaveBeenCalledWith('cyan')
  })

  // The writer picks a colour and nothing else: the card sets its own ribbon.
  test('the four cover colours are the only choices, and the saved ids never change', () => {
    const onCoverChange = vi.fn()
    render(<StoryCardPreview title="T" handle="w" onCoverChange={onCoverChange} />)
    const choices = screen.getAllByRole('button')
    expect(choices.map((b) => b.textContent)).toEqual(['Blood', 'Verdigris', 'Bone', 'Midnight'])
    choices.forEach((b) => fireEvent.click(b))
    expect(onCoverChange.mock.calls.flat()).toEqual(['blood', 'cyan', 'bone', 'void'])
  })
})
