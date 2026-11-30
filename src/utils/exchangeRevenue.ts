/**
 * What an exchange does to the revenue of the day it was made (owner, 30 Nov 2026):
 *  - customer pays the difference  -> + the top-up
 *  - refund given as a credit note -> - the credit created (the goods came back; the credit is
 *    counted again as a payment when it is spent on a later bill, so it must come off here)
 *  - anything else (even swap, cash / UPI / points refund) -> 0, as before.
 * Credit notes made before CREDIT_DEDUCT_FROM are left alone: until 1.0.48 a credit used on a bill
 * was a discount, which already took it off, so deducting here too would take it off twice.
 */
export const CREDIT_DEDUCT_FROM = new Date(2026, 10, 19).toISOString()   // 19 Nov 2026, shop's own day

type ExchangeLike = { balance_type?: string | null; balance_amount?: unknown; refund_mode?: string | null; created_at?: string | null }

export function exchangeCreditGiven(x: ExchangeLike): number {
  return x.balance_type === 'store_credit' && x.refund_mode === 'credit_note' && !!x.created_at && x.created_at >= CREDIT_DEDUCT_FROM
    ? Number(x.balance_amount) || 0 : 0
}

export function exchangeRevenueEffect(x: ExchangeLike): number {
  if (x.balance_type === 'customer_pays') return Number(x.balance_amount) || 0
  return -exchangeCreditGiven(x)
}
