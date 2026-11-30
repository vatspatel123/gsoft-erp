import { useState, useEffect } from 'react'
import { Layout } from '../components/shared/Layout'
import { supabase } from '../lib/supabase'
import { exportToCSV } from '../utils/exportCSV'
import { useCashPosition } from '../hooks/useCashPosition'
import { OldDuesModal } from '../components/accounts/OldDuesModal'
import { tenderOf } from '../hooks/useInvoices'
import { CustomDates } from '../components/shared/CustomDates'
import { normName } from '../utils/hsn'
import { ProductSalesModal } from '../components/reports/ProductSalesModal'
import { SalesmanDetailModal } from '../components/reports/SalesmanDetailModal'
import {
  BarChart, Bar, XAxis, YAxis,
  Tooltip, ResponsiveContainer, Cell
} from 'recharts'
import { fmtDayMonth } from '../utils/date'
import { exchangeRevenueEffect, exchangeCreditGiven } from '../utils/exchangeRevenue'

const IST_OFFSET = 5.5 * 60 * 60 * 1000

const getRange = (range: string, customFrom = '', customTo = '') => {
  const now = new Date()
  const toIST = (d: Date) =>
    new Date(d.getTime() + IST_OFFSET)
  const startOf = (d: Date) => {
    const i = toIST(d)
    return new Date(
      Date.UTC(i.getUTCFullYear(),
        i.getUTCMonth(),
        i.getUTCDate(), 0, 0, 0)
      - IST_OFFSET
    ).toISOString()
  }
  const endOf = (d: Date) => {
    const i = toIST(d)
    return new Date(
      Date.UTC(i.getUTCFullYear(),
        i.getUTCMonth(),
        i.getUTCDate(), 23, 59, 59)
      - IST_OFFSET
    ).toISOString()
  }
  const ist = toIST(now)
  switch (range) {
    case 'today':
      return { from: startOf(now), to: endOf(now) }
    case 'yesterday': {
      const y = new Date(now.getTime() - 86400000)
      return { from: startOf(y), to: endOf(y) }
    }
    case 'week': {
      const w = new Date(now.getTime() - 6 * 86400000)
      return { from: startOf(w), to: endOf(now) }
    }
    case 'month': {
      const ms = new Date(
        Date.UTC(ist.getUTCFullYear(),
          ist.getUTCMonth(), 1, 0, 0, 0)
        - IST_OFFSET)
      return { from: ms.toISOString(), to: endOf(now) }
    }
    case 'last_month': {
      const lms = new Date(
        Date.UTC(ist.getUTCFullYear(),
          ist.getUTCMonth() - 1, 1, 0, 0, 0)
        - IST_OFFSET)
      const lme = new Date(
        Date.UTC(ist.getUTCFullYear(),
          ist.getUTCMonth(), 0, 23, 59, 59)
        - IST_OFFSET)
      return {
        from: lms.toISOString(),
        to: lme.toISOString()
      }
    }
    case 'custom': {
      // The two dates as the shop sees them (India time), start of the first day to end of the last.
      const a = customFrom || customTo, b = customTo || customFrom
      return { from: new Date(`${a}T00:00:00+05:30`).toISOString(), to: new Date(`${b}T23:59:59+05:30`).toISOString() }
    }
    default:
      return { from: startOf(now), to: endOf(now) }
  }
}

const RANGES = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'last_month', label: 'Last Month' },
  { key: 'custom', label: 'Custom' },
]

const TABS = [
  { key: 'overview', label: 'Sales Overview' },
  { key: 'gst', label: 'GST Report' },
  { key: 'pl', label: 'Profit & Loss' },
  { key: 'staff', label: 'Staff Performance' },
  { key: 'daily', label: 'Daily Report' },
]

const btn = (active: boolean) => ({
  padding: '7px 14px',
  borderRadius: '8px',
  border: active ? 'none' : '1px solid #f3e8ff',
  background: active ? '#9333ea' : 'white',
  color: active ? 'white' : '#64748b',
  fontSize: '12px',
  fontWeight: active ? '500' : '400',
  cursor: 'pointer',
  fontFamily: 'DM Sans, sans-serif',
  transition: 'all 0.15s',
} as React.CSSProperties)

const card = {
  background: 'white',
  border: '1px solid #f3e8ff',
  borderRadius: '16px',
  padding: '20px',
} as React.CSSProperties

const getBestProduct = (sales: any[]) => {
  const map: Record<string, number> = {}
  sales.forEach(s =>
    s.sale_items?.forEach((i: any) => {
      const n = i.products?.name || 'Unknown'
      map[n] = (map[n] || 0) + (i.qty || 0)
    })
  )
  if (!Object.keys(map).length) return '—'
  return Object.entries(map)
    .sort((a, b) => b[1] - a[1])[0][0]
}

