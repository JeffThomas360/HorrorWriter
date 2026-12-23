import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../lib/notify'
import { supabase } from '../../supabaseClient'
import { resolveAppeal, contentHref } from '../../lib/modActions'
import UserModProfile from './UserModProfile'
import LoadError from '../LoadError'

export default function AppealsTab() {
  const queryClient = useQueryClient()
  const [reasons, setReasons] = useState({})
  const [activeContextUserId, setActiveContextUserId] = useState(null)

  const { data: appeals, isLoading, error: loadError, refetch } = useQuery({
    queryKey: ['reports', 'appeals'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('reports')
        .select('*, profiles!reports_reporter_id_fkey(handle)')
        .eq('target_type', 'appeal')
        .eq('status', 'open')
        .order('created_at', { ascending: true })
      if (error) throw error
      return data // an empty table is []; null means the read failed without an error
    },
  })

  // No list and no error happens too: offline, the read is only paused.
  if (!isLoading && (loadError || !appeals)) {
    return (
      <LoadError
        compact
        title="Couldn't load appeals"
        message="The request failed, so someone may be waiting on an answer."
        onRetry={() => refetch()}
        error={loadError}
      />
    )
  }

  const handleResolve = async (id, upheld) => {
    const reason = reasons[id]
    if (!reason || !reason.trim()) {
      toast.error('A written reason is required to resolve an appeal.')
      return
    }
    try {
      await resolveAppeal(id, upheld, reason.trim())
      toast.success(upheld ? 'Appeal resolved — decision upheld' : 'Appeal resolved — decision overturned')
      queryClient.invalidateQueries({ queryKey: ['reports', 'appeals'] })
      queryClient.invalidateQueries({ queryKey: ['mod', 'overview-counts'] })
      queryClient.invalidateQueries({ queryKey: ['mod', 'recent-actions'] })
    } catch (err) {
      toast.error(err.message || 'Action failed')
    }
  }

  if (isLoading) return <p className="text-[var(--color-ash)] animate-pulse">Loading…</p>
  if (appeals.length === 0) return <p className="text-sm text-[var(--color-ash)]">No open appeals.</p>

  return (
    <div className="flex flex-col lg:flex-row gap-6 items-start">
      <div className="flex flex-col gap-4 flex-[2] w-full min-w-0">
        {appeals.map((a) => {
          const storyLink = a.target_id ? contentHref('story', a.target_id) : null
          return (
            <div key={a.id} className="flex flex-col gap-4 rounded-md bg-[var(--color-surface)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <p className="flex flex-wrap gap-x-5 text-sm">
                  <span className="font-medium">Filed by @{a.profiles?.handle || 'unknown'}</span>
                  <span className="tabular-nums text-[var(--color-ash)]">{new Date(a.created_at).toLocaleString()}</span>
                </p>
                <div className="flex flex-wrap items-center gap-4 text-sm">
                  {storyLink && (
                    <a href={storyLink} className="link">
                      View target
                    </a>
                  )}
                  {a.reporter_id && (
                    <button
                      type="button"
                      onClick={() => setActiveContextUserId(a.reporter_id)}
                      className="link cursor-pointer"
                    >
                      User case file
                    </button>
                  )}
                </div>
              </div>
              {a.target_id && (
                <p className="text-xs break-all text-[var(--color-ash)]">
                  Target ID: <span className="font-[IBM_Plex_Mono]">{a.target_id}</span>
                </p>
              )}
              <p className="max-w-3xl text-base whitespace-pre-line">{a.details}</p>
              <textarea
                value={reasons[a.id] || ''}
                onChange={(e) => setReasons({ ...reasons, [a.id]: e.target.value })}
                placeholder="Resolution reasoning (required, published to /transparency)…"
                rows={2}
                className="field"
              />
              <div className="flex gap-3 justify-end">
                <button onClick={() => handleResolve(a.id, false)} className="btn">
                  Overturn
                </button>
                <button onClick={() => handleResolve(a.id, true)} className="btn">
                  Uphold
                </button>
              </div>
            </div>
          )
        })}
      </div>

      {activeContextUserId && (
        <div className="flex-1 w-full rounded-md lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:max-w-md lg:overflow-y-auto">
          <UserModProfile userId={activeContextUserId} onClose={() => setActiveContextUserId(null)} />
        </div>
      )}
    </div>
  )
}
