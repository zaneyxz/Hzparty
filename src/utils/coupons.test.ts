import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_DISCOUNT_COUPONS,
  calculateCouponDiscountCents,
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

test('formats remaining validity window cleanly', () => {
  assert.equal(formatCouponRemaining(23 * 3600_000 + 15 * 60_000), '23h 15min restantes');
  assert.equal(formatCouponRemaining(45 * 60_000), '45min restantes');
});
