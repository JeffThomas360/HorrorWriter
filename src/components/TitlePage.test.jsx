import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import TitlePage from './TitlePage'

afterEach(() => cleanup())

test('keeps a short hyphenated word on one line and the title text intact', () => {
  render(<TitlePage title="The Tell-Tale Heart" />)
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The Tell-Tale Heart')
  expect(screen.getByText('Tell-Tale')).toHaveClass('whitespace-nowrap')
})

test('leaves a long hyphenated word free to wrap', () => {
  render(<TitlePage title="The Never-Ending-Corridor" />)
  expect(screen.getByRole('heading', { level: 1 }).querySelector('span')).toBeNull()
})

test('draws a title made to stall it at once', () => {
  const start = performance.now()
  render(<TitlePage title={`-${'a'.repeat(100000)}`} />)
  expect(performance.now() - start).toBeLessThan(1000)
})
