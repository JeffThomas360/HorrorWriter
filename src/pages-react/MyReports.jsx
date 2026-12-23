import { useEffect, useState } from 'react'
import { supabase } from '../supabaseClient'
import { useAuth } from '../components/AuthContext'
import { withProviders } from '../components/Providers'
import RequireAuth from '../components/RequireAuth'
import { categoryLabel } from '../lib/reportCategories'

const sentence = (word) => word.charAt(0).toUpperCase() + word.slice(1)

const STATUS_TONE = {
  open: 'text-[var(--color-upside)]',
  actioned: 'text-[var(--color-ember)]',
}

function MyReports() {
  const { user } = useAuth()
  const [reports, setReports] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!user) return
    const fetchReports = async () => {
      const { data } = await supabase
        .from('reports')
        .select('*')
        .eq('reporter_id', user.id)
        .order('created_at', { ascending: false })
      setReports(data || [])
      setLoading(false)
    }
    fetchReports()
  }, [user])

  if (loading) return (
    <div className="flex items-center min-h-[40vh]">
      <p className="text-[var(--color-ash)] animate-pulse">Loading reports…</p>
    </div>
  )

  return (
    <div className="max-w-3xl pt-6 pb-12">
      <h1 className="title mb-4">My reports</h1>
      <p className="mb-10 text-lg">Track the status of content you have flagged for review.</p>

      {reports.length === 0 ? (
        <p className="text-[var(--color-ash)]">You have not submitted any reports.</p>
      ) : (
        <ul className="border-b border-[var(--color-line)]">
          {reports.map(r => (
            <li key={r.id} className="border-t border-[var(--color-line)] py-6">
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <p className="text-xl font-semibold">{sentence(r.target_type)}: {categoryLabel(r.category)}</p>
                <p>
                  <span className="text-[var(--color-ash)]">Status: </span>
                  <span className={STATUS_TONE[r.status] ?? 'text-[var(--color-ash)]'}>{sentence(r.status)}</span>
                </p>
              </div>
              <p className="mt-1 text-xs text-[var(--color-ash)]">{new Date(r.created_at).toLocaleString()}</p>
              {r.status !== 'open' && r.resolution && (
                <div className="mt-4 rounded-lg bg-[var(--color-surface)] px-5 py-4">
                  <p className="mb-1 font-semibold">Moderator note</p>
                  <p>{r.resolution}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function MyReportsWithAuth(props) {
  return (
    <RequireAuth>
      <MyReports {...props} />
    </RequireAuth>
  )
}

export default withProviders(MyReportsWithAuth)
