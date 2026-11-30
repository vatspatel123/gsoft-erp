import { creditPendingOf } from '../utils/credit'
import { CustomDates } from '../components/shared/CustomDates'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Layout } from '../components/shared/Layout'
import { useInvoices, type Invoice } from '../hooks/useInvoices'
import { printBill, buildBillHTML, buildBillMessage } from '../utils/printBill'
import { creditLeftFor } from '../utils/customerLookup'
import { exportToCSV } from '../utils/exportCSV'
import {
  ShoppingBag,
  IndianRupee,
  TrendingUp,
  Receipt,
  Download,
  Eye,
  Printer,
  MessageCircle,
  RotateCcw,
  ArrowLeftRight,
  Search,
  Loader2,
  Pencil,
  Trash2
} from 'lucide-react'
import '../styles/invoices.css'
import { sendWhatsApp, sendWhatsAppDocument } from '../utils/whatsapp'
import toast from 'react-hot-toast'
import { BillHistoryModal } from '../components/bills/BillHistoryModal'
import { DeleteBillModal } from '../components/bills/DeleteBillModal'
import { DeleteUnsentBillModal } from '../components/bills/DeleteUnsentBillModal'
import { getPendingSales, holdPendingSale } from '../utils/offlineCache'
import { fmtDate, fmtDateTime } from '../utils/date'

