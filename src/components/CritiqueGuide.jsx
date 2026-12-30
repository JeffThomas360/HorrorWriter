import { CRITIQUE_MIN_WORDS } from '../lib/critiqueRules'
import { critiqueWordsToGo } from '../lib/firstCritique'

/**
 * Sits above a critique box: three open questions to write from, how to quote a
 * line (QuoteSelection.jsx), and how many words are left before the critique is
 * long enough. Not a form: nothing here is ticked or scored, and the database is
 * what enforces the length.
 */
export default function CritiqueGuide({ text }) {
  const toGo = critiqueWordsToGo(text)
  return (
    <div>
      <p>Not sure where to start? Try answering these:</p>
      <ul className="mt-1 list-disc pl-5">
        <li>What stayed with you after reading?</li>
        <li>Where did you lose the thread, or want more?</li>
        <li>What is one thing the writer could try?</li>
      </ul>
      <p className="mt-3">To quote a line here, select it in the piece above.</p>
      <p className={`mt-3 ${toGo > 0 ? 'text-[var(--color-ash)]' : 'text-[var(--color-upside)]'}`} aria-live="polite">
        {toGo > 0
          ? `${toGo} more ${toGo === 1 ? 'word' : 'words'} to go (a critique needs ${CRITIQUE_MIN_WORDS})`
          : 'Long enough to post.'}
      </p>
    </div>
  )
}