export default function ReportsPage() {
  const [tab, setTab] = useState('overview')
  const [range, setRange] = useState('month')
  const todayStr = new Date(Date.now() + IST_OFFSET).toISOString().slice(0, 10)
  const [customFrom, setCustomFrom] = useState(todayStr)
  const [customTo, setCustomTo] = useState(todayStr)
  const [openProduct, setOpenProduct] = useState<string | null>(null)   // product whose sales are shown
  const [openStaff, setOpenStaff] = useState<{ id: string; name: string; role: string } | null>(null)
  const [commissionByStaff, setCommissionByStaff] = useState<Record<string, number>>({})
  useEffect(() => {
    supabase.from('users').select('id, commission_pct')
      .then(({ data }) => setCommissionByStaff(Object.fromEntries((data || []).map((u: any) => [u.id, Number(u.commission_pct) || 0]))))
  }, [])
  const [sales, setSales] = useState<any[]>([])
  const [items, setItems] = useState<any[]>([])
  const [expenses, setExpenses] = useState<any[]>([])
  const [wh, setWh] = useState({ cash: 0, bank: 0, received: 0, due: 0, bills: 0 })   // wholesale money in this period
  const [exch, setExch] = useState({ cash: 0, card: 0, upi: 0, credit: 0, refunds: 0, topUp: 0, creditGiven: 0, revDelta: 0, costDelta: 0, count: 0,
    modeCount: { cash: 0, card: 0, upi: 0, credit: 0 }, topUps: [] as { at: string; amount: number }[] })   // exchanges made in this period
  const [exchBySales, setExchBySales] = useState<{ id: string; name: string; role: string; amount: number }[]>([])   // exchange top-ups credited to the salesman who made them
  const [period, setPeriod] = useState<{ from: string; to: string } | null>(null)   // the dates the cards above cover
  const [showDues, setShowDues] = useState(false)
  const [dues, setDues] = useState<{ total: number; cash: number; count: number }>({ total: 0, cash: 0, count: 0 })   // old pending amounts paid in this period
  const [loading, setLoading] = useState(true)

  // Cash / bank actually on hand — cumulative, so it is an "as at today" figure
  // rather than something filtered by the report's date range.
  const cashPos = useCashPosition()
  const [showFloatEditor, setShowFloatEditor] = useState(false)
  const [floatCash, setFloatCash] = useState<number | ''>('')
  const [floatBank, setFloatBank] = useState<number | ''>('')

  useEffect(() => {
    // A custom range needs both dates, From not after To, before anything is asked.
    if (range === 'custom' && (!customFrom || !customTo || customFrom > customTo)) return
    // Changing the dates quickly starts several loads; only the latest one may fill
    // the screen, or an older, wider range could land last and show the wrong totals.
    let current = true
    const fetch = async () => {
      setLoading(true)
      const { from, to } = getRange(range, customFrom, customTo)
      setPeriod({ from, to })
      // extract date parts for expense_date range
      const ist = (d: string) => {
        const dt = new Date(d)
        return new Date(dt.getTime() + 5.5 * 60 * 60 * 1000)
          .toISOString().slice(0, 10)
      }
      const dateFrom = ist(from)
      const dateTo = ist(to)

      const [s, i, e, d, x, ws, wp] = await Promise.all([
        supabase.from('sales').select(`
          *, customers(name,phone),
          users(name,role),
          sale_items(qty,line_total,
            unit_price,gst_rate,
            products(name,cost_price,unit_price,design_no,size,colour,barcode))
        `).gte('created_at', from)
          .lte('created_at', to)
          .eq('is_return', false)
          .order('created_at', { ascending: false }),
        supabase.from('sale_items').select(`
          qty,line_total,unit_price,gst_rate,
          products(name,cost_price),
          sales!inner(created_at,is_return)
        `).gte('sales.created_at', from)
          .lte('sales.created_at', to)
          .eq('sales.is_return', false),
        supabase.from('expenses').select('*')
          .gte('expense_date', dateFrom)
          .lte('expense_date', dateTo),
        // Old pending amounts are money received on the day they were PAID, not on the day of the bill.
        supabase.from('customer_payments').select('amount, tender').gte('paid_at', from).lte('paid_at', to),
        supabase.from('exchange_bills')
          .select('created_at, credit_amount, balance_type, balance_amount, cash_amount, card_amount, upi_amount, refund_mode, return_amount, new_sale_amount, ' +
            'exchange_return_items(qty, products(cost_price)), exchange_new_items(qty, products(cost_price))')
          .gte('created_at', from).lte('created_at', to),
        supabase.from('wholesale_sales').select('cash_amount, upi_amount, cheque_amount, credit_amount').gte('created_at', from).lte('created_at', to),
        supabase.from('wholesale_payments').select('amount, tender').gte('paid_at', from).lte('paid_at', to)
      ])
      if (!current) return
      const paid = d.data || []   // empty until CUSTOMER_PAYMENTS.sql has been run
      setDues({
        total: paid.reduce((a: number, r: any) => a + (Number(r.amount) || 0), 0),
        cash: paid.filter((r: any) => String(r.tender).toLowerCase() === 'cash').reduce((a: number, r: any) => a + (Number(r.amount) || 0), 0),
        count: paid.length,
      })
      const xs = x.error ? [] : x.data || []
      const sum = (f: (r: any) => number) => xs.reduce((a: number, r: any) => a + f(r), 0)
      const paidIn = (xs as any[]).filter(r => r.balance_type === 'customer_pays')
      const withMode = (mode: string) => paidIn.filter(r => Number(r[`${mode}_amount`]) > 0).length
      setExch({
        cash: sum(r => r.balance_type === 'customer_pays' ? Number(r.cash_amount) || 0 : 0),
        card: sum(r => r.balance_type === 'customer_pays' ? Number(r.card_amount) || 0 : 0),
        upi: sum(r => r.balance_type === 'customer_pays' ? Number(r.upi_amount) || 0 : 0),
        credit: sum(r => r.balance_type === 'customer_pays' ? Number(r.credit_amount) || 0 : 0),
        modeCount: { cash: withMode('cash'), card: withMode('card'), upi: withMode('upi'), credit: withMode('credit') },
        // Per exchange: + the extra paid (or left pending), - the credit note given (see utils/exchangeRevenue).
        topUps: (xs as any[]).map(r => ({ at: r.created_at, amount: exchangeRevenueEffect(r) })).filter(t => t.amount !== 0),
        topUp: sum(r => exchangeRevenueEffect(r)),   // net effect of exchanges on revenue (negative when more credit was given than paid in)
        creditGiven: sum(r => exchangeCreditGiven(r)),
        refunds: sum(r => r.balance_type === 'store_credit' && (r.refund_mode === 'cash' || r.refund_mode === 'upi') ? Number(r.balance_amount) || 0 : 0),
        // Profit effect of exchanges: what the customer's bill changed by, less what the pieces cost.
        // Pieces handed over cost more stock out; pieces taken back put their cost back.
        revDelta: sum(r => (Number(r.new_sale_amount) || 0) - (Number(r.return_amount) || 0)),
        costDelta: sum(r => {
          const c = (rows: any[]) => (rows || []).reduce((t: number, i: any) => t + (Number(i.products?.cost_price) || 0) * (Number(i.qty) || 0), 0)
          return c(r.exchange_new_items) - c(r.exchange_return_items)
        }),
        count: xs.length,
      })
      // Credit for exchanges goes to whoever made them (empty until EXCHANGE_SALESMAN.sql has been run).
      try {
        const [{ data: sx0, error: sxe }, ox] = await Promise.all([
          // The salesman who makes the exchange is credited with the full value of the new pieces
          // (owner, 23 Nov 2026; was only the top-up), so with the deduction below the totals add up.
          supabase.from('exchange_bills').select('salesman_id, new_sale_amount')
            .not('salesman_id', 'is', null).gte('created_at', from).lte('created_at', to),
          // The returned pieces come off the salesman who first sold them, on the exchange date
          // (empty until EXCHANGE_ORIGINAL_SALESMAN.sql has been run).
          supabase.from('exchange_bills').select('original_salesman_id, return_amount')
            .not('original_salesman_id', 'is', null).gte('created_at', from).lte('created_at', to),
        ])
        const sx = sxe ? [] : sx0 || []
        const orig = ox.error ? [] : ox.data || []
        if (sx.length || orig.length) {
          const ids = [...new Set([...sx.map((r: any) => r.salesman_id), ...orig.map((r: any) => r.original_salesman_id)])]
          const { data: us } = await supabase.from('users').select('id, name, role').in('id', ids)
          const info = new Map((us || []).map((u: any) => [u.id, u]))
          const sum = new Map<string, number>()
          sx.forEach((r: any) => sum.set(r.salesman_id, (sum.get(r.salesman_id) || 0) + (Number(r.new_sale_amount) || 0)))
          orig.forEach((r: any) => sum.set(r.original_salesman_id, (sum.get(r.original_salesman_id) || 0) - (Number(r.return_amount) || 0)))
          if (current) setExchBySales([...sum].map(([id, amount]) => ({ id, amount, name: (info.get(id) as any)?.name || 'Unknown', role: (info.get(id) as any)?.role || '' })))
        } else if (current) setExchBySales([])
      } catch { if (current) setExchBySales([]) }
      const wsr = ws.error ? [] : ws.data || []   // empty until WHOLESALE_PAYMENTS.sql has been run
      const wpr = wp.error ? [] : wp.data || []
      const wsum = (rows: any[], f: (r: any) => number) => rows.reduce((a, r) => a + f(r), 0)
      setWh({
        cash: wsum(wsr, r => Number(r.cash_amount) || 0) + wsum(wpr, r => String(r.tender).toLowerCase() === 'cash' ? Number(r.amount) || 0 : 0),
        bank: wsum(wsr, r => (Number(r.upi_amount) || 0) + (Number(r.cheque_amount) || 0)) + wsum(wpr, r => String(r.tender).toLowerCase() === 'cash' ? 0 : Number(r.amount) || 0),
        received: wsum(wpr, r => Number(r.amount) || 0),
        due: wsum(wsr, r => Number(r.credit_amount) || 0),
        bills: wsr.length,
      })
      setSales(s.data || [])
      setItems(i.data || [])
      setExpenses(e.data || [])
      setLoading(false)
    }
    fetch()
    return () => { current = false }
  }, [range, customFrom, customTo])

  const totalRevenue = sales.reduce(
    (s, x) => s + (x.net_amount || 0), 0)
  const totalGST = sales.reduce(
    (s, x) => s + (x.gst_amount || 0), 0)
  const totalDiscount = sales.reduce(
    (s, x) => s + (x.discount_amount || 0), 0)
  const avgBill = sales.length
    ? totalRevenue / sales.length : 0

  // By the bill's actual split: ₹1,100 cash + ₹2,450 pending counts in both.
  const payBreakdown = (['cash','card','upi','credit','credit_note'] as const)
    .map(mode => ({
      mode,
      label: mode === 'credit_note' ? 'credit note' : mode,
      sales: sales.filter(s => tenderOf(s, mode) > 0),
      // Includes what customers paid extra on exchanges in this period.
      revenue: sales.reduce((t, x) => t + tenderOf(x, mode), 0) + (mode === 'credit_note' ? 0 : exch[mode]),
      bills: sales.filter(s => tenderOf(s, mode) > 0).length + (mode === 'credit_note' ? 0 : exch.modeCount[mode]),
    }))
    // The credit note tile only appears when a credit note paid something in the period.
    .filter(p => p.mode !== 'credit_note' || p.revenue > 0)

  // One row per real product name: TOP / top and 3 pc / 3pc are the same product, so they
  // are counted together (the spelling used on most pieces is the one shown).
  const topProducts = (() => {
    const map: Record<string, any> = {}
    items.forEach(i => {
      const n = i.products?.name || 'Unknown'
      const key = normName(n) || 'unknown'
      if (!map[key]) map[key] = { key, name: n, qty: 0, revenue: 0, spellings: {} as Record<string, number> }
      map[key].qty += i.qty || 0
      map[key].revenue += i.line_total || 0
      map[key].spellings[n] = (map[key].spellings[n] || 0) + (i.qty || 0)
    })
    return Object.values(map)
      .map((p: any) => ({ ...p, name: Object.entries(p.spellings).sort((a: any, b: any) => b[1] - a[1])[0][0] }))
      .sort((a: any, b: any) => b.revenue - a.revenue)
  })()
  // Every product sold in the period is listed (the "Products sold" card counts the same ones).
  const productTotals = (() => {
    const names = new Set(items.map(i => normName(i.products?.name || 'Unknown')))
    const units = items.reduce((s, i) => s + (i.qty || 0), 0)
    const amount = items.reduce((s, i) => s + (i.line_total || 0), 0)
    const topUnits = topProducts.reduce((s: number, p: any) => s + p.qty, 0)
    const topAmount = topProducts.reduce((s: number, p: any) => s + p.revenue, 0)
    return { products: names.size, units, amount, topUnits, topAmount }
  })()

  const salesmanData = (() => {
    const map: Record<string, any> = {}
    sales.forEach(s => {
      const n = s.users?.name || 'Unknown'
      const key = s.salesman_id || n
      if (!map[key]) map[key] = {
        id: s.salesman_id || null,
        name: n, role: s.users?.role || '',
        bills: 0, revenue: 0, sales: []
      }
      map[key].bills++
      map[key].revenue += s.net_amount || 0
      map[key].sales.push(s)
    })
    // Exchanges: + new pieces for the salesman who made it, − returned pieces for the one who first sold them.
    exchBySales.forEach(x => {
      if (!map[x.id]) map[x.id] = { id: x.id, name: x.name, role: x.role, bills: 0, revenue: 0, sales: [] }
      map[x.id].revenue += x.amount
    })
    return Object.values(map)
      .sort((a: any, b: any) => b.revenue - a.revenue)
  })()

  const gstByRate = (() => {
    const map: Record<number, any> = {}
    items.forEach(i => {
      const r = i.gst_rate || 0
      if (!map[r]) map[r] = {
        rate: r, taxable: 0,
        gst: 0, count: 0
      }
      const taxable = (i.line_total || 0) /
        (1 + r / 100)
      const gst = (i.line_total || 0) - taxable
      map[r].taxable += taxable
      map[r].gst += gst
      map[r].count += i.qty || 0
    })
    return Object.values(map)
      .sort((a: any, b: any) => a.rate - b.rate)
  })()

  const totalCost = items.reduce((s, i) => {
    const c = i.products?.cost_price
    return c ? s + c * (i.qty || 0) : s
  }, 0)
  // Sales plus the effect of exchanges made in the period (see revDelta / costDelta).
  const profitRevenue = totalRevenue + exch.revDelta
  const profitCost = totalCost + exch.costDelta
  const grossProfit = profitRevenue - profitCost
  const margin = profitRevenue > 0
    ? (grossProfit / profitRevenue) * 100 : 0

  // Expenses by category for P&L
  const expenseCatTotals: Record<string, number> = {}
  expenses.forEach(e => {
    expenseCatTotals[e.category] = (expenseCatTotals[e.category] || 0) + (e.amount || 0)
  })
  const totalExpenses = expenses.reduce((s, e) => s + (e.amount || 0), 0)
  const netProfit = grossProfit - totalExpenses
  const netMargin = profitRevenue > 0 ? (netProfit / profitRevenue) * 100 : 0

  const plByProduct = (() => {
    const map: Record<string, any> = {}
    items.forEach(i => {
      const n = i.products?.name || 'Unknown'
      const cost = i.products?.cost_price
      if (!map[n]) map[n] = {
        name: n, qty: 0,
        revenue: 0, cost: 0
      }
      map[n].qty += i.qty || 0
      map[n].revenue += i.line_total || 0
      if (cost) map[n].cost += cost * (i.qty || 0)
    })
    return Object.values(map).map((p: any) => ({
      ...p,
      profit: p.revenue - p.cost,
      margin: p.revenue > 0
        ? ((p.revenue - p.cost) / p.revenue * 100)
        : 0
    })).sort((a: any, b: any) => b.profit - a.profit)
  })()

  const chartData = (() => {
    const customDays = Math.min(62, Math.round(
      (new Date(customTo).getTime() - new Date(customFrom).getTime()) / 86400000) + 1)
    const days = range === 'custom' ? Math.max(1, customDays || 1) :
      range === 'today' ||
      range === 'yesterday' ? 1 :
      range === 'week' ? 7 :
      range === 'month' ? 30 : 30
    // A custom range ends on its last day, not on today.
    const endMs = range === 'custom' ? new Date(`${customTo}T12:00:00+05:30`).getTime() : Date.now()
    const arr = []
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(
        endMs - i * 86400000)
      const ist = new Date(
        d.getTime() + IST_OFFSET)
      const label = fmtDayMonth(ist)
      const sameDay = (at: string) => {
        const sd = new Date(
          new Date(at).getTime() +
          IST_OFFSET)
        return sd.getUTCDate() ===
          ist.getUTCDate() &&
          sd.getUTCMonth() ===
          ist.getUTCMonth()
      }
      const total = sales.filter(s => sameDay(s.created_at)).reduce((s, x) =>
        s + (x.net_amount || 0), 0)
        + exch.topUps.filter(t => sameDay(t.at)).reduce((s, t) => s + t.amount, 0)
      arr.push({ date: label, amount: total })
    }
    return arr
  })()

  const modeColor: Record<string,string> = {
    cash: '#64748b', card: '#2563eb',
    upi: '#16a34a', credit: '#f97316', credit_note: '#9333ea'
  }
  const modeBg: Record<string,string> = {
    cash: '#f1f5f9', card: '#eff6ff',
    upi: '#f0fdf4', credit: '#fff7ed', credit_note: '#faf5ff'
  }
  const medalEmoji = ['🥇','🥈','🥉']

  const statCard = (
    label: string, value: string,
    sub?: string, color = '#9333ea'
  ) => (
    <div style={card}>
      <div style={{
        fontSize: '12px', color: '#94a3b8',
        marginBottom: '8px',
        fontFamily: 'DM Sans, sans-serif'
      }}>
        {label}
      </div>
      <div style={{
        fontSize: '22px', fontWeight: '600',
        color, fontFamily: 'DM Mono, monospace'
      }}>
        {value}
      </div>
      {sub && (
        <div style={{
          fontSize: '11px', color: '#94a3b8',
          marginTop: '4px'
        }}>
          {sub}
        </div>
      )}
    </div>
  )

  return (
    <Layout>
      <div style={{
        padding: '24px',
        background: '#fdf8ff',
        minHeight: '100vh',
        fontFamily: 'DM Sans, sans-serif'
      }}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '20px',
          flexWrap: 'wrap', gap: '12px'
        }}>
          <h1 style={{
            fontSize: '20px', fontWeight: '600',
            color: '#1a0a2e', margin: 0
          }}>
            Reports & Analytics
          </h1>
          <div style={{
            display: 'flex', gap: '6px',
            flexWrap: 'wrap'
          }}>
            {RANGES.map(r => (
              <button key={r.key}
                onClick={() => setRange(r.key)}
                style={btn(range === r.key)}>
                {r.label}
              </button>
            ))}
            {range === 'custom' && (
              <CustomDates from={customFrom} to={customTo} max={todayStr}
                onFrom={setCustomFrom} onTo={setCustomTo} />
            )}
          </div>
        </div>

        <div style={{
          display: 'flex', gap: '4px',
          background: 'white',
          border: '1px solid #f3e8ff',
          borderRadius: '12px',
          padding: '4px',
          marginBottom: '20px',
          flexWrap: 'wrap',
          width: 'fit-content'
        }}>
          {TABS.map(t => (
            <button key={t.key}
              onClick={() => setTab(t.key)}
              style={btn(tab === t.key)}>
              {t.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div style={{
            textAlign: 'center',
            padding: '60px',
            color: '#94a3b8'
          }}>
            Loading report data...
          </div>
        ) : (
          <>
            {tab === 'overview' && (
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '16px'
              }}>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns:
                    'repeat(4,1fr)',
                  gap: '12px'
                }}>
                  {/* Sales plus the extra customers paid on exchanges. Profit and margin also include the exchange effect (see profitRevenue). */}
                  {statCard('Total Revenue',
                    '₹' + (totalRevenue + exch.topUp)
                      .toLocaleString('en-IN'),
                    sales.length + ' orders' + (exch.topUp !== 0 ? ` ${exch.topUp > 0 ? '+' : '−'} ₹${Math.abs(exch.topUp).toLocaleString('en-IN')} from exchanges` : '')
                      + (exch.creditGiven > 0 ? ` (incl. −₹${exch.creditGiven.toLocaleString('en-IN')} credit given)` : ''))}
                  <div style={{ cursor: 'pointer' }} title="Click to see who paid" onClick={() => setShowDues(true)}>
                    {statCard('Old Dues Collected',
                      '₹' + dues.total.toLocaleString('en-IN'),
                      (dues.count ? `₹${dues.cash.toLocaleString('en-IN')} cash · ${dues.count} payment${dues.count > 1 ? 's' : ''}` : 'paid in this period') + ' · tap for details', '#16a34a')}
                  </div>
                  {statCard('Wholesale Money',
                    '₹' + (wh.cash + wh.bank).toLocaleString('en-IN'),
                    wh.bills || wh.received ? `₹${wh.cash.toLocaleString('en-IN')} cash · ₹${wh.received.toLocaleString('en-IN')} received later · ₹${wh.due.toLocaleString('en-IN')} left due` : 'no wholesale money in this period', '#0ea5e9')}
                  {statCard('Exchange Money',
                    '₹' + (exch.cash + exch.card + exch.upi - exch.refunds).toLocaleString('en-IN'),
                    exch.count ? `₹${(exch.cash).toLocaleString('en-IN')} cash in · ₹${exch.refunds.toLocaleString('en-IN')} refunded · ${exch.count} exchange${exch.count > 1 ? 's' : ''}` : 'no exchanges in this period', '#9333ea')}
                  {statCard('Total Orders',
                    String(sales.length),
                    'bills generated', '#16a34a')}
                  {statCard('Total GST',
                    '₹' + totalGST
                      .toLocaleString('en-IN'),
                    'collected', '#ec4899')}
                  {statCard('Avg Bill',
                    '₹' + Math.round(avgBill)
                      .toLocaleString('en-IN'),
                    'per order', '#f97316')}
                </div>

                <div style={card}>
                  <div style={{
                    fontSize: '14px',
                    fontWeight: '500',
                    color: '#1a0a2e',
                    marginBottom: '16px'
                  }}>
                    Revenue by Payment Mode
                  </div>
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns:
                      'repeat(4,1fr)',
                    gap: '10px'
                  }}>
                    {payBreakdown.map(p => (
                      <div key={p.mode} style={{
                        background: modeBg[p.mode],
                        borderRadius: '12px',
                        padding: '14px',
                        textAlign: 'center'
                      }}>
                        <div style={{
                          fontSize: '16px',
                          fontWeight: '600',
                          color: modeColor[p.mode],
                          fontFamily: 'DM Mono, monospace'
                        }}>
                          ₹{p.revenue
                            .toLocaleString('en-IN')}
                        </div>
                        <div style={{
                          fontSize: '11px',
                          color: '#94a3b8',
                          marginTop: '4px',
                          textTransform: 'capitalize'
                        }}>
                          {p.label} · {p.bills} bills
                        </div>
                        <div style={{
                          fontSize: '10px',
                          color: modeColor[p.mode],
                          marginTop: '2px',
                          fontWeight: '500'
                        }}>
                          {totalRevenue + exch.topUp > 0
                            ? Math.round(
                                p.revenue /
                                (totalRevenue + exch.topUp) * 100
                              ) + '%'
                            : '0%'}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={card}>
                  <div style={{
                    fontSize: '14px',
                    fontWeight: '500',
                    color: '#1a0a2e',
                    marginBottom: '16px'
                  }}>
                    Revenue Trend
                  </div>
                  <ResponsiveContainer
                    width="100%" height={200}>
                    <BarChart data={chartData}
                      margin={{
                        top: 5, right: 10,
                        left: 0, bottom: 5
                      }}>
                      <XAxis dataKey="date"
                        tick={{
                          fontSize: 11,
                          fill: '#94a3b8'
                        }}
                        axisLine={false}
                        tickLine={false}/>
                      <YAxis
                        tick={{
                          fontSize: 11,
                          fill: '#94a3b8'
                        }}
                        axisLine={false}
                        tickLine={false}
                        tickFormatter={v =>
                          v >= 1000
                            ? '₹' + (v/1000)
                                .toFixed(0) + 'k'
                            : '₹' + v}/>
                      <Tooltip
                        contentStyle={{
                          background: 'white',
                          border: '1px solid #f3e8ff',
                          borderRadius: '10px',
                          fontSize: '12px'
                        }}
                        formatter={(v: any) => [
                          '₹' + Number(v)
                            .toLocaleString('en-IN'),
                          'Revenue'
                        ]}/>
                      <Bar dataKey="amount"
                        radius={[6,6,0,0]}
                        maxBarSize={48}>
                        {chartData.map((e,i) => (
                          <Cell key={i}
                            fill={e.amount > 0
                              ? '#9333ea'
                              : '#f3e8ff'}/>
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div style={card}>
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '16px'
                  }}>
                    <div style={{
                      fontSize: '14px',
                      fontWeight: '500',
                      color: '#1a0a2e'
                    }}>
                      Products Sold
                      <span style={{ fontSize: '11px', fontWeight: 400, color: '#94a3b8', marginLeft: '8px' }}>
                        click a product to see its sales
                      </span>
                    </div>
                    <button
                      onClick={() =>
                        exportToCSV(
                          topProducts,
                          'top_products',
                          [
                            { key: 'name',
                              label: 'Product' },
                            { key: 'qty',
                              label: 'Units Sold' },
                            { key: 'revenue',
                              label: 'Revenue' },
                          ]
                        )
                      }
                      style={{
                        background: 'white',
                        color: '#9333ea',
                        border: '1px solid #f3e8ff',
                        borderRadius: '8px',
                        padding: '5px 12px',
                        fontSize: '12px',
                        cursor: 'pointer',
                        fontFamily: 'DM Sans'
                      }}>
                      Export CSV
                    </button>
                  </div>
                  {/* The whole period at a glance: every product sold, not only the top 10. */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px', marginBottom: '14px' }}>
                    {([
                      ['Total units', productTotals.units.toLocaleString('en-IN')],
                      ['Total amount', '₹' + Math.round(productTotals.amount).toLocaleString('en-IN')],
                      ['Products sold', productTotals.products.toLocaleString('en-IN')],
                      ['Average per unit', productTotals.units ? '₹' + Math.round(productTotals.amount / productTotals.units).toLocaleString('en-IN') : '—'],
                    ] as [string, string][]).map(([label, value]) => (
                      <div key={label} style={{ background: '#faf5ff', border: '1px solid #f3e8ff', borderRadius: '12px', padding: '10px 14px' }}>
                        <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</div>
                        <div style={{ fontSize: '20px', fontWeight: 700, color: '#1a0a2e', fontFamily: 'DM Mono, monospace', marginTop: '2px' }}>{value}</div>
                      </div>
                    ))}
                  </div>
                  <table style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '13px'
                  }}>
                    <thead>
                      <tr style={{
                        borderBottom:
                          '1px solid #f3e8ff'
                      }}>
                        {['#','Product',
                          'Units','Revenue',
                          '% of Total'].map(h => (
                          <th key={h} style={{
                            padding: '8px',
                            textAlign: 'left',
                            fontSize: '11px',
                            color: '#94a3b8',
                            fontWeight: '500'
                          }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {topProducts.map(
                        (p: any, i: number) => (
                        <tr key={i}
                          onClick={() => setOpenProduct(p.key)}
                          title="Click to see every sale of this product"
                          style={{
                          borderBottom:
                            '1px solid #fdf8ff',
                          cursor: 'pointer'
                        }}>
                          <td style={{
                            padding: '10px 8px',
                            color: '#9333ea',
                            fontWeight: '600'
                          }}>
                            {i + 1}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            fontWeight: '500',
                            color: '#1a0a2e'
                          }}>
                            {p.name}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#64748b'
                          }}>
                            {p.qty}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#9333ea',
                            fontWeight: '600',
                            fontFamily: 'DM Mono'
                          }}>
                            ₹{Math.round(p.revenue)
                              .toLocaleString('en-IN')}
                          </td>
                          <td style={{
                            padding: '10px 8px'
                          }}>
                            <div style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px'
                            }}>
                              <div style={{
                                flex: 1,
                                height: '4px',
                                background: '#f3e8ff',
                                borderRadius: '2px'
                              }}>
                                <div style={{
                                  width: totalRevenue > 0
                                    ? (p.revenue /
                                      totalRevenue *
                                      100) + '%'
                                    : '0%',
                                  height: '100%',
                                  background: '#9333ea',
                                  borderRadius: '2px'
                                }}/>
                              </div>
                              <span style={{
                                fontSize: '11px',
                                color: '#94a3b8',
                                minWidth: '32px'
                              }}>
                                {totalRevenue > 0
                                  ? Math.round(
                                      p.revenue /
                                      totalRevenue *
                                      100
                                    ) + '%'
                                  : '0%'}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {topProducts.length > 0 && (
                        <tr style={{ borderTop: '2px solid #e9d5ff', background: '#faf5ff' }}>
                          <td />
                          <td style={{ padding: '10px 8px', fontWeight: 700, color: '#1a0a2e' }}>
                            {productTotals.products > topProducts.length ? `Top ${topProducts.length} total` : 'Total'}
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 700, color: '#1a0a2e' }}>{productTotals.topUnits}</td>
                          <td style={{ padding: '10px 8px', fontWeight: 700, color: '#9333ea', fontFamily: 'DM Mono' }}>
                            ₹{Math.round(productTotals.topAmount).toLocaleString('en-IN')}
                          </td>
                          <td style={{ padding: '10px 8px', fontSize: '12px', color: '#64748b' }}>
                            {productTotals.products > topProducts.length
                              ? `All ${productTotals.products} products: ${productTotals.units} units · ₹${Math.round(productTotals.amount).toLocaleString('en-IN')}`
                              : ''}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'gst' && (
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '16px'
              }}>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns:
                    'repeat(4,1fr)',
                  gap: '12px'
                }}>
                  {statCard('Taxable Value',
                    '₹' + Math.round(
                      totalRevenue - totalGST
                    ).toLocaleString('en-IN'))}
                  {statCard('Total GST',
                    '₹' + Math.round(totalGST)
                      .toLocaleString('en-IN'),
                    undefined, '#ec4899')}
                  {statCard('CGST (50%)',
                    '₹' + Math.round(totalGST/2)
                      .toLocaleString('en-IN'),
                    undefined, '#2563eb')}
                  {statCard('SGST (50%)',
                    '₹' + Math.round(totalGST/2)
                      .toLocaleString('en-IN'),
                    undefined, '#16a34a')}
                </div>

                <div style={card}>
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: '16px'
                  }}>
                    <div style={{
                      fontSize: '14px',
                      fontWeight: '500',
                      color: '#1a0a2e'
                    }}>
                      GST by Rate
                    </div>
                    <button
                      onClick={() => {
                        const rows =
                          gstByRate.map(g => ({
                            ...g,
                            cgst: (g.gst/2)
                              .toFixed(2),
                            sgst: (g.gst/2)
                              .toFixed(2),
                            taxable: g.taxable
                              .toFixed(2),
                            gst: g.gst.toFixed(2)
                          }))
                        exportToCSV(
                          rows, 'gst_report',
                          [
                            { key: 'rate',
                              label: 'GST Rate %' },
                            { key: 'taxable',
                              label: 'Taxable Amt' },
                            { key: 'gst',
                              label: 'GST Amount' },
                            { key: 'cgst',
                              label: 'CGST' },
                            { key: 'sgst',
                              label: 'SGST' },
                          ]
                        )
                      }}
                      style={{
                        background: 'white',
                        color: '#9333ea',
                        border: '1px solid #f3e8ff',
                        borderRadius: '8px',
                        padding: '5px 12px',
                        fontSize: '12px',
                        cursor: 'pointer'
                      }}>
                      Export for CA
                    </button>
                  </div>
                  <table style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '13px'
                  }}>
                    <thead>
                      <tr style={{
                        borderBottom:
                          '1px solid #f3e8ff'
                      }}>
                        {['GST Rate','Taxable',
                          'GST Amt','CGST',
                          'SGST'].map(h => (
                          <th key={h} style={{
                            padding: '8px',
                            textAlign: 'left',
                            fontSize: '11px',
                            color: '#94a3b8',
                            fontWeight: '500'
                          }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {gstByRate.map(
                        (g: any, i: number) => (
                        <tr key={i} style={{
                          borderBottom:
                            '1px solid #fdf8ff'
                        }}>
                          <td style={{
                            padding: '10px 8px'
                          }}>
                            <span style={{
                              background: '#f5f3ff',
                              color: '#9333ea',
                              padding: '3px 8px',
                              borderRadius: '99px',
                              fontSize: '11px',
                              fontWeight: '500'
                            }}>
                              {g.rate}%
                            </span>
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            fontFamily: 'DM Mono'
                          }}>
                            ₹{Math.round(g.taxable)
                              .toLocaleString('en-IN')}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#ec4899',
                            fontFamily: 'DM Mono',
                            fontWeight: '600'
                          }}>
                            ₹{Math.round(g.gst)
                              .toLocaleString('en-IN')}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#2563eb',
                            fontFamily: 'DM Mono'
                          }}>
                            ₹{Math.round(g.gst/2)
                              .toLocaleString('en-IN')}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#16a34a',
                            fontFamily: 'DM Mono'
                          }}>
                            ₹{Math.round(g.gst/2)
                              .toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                      <tr style={{
                        borderTop:
                          '2px solid #9333ea',
                        fontWeight: '600'
                      }}>
                        <td style={{
                          padding: '10px 8px',
                          color: '#9333ea'
                        }}>
                          Total
                        </td>
                        <td style={{
                          padding: '10px 8px',
                          fontFamily: 'DM Mono'
                        }}>
                          ₹{Math.round(
                            totalRevenue - totalGST
                          ).toLocaleString('en-IN')}
                        </td>
                        <td style={{
                          padding: '10px 8px',
                          color: '#ec4899',
                          fontFamily: 'DM Mono',
                          fontWeight: '700'
                        }}>
                          ₹{Math.round(totalGST)
                            .toLocaleString('en-IN')}
                        </td>
                        <td style={{
                          padding: '10px 8px',
                          color: '#2563eb',
                          fontFamily: 'DM Mono'
                        }}>
                          ₹{Math.round(totalGST/2)
                            .toLocaleString('en-IN')}
                        </td>
                        <td style={{
                          padding: '10px 8px',
                          color: '#16a34a',
                          fontFamily: 'DM Mono'
                        }}>
                          ₹{Math.round(totalGST/2)
                            .toLocaleString('en-IN')}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'pl' && (
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '16px'
              }}>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns:
                    'repeat(4,1fr)',
                  gap: '12px'
                }}>
                  {statCard('Total Revenue',
                    '₹' + Math.round(profitRevenue)
                      .toLocaleString('en-IN'))}
                  {statCard('Cost of Goods',
                    '₹' + Math.round(profitCost)
                      .toLocaleString('en-IN'),
                    undefined, '#ef4444')}
                  {statCard('Gross Profit',
                    '₹' + Math.round(grossProfit)
                      .toLocaleString('en-IN'),
                    undefined,
                    grossProfit >= 0
                      ? '#16a34a' : '#ef4444')}
                  {statCard('Gross Margin',
                    Math.round(margin) + '%',
                    margin >= 30
                      ? '✓ Healthy margins'
                      : margin >= 20
                      ? '~ Average margins'
                      : '⚠ Low margins',
                    margin >= 30 ? '#16a34a'
                      : margin >= 20 ? '#f97316'
                      : '#ef4444')}
                </div>

                {/* P&L Statement with Expenses */}
                <div style={card}>
                  <div style={{ fontSize: '14px', fontWeight: '500', color: '#1a0a2e', marginBottom: '16px' }}>
                    Profit & Loss Statement
                  </div>
                  <div style={{ maxWidth: '460px' }}>
                    {/* Revenue */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f1f5f9', fontSize: '13px' }}>
                      <span style={{ color: '#64748b' }}>Revenue</span>
                      <span style={{ fontFamily: 'DM Mono', fontWeight: 600, color: '#1a0a2e' }}>₹{Math.round(profitRevenue).toLocaleString('en-IN')}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '2px solid #e2e8f0', fontSize: '13px' }}>
                      <span style={{ color: '#64748b' }}>Cost of Goods Sold</span>
                      <span style={{ fontFamily: 'DM Mono', color: '#ef4444' }}>−₹{Math.round(profitCost).toLocaleString('en-IN')}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #f1f5f9', fontSize: '14px', fontWeight: 600 }}>
                      <span style={{ color: '#1a0a2e' }}>Gross Profit</span>
                      <span style={{ fontFamily: 'DM Mono', color: grossProfit >= 0 ? '#16a34a' : '#ef4444' }}>₹{Math.round(grossProfit).toLocaleString('en-IN')}</span>
                    </div>

                    {/* Expenses breakdown */}
                    {Object.keys(expenseCatTotals).length > 0 && (
                      <>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#94a3b8', textTransform: 'uppercase', letterSpacing: '0.08em', padding: '12px 0 6px' }}>
                          Expenses
                        </div>
                        {Object.entries(expenseCatTotals).sort((a, b) => b[1] - a[1]).map(([cat, amt]) => (
                          <div key={cat} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', fontSize: '13px', borderBottom: '1px solid #f8fafc' }}>
                            <span style={{ color: '#64748b', paddingLeft: '12px' }}>{cat}</span>
                            <span style={{ fontFamily: 'DM Mono', color: '#ef4444' }}>−₹{Math.round(amt).toLocaleString('en-IN')}</span>
                          </div>
                        ))}
                        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '2px solid #e2e8f0', fontSize: '13px', fontWeight: 600 }}>
                          <span style={{ color: '#1a0a2e' }}>Total Expenses</span>
                          <span style={{ fontFamily: 'DM Mono', color: '#ef4444' }}>−₹{Math.round(totalExpenses).toLocaleString('en-IN')}</span>
                        </div>
                      </>
                    )}

                    {/* Net Profit */}
                    <div style={{
                      display: 'flex', justifyContent: 'space-between', padding: '14px 0',
                      fontSize: '16px', fontWeight: 700, marginTop: '4px',
                      borderTop: Object.keys(expenseCatTotals).length === 0 ? 'none' : undefined,
                    }}>
                      <span style={{ color: '#1a0a2e' }}>NET PROFIT</span>
                      <span style={{ fontFamily: 'DM Mono', color: netProfit >= 0 ? '#16a34a' : '#ef4444', fontSize: '20px' }}>
                        {netProfit >= 0 ? '' : '−'}₹{Math.abs(Math.round(netProfit)).toLocaleString('en-IN')}
                      </span>
                    </div>
                    {totalRevenue > 0 && (
                      <div style={{ fontSize: '12px', color: '#94a3b8', textAlign: 'right' }}>
                        Net Margin: <span style={{ fontWeight: 600, color: netMargin >= 10 ? '#16a34a' : '#ef4444' }}>{Math.round(netMargin)}%</span>
                      </div>
                    )}
                  </div>
                </div>

                {totalCost === 0 && (
                  <div style={{
                    background: '#fff7ed',
                    border: '1px solid #fed7aa',
                    borderRadius: '12px',
                    padding: '12px 16px',
                    fontSize: '13px',
                    color: '#c2410c'
                  }}>
                    ⚠ Some products are missing
                    cost price. Add cost prices
                    in Products page for accurate
                    P&L calculations.
                  </div>
                )}

                <div style={card}>
                  <div style={{
                    fontSize: '14px',
                    fontWeight: '500',
                    color: '#1a0a2e',
                    marginBottom: '16px'
                  }}>
                    Product Profit & Loss
                  </div>
                  <table style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '13px'
                  }}>
                    <thead>
                      <tr style={{
                        borderBottom:
                          '1px solid #f3e8ff'
                      }}>
                        {['Product','Units',
                          'Revenue','Cost',
                          'Profit','Margin'].map(
                          h => (
                          <th key={h} style={{
                            padding: '8px',
                            textAlign: 'left',
                            fontSize: '11px',
                            color: '#94a3b8',
                            fontWeight: '500'
                          }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {plByProduct.map(
                        (p: any, i: number) => (
                        <tr key={i} style={{
                          borderBottom:
                            '1px solid #fdf8ff',
                          background:
                            p.margin > 40
                              ? '#f0fdf4'
                              : p.margin < 0
                              ? '#fef2f2'
                              : p.margin < 20
                              ? '#fff7ed'
                              : 'white'
                        }}>
                          <td style={{
                            padding: '10px 8px',
                            fontWeight: '500',
                            color: '#1a0a2e'
                          }}>
                            {p.name}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#64748b'
                          }}>
                            {p.qty}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#9333ea',
                            fontFamily: 'DM Mono'
                          }}>
                            ₹{Math.round(p.revenue)
                              .toLocaleString('en-IN')}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#64748b',
                            fontFamily: 'DM Mono'
                          }}>
                            {p.cost > 0
                              ? '₹' + Math.round(
                                  p.cost
                                ).toLocaleString(
                                  'en-IN')
                              : '—'}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            fontWeight: '600',
                            fontFamily: 'DM Mono',
                            color: p.profit >= 0
                              ? '#16a34a'
                              : '#ef4444'
                          }}>
                            {p.cost > 0
                              ? '₹' + Math.round(
                                  p.profit
                                ).toLocaleString(
                                  'en-IN')
                              : '—'}
                          </td>
                          <td style={{
                            padding: '10px 8px'
                          }}>
                            {p.cost > 0 ? (
                              <span style={{
                                background:
                                  p.margin > 40
                                    ? '#f0fdf4'
                                    : p.margin > 20
                                    ? '#f5f3ff'
                                    : '#fef2f2',
                                color:
                                  p.margin > 40
                                    ? '#16a34a'
                                    : p.margin > 20
                                    ? '#9333ea'
                                    : '#ef4444',
                                padding:
                                  '3px 8px',
                                borderRadius:
                                  '99px',
                                fontSize: '11px',
                                fontWeight: '500'
                              }}>
                                {Math.round(
                                  p.margin
                                )}%
                              </span>
                            ) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {tab === 'staff' && (
              <div style={card}>
                <div style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  marginBottom: '16px'
                }}>
                  <div style={{
                    fontSize: '14px',
                    fontWeight: '500',
                    color: '#1a0a2e'
                  }}>
                    Staff Performance
                  </div>
                  <button
                    onClick={() =>
                      exportToCSV(
                        salesmanData.map(
                          (s: any) => ({
                            name: s.name,
                            role: s.role,
                            bills: s.bills,
                            revenue: Math.round(
                              s.revenue),
                            avg: Math.round(
                              s.revenue /
                              (s.bills || 1)),
                            best: getBestProduct(
                              s.sales)
                          })
                        ),
                        'staff_performance',
                        [
                          { key: 'name',
                            label: 'Name' },
                          { key: 'role',
                            label: 'Role' },
                          { key: 'bills',
                            label: 'Total Bills' },
                          { key: 'revenue',
                            label: 'Revenue' },
                          { key: 'avg',
                            label: 'Avg Bill' },
                          { key: 'best',
                            label: 'Best Product' },
                        ]
                      )
                    }
                    style={{
                      background: 'white',
                      color: '#9333ea',
                      border: '1px solid #f3e8ff',
                      borderRadius: '8px',
                      padding: '5px 12px',
                      fontSize: '12px',
                      cursor: 'pointer'
                    }}>
                    Export CSV
                  </button>
                </div>
                <table style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: '13px'
                }}>
                  <thead>
                    <tr style={{
                      borderBottom:
                        '1px solid #f3e8ff'
                    }}>
                      {['Rank','Staff',
                        'Bills','Revenue',
                        'Avg Bill','Commission',
                        'Best Product'].map(
                        h => (
                        <th key={h} style={{
                          padding: '8px',
                          textAlign: 'left',
                          fontSize: '11px',
                          color: '#94a3b8',
                          fontWeight: '500'
                        }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {salesmanData.map(
                      (s: any, i: number) => (
                      <tr key={i}
                        onClick={() => s.id && setOpenStaff({ id: s.id, name: s.name, role: s.role })}
                        title={s.id ? 'Click to see this person\'s bills and commission' : undefined}
                        style={{
                        cursor: s.id ? 'pointer' : 'default',
                        borderBottom:
                          '1px solid #fdf8ff',
                        background:
                          i === 0 ? '#fffbeb'
                          : i === 1 ? '#f8fafc'
                          : i === 2 ? '#fff7ed'
                          : 'white'
                      }}>
                        <td style={{
                          padding: '12px 8px',
                          fontSize: '18px'
                        }}>
                          {medalEmoji[i] ||
                            String(i + 1)}
                        </td>
                        <td style={{
                          padding: '12px 8px'
                        }}>
                          <div style={{
                            fontWeight: '500',
                            color: '#1a0a2e'
                          }}>
                            {s.name}
                          </div>
                          <div style={{
                            fontSize: '11px',
                            color: '#94a3b8',
                            textTransform:
                              'capitalize',
                            marginTop: '2px'
                          }}>
                            {s.role}
                          </div>
                        </td>
                        <td style={{
                          padding: '12px 8px',
                          color: '#64748b'
                        }}>
                          {s.bills}
                        </td>
                        <td style={{
                          padding: '12px 8px',
                          color: '#9333ea',
                          fontWeight: '600',
                          fontFamily: 'DM Mono'
                        }}>
                          ₹{Math.round(s.revenue)
                            .toLocaleString('en-IN')}
                        </td>
                        <td style={{
                          padding: '12px 8px',
                          fontFamily: 'DM Mono',
                          color: '#64748b'
                        }}>
                          ₹{Math.round(
                            s.revenue /
                            (s.bills || 1)
                          ).toLocaleString('en-IN')}
                        </td>
                        <td style={{
                          padding: '12px 8px',
                          fontFamily: 'DM Mono',
                          fontWeight: 600,
                          color: (commissionByStaff[s.id] || 0) > 0 ? '#16a34a' : '#cbd5e1'
                        }}>
                          {(commissionByStaff[s.id] || 0) > 0
                            ? `₹${(Math.round(s.revenue * commissionByStaff[s.id]) / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
                            : '—'}
                          {(commissionByStaff[s.id] || 0) > 0 && (
                            <div style={{ fontSize: '10px', color: '#94a3b8', fontFamily: 'DM Sans' }}>{commissionByStaff[s.id]}%</div>
                          )}
                        </td>
                        <td style={{
                          padding: '12px 8px',
                          fontSize: '12px',
                          color: '#64748b'
                        }}>
                          {getBestProduct(s.sales)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {tab === 'daily' && (
              <div style={{
                display: 'flex',
                flexDirection: 'column',
                gap: '16px'
              }}>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns:
                    'repeat(4,1fr)',
                  gap: '12px'
                }}>
                  {statCard('Total Revenue',
                    '₹' + Math.round(totalRevenue)
                      .toLocaleString('en-IN'),
                    sales.length + ' bills')}
                  {statCard('GST Collected',
                    '₹' + Math.round(totalGST)
                      .toLocaleString('en-IN'),
                    undefined, '#ec4899')}
                  {statCard('Net Revenue',
                    '₹' + Math.round(
                      totalRevenue - totalGST
                    ).toLocaleString('en-IN'),
                    'after GST', '#16a34a')}
                  {statCard('Discount Given',
                    '₹' + Math.round(totalDiscount)
                      .toLocaleString('en-IN'),
                    undefined, '#f97316')}
                </div>

                {/* ── Cash & Bank on hand ─────────────────────────────── */}
                <div style={card}>
                  <div style={{
                    display: 'flex', justifyContent: 'space-between',
                    alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '8px'
                  }}>
                    <div style={{ fontSize: '14px', fontWeight: 500, color: '#1a0a2e' }}>
                      Cash &amp; Bank On Hand
                      <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 400, marginLeft: '8px' }}>
                        as at today, after expenses
                      </span>
                    </div>
                    <button
                      onClick={() => {
                        setFloatCash(cashPos.position.openingCash)
                        setFloatBank(cashPos.position.openingBank)
                        setShowFloatEditor(v => !v)
                      }}
                      style={{
                        background: 'white', border: '1px solid #c084fc', color: '#9333ea',
                        borderRadius: '8px', padding: '6px 12px', fontSize: '12px',
                        fontWeight: 600, cursor: 'pointer'
                      }}>
                      {showFloatEditor ? 'Close' : 'Set opening balance'}
                    </button>
                  </div>

                  {showFloatEditor && (
                    <div style={{
                      background: '#faf5ff', border: '1px solid #e9d5ff', borderRadius: '12px',
                      padding: '14px', marginBottom: '14px'
                    }}>
                      <div style={{ fontSize: '11px', color: '#7e22ce', marginBottom: '10px' }}>
                        Money already in the drawer / bank before the system started tracking.
                        Everything below is added on top of these.
                      </div>
                      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
                        <input
                          type="number" placeholder="Opening cash"
                          value={floatCash === '' ? '' : floatCash}
                          onChange={e => setFloatCash(e.target.value === '' ? '' : parseFloat(e.target.value) || 0)}
                          style={{
                            flex: 1, minWidth: '130px', border: '1px solid #e9d5ff', borderRadius: '8px',
                            padding: '9px 12px', fontSize: '13px', fontFamily: 'DM Mono, monospace', outline: 'none'
                          }}
                        />
                        <input
                          type="number" placeholder="Opening bank"
                          value={floatBank === '' ? '' : floatBank}
                          onChange={e => setFloatBank(e.target.value === '' ? '' : parseFloat(e.target.value) || 0)}
                          style={{
                            flex: 1, minWidth: '130px', border: '1px solid #e9d5ff', borderRadius: '8px',
                            padding: '9px 12px', fontSize: '13px', fontFamily: 'DM Mono, monospace', outline: 'none'
                          }}
                        />
                        <button
                          onClick={async () => {
                            const ok = await cashPos.saveOpeningFloat(Number(floatCash) || 0, Number(floatBank) || 0)
                            if (ok) setShowFloatEditor(false)
                          }}
                          disabled={cashPos.saving}
                          style={{
                            background: '#9333ea', color: 'white', border: 'none', borderRadius: '8px',
                            padding: '9px 18px', fontSize: '13px', fontWeight: 600, cursor: 'pointer'
                          }}>
                          {cashPos.saving ? 'Saving...' : 'Save'}
                        </button>
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,1fr)', gap: '12px' }}>
                    {([
                      {
                        label: '💵 Cash In Hand', value: cashPos.position.cashOnHand, bg: '#f0fdf4', fg: '#16a34a',
                        rows: [
                          ['Opening float', cashPos.position.openingCash],
                          ['Cash from sales', cashPos.position.salesCash],
                          ['Pending payments collected in cash', cashPos.position.udharCollectedCash],
                          ['Cash expenses', -cashPos.position.expensesCash],
                          ['Paid to suppliers in cash', -cashPos.position.supplierPaidCash]
                        ] as [string, number][]
                      },
                      {
                        label: '📱 Bank / UPI Balance', value: cashPos.position.bankOnHand, bg: '#eff6ff', fg: '#2563eb',
                        rows: [
                          ['Opening balance', cashPos.position.openingBank],
                          ['UPI from sales', cashPos.position.salesUpi],
                          ['Card from sales', cashPos.position.salesCard],
                          ['Pending payments collected digitally', cashPos.position.udharCollectedBank],
                          ['Bank / UPI expenses', -cashPos.position.expensesBank],
                          ['Paid to suppliers digitally', -cashPos.position.supplierPaidBank]
                        ] as [string, number][]
                      }
                    ]).map(box => (
                      <div key={box.label} style={{ background: box.bg, borderRadius: '12px', padding: '16px' }}>
                        <div style={{ fontSize: '12px', color: box.fg, fontWeight: 600, marginBottom: '4px' }}>
                          {box.label}
                        </div>
                        <div style={{
                          fontSize: '24px', fontWeight: 700, fontFamily: 'DM Mono, monospace',
                          color: box.value < 0 ? '#ef4444' : box.fg, marginBottom: '10px'
                        }}>
                          ₹{Math.round(box.value).toLocaleString('en-IN')}
                        </div>
                        {box.rows.map(([label, amt]) => (
                          <div key={label} style={{
                            display: 'flex', justifyContent: 'space-between',
                            fontSize: '11.5px', color: '#64748b', padding: '2px 0'
                          }}>
                            <span>{label}</span>
                            <span style={{
                              fontFamily: 'DM Mono, monospace',
                              color: amt < 0 ? '#ef4444' : '#16a34a'
                            }}>
                              {amt < 0 ? '−' : '+'}₹{Math.abs(Math.round(amt)).toLocaleString('en-IN')}
                            </span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>

                  {cashPos.position.untaggedSupplierPayments > 0 && (
                    <div style={{
                      marginTop: '12px', background: '#fff7ed', border: '1px solid #fed7aa',
                      borderRadius: '10px', padding: '10px 12px', fontSize: '11.5px', color: '#b45309'
                    }}>
                      ₹{Math.round(cashPos.position.untaggedSupplierPayments).toLocaleString('en-IN')} of supplier
                      payments were settled before payment methods were tracked, so they are excluded above.
                      Re-record them from Accounts if you want them reflected.
                    </div>
                  )}

                  <div style={{ marginTop: '10px', fontSize: '11px', color: '#94a3b8' }}>
                    Based on the actual tender split of each bill, so a part-cash / part-UPI sale counts
                    in both columns — unlike Payment Collection above, which groups a bill under one mode.
                  </div>
                </div>

                <div style={card}>
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: '16px',
                    alignItems: 'center'
                  }}>
                    <div style={{
                      fontSize: '14px',
                      fontWeight: '500',
                      color: '#1a0a2e'
                    }}>
                      Payment Collection
                    </div>
                  </div>
                  <div style={{
                    display: 'grid',
                    gridTemplateColumns:
                      'repeat(4,1fr)',
                    gap: '10px'
                  }}>
                    {payBreakdown.map(p => (
                      <div key={p.mode} style={{
                        background: modeBg[p.mode],
                        borderRadius: '10px',
                        padding: '14px',
                        textAlign: 'center'
                      }}>
                        <div style={{
                          fontSize: '11px',
                          color: modeColor[p.mode],
                          textTransform: 'capitalize',
                          fontWeight: '500',
                          marginBottom: '6px'
                        }}>
                          {p.label}
                          {p.mode === 'credit'
                            && ' ⚠'}
                        </div>
                        <div style={{
                          fontSize: '18px',
                          fontWeight: '700',
                          color: modeColor[p.mode],
                          fontFamily: 'DM Mono'
                        }}>
                          ₹{Math.round(p.revenue)
                            .toLocaleString('en-IN')}
                        </div>
                        <div style={{
                          fontSize: '10px',
                          color: '#94a3b8',
                          marginTop: '4px'
                        }}>
                          {p.bills} bills
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div style={card}>
                  <div style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    marginBottom: '16px',
                    alignItems: 'center'
                  }}>
                    <div style={{
                      fontSize: '14px',
                      fontWeight: '500',
                      color: '#1a0a2e'
                    }}>
                      All Bills
                    </div>
                    <button
                      onClick={() => {
                        const d = sales.map(
                          s => ({
                            invoice:
                              s.invoice_no,
                            customer:
                              s.customers?.name
                              || 'Walk-in',
                            amount:
                              s.net_amount,
                            gst: s.gst_amount,
                            payment:
                              s.payment_mode,
                            salesman:
                              s.users?.name,
                            time:
                              new Date(
                                s.created_at
                              ).toLocaleTimeString(
                                'en-IN')
                          })
                        )
                        exportToCSV(
                          d, 'daily_report',
                          [
                            { key: 'invoice',
                              label: 'Invoice' },
                            { key: 'customer',
                              label: 'Customer' },
                            { key: 'amount',
                              label: 'Amount' },
                            { key: 'gst',
                              label: 'GST' },
                            { key: 'payment',
                              label: 'Payment' },
                            { key: 'salesman',
                              label: 'Salesman' },
                            { key: 'time',
                              label: 'Time' },
                          ]
                        )
                      }}
                      style={{
                        background: 'white',
                        color: '#9333ea',
                        border: '1px solid #f3e8ff',
                        borderRadius: '8px',
                        padding: '5px 12px',
                        fontSize: '12px',
                        cursor: 'pointer'
                      }}>
                      Export CSV
                    </button>
                  </div>
                  <table style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: '13px'
                  }}>
                    <thead>
                      <tr style={{
                        borderBottom:
                          '1px solid #f3e8ff'
                      }}>
                        {['Invoice','Time',
                          'Customer','Staff',
                          'Payment','Amount'].map(
                          h => (
                          <th key={h} style={{
                            padding: '8px',
                            textAlign: 'left',
                            fontSize: '11px',
                            color: '#94a3b8',
                            fontWeight: '500'
                          }}>
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {sales.map(
                        (s: any, i: number) => (
                        <tr key={i} style={{
                          borderBottom:
                            '1px solid #fdf8ff'
                        }}>
                          <td style={{
                            padding: '10px 8px',
                            color: '#9333ea',
                            fontFamily: 'DM Mono',
                            fontSize: '12px'
                          }}>
                            {s.invoice_no}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#94a3b8',
                            fontSize: '12px'
                          }}>
                            {new Date(
                              s.created_at
                            ).toLocaleTimeString(
                              'en-IN',{
                                hour: '2-digit',
                                minute: '2-digit'
                              }
                            )}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            fontWeight: '500',
                            color: '#1a0a2e'
                          }}>
                            {s.customers?.name
                              || 'Walk-in'}
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#64748b'
                          }}>
                            {s.users?.name
                              || '—'}
                          </td>
                          <td style={{
                            padding: '10px 8px'
                          }}>
                            <span style={{
                              background:
                                modeBg[
                                  s.payment_mode
                                ] || '#f1f5f9',
                              color:
                                modeColor[
                                  s.payment_mode
                                ] || '#64748b',
                              padding: '3px 8px',
                              borderRadius: '99px',
                              fontSize: '11px',
                              fontWeight: '500',
                              textTransform:
                                'capitalize'
                            }}>
                              {s.payment_mode}
                            </span>
                          </td>
                          <td style={{
                            padding: '10px 8px',
                            color: '#9333ea',
                            fontWeight: '600',
                            fontFamily: 'DM Mono'
                          }}>
                            ₹{Math.round(
                              s.net_amount || 0
                            ).toLocaleString('en-IN')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      {openProduct && <ProductSalesModal name={openProduct} sales={sales} onClose={() => setOpenProduct(null)} />}
      {openStaff && (
        <SalesmanDetailModal salesmanName={openStaff.name} salesmanId={openStaff.id} salesmanRole={openStaff.role}
          dateRange={range === 'week' ? 'week' : range === 'month' ? 'month' : range === 'today' ? 'today' : 'all'}
          onClose={() => setOpenStaff(null)} />
      )}
      {showDues && period && (
        <OldDuesModal from={period.from} to={new Date(new Date(period.to).getTime() + 1).toISOString()}
          title="this period" onClose={() => setShowDues(false)} />
      )}
    </Layout>
  )
}