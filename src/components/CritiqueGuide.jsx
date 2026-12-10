import { CRITIQUE_MIN_WORDS } from '../lib/critiqueRules'
import { critiqueWordsToGo } from '../lib/firstCritique'

/**
 * Sits above a critique box: three open questions to write from, and how many
 * words are left before the critique is long enough. Not a form: nothing here is
 * ticked or scored, and the database is what enforces the length.
 */
export default function CritiqueGuide({ text }) {
  const toGo = critiqueWordsToGo(text)
  return (
    <div className="mb-3 border-l-2 border-[var(--color-line-hi)] pl-4">
      <p className="font-serif text-sm text-[var(--color-text-secondary)]">Not sure where to start? Try answering these:</p>
      <ul className="mt-1 list-disc pl-5 font-serif text-sm text-[var(--color-text-primary)]">
        <li>What stayed with you after reading?</li>
        <li>Where did you lose the thread, or want more?</li>
        <li>What is one thing the writer could try?</li>
      </ul>
      <p className="mt-2 font-mono text-xs text-[var(--color-text-secondary)]" aria-live="polite">
        {toGo > 0
          ? `${toGo} more ${toGo === 1 ? 'word' : 'words'} to go (a critique needs ${CRITIQUE_MIN_WORDS})`
          : 'Long enough to post.'}
      </p>
    </div>
  )
}
