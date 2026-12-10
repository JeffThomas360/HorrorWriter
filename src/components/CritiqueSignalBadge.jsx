// Says which version of the story a critique was written for, so an author can
// tell a note about an old draft from one about the current text.
export default function CritiqueSignalBadge({ currentBookVersion = 1, commentBookVersion = 1 }) {
  const curVer = Number(currentBookVersion) || 1
  const comVer = Number(commentBookVersion) || 1
  const delta = Math.max(0, curVer - comVer)

  const label = delta === 0 ? 'On the current version' : `On an earlier version (v${comVer})`
  const colorClass = delta === 0
    ? 'text-[var(--color-upside)] border-[var(--color-upside)]'
    : 'text-[var(--color-ash)] border-[var(--color-line-hi)]'

  return (
    <span
      data-testid="signal-badge"
      title={`Critique written against v${comVer} (current story is v${curVer})`}
      className={`inline-flex items-center font-mono text-xs px-2 py-0.5 border ${colorClass}`}
    >
      {label}
    </span>
  )
}
