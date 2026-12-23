import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../components/AuthContext'
import { isMod, modCan } from '../lib/moderation'
import OverviewTab from '../components/mod/OverviewTab'
import RegistryTab from '../components/mod/RegistryTab'
import BadgesTab from '../components/mod/BadgesTab'
import ReportsTab from '../components/mod/ReportsTab'
import FilterRulesTab from '../components/mod/FilterRulesTab'
import SanctionsTab from '../components/mod/SanctionsTab'
import StormAlertsTab from '../components/mod/StormAlertsTab'
import SuspectedAiTab from '../components/mod/SuspectedAiTab'
import AppealsTab from '../components/mod/AppealsTab'
import { TAB } from '../components/mod/CaseFileTabs'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'

const TAB_PARAM = 'tab'

function useUrlTab(validIds, fallback) {
  const read = () => {
    if (typeof window === 'undefined') return fallback
    const t = new URLSearchParams(window.location.search).get(TAB_PARAM)
    return validIds.includes(t) ? t : fallback
  }

  const [tab, setTabState] = useState(read)

  useEffect(() => {
    const onPop = () => setTabState(read())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setTab = useCallback((next) => {
    setTabState(next)
    if (typeof window !== 'undefined' && window.history?.pushState) {
      const url = new URL(window.location.href)
      url.searchParams.set(TAB_PARAM, next)
      window.history.pushState({}, '', url)
    }
  }, [])

  return [tab, setTab]
}

function Moderation() {
  const { profile, isLoading } = useAuth()
  const tabRefs = useRef({})

  const tabs = [
    { id: 'overview', label: 'Overview' },
    modCan(profile, 'handle_report', 'all') && { id: 'reports', label: 'Reports' },
    modCan(profile, 'handle_report', 'all') && { id: 'appeals', label: 'Appeals' },
    modCan(profile, 'handle_report', 'all') && { id: 'storms', label: 'Storms' },
    modCan(profile, 'screen', 'all') && { id: 'suspected', label: 'Suspected AI' },
    modCan(profile, 'configure', 'all') && { id: 'filters', label: 'AutoMod' },
    modCan(profile, 'assign_role', 'all') && { id: 'sanctions', label: 'Sanctions' },
    modCan(profile, 'assign_role', 'all') && { id: 'registry', label: 'Registry' },
    modCan(profile, 'configure', 'all') && { id: 'badges', label: 'Badges' },
  ].filter(Boolean)

  const [tab, setTab] = useUrlTab(tabs.map((t) => t.id), 'overview')

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <p className="text-[var(--color-ash)] animate-pulse">Loading…</p>
      </div>
    )
  }

  // Disguised 404 for anyone without a moderation role
  if (!isMod(profile)) {
    return (
      <div className="py-16">
        <h1 className="title mb-5">404 — page not found</h1>
        <p className="text-lg">The page you’re looking for doesn’t exist.</p>
        <p className="mt-1 text-[var(--color-ash)]">Ensure you are logged in to the correct credentials.</p>
      </div>
    )
  }

  const activeId = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id

  const focusTab = (index) => {
    const t = tabs[(index + tabs.length) % tabs.length]
    if (!t) return
    setTab(t.id)
    tabRefs.current[t.id]?.focus()
  }

  const onTabKeyDown = (e, index) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); focusTab(index + 1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); focusTab(index - 1) }
    else if (e.key === 'Home') { e.preventDefault(); focusTab(0) }
    else if (e.key === 'End') { e.preventDefault(); focusTab(tabs.length - 1) }
  }

  return (
    <div className="mt-4">
      <div className="mb-8">
        <h1 className="title">Moderation</h1>
        <p className="mt-4 text-sm text-[var(--color-ash)]">Access level: <span className="capitalize text-[var(--color-bone)]">{profile?.mod_role}</span></p>
      </div>

      {/* Navigation tabs */}
      <div className="flex flex-wrap gap-2 mb-10" role="tablist" aria-label="Moderation sections">
        {tabs.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => { tabRefs.current[t.id] = el }}
            role="tab"
            id={`mod-tab-${t.id}`}
            aria-selected={activeId === t.id}
            aria-controls={`mod-panel-${t.id}`}
            tabIndex={activeId === t.id ? 0 : -1}
            onKeyDown={(e) => onTabKeyDown(e, i)}
            className={TAB}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Tab panel */}
      <div
        className="min-h-[300px]"
        role="tabpanel"
        id={`mod-panel-${activeId}`}
        aria-labelledby={`mod-tab-${activeId}`}
        tabIndex={0}
      >
        <h2 className="sr-only">{tabs.find((t) => t.id === activeId)?.label}</h2>
        {activeId === 'overview' && <OverviewTab profile={profile} onNavigate={setTab} />}
        {activeId === 'reports' && <ReportsTab />}
        {activeId === 'appeals' && <AppealsTab />}
        {activeId === 'storms' && <StormAlertsTab />}
        {activeId === 'suspected' && <SuspectedAiTab />}
        {activeId === 'filters' && <FilterRulesTab />}
        {activeId === 'sanctions' && <SanctionsTab />}
        {activeId === 'registry' && <RegistryTab profile={profile} />}
        {activeId === 'badges' && <BadgesTab />}
      </div>
    </div>
  )
}

function ModerationWithAuth(props) {
  return (
    <RequireAuth>
      <Moderation {...props} />
    </RequireAuth>
  )
}

export default withProviders(ModerationWithAuth)
