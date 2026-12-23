import { useState, useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from '../../lib/notify'
import { supabase } from '../../supabaseClient'
import { resolveStorm, contentHref } from '../../lib/modActions'
import LoadError from '../LoadError'

export default function StormAlertsTab() {
  const queryClient = useQueryClient()
  const [alerts, setAlerts] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [notes, setNotes] = useState({})
  const [busy, setBusy] = useState({})

  const fetchAlerts = async () => {
    setLoading(true)
    try {
      const { data, error } = await supabase
        .from('storm_alerts')
        .select('*')
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
      if (error) throw error
      if (!data) throw new Error('The storm alerts did not load') // an empty table is [], never null
      setAlerts(data)
      setLoadError(null)
    } catch (err) {
      setLoadError(err)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchAlerts()
  }, [])

  const handleResolve = async (stormId, confirmed) => {
    const note = notes[stormId] || ''
    setBusy((prev) => ({ ...prev, [stormId]: true }))
    try {
      await resolveStorm(stormId, confirmed, note)
      toast.success(confirmed ? 'Storm confirmed & signals excluded' : 'Storm alert dismissed')
      setAlerts((prev) => prev.filter((a) => a.id !== stormId))
      queryClient.invalidateQueries({ queryKey: ['mod', 'overview-counts'] })
      queryClient.invalidateQueries({ queryKey: ['mod', 'recent-actions'] })
    } catch (err) {
      toast.error(err.message || 'Action failed')
    } finally {
      setBusy((prev) => ({ ...prev, [stormId]: false }))
    }
  }

  if (!loading && loadError) {
    return (
      <LoadError
        compact
        title="Couldn't load storm alerts"
        message="The request failed, so there may be an alert that isn't shown."
        onRetry={fetchAlerts}
        error={loadError}
      />
    )
  }

  if (loading) {
    return <p className="text-[var(--color-ash)] animate-pulse">Loading storm alerts…</p>
  }

  if (alerts.length === 0) {
    return (
      <p className="text-sm text-[var(--color-ash)]">No pending storm alerts detected.</p>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {alerts.map((alert) => (
        <div key={alert.id} className="flex flex-col gap-4 rounded-md bg-[var(--color-surface)] p-5">
          <div className="flex flex-col gap-2">
            <h3 className="text-lg text-[var(--color-ember)]!">Storm candidate</h3>
            <p className="text-base tabular-nums">
              {alert.report_count} reports + {alert.reply_count} replies in 15-min window starting {new Date(alert.window_start).toLocaleTimeString()}
            </p>
            <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
              <span className="text-[var(--color-ash)]">Target: {alert.target_type} <span className="font-[IBM_Plex_Mono] text-xs break-all">{alert.target_id}</span></span>
              {contentHref(alert.target_type, alert.target_id) && (
                <a href={contentHref(alert.target_type, alert.target_id)} className="link">View target</a>
              )}
            </p>
          </div>

          <textarea
            value={notes[alert.id] || ''}
            onChange={(e) => setNotes({ ...notes, [alert.id]: e.target.value })}
            placeholder="Add moderation note for resolution…"
            rows={2}
            className="field"
          />

          <div className="flex flex-wrap gap-3 justify-end">
            <button
              onClick={() => handleResolve(alert.id, false)}
              disabled={busy[alert.id]}
              className="btn"
            >
              Dismiss — legitimate traffic
            </button>
            <button
              onClick={() => handleResolve(alert.id, true)}
              disabled={busy[alert.id]}
              className="btn"
            >
              Confirm — exclude storm signals
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
