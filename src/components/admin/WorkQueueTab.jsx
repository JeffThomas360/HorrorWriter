import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from '../../lib/notify'
import { fetchOpenTasks, resolveTask, snoozeTask, addManualTask } from '../../lib/keeperTaskApi'
import {
  visibleTasks, sortTasks, countsByType, typeInfo, describeTask, actionsFor, isSnoozed, TASK_TYPES,
} from '../../lib/keeperTasks'
import { TOPICS } from '../../lib/tickets'
import TicketCard from './TicketCard'

/**
 * Keeper work queue. Renders any task from the registry in src/lib/keeperTasks.js.
 * Every write is a keeper RPC that checks the gate and logs to mod_actions; this
 * component only decides what to offer.
 */

export const TASKS_KEY = ['admin', 'keeper-tasks']

const SELECT = 'field w-auto! max-w-full cursor-pointer'

function TaskCard({ task, busy, onAction, onSnooze }) {
  const info = typeInfo(task.type)
  const detail = info.detail(task)
  const href = info.link(task)
  const snoozed = isSnoozed(task)
  return (
    <li className={`flex flex-col gap-3 rounded-md border bg-[var(--color-surface)] p-5 ${task.priority === 1 ? 'border-[var(--color-blood)]' : 'border-transparent'}`}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-[var(--color-ash)]">
        <span>{info.label}</span>
        {task.priority === 1 && <span className="font-medium text-[var(--color-ember)]">High priority</span>}
        {snoozed && <span>Snoozed until {new Date(task.snoozed_until).toLocaleDateString()}</span>}
        <span className="ml-auto tabular-nums">{new Date(task.created_at).toLocaleDateString()}</span>
      </div>
      <p className="text-lg font-medium break-words">{describeTask(task)}</p>
      {detail && <p className="text-sm text-[var(--color-ash)] whitespace-pre-wrap break-words">{detail}</p>}
      {href && <a href={href} className="link self-start text-sm">Open</a>}
      <div className="mt-1 flex flex-wrap items-center gap-3">
        {actionsFor(task).map((a) => (
          <button key={a.id} type="button" className="btn" disabled={busy} onClick={() => onAction(task.id, a.id)}>{a.label}</button>
        ))}
        <span className="flex-1" />
        <button type="button" className="btn" disabled={busy} onClick={() => onSnooze(task.id, 1)}>Snooze 1 day</button>
        <button type="button" className="btn" disabled={busy} onClick={() => onSnooze(task.id, 7)}>Snooze 7 days</button>
      </div>
    </li>
  )
}

export default function WorkQueueTab() {
  const queryClient = useQueryClient()
  const { data: tasks = [], isLoading, error } = useQuery({ queryKey: TASKS_KEY, queryFn: fetchOpenTasks })
  const [type, setType] = useState('all')
  const [topic, setTopic] = useState('all')
  const [showSnoozed, setShowSnoozed] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'keeper-tasks'] })
  const onError = (e) => { toast.error(e.message); refresh() }

  const act = useMutation({
    mutationFn: ({ id, action }) => resolveTask(id, action),
    onSuccess: () => { toast.success('Done'); refresh() },
    onError,
  })
  const snooze = useMutation({
    mutationFn: ({ id, days }) => snoozeTask(id, days),
    onSuccess: () => { toast.success('Snoozed'); refresh() },
    onError,
  })
  const add = useMutation({
    mutationFn: () => addManualTask(title.trim(), body.trim() || null),
    onSuccess: () => { toast.success('Added'); setTitle(''); setBody(''); refresh() },
    onError,
  })

  const busy = act.isPending || snooze.isPending
  const counts = countsByType(tasks)
  const types = [...new Set([...Object.keys(TASK_TYPES), ...tasks.map((t) => t.type)])]
  const shown = sortTasks(visibleTasks(tasks, { type, topic, showSnoozed }))

  if (isLoading) return <p className="text-[var(--color-ash)] animate-pulse">Reading the queue…</p>
  if (error && !tasks.length) return <p className="text-sm text-[var(--color-ember)]">{error.message}</p>

  return (
    <div className="flex flex-col gap-8">
      {error && <p role="alert" className="text-sm text-[var(--color-ember)]">{error.message}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <label>
          <span className="sr-only">Filter by type</span>
          <select aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)} className={SELECT}>
            <option value="all">All types</option>
            {types.map((t) => (
              <option key={t} value={t}>{typeInfo(t).label} ({counts[t] ?? 0})</option>
            ))}
          </select>
        </label>
        {(type === 'all' || type === 'ticket') && (
          <label>
            <span className="sr-only">Filter by topic</span>
            <select aria-label="Filter by topic" value={topic} onChange={(e) => setTopic(e.target.value)} className={SELECT}>
              <option value="all">All topics</option>
              {TOPICS.map((t) => (
                <option key={t.id} value={t.id}>{t.label}</option>
              ))}
            </select>
          </label>
        )}
        <label className="flex min-h-11 items-center gap-2.5 text-sm cursor-pointer">
          <input type="checkbox" className="size-5 accent-[var(--color-ember)]" checked={showSnoozed} onChange={(e) => setShowSnoozed(e.target.checked)} />
          Show snoozed
        </label>
      </div>

      {shown.length === 0 ? (
        <p className="text-sm text-[var(--color-ash)]">Nothing waiting. The queue is quiet.</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {shown.map((t) => (t.type === 'ticket' ? (
            <TicketCard key={t.id} task={t} onChanged={refresh} />
          ) : (
            <TaskCard
              key={t.id}
              task={t}
              busy={busy}
              onAction={(id, action) => act.mutate({ id, action })}
              onSnooze={(id, days) => snooze.mutate({ id, days })}
            />
          )))}
        </ul>
      )}

      <form
        className="flex max-w-3xl flex-col gap-3"
        onSubmit={(e) => { e.preventDefault(); if (title.trim()) add.mutate() }}
      >
        <h3 className="text-xl">Add a to-do</h3>
        <input aria-label="To-do title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" className="field" />
        <textarea aria-label="To-do details" rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Details (optional)" className="field" />
        <button type="submit" className="btn btn-primary self-start" disabled={!title.trim() || add.isPending}>Add to-do</button>
      </form>
    </div>
  )
}
