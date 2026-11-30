import { useState } from 'react'
import { CustomDates } from './CustomDates'

export type DateKey = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom'
export type Bounds = { from: string | null; to: string | null }   // ISO times: from <= x < to; null = open

const ymd = (d: Date) => d.toLocaleDateString('en-CA')   // yyyy-mm-dd in the shop's own time
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate())

/** The chosen range as ISO times, in the shop's own days (same rule the Invoices page uses). */
export function rangeBounds(key: DateKey, customFrom = '', customTo = ''): Bounds {
  const now = new Date()
  const today = startOfDay(now).getTime()
  const day = 86400000
  if (key === 'all') return { from: null, to: null }
  if (key === 'today') return { from: new Date(today).toISOString(), to: new Date(today + day).toISOString() }
  if (key === 'yesterday') return { from: new Date(today - day).toISOString(), to: new Date(today).toISOString() }
  if (key === 'week') return { from: new Date(today - 6 * day).toISOString(), to: new Date(today + day).toISOString() }
  if (key === 'month') return { from: new Date(now.getFullYear(), now.getMonth(), 1).toISOString(), to: new Date(today + day).toISOString() }
  const [fy, fm, fd] = (customFrom || ymd(now)).split('-').map(Number)
  const [ty, tm, td] = (customTo || customFrom || ymd(now)).split('-').map(Number)
  return { from: new Date(fy, fm - 1, fd).toISOString(), to: new Date(ty, tm - 1, td + 1).toISOString() }
}

export const inBounds = (iso: string | null | undefined, b: Bounds) =>
  !!iso && (!b.from || iso >= b.from) && (!b.to || iso < b.to)

/** State for a DateRangeBar; `bounds` is what to filter by. */
export function useDateRange(initial: DateKey = 'all') {
  const [key, setKey] = useState<DateKey>(initial)
  const [from, setFrom] = useState(ymd(new Date()))
  const [to, setTo] = useState(ymd(new Date()))
  return { key, setKey, from, setFrom, to, setTo, bounds: rangeBounds(key, from, to) }
}

const OPTIONS: [DateKey, string][] = [
  ['all', 'All'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This Week'], ['month', 'This Month'], ['custom', 'Custom'],
]

export function DateRangeBar({ range }: { range: ReturnType<typeof useDateRange> }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
      {OPTIONS.map(([k, label]) => (
        <button key={k} onClick={() => range.setKey(k)}
          style={{
            padding: '6px 12px', borderRadius: '8px', fontSize: '12px', cursor: 'pointer', fontFamily: 'DM Sans, sans-serif',
            border: range.key === k ? '1px solid #9333ea' : '1px solid #e9d5ff',
            background: range.key === k ? '#9333ea' : 'white', color: range.key === k ? 'white' : '#64748b',
            fontWeight: range.key === k ? 600 : 400,
          }}>
          {label}
        </button>
      ))}
      {range.key === 'custom' && (
        <CustomDates from={range.from} to={range.to} max={ymd(new Date())} onFrom={range.setFrom} onTo={range.setTo} />
      )}
    </div>
  )
}
