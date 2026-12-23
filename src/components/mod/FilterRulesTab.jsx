import { useEffect, useState } from 'react'
import { supabase } from '../../supabaseClient'
import ConfirmDialog from './ConfirmDialog'
import LoadError from '../LoadError'
import { toast } from '../../lib/notify'

const KIND_LABEL = {
  phrase: 'Blocked phrase (regex)',
  max_links: 'Max links',
  duplicate: 'Block duplicates',
  new_account_flood: 'New account flood limit',
}

export default function FilterRulesTab() {
  const [rules, setRules] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [newKind, setNewKind] = useState('phrase')
  const [newValue, setNewValue] = useState('')
  const [pendingDelete, setPendingDelete] = useState(null)

  useEffect(() => {
    fetchRules()
  }, [])

  const fetchRules = async () => {
    setLoading(true)
    const { data, error } = await supabase.from('filter_rules').select('*').order('created_at', { ascending: false })
    if (data) setRules(data)
    // An empty table is [], so no data is a failed read even when there is no error.
    setLoadError(data ? null : error ?? new Error('The AutoMod rules did not load'))
    setLoading(false)
  }

  // Replaces the whole tab: adding a rule to a list you can't see invites duplicates.
  if (!loading && loadError) {
    return (
      <LoadError
        compact
        title="Couldn't load the AutoMod rules"
        message="The request failed. Your saved rules haven't changed."
        onRetry={fetchRules}
        error={loadError}
      />
    )
  }

  const handleAdd = async (e) => {
    e.preventDefault()
    if (!newValue.trim()) return
    const { data, error } = await supabase.from('filter_rules').insert([{
      kind: newKind,
      value: newValue.trim()
    }]).select().single()
    if (error) toast.error(error.message)
    else {
      setRules([data, ...rules])
      setNewValue('')
      toast.success('Rule added')
    }
  }

  const handleToggle = async (id, currentEnabled) => {
    const { error } = await supabase.from('filter_rules').update({ enabled: !currentEnabled }).eq('id', id)
    if (error) toast.error(error.message)
    else setRules(rules.map((r) => (r.id === id ? { ...r, enabled: !currentEnabled } : r)))
  }

  const confirmDelete = async () => {
    const id = pendingDelete
    setPendingDelete(null)
    const { error } = await supabase.from('filter_rules').delete().eq('id', id)
    if (error) toast.error(error.message)
    else {
      setRules(rules.filter((r) => r.id !== id))
      toast.success('Rule deleted')
    }
  }

  if (loading) return <p className="text-[var(--color-ash)] animate-pulse">Loading AutoMod rules…</p>

  return (
    <div className="flex flex-col gap-6">
      <ConfirmDialog
        open={!!pendingDelete}
        title="Delete this filter rule?"
        danger
        confirmLabel="Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />

      <div>
        <h3 className="text-xl mb-1">AutoModerator settings</h3>
        <p className="text-sm text-[var(--color-ash)]">
          Configure filters to automatically block or flag content before it is published.
        </p>
      </div>

      <form onSubmit={handleAdd} className="flex flex-wrap items-center gap-3">
        <select value={newKind} onChange={(e) => setNewKind(e.target.value)} className="field w-auto! max-w-full cursor-pointer">
          {Object.entries(KIND_LABEL).map(([kind, label]) => (
            <option key={kind} value={kind}>{label}</option>
          ))}
        </select>
        <input
          type="text"
          value={newValue}
          onChange={(e) => setNewValue(e.target.value)}
          placeholder={newKind === 'phrase' ? String.raw`e.g., \b(viagra|crypto)\b` : 'e.g., 3'}
          className="field flex-1 min-w-[12rem]"
        />
        <button type="submit" className="btn btn-primary">Add rule</button>
      </form>

      <div className="divide-y divide-[var(--color-line)]">
        {rules.length === 0 && <p className="text-sm text-[var(--color-ash)]">No rules configured yet.</p>}
        {rules.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="flex-1 min-w-[14rem]">
              <span className="flex flex-wrap gap-x-4 text-sm">
                <strong className="font-medium">{KIND_LABEL[r.kind] || r.kind}</strong>
                <span className={r.enabled ? 'text-[var(--color-upside)]' : 'text-[var(--color-ash)]'}>{r.enabled ? 'Enabled' : 'Disabled'}</span>
              </span>
              <code className="font-[IBM_Plex_Mono] text-sm break-all">{r.value}</code>
            </div>
            <div className="flex gap-3">
              <button className="btn" onClick={() => handleToggle(r.id, r.enabled)}>{r.enabled ? 'Disable' : 'Enable'}</button>
              <button className="btn btn-danger" onClick={() => setPendingDelete(r.id)}>Delete</button>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
