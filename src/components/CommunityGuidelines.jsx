import { GUIDELINES_TEXT } from '../lib/communityGuidelines'

const GUIDELINES_LINES = GUIDELINES_TEXT.split('\n')

export default function CommunityGuidelines() {
  return (
    <div className="mb-6 max-w-2xl">
      <p className="font-semibold mb-1">
        Before you post
      </p>
      <div className="text-xs text-[var(--color-ash)]">
        {GUIDELINES_LINES.map((line, i) => (
          <p key={i} className={i < GUIDELINES_LINES.length - 1 ? 'mb-1' : ''}>{line}</p>
        ))}
      </div>
    </div>
  )
}
