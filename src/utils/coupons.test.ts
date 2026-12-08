import test from 'node:test';
import assert from 'node:assert/strict';
import type { TicketReservation } from '../types/hz';
import {
  ACTIVE_DISCOUNT_COUPONS,
  calculateCouponDiscountCents,
  computeCouponStats,
  formatCouponRemaining,
  getCouponUnitPriceCents,
  normalizeCouponCode,
  validateDiscountCoupon,
} from './coupons';

const FIMDEANO = ACTIVE_DISCOUNT_COUPONS[0];
const VALID_START = Date.parse(FIMDEANO.validFromIso);
const VALID_END = Date.parse(FIMDEANO.validUntilIso);

test('validates FIMDEANO coupon within its 24-hour active window (case-insensitive)', () => {
  assert.equal(VALID_END - VALID_START, 24 * 60 * 60 * 1000);
  assert.equal(normalizeCouponCode(' fimdeano '), 'FIMDEANO');

  const res = validateDiscountCoupon('fimdeano', VALID_START + 60_000);
  assert.equal(res.valid, true);
  assert.equal(res.coupon?.code, 'FIMDEANO');
  assert.equal(
    getCouponUnitPriceCents(res.coupon!, 'ingresso-mulher', 1500),
    1000
  );
  assert.equal(
    getCouponUnitPriceCents(res.coupon!, 'ingresso-homem', 2000),
    1500
  );
  assert.equal(
    calculateCouponDiscountCents(res.coupon!, [
      { id: 'ingresso-mulher', quantity: 2, unitPriceCents: 1500 },
      { id: 'ingresso-homem', quantity: 1, unitPriceCents: 2000 },
    ]),
    1500
  );
});

test('rejects unknown coupon codes and rejects FIMDEANO after 24 hours expire', () => {
  const unknown = validateDiscountCoupon('DESCONTO50', VALID_START + 1000);
  assert.equal(unknown.valid, false);
  assert.equal(unknown.reason, 'not-found');

  const before = validateDiscountCoupon('FIMDEANO', VALID_START - 1000);
  assert.equal(before.valid, false);
  assert.equal(before.reason, 'not-started');

  const expired = validateDiscountCoupon('FIMDEANO', VALID_END + 1000);
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'expired');
  assert.match(expired.message || '', /24 horas/);
});

test('validates GK coupon with 24-hour window and identical Mulher R$ 10 / Homem R$ 15 pricing', () => {
  const gk = ACTIVE_DISCOUNT_COUPONS.find((c) => c.code === 'GK');
  assert.ok(gk);
  const gkStart = Date.parse(gk.validFromIso);
  const gkEnd = Date.parse(gk.validUntilIso);
  assert.equal(gkEnd - gkStart, 24 * 60 * 60 * 1000);
  assert.equal(normalizeCouponCode(' gk '), 'GK');

  const active = validateDiscountCoupon('gk', gkStart + 60_000);
  assert.equal(active.valid, true);
  assert.equal(active.coupon?.code, 'GK');
  assert.equal(getCouponUnitPriceCents(active.coupon!, 'ingresso-mulher', 1500), 1000);
  assert.equal(getCouponUnitPriceCents(active.coupon!, 'ingresso-homem', 2000), 1500);

  const expired = validateDiscountCoupon('GK', gkEnd + 1000);
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'expired');
});

test('validates JOTAXJOTA coupon with 48-hour window and identical Mulher R$ 10 / Homem R$ 15 pricing', () => {
  const jota = ACTIVE_DISCOUNT_COUPONS.find((c) => c.code === 'JOTAXJOTA');
  assert.ok(jota);
  const jotaStart = Date.parse(jota.validFromIso);
  const jotaEnd = Date.parse(jota.validUntilIso);
  assert.equal(jotaEnd - jotaStart, 48 * 60 * 60 * 1000);
  assert.equal(normalizeCouponCode(' jotaxjota '), 'JOTAXJOTA');

  const activeAt36h = validateDiscountCoupon('jotaxjota', jotaStart + 36 * 60 * 60 * 1000);
  assert.equal(activeAt36h.valid, true);
  assert.equal(activeAt36h.coupon?.code, 'JOTAXJOTA');
  assert.equal(getCouponUnitPriceCents(activeAt36h.coupon!, 'ingresso-mulher', 1500), 1000);
  assert.equal(getCouponUnitPriceCents(activeAt36h.coupon!, 'ingresso-homem', 2000), 1500);

  const expired = validateDiscountCoupon('JOTAXJOTA', jotaEnd + 1000);
  assert.equal(expired.valid, false);
  assert.equal(expired.reason, 'expired');
  assert.match(expired.message || '', /48 horas/);
});

