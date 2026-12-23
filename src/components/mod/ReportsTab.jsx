import { useState, useEffect, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../../supabaseClient'
import { resolveReport, contentHref } from '../../lib/modActions'
import { categoryLabel } from '../../lib/reportCategories'
import UserModProfile from './UserModProfile'
import ConfirmDialog from './ConfirmDialog'
import { toast } from '../../lib/notify'

const MOD_MACROS = ['Spam', 'House Rules Violation', 'Plagiarism', 'False Flag']
const TARGET_TYPES = ['story', 'critique', 'thread', 'post', 'user']

export default function ReportsTab() {
  const queryClient = useQueryClient()
  const [reports, setReports] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [activeContextUserId, setActiveContextUserId] = useState(null)
  const [customTarget, setCustomTarget] = useState(null) // report id awaiting a custom-reason confirm
  const [busy, setBusy] = useState(false)

  const [typeFilter, setTypeFilter] = useState('all')
  const [urgentOnly, setUrgentOnly] = useState(false)
  const [query, setQuery] = useState('')

  useEffect(() => {
    fetchReports()
  }, [])

  const fetchReports = async () => {
    setLoading(true)
    const { data, error } = await supabase
      .from('reports')
      .select('*, profiles!reporter_id(handle)')
      .neq('target_type', 'site')
      .neq('target_type', 'appeal')
      .eq('status', 'open')
      .order('created_at', { ascending: false })

    if (error) {
      setError(error.message)
    } else {
      const sorted = [...data].sort((a, b) => {
        if (a.category === 'urgent' && b.category !== 'urgent') return -1
        if (b.category === 'urgent' && a.category !== 'urgent') return 1
        return 0
      })
      setReports(sorted)
    }
    setLoading(false)
  }

  const filtered = useMemo(() => {
    return reports.filter((r) => {
      if (typeFilter !== 'all' && r.target_type !== typeFilter) return false
      if (urgentOnly && r.category !== 'urgent') return false
      if (query.trim()) {
        const q = query.trim().toLowerCase()
        const haystack = `${r.category} ${categoryLabel(r.category)} ${r.details || ''} ${r.profiles?.handle || ''}`.toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [reports, typeFilter, urgentOnly, query])

  const handleResolve = async (id, actionTaken, note = null) => {
    try {
      await resolveReport(id, actionTaken, note)
      setReports((prev) => prev.filter((r) => r.id !== id))
      queryClient.invalidateQueries({ queryKey: ['mod', 'overview-counts'] })
      queryClient.invalidateQueries({ queryKey: ['mod', 'recent-actions'] })
      toast.success(`Report ${actionTaken}`)
    } catch (err) {
      toast.error(err.message)
    }
  }

  const confirmCustomAction = async (reason) => {
    if (!customTarget) return
    setBusy(true)
    await handleResolve(customTarget, 'actioned', reason)
    setBusy(false)
    setCustomTarget(null)
  }

  const renderTargetLink = (type, id) => {
    const href = contentHref(type, id)
    if (href) return <a href={href} className="link">View content</a>
    if (type === 'user') return <button className="link cursor-pointer" onClick={() => setActiveContextUserId(id)}>View user context</button>
    return id
  }

  if (loading) return <p className="text-[var(--color-ash)] animate-pulse">Loading reports…</p>
  if (error) return <p className="text-sm text-[var(--color-ember)]">{error}</p>

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      <ConfirmDialog
        open={!!customTarget}
        title="Custom action"
        description="Records this as an actioned report and notifies the reporter."
        requireReason
        reasonLabel="What action was taken?"
        confirmLabel="Action"
        danger
        busy={busy}
        onCancel={() => setCustomTarget(null)}
        onConfirm={confirmCustomAction}
      />

      <div className="flex flex-col gap-4 flex-[2] w-full min-w-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="field w-auto! cursor-pointer" aria-label="Filter by content type">
            <option value="all">All types</option>
            {TARGET_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <label className="flex min-h-11 items-center gap-2.5 text-sm cursor-pointer">
            <input type="checkbox" className="size-5 accent-[var(--color-ember)]" checked={urgentOnly} onChange={(e) => setUrgentOnly(e.target.checked)} />
            Urgent only
          </label>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search reporter, category, details…"
            className="field flex-1 min-w-[14rem]"
            aria-label="Search reports"
          />
          <span className="text-sm tabular-nums text-[var(--color-ash)]">{filtered.length} of {reports.length}</span>
        </div>

        {reports.length === 0 ? (
          <p className="text-sm text-[var(--color-ash)]">The queue is quiet. No open reports.</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-[var(--color-ash)]">No reports match these filters.</p>
        ) : (
          filtered.map((r) => (
            <div
              key={r.id}
              className={`flex flex-col gap-3 rounded-md border bg-[var(--color-surface)] p-5 ${r.category === 'urgent' ? 'border-[var(--color-blood)]' : 'border-transparent'}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-x-6">
                <h3 className="text-lg"><span className="capitalize">{r.target_type}</span> — <span className={r.category === 'urgent' ? 'text-[var(--color-ember)]' : ''}>{categoryLabel(r.category)}</span></h3>
                <span className="text-sm tabular-nums text-[var(--color-ash)]">{new Date(r.created_at).toLocaleString()}</span>
              </div>
              <p className="text-base">{r.details || <span className="text-[var(--color-ash)]">No details provided</span>}</p>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <span><span className="text-[var(--color-ash)]">Reporter</span> {r.source === 'automated' ? 'Automated check' : r.profiles?.handle ? `@${r.profiles.handle}` : 'Unknown'}</span>
                {r.reporter_id && (
                  <button
                    type="button"
                    className="link cursor-pointer"
                    onClick={() => setActiveContextUserId(r.reporter_id)}
                  >
                    Reporter case file
                  </button>
                )}
                {renderTargetLink(r.target_type, r.target_id)}
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <button className="btn" onClick={() => handleResolve(r.id, 'dismissed', 'Dismissed without action')}>Dismiss</button>
                {MOD_MACROS.map((m) => (
                  <button key={m} className="btn" onClick={() => handleResolve(r.id, 'actioned', m)}>{m}</button>
                ))}
                <button className="btn" onClick={() => setCustomTarget(r.id)}>Custom action…</button>
              </div>
            </div>
          ))
        )}
      </div>

      {activeContextUserId && (
        <div className="flex-1 w-full rounded-md lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:max-w-md lg:overflow-y-auto">
          <UserModProfile userId={activeContextUserId} onClose={() => setActiveContextUserId(null)} />
        </div>
      )}
    </div>
  )
}
