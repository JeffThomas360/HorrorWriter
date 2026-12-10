import { render, screen, cleanup } from '@testing-library/react'
import { test, expect, describe, afterEach } from 'vitest'

const CritiqueSignalBadge = (await import('./CritiqueSignalBadge')).default

afterEach(() => {
  cleanup()
})

describe('CritiqueSignalBadge', () => {
  test('a critique of the current version says so, in the highlight colour', () => {
    render(<CritiqueSignalBadge currentBookVersion={2} commentBookVersion={2} />)
    expect(screen.getByText('On the current version')).toBeInTheDocument()
    expect(screen.getByTestId('signal-badge')).toHaveClass('text-[var(--color-upside)]')
  })

  test('a critique of an earlier version names that version, in the muted colour', () => {
    render(<CritiqueSignalBadge currentBookVersion={3} commentBookVersion={2} />)
    expect(screen.getByText('On an earlier version (v2)')).toBeInTheDocument()
    expect(screen.getByTestId('signal-badge')).toHaveClass('text-[var(--color-ash)]')
  })

  test('however far behind, the label still names the version it was written for', () => {
    render(<CritiqueSignalBadge currentBookVersion={5} commentBookVersion={1} />)
    expect(screen.getByText('On an earlier version (v1)')).toBeInTheDocument()
  })
})