export function InvoicesPage() {
  const {
    invoices,
    exchanges,
    billRows,
    loading,
    search,
    setSearch,
    paymentFilter,
    setPaymentFilter,
    salesmanFilter,
    setSalesmanFilter,
    dateRange,
    setDateRange,
    customFrom, setCustomFrom, customTo, setCustomTo, todayStr,
    salesmen,
    totalRevenue,
    creditGivenOnExchanges,
    totalGST,
    avgBillValue,
    paymentBreakdown,
    processRefund,
    fetchInvoices
  } = useInvoices()

  const navigate = useNavigate()
  const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null)
  const [refundConfirm, setRefundConfirm] = useState<Invoice | null>(null)
  const [isRefunding, setIsRefunding] = useState(false)
  const [historySale, setHistorySale] = useState<{ id: string; no: string } | null>(null)
  const [deletingSale, setDeletingSale] = useState<{ id: string; no: string } | null>(null)
  // Bills saved offline have no database row yet, so there is nothing to edit.
  const editable = (inv: Invoice) => !inv.is_return && /^[0-9a-f-]{36}$/i.test(String(inv.id))
  // A bill that exists only on this PC (not sent to the server yet) can't be edited or deleted in
  // the database. Its Edit opens POS with the same items, customer and salesman to make it a proper
  // bill; its Delete removes it from the waiting list. Refund / exchange make no sense for it yet.
  const [deletingUnsent, setDeletingUnsent] = useState<{ pendingId: number; no: string } | null>(null)
  const rebillUnsent = (inv: Invoice) => {
    const sale = getPendingSales().find((s: any) => s.pendingId === inv.pendingId)
    if (!sale) { toast.error('This bill is no longer waiting on this PC'); return }
    holdPendingSale(sale.pendingId, true)   // the automatic sending leaves it alone while it is re-made
    try {
      sessionStorage.setItem('pos_rebill', JSON.stringify({
        pendingId: sale.pendingId, invoiceNo: sale.invoiceNo, customer: sale.customer, salesmanId: sale.salesmanId,
        note: sale.note, alterationQty: sale.alterationQty, shipping: sale.shipping,
        items: (sale.cart || []).map((i: any) => ({ productId: i.product?.id, qty: i.qty, product: i.product })),
      }))
    } catch { toast.error('Could not open the bill in POS'); return }
    navigate('/')
  }

  // Rebuild the sale exactly as the POS had it, so a reprint or a re-send
  // produces the same bill the customer was originally handed.
  const saleDataFrom = (invoice: Invoice) => ({
    invoiceNo: invoice.invoice_no,
    cart: invoice.sale_items?.map((item) => ({
      product: {
        name: item.products?.name || 'Product',
        gst_rate: item.products?.gst_rate || 0,
        design_no: item.products?.design_no,
        size: item.products?.size,
        colour: item.products?.colour,
        barcode: item.products?.barcode,
        category: item.products?.categories?.name,
      },
      qty: item.qty,
      unit_price: item.unit_price,
      discount_pct: item.discount_pct || 0,
      line_total: item.line_total,
    })) || [],
    customer: invoice.customers || null,
    subtotal: invoice.total_amount,
    gstAmount: invoice.gst_amount,
    totalDiscount: invoice.discount_amount || 0,
    netAmount: invoice.net_amount,
    paymentMode: invoice.payment_mode,
    tenders: {
      cash: invoice.cash_amount || 0,
      card: invoice.card_amount || 0,
      upi: invoice.upi_amount || 0,
    },
    creditRemainder: invoice.credit_amount || 0,
    creditNotePaid: Number(invoice.credit_note_amount) || 0,
    creditDueDate: invoice.credit_due_date,
    creditDueDays: invoice.credit_due_days,
    salesmanName: invoice.users?.name,
    shipping: Number(invoice.shipping_amount) || 0,
    note: invoice.note || undefined,
    alterationQty: invoice.alteration_qty || 0,
    date: invoice.created_at,
  })

  // Reprints show the credit balance as it stands today: old bills don't store what it was then.
  const saleDataWithCredit = async (invoice: Invoice) => {
    const creditLeft = await creditLeftFor(invoice.customer_id, invoice.customers?.phone)
    return { ...saleDataFrom(invoice), ...(creditLeft ? { creditLeft: { ...creditLeft, asOn: fmtDate(new Date()) } } : {}) }
  }

  const handleReprint = async (invoice: Invoice) => printBill(await saleDataWithCredit(invoice))

  const handleResendWhatsApp = async (invoice: Invoice) => {
    const phone = invoice.customers?.phone
    if (!phone) {
      toast.error('Customer phone number not available')
      return
    }
    const saleData = await saleDataWithCredit(invoice)
    const how = await sendWhatsAppDocument(phone, {
      html: buildBillHTML(saleData),
      caption: buildBillMessage(saleData),
      fileName: `Invoice-${invoice.invoice_no}.pdf`,
    })
    if (how === 'browser') toast.success('WhatsApp opened')
  }

  const send15DayOverdueReminder = (invoice: Invoice) => {
    if (!invoice.customers?.phone) {
      toast.error('Customer phone number not available')
      return
    }
    const cleanPhone = invoice.customers.phone.replace(/\D/g, '')
    const fullPhone = cleanPhone.length === 10 ? `91${cleanPhone}` : cleanPhone
    const dateStr = fmtDate(new Date(invoice.created_at))

    const msg =
      `*🔔 PAYMENT REMINDER — OUTSTANDING BILL*%0A%0A` +
      `નમસ્તે *${invoice.customers.name}*,%0A` +
      `આપનું બિલ નંબર *#${invoice.invoice_no}* (તારીખ: ${dateStr}) નું બાકી રકમ *₹${creditPendingOf(invoice).toFixed(2)}* છે.%0A` +
      `કૃપા કરીને વહેલી તકે ચુકવણી કરશો. આભાર!%0A%0A` +
      `_Dear ${invoice.customers.name}, gentle reminder regarding your outstanding bill #${invoice.invoice_no}: ₹${creditPendingOf(invoice).toFixed(2)} pending, dated ${dateStr}._`

    sendWhatsApp(fullPhone, msg, { encoded: true })
  }

  const handleExportCSV = () => {
    const exportData = invoices.map((inv) => ({
      ...inv,
      customer_name: inv.customers?.name || 'Walk-in',
      salesman_name: inv.users?.name || 'Unknown',
      created_at: fmtDateTime(new Date(inv.created_at))
    }))

    const columns = [
      { key: 'invoice_no', label: 'Invoice No' },
      { key: 'created_at', label: 'Date' },
      { key: 'customer_name', label: 'Customer' },
      { key: 'net_amount', label: 'Amount' },
      { key: 'gst_amount', label: 'GST' },
      { key: 'discount_amount', label: 'Discount' },
      { key: 'payment_mode', label: 'Payment' },
      { key: 'salesman_name', label: 'Salesman' }
    ]

    exportToCSV(exportData, 'sales_export', columns)
  }

  const handleRefund = async (invoice: Invoice) => {
    setRefundConfirm(null)
    setIsRefunding(true)
    await processRefund(invoice)
    setIsRefunding(false)
  }

  const getPaymentModeColor = (mode: string) => {
    switch (mode) {
      case 'cash':
        return 'payment-badge-cash'
      case 'card':
        return 'payment-badge-card'
      case 'upi':
        return 'payment-badge-upi'
      case 'credit':
        return 'payment-badge-credit'
      default:
        return 'payment-badge-cash'
    }
  }

  const getPaymentModeBadgeColor = (mode: string) => {
    switch (mode) {
      case 'cash':
        return '#f5f5f5'
      case 'card':
        return '#dbeafe'
      case 'upi':
        return '#dcfce7'
      case 'credit':
        return '#fed7aa'
      default:
        return '#f5f5f5'
    }
  }

  const selectedSalesmanName = salesmen.find((s) => s.id === salesmanFilter)?.name || ''

  const getPaymentModeTextColor = (mode: string) => {
    switch (mode) {
      case 'cash':
        return '#6b7280'
      case 'card':
        return '#1e40af'
      case 'upi':
        return '#15803d'
      case 'credit':
        return '#b45309'
      default:
        return '#6b7280'
    }
  }

  const getInitials = (name?: string) => {
    if (!name) return '?'
    return name
      .split(' ')
      .map((n) => n[0])
      .join('')
      .toUpperCase()
      .slice(0, 2)
  }

  return (
    <Layout>
      <div className="invoices-page">
        {/* Top Bar */}
        <div className="invoices-top-bar">
          <h1 className="invoices-heading">Sales & Invoices</h1>
          <div className="invoices-top-right">
            <button className="btn-export" onClick={handleExportCSV}>
              <Download size={16} style={{ marginRight: '6px' }} />
              Export CSV
            </button>
            <div className="date-filter">
              <button
                className={`date-btn ${dateRange === 'today' ? 'active' : ''}`}
                onClick={() => setDateRange('today')}
              >
                Today
              </button>
              <button
                className={`date-btn ${dateRange === 'yesterday' ? 'active' : ''}`}
                onClick={() => setDateRange('yesterday')}
              >
                Yesterday
              </button>
              <button
                className={`date-btn ${dateRange === 'week' ? 'active' : ''}`}
                onClick={() => setDateRange('week')}
              >
                This Week
              </button>
              <button
                className={`date-btn ${dateRange === 'month' ? 'active' : ''}`}
                onClick={() => setDateRange('month')}
              >
                This Month
              </button>
              <button
                className={`date-btn ${dateRange === 'all' ? 'active' : ''}`}
                onClick={() => setDateRange('all')}
              >
                All
              </button>
              <button
                className={`date-btn ${dateRange === 'custom' ? 'active' : ''}`}
                onClick={() => setDateRange('custom')}
              >
                Custom
              </button>
              {dateRange === 'custom' && (
                <CustomDates from={customFrom} to={customTo} max={todayStr} onFrom={setCustomFrom} onTo={setCustomTo} />
              )}
            </div>
          </div>
        </div>

        {/* Stat Cards */}
        <div className="stat-cards">
          <div className="stat-card">
            <div className="stat-icon stat-icon-1">
              <ShoppingBag size={28} />
            </div>
            <div className="stat-content">
              <div className="stat-label">Total Sales Today</div>
              <div className="stat-value">{invoices.length}</div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-2">
              <IndianRupee size={28} />
            </div>
            <div className="stat-content">
              <div className="stat-label">Revenue Today</div>
              <div className="stat-value">₹{totalRevenue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
              {creditGivenOnExchanges > 0 && (
                <div style={{ fontSize: '11px', color: '#9333ea', marginTop: '2px' }}>
                  after −₹{creditGivenOnExchanges.toLocaleString('en-IN', { maximumFractionDigits: 0 })} credit given on exchanges
                </div>
              )}
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-3">
              <TrendingUp size={28} />
            </div>
            <div className="stat-content">
              <div className="stat-label">Average Bill Value</div>
              <div className="stat-value">₹{avgBillValue.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon stat-icon-4">
              <Receipt size={28} />
            </div>
            <div className="stat-content">
              <div className="stat-label">Total GST Collected</div>
              <div className="stat-value">₹{totalGST.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="invoices-filters">
          <div className="filter-row">
            <div className="search-box">
              <Search size={16} className="search-icon" />
              <input
                type="text"
                placeholder="Search by invoice no, customer name or phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select
              className="filter-select"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value)}
              style={paymentFilter === 'credit_overdue_15' ? { borderColor: '#ef4444', color: '#dc2626', fontWeight: 700 } : {}}
            >
              <option value="all">All Payment Modes</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="upi">UPI</option>
              <option value="credit">Credit (All)</option>
              <option value="credit_overdue_15">⚠️ Overdue Credit (&gt; 15 Days)</option>
            </select>
            <select
              className="filter-select"
              value={salesmanFilter}
              onChange={(e) => setSalesmanFilter(e.target.value)}
            >
              <option value="all">All Salesmen</option>
              {salesmen.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Payment Summary */}
        {(invoices.length > 0 || exchanges.length > 0) && (
          <div className="payment-summary">
            {Object.entries(paymentBreakdown).map(([mode, { count, total }]) => {
              if (count === 0) return null
              const bills = { length: count }
              return (
                <div key={mode} className="payment-item">
                  <span className={`payment-badge ${getPaymentModeColor(mode)}`}>
                    {mode === 'credit_note' ? 'Credit note' : mode.charAt(0).toUpperCase() + mode.slice(1)}
                  </span>
                  <div>
                    <div className="payment-amount">₹{total.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</div>
                    <div className="payment-count">({bills.length} {bills.length === 1 ? 'bill' : 'bills'})</div>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* Invoices Table */}
        {salesmanFilter !== 'all' && selectedSalesmanName && (
          <div style={{ color: '#9333ea', fontWeight: 600, marginBottom: '10px' }}>
            Showing: {selectedSalesmanName}'s sales
          </div>
        )}
        <div className="invoices-table-card">
          {loading ? (
            <div className="loading-spinner">
              <Loader2 size={24} className="spinner" />
              <span>Loading invoices...</span>
            </div>
          ) : invoices.length === 0 && exchanges.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-icon">📭</div>
              <div className="empty-state-title">No Invoices Found</div>
              <div className="empty-state-message">Create your first sale from the POS page to see invoices here.</div>
            </div>
          ) : (
            <div className="invoices-table-container">
              <table className="invoices-table">
                <thead>
                  <tr>
                    <th>Invoice No</th>
                    <th>Date & Time</th>
                    <th>Customer</th>
                    <th>Items</th>
                    <th>Salesman</th>
                    <th>Payment</th>
                    <th>Amount</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {billRows.map((row) => {
                    if (row.kind === 'exchange') {
                      const x = row.x
                      return (
                    <tr key={x.id} style={{ background: '#faf5ff', cursor: 'pointer' }} title="Click to exchange this again"
                      onClick={() => navigate(`/exchange?exchange=${x.exchange_no}`)}>
                      <td>
                        <span className="invoice-no">{x.exchange_no}</span>
                        <div className="refunded-badge" style={{ background: '#ede9fe', color: '#6d28d9' }}>EXCHANGE</div>
                      </td>
                      <td>
                        <div className="date-time">
                          <div className="date-time-date">{fmtDate(new Date(x.created_at))}</div>
                          <div className="date-time-time">{new Date(x.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
                        </div>
                      </td>
                      <td>{x.customers?.name || 'Walk-in'}</td>
                      <td>Bill {x.original_invoice_no || '—'}: ₹{Number(x.return_amount).toFixed(0)} back, ₹{Number(x.new_sale_amount).toFixed(0)} given</td>
                      <td>
                        <div className="salesman-cell" title={x.salesman_made_it ? 'Salesman who made this exchange' : 'Salesman of the bill that was exchanged'}>
                          {x.salesman_name
                            ? (<><div className="salesman-avatar">{getInitials(x.salesman_name)}</div><span className="salesman-name">{x.salesman_name}</span></>)
                            : <span className="salesman-name" style={{ color: '#94a3b8' }}>—</span>}
                        </div>
                      </td>
                      <td>{x.balance_type === 'customer_pays'
                        ? [x.cash_amount > 0 && 'Cash', x.card_amount > 0 && 'Card', x.upi_amount > 0 && 'UPI', x.credit_amount > 0 && 'Pending'].filter(Boolean).join(' + ') || '—'
                        : x.balance_type === 'store_credit' ? 'Store credit' : 'No balance'}</td>
                      <td style={{ fontWeight: 700 }}>
                        {x.balance_type === 'customer_pays' ? `+₹${Number(x.balance_amount).toFixed(2)}`
                          : x.balance_type === 'store_credit' ? `−₹${Number(x.balance_amount).toFixed(2)}` : '₹0.00'}
                      </td>
                      <td>
                        <button className="action-btn primary" title="Exchange this again" style={{ color: '#9333ea' }}
                          onClick={e => { e.stopPropagation(); navigate(`/exchange?exchange=${x.exchange_no}`) }}>
                          <ArrowLeftRight size={16} />
                        </button>
                      </td>
                    </tr>
                      )
                    }
                    const invoice = row.inv
                    return (
                    <tr key={invoice.id} style={{ opacity: invoice.is_return ? 0.7 : 1 }}>
                      <td>
                        <span className="invoice-no">{invoice.invoice_no}</span>
                        {invoice.is_return && <div className="refunded-badge">REFUNDED</div>}
                        {(invoice.edit_count || 0) > 0 && (
                          <button
                            onClick={() => setHistorySale({ id: invoice.id, no: invoice.invoice_no })}
                            title="See what was changed"
                            style={{ display: 'block', marginTop: 4, padding: '2px 8px', borderRadius: 20, background: '#fef3c7',
                                     color: '#92400e', fontSize: 11, fontWeight: 700, border: 'none', cursor: 'pointer' }}
                          >
                            Edited {invoice.edit_count}×
                          </button>
                        )}
                      </td>
                      <td>
                        <div className="date-time">
                          <div className="date-time-date">
                            {fmtDate(new Date(invoice.created_at))}
                          </div>
                          <div className="date-time-time">
                            {new Date(invoice.created_at).toLocaleTimeString('en-IN', {
                              hour: '2-digit',
                              minute: '2-digit'
                            })}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="customer-cell">
                          <div
                            className={`customer-avatar ${
                              invoice.customers ? 'customer-avatar-purple' : 'customer-avatar-grey'
                            }`}
                          >
                            {getInitials(invoice.customers?.name)}
                          </div>
                          <span className="customer-name">
                            {invoice.customers?.name || 'Walk-in'}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className="items-badge">
                          {invoice.sale_items?.length || 0} item{(invoice.sale_items?.length || 0) !== 1 ? 's' : ''}
                        </span>
                      </td>
                      <td>
                        <div className="salesman-cell">
                          {invoice.users ? (
                            <>
                              <div className="salesman-avatar">{getInitials(invoice.users.name)}</div>
                              <span className="salesman-name">{invoice.users.name}</span>
                            </>
                          ) : (
                            <span className="salesman-name" style={{ color: '#94a3b8' }}>
                              —
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <span
                          className="payment-badge"
                          style={{
                            backgroundColor: getPaymentModeBadgeColor(invoice.payment_mode),
                            color: getPaymentModeTextColor(invoice.payment_mode)
                          }}
                        >
                          {invoice.payment_mode.charAt(0).toUpperCase() + invoice.payment_mode.slice(1)}
                        </span>
                        {/* A split bill shows each part — the mode alone hides it. */}
                        {[invoice.cash_amount, invoice.upi_amount, invoice.card_amount, invoice.credit_amount].filter(v => Number(v) > 0).length > 1 && (
                          <div style={{ fontSize: '10.5px', color: '#64748b', marginTop: '3px', whiteSpace: 'nowrap' }}>
                            {([['Cash', invoice.cash_amount], ['UPI', invoice.upi_amount], ['Card', invoice.card_amount], ['Pending', invoice.credit_amount]] as [string, number | undefined][])
                              .filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k} ₹${Number(v).toLocaleString('en-IN')}`).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td>
                        <div
                          className="amount-cell"
                          style={{
                            textDecoration: invoice.is_return ? 'line-through' : 'none',
                            opacity: invoice.is_return ? 0.6 : 1
                          }}
                        >
                          <div className="amount-net">
                            ₹{invoice.net_amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                          </div>
                          <div className="amount-gst">
                            GST: ₹{invoice.gst_amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="actions-cell">
                          <button
                            className="action-btn primary"
                            onClick={() => setSelectedInvoice(invoice)}
                            title="View Invoice"
                          >
                            <Eye size={16} />
                          </button>
                          <button
                            className="action-btn primary"
                            onClick={() => handleReprint(invoice)}
                            title="Print Invoice"
                          >
                            <Printer size={16} />
                          </button>
                          <button
                            className="action-btn primary"
                            onClick={() => handleResendWhatsApp(invoice)}
                            title="Send WhatsApp Invoice"
                            disabled={!invoice.customers?.phone}
                          >
                            <MessageCircle size={16} />
                          </button>
                          {creditPendingOf(invoice) > 0 && (

                            <button
                              className="action-btn"
                              onClick={() => send15DayOverdueReminder(invoice)}
                              title="Send 15-Day Payment Reminder WhatsApp"
                              style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}
                              disabled={!invoice.customers?.phone}
                            >
                              🔔
                            </button>
                          )}
                          {invoice._pending && (
                            <button
                              className="action-btn primary"
                              onClick={() => rebillUnsent(invoice)}
                              title="Edit: open in POS with the same items, correct them and complete as a proper bill"
                            >
                              <Pencil size={16} />
                            </button>
                          )}
                          {invoice._pending && (
                            <button
                              className="action-btn"
                              onClick={() => setDeletingUnsent({ pendingId: invoice.pendingId as number, no: invoice.invoice_no })}
                              title="Remove this unsent bill (admin password)"
                              style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                          {editable(invoice) && (
                            <button
                              className="action-btn primary"
                              onClick={() => { try { sessionStorage.setItem('pos_edit', invoice.id) } catch { toast.error('Could not open the bill for editing'); return } navigate('/') }}
                              title="Edit bill"
                            >
                              <Pencil size={16} />
                            </button>
                          )}
                          {editable(invoice) && (
                            <button
                              className="action-btn"
                              onClick={() => setDeletingSale({ id: invoice.id, no: invoice.invoice_no })}
                              title="Delete bill (admin password)"
                              style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                          {!invoice.is_return && !invoice._pending && (
                            <button
                              className="action-btn refund"
                              onClick={() => setRefundConfirm(invoice)}
                              title="Process Refund"
                            >
                              <RotateCcw size={16} />
                            </button>
                          )}
                          {!invoice.is_return && !invoice._pending && (
                            <button
                              className="action-btn primary"
                              onClick={() => navigate(`/exchange?invoice=${invoice.invoice_no}`)}
                              title="Exchange / Return"
                              style={{ color: '#9333ea' }}
                            >
                              <ArrowLeftRight size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Invoice Detail Modal */}
      {selectedInvoice && (
        <div className="modal-overlay" onClick={() => setSelectedInvoice(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div className="modal-shop-name">Retail ERP</div>
              <div className="modal-shop-sub">Fashion Edition · Ahmedabad</div>
            </div>

            <div className="modal-body">
              {/* Invoice Info */}
              <div className="invoice-info">
                <div className="info-item">
                  <div className="info-label">Invoice</div>
                  <div className="info-value">{selectedInvoice.invoice_no}</div>
                </div>
                <div className="info-item">
                  <div className="info-label">Date & Time</div>
                  <div className="info-value">
                    {fmtDate(new Date(selectedInvoice.created_at))}, {''}
                    {new Date(selectedInvoice.created_at).toLocaleTimeString('en-IN', {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </div>
                </div>
                {selectedInvoice.users && (
                  <div className="info-item">
                    <div className="info-label">Salesman</div>
                    <div className="info-value">{selectedInvoice.users.name}</div>
                  </div>
                )}
                <div className="info-item">
                  <div className="info-label">Counter</div>
                  <div className="info-value">{selectedInvoice.counter_id || 'Counter 1'}</div>
                </div>
              </div>

              {/* Customer Info */}
              {selectedInvoice.customers && (
                <div className="invoice-info">
                  <div className="info-item">
                    <div className="info-label">Customer</div>
                    <div className="info-value">{selectedInvoice.customers.name}</div>
                  </div>
                  <div className="info-item">
                    <div className="info-label">Phone</div>
                    <div className="info-value">{selectedInvoice.customers.phone}</div>
                  </div>
                </div>
              )}

              {/* Items */}
              {(!!selectedInvoice.alteration_qty || !!selectedInvoice.note) && (
                <div style={{ background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '10px', padding: '10px 12px', margin: '8px 0', fontSize: '13px' }}>
                  {!!selectedInvoice.alteration_qty && <div style={{ fontWeight: 800, color: '#c2410c' }}>✂ Alteration: {selectedInvoice.alteration_qty} pcs</div>}
                  {!!selectedInvoice.note && <div style={{ color: '#7c2d12', marginTop: selectedInvoice.alteration_qty ? 4 : 0 }}>Note: {selectedInvoice.note}</div>}
                </div>
              )}
              {selectedInvoice.sale_items && selectedInvoice.sale_items.length > 0 && (
                <div className="items-section">
                  <div className="items-title">Items</div>
                  <table className="items-table">
                    <thead>
                      <tr>
                        <th>Product</th>
                        <th>Qty</th>
                        <th className="item-price">Price</th>
                        <th className="item-price">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {selectedInvoice.sale_items.map((item, idx) => (
                        <tr key={idx}>
                          <td>
                            {item.products?.name || 'Product'}
                            {[item.products?.design_no && `D: ${item.products.design_no}`, item.products?.size, item.products?.colour, item.products?.barcode]
                              .filter(Boolean).length > 0 && (
                              <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '2px' }}>
                                {[item.products?.design_no && `D: ${item.products.design_no}`, item.products?.size, item.products?.colour, item.products?.barcode].filter(Boolean).join(' · ')}
                              </div>
                            )}
                          </td>
                          <td className="item-qty">{item.qty}</td>
                          <td className="item-price">
                            ₹{item.unit_price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                          </td>
                          <td className="item-total">
                            ₹{item.line_total.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Totals */}
              <div className="totals-section">
                <div className="total-row subtotal">
                  <span>Subtotal</span>
                  <span>₹{selectedInvoice.total_amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                </div>
                <div className="total-row subtotal">
                  <span>GST ({selectedInvoice.sale_items?.[0]?.gst_rate || 0}%)</span>
                  <span>₹{selectedInvoice.gst_amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                </div>
                {selectedInvoice.discount_amount > 0 && (
                  <div className="total-row discount">
                    <span>Discount</span>
                    <span>-₹{selectedInvoice.discount_amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                  </div>
                )}
                <div className="total-row net">
                  <span>Net Payable</span>
                  <span>₹{selectedInvoice.net_amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                </div>
              </div>

              {/* Payment Mode */}
              <div className="payment-mode-section">
                <span
                  className="payment-mode-badge"
                  style={{
                    backgroundColor: getPaymentModeBadgeColor(selectedInvoice.payment_mode),
                    color: getPaymentModeTextColor(selectedInvoice.payment_mode)
                  }}
                >
                  {selectedInvoice.payment_mode.toUpperCase()}
                </span>
              </div>
            </div>

            <div className="modal-footer">Thank you for shopping!</div>

            {/* Actions */}
            <div className="modal-actions">
              <button
                className="btn-modal btn-modal-primary"
                onClick={() => {
                  handleReprint(selectedInvoice)
                  setSelectedInvoice(null)
                }}
              >
                <Printer size={16} style={{ marginRight: '6px' }} />
                Print Bill
              </button>
              <button
                className="btn-modal btn-modal-success"
                onClick={() => {
                  handleResendWhatsApp(selectedInvoice)
                  setSelectedInvoice(null)
                }}
                disabled={!selectedInvoice.customers?.phone}
              >
                <MessageCircle size={16} style={{ marginRight: '6px' }} />
                Send WhatsApp
              </button>
              <button className="btn-modal btn-modal-outline" onClick={() => setSelectedInvoice(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Refund Confirmation Dialog */}
      {refundConfirm && (
        <div className="confirm-dialog" onClick={() => setRefundConfirm(null)}>
          <div className="confirm-content" onClick={(e) => e.stopPropagation()}>
            <div className="confirm-title">⚠️ Confirm Refund</div>
            <div className="confirm-message">
              Mark invoice <strong>{refundConfirm.invoice_no}</strong> as refunded? This will add back stock and deduct
              from sales.
            </div>
            <div className="confirm-buttons">
              <button
                className="btn-confirm btn-confirm-cancel"
                onClick={() => setRefundConfirm(null)}
                disabled={isRefunding}
              >
                Cancel
              </button>
              <button
                className="btn-confirm btn-confirm-danger"
                onClick={() => handleRefund(refundConfirm)}
                disabled={isRefunding}
              >
                {isRefunding ? 'Processing...' : 'Confirm Refund'}
              </button>
            </div>
          </div>
        </div>
      )}
      {deletingSale && (
        <DeleteBillModal type="sale" billId={deletingSale.id} billNo={deletingSale.no}
          onClose={() => setDeletingSale(null)} onDeleted={() => fetchInvoices()} />
      )}
      {deletingUnsent && (
        <DeleteUnsentBillModal pendingId={deletingUnsent.pendingId} billNo={deletingUnsent.no}
          onClose={() => setDeletingUnsent(null)} onDeleted={() => fetchInvoices()} />
      )}
      {historySale && (
        <BillHistoryModal type="sale" billId={historySale.id} billNo={historySale.no} onClose={() => setHistorySale(null)} />
      )}
    </Layout>
  )
}
