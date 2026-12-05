import { X, Printer } from 'lucide-react'
import { S } from './billEditStyles'
import { money } from '../../utils/billEdits'
import { fmtDateTime } from '../../utils/date'

const itemName = (i: any) => [i.products?.name || 'Product', i.products?.size, i.products?.colour].filter(Boolean).join(' · ')

function Items({ title, rows, colour }: { title: string; rows: any[]; colour: string }) {
  const total = rows.reduce((s, i) => s + (Number(i.line_total) || 0), 0)
  return (
    <div>
      <div style={S.section}>{title}</div>
      {rows.length === 0 ? <div style={S.muted}>None</div> : (
        <table style={S.table}>
          <thead><tr>
            <th style={S.th}>Item</th><th style={{ ...S.th, textAlign: 'right' }}>Qty</th>
            <th style={{ ...S.th, textAlign: 'right' }}>Rate</th><th style={{ ...S.th, textAlign: 'right' }}>Amount</th>
          </tr></thead>
          <tbody>
            {rows.map((i, n) => (
              <tr key={n}>
                <td style={S.td}>{itemName(i)}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{i.qty}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{money(i.unit_price)}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 600 }}>{money(i.line_total)}</td>
              </tr>
            ))}
            <tr>
              <td style={{ ...S.td, fontWeight: 700 }} colSpan={3}>Total</td>
              <td style={{ ...S.td, textAlign: 'right', fontWeight: 700, color: colour }}>{money(total)}</td>
            </tr>
          </tbody>
        </table>
      )}
    </div>
  )
}

/** Read-only view of one exchange bill (from Exchange History): what came back, what was given, the money and the credit. */
export function ExchangeViewModal({ exc, salesmen, onClose, onPrint }: {
  exc: any; salesmen: { id: string; name: string }[]; onClose: () => void; onPrint: () => void
}) {
  const name = (id?: string | null) => salesmen.find(s => s.id === id)?.name
  const maker = name(exc.salesman_id), original = name(exc.original_salesman_id)
  const bal = Number(exc.balance_amount) || 0
  const cn = exc.credit_notes
  const pay: [string, number][] = [['Cash', exc.cash_amount], ['UPI', exc.upi_amount], ['Card', exc.card_amount]]
  const paidNow = pay.filter(([, v]) => Number(v) > 0)
  const udhar = Number(exc.credit_amount) || 0

  return (
    <div style={S.overlay} onClick={onClose}>
      <div style={{ ...S.card, maxWidth: 720 }} onClick={e => e.stopPropagation()}>
        <div style={S.head}>
          <div>
            <div style={S.title}>Exchange {exc.exchange_no}</div>
            <div style={S.sub}>
              {fmtDateTime(new Date(exc.created_at))} · against bill {exc.original_invoice_no || '—'}
              {exc.customers?.name ? ` · ${exc.customers.name}${exc.customers.phone ? ` (${exc.customers.phone})` : ''}` : ' · Walk-in'}
            </div>
          </div>
          <button style={S.x} onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>

        <div style={S.body}>
          <Items title="Returned by the customer" rows={exc.exchange_return_items || []} colour="#ef4444" />
          <Items title="Given to the customer" rows={exc.exchange_new_items || []} colour="#16a34a" />

          <div style={S.totals}>
            <span>Returned <b>{money(exc.return_amount)}</b></span>
            <span>Given <b>{money(exc.new_sale_amount)}</b></span>
            {exc.balance_type === 'customer_pays' && <span style={{ color: '#b45309' }}>Customer paid extra <b>{money(bal)}</b></span>}
            {exc.balance_type === 'store_credit' && <span style={{ color: '#2563eb' }}>
              Shop owed <b>{money(bal)}</b> — {exc.refund_mode === 'credit_note' ? 'given as store credit' : exc.refund_mode === 'loyalty' ? 'given as loyalty points' : exc.refund_mode ? `refunded by ${String(exc.refund_mode).toUpperCase()}` : 'refund'}
            </span>}
            {exc.balance_type === 'nil' && <span style={{ color: '#16a34a' }}><b>Even exchange</b> — nothing to pay</span>}
          </div>

          {exc.balance_type === 'customer_pays' && (
            <div style={S.note}>
              Paid: {paidNow.length ? paidNow.map(([k, v]) => `${k} ${money(Number(v))}`).join(' · ') : 'nothing at the counter'}
              {udhar > 0 && <> · Pending {money(udhar)} (collected so far {money(Number(exc.credit_paid) || 0)})</>}
            </div>
          )}
          {cn && (
            <div style={S.note}>
              Credit note <b>{cn.credit_note_no}</b> · {money(cn.amount)} issued · {money(cn.balance_amount)} left
              {cn.expires_at ? ` · valid until ${fmtDateTime(new Date(cn.expires_at)).split(',')[0]}` : ''}
            </div>
          )}
          {(maker || original) && (
            <div style={S.muted}>
              {maker && <>Exchange made by <b>{maker}</b></>}
              {maker && original && ' · '}
              {original && <>originally sold by <b>{original}</b></>}
            </div>
          )}
          {exc.notes && <div style={S.muted}>Note: {exc.notes}</div>}
        </div>

        <div style={S.foot}>
          <button style={S.btnOutline} onClick={onPrint}><Printer size={14} /> Print</button>
          <button style={S.btnPrimary} onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}