test('computeCouponStats aggregates paid tickets strictly, deduplicates orders, and preserves historical coupons', () => {
  const now = new Date('2026-12-09T01:00:00.000Z');
  const reservations: TicketReservation[] = [
    {
      id: 'HZ-1001',
      ticketCode: 'HZ-1001',
      holderName: 'Ana Clara',
      whatsapp: '43999990001',
      eventTitle: 'HZ PARTY',
      eventDate: '12/12',
      eventTime: '22:30',
      venue: 'Chácara HZ',
      tierName: '2x Ingresso Mulher',
      quantity: 2,
      totalCents: 2200,
      status: 'pago',
      createdAt: '08/12',
      createdAtMs: Date.parse('2026-12-09T00:10:00.000Z'),
      mpPaymentId: 'mp-1',
      couponCode: 'JOTAXJOTA',
      discountCents: 1000,
    },
    // Duplicate mpPaymentId/ticketCode must not double-count
    {
      id: 'HZ-1001-DUP',
      ticketCode: 'HZ-1001',
      holderName: 'Ana Clara',
      whatsapp: '43999990001',
      eventTitle: 'HZ PARTY',
      eventDate: '12/12',
      eventTime: '22:30',
      venue: 'Chácara HZ',
      tierName: '2x Ingresso Mulher',
      quantity: 2,
      totalCents: 2200,
      status: 'pago',
      createdAt: '08/12',
      createdAtMs: Date.parse('2026-12-09T00:10:00.000Z'),
      mpPaymentId: 'mp-1',
      couponCode: 'JOTAXJOTA',
      discountCents: 1000,
    },
    {
      id: 'HZ-1002',
      ticketCode: 'HZ-1002',
      holderName: 'Bruno Freitas',
      whatsapp: '43999990002',
      eventTitle: 'HZ PARTY',
      eventDate: '12/12',
      eventTime: '22:30',
      venue: 'Chácara HZ',
      tierName: '1x Ingresso Homem',
      quantity: 1,
      totalCents: 1650,
      status: 'validado',
      createdAt: '08/12',
      createdAtMs: Date.parse('2026-12-09T00:20:00.000Z'),
      mpPaymentId: 'mp-2',
      couponCode: 'jotaxjota',
      discountCents: 500,
    },
    {
      id: 'HZ-1003',
      ticketCode: 'HZ-1003',
      holderName: 'Carlos Pendente',
      whatsapp: '43999990003',
      eventTitle: 'HZ PARTY',
      eventDate: '12/12',
      eventTime: '22:30',
      venue: 'Chácara HZ',
      tierName: '3x Ingresso Homem',
      quantity: 3,
      totalCents: 4950,
      status: 'aguardando-pagamento',
      createdAt: '08/12',
      createdAtMs: Date.parse('2026-12-09T00:30:00.000Z'),
      mpPaymentId: 'mp-3',
      couponCode: 'JOTAXJOTA',
      discountCents: 1500,
    },
    {
      id: 'HZ-1004',
      ticketCode: 'HZ-1004',
      holderName: 'Daniel Cancelado',
      whatsapp: '43999990004',
      eventTitle: 'HZ PARTY',
      eventDate: '12/12',
      eventTime: '22:30',
      venue: 'Chácara HZ',
      tierName: '1x Ingresso Mulher',
      quantity: 1,
      totalCents: 1100,
      status: 'cancelado',
      createdAt: '08/12',
      createdAtMs: Date.parse('2026-12-09T00:40:00.000Z'),
      mpPaymentId: 'mp-4',
      couponCode: 'GK',
      discountCents: 500,
    },
    {
      id: 'HZ-1005',
      ticketCode: 'HZ-1005',
      holderName: 'Erick Histórico',
      whatsapp: '43999990005',
      eventTitle: 'HZ PARTY',
      eventDate: '12/12',
      eventTime: '22:30',
      venue: 'Chácara HZ',
      tierName: '1x Ingresso Homem',
      quantity: 1,
      totalCents: 1650,
      status: 'pago',
      createdAt: '08/12',
      createdAtMs: Date.parse('2026-12-09T00:50:00.000Z'),
      mpPaymentId: 'mp-5',
      couponCode: 'ANTIGO2025',
      discountCents: 500,
    },
  ];

  const stats = computeCouponStats(ACTIVE_DISCOUNT_COUPONS, reservations, { preset: 'todos' }, now);

  const jotaStats = stats.find((s) => s.code === 'JOTAXJOTA');
  assert.ok(jotaStats);
  assert.equal(jotaStats.status, 'ativo');
  assert.equal(jotaStats.ordersCount, 3);
  assert.equal(jotaStats.totalTicketsCount, 6);
  assert.equal(jotaStats.paidTicketsCount, 3);
  assert.equal(jotaStats.paidOrdersCount, 2);
  assert.equal(jotaStats.pendingPaymentsCount, 1);
  assert.equal(jotaStats.paidDiscountCents, 1500);
  assert.equal(jotaStats.paidRevenueCents, 3850);
  assert.equal(jotaStats.orders[0].ticketCode, 'HZ-1003');

  const gkStats = stats.find((s) => s.code === 'GK');
  assert.ok(gkStats);
  assert.equal(gkStats.paidTicketsCount, 0);
  assert.equal(gkStats.cancelledPaymentsCount, 1);

  const fimStats = stats.find((s) => s.code === 'FIMDEANO');
  assert.ok(fimStats);
  assert.equal(fimStats.ordersCount, 0);

  const histStats = stats.find((s) => s.code === 'ANTIGO2025');
  assert.ok(histStats);
  assert.equal(histStats.status, 'historico');
  assert.equal(histStats.paidTicketsCount, 1);
  assert.equal(histStats.paidRevenueCents, 1650);
});

test('formats remaining validity window cleanly', () => {
  assert.equal(formatCouponRemaining(23 * 3600_000 + 15 * 60_000), '23h 15min restantes');
  assert.equal(formatCouponRemaining(45 * 60_000), '45min restantes');
});
