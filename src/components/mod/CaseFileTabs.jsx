import { useRef } from 'react'

/** Every tab in the staff tools. A chip marks itself with aria-pressed; a tab has aria-selected. */
export const TAB = 'chip'

/**
 * A row of tabs with the keyboard behaviour of the Admin page's own tabs: arrows, Home and
 * End move and select. Each tab is { id, label, count? }.
 */
export default function CaseFileTabs({ label, tabs, active, onChange, idPrefix }) {
  const refs = useRef({})

  const go = (index) => {
    const tab = tabs[(index + tabs.length) % tabs.length]
    onChange(tab.id)
    refs.current[tab.id]?.focus()
  }

  const onKeyDown = (e, index) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1) }
    else if (e.key === 'Home') { e.preventDefault(); go(0) }
    else if (e.key === 'End') { e.preventDefault(); go(tabs.length - 1) }
  }

  return (
    <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
      {tabs.map((t, i) => {
        const selected = t.id === active
        return (
          <button
            key={t.id}
            type="button"
            ref={(el) => { refs.current[t.id] = el }}
            role="tab"
            id={`${idPrefix}-tab-${t.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={TAB}
          >
            {t.label}{t.count !== undefined && <> <span className="ml-1 tabular-nums">{t.count}</span></>}
          </button>
        )
      })}
    </div>
  )
}
