import { render, screen, cleanup } from '@testing-library/react'
import { test, expect, afterEach } from 'vitest'
import CritiqueGuide from './CritiqueGuide'

afterEach(cleanup)

const words = (n) => Array.from({ length: n }, () => 'word').join(' ')

test('offers three open questions and no boxes to tick', () => {
  render(<CritiqueGuide text="" />)
  expect(screen.getByText('What stayed with you after reading?')).toBeInTheDocument()
  expect(screen.getByText('Where did you lose the thread, or want more?')).toBeInTheDocument()
  expect(screen.getByText('What is one thing the writer could try?')).toBeInTheDocument()
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByRole('radio')).toBeNull()
})

test('counts down to 25 words, then says it is long enough', () => {
  const { rerender } = render(<CritiqueGuide text="" />)
  expect(screen.getByText('25 more words to go (a critique needs 25)')).toBeInTheDocument()
  rerender(<CritiqueGuide text={words(24)} />)
  expect(screen.getByText('1 more word to go (a critique needs 25)')).toBeInTheDocument()
  rerender(<CritiqueGuide text={words(25)} />)
  expect(screen.getByText('Long enough to post.')).toBeInTheDocument()
})
