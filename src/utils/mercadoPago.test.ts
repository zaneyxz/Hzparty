import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMercadoPagoPixPayload,
  computeAuthoritativeOrder,
  normalizeMercadoPagoStatus,
  splitFullName,
} from './mercadoPago';

const BEFORE_SALES_CLOSE_MS = Date.parse('2026-12-12T10:00:00.000Z'); // 07:00 BRT

test('computes authoritative Mulher R$ 15 + Homem R$ 20 order with 10% fee', () => {
  const res = computeAuthoritativeOrder(
    [
      { id: 'ingresso-mulher', quantity: 2 },
      { id: 'ingresso-homem', quantity: 1 },
    ],
    undefined,
    BEFORE_SALES_CLOSE_MS
  );
  assert.equal(res.valid, true);
  assert.equal(res.totalQuantity, 3);
  assert.equal(res.subtotalCents, 5000);
  assert.equal(res.serviceFeeCents, 500);
  assert.equal(res.totalCents, 5500);
  assert.equal(res.tierSummary, '2x Ingresso Mulher + 1x Ingresso Homem');
});

test('rejects unknown ticket IDs or zero quantity', () => {
  assert.equal(computeAuthoritativeOrder([], undefined, BEFORE_SALES_CLOSE_MS).valid, false);
  assert.equal(
    computeAuthoritativeOrder([{ id: 'vip-falso', quantity: 1 }], undefined, BEFORE_SALES_CLOSE_MS).valid,
    false
  );
  assert.equal(
    computeAuthoritativeOrder([{ id: 'ingresso-mulher', quantity: 0 }], undefined, BEFORE_SALES_CLOSE_MS).valid,
    false
  );
});

test('builds valid Mercado Pago Pix payment payload with external_reference', () => {
  const payload = buildMercadoPagoPixPayload({
    totalCents: 3850,
    ticketCode: 'HZ-AB12CD',
    holderName: 'Mariana Silva Souza',
    notificationUrl: 'https://example.run.app/api/webhooks/mercadopago',
  });
  assert.equal(payload.transaction_amount, 38.5);
  assert.equal(payload.payment_method_id, 'pix');
  assert.equal(payload.external_reference, 'HZ-AB12CD');
  assert.equal(
    payload.notification_url,
    'https://example.run.app/api/webhooks/mercadopago'
  );
});

test('splitFullName protects PII with abbreviated displayName', () => {
  const split = splitFullName('Rafael Oliveira Santos');
  assert.equal(split.firstName, 'Rafael');
  assert.equal(split.lastName, 'Oliveira Santos');
  assert.equal(split.displayName, 'Rafael S.');
});

test('normalizes Mercado Pago payment statuses accurately', () => {
  assert.equal(normalizeMercadoPagoStatus('approved'), 'pago');
  assert.equal(normalizeMercadoPagoStatus('pending'), 'aguardando-pagamento');
  assert.equal(normalizeMercadoPagoStatus('in_process'), 'aguardando-pagamento');
});

test('rejects removed R$ 1,00 test ticket ID', () => {
  const res = computeAuthoritativeOrder(
    [{ id: 'ingresso-teste-1real', quantity: 1 }],
    undefined,
    BEFORE_SALES_CLOSE_MS
  );
  assert.equal(res.valid, false);
});

test('rejects online ticket orders at or after 14:00 BRT on 12/12/2026', () => {
  const atCutoff = computeAuthoritativeOrder(
    [{ id: 'ingresso-mulher', quantity: 1 }],
    undefined,
    Date.parse('2026-12-12T17:00:00.000Z')
  );
  assert.equal(atCutoff.valid, false);
  assert.match(atCutoff.error || '', /Somente Pix na portaria/i);
  assert.match(atCutoff.error || '', /nome na lista/i);
});

test('applies FIMDEANO promo pricing (Mulher R$ 10,00 and Homem R$ 15,00) during 24h window and rejects when expired', () => {
  const activeMs = Date.parse('2026-12-08T21:00:00.000Z');
  const mulherRes = computeAuthoritativeOrder(
    [{ id: 'ingresso-mulher', quantity: 1 }],
    'fimdeano',
    activeMs
  );
  assert.equal(mulherRes.valid, true);
  assert.equal(mulherRes.originalSubtotalCents, 1500);
  assert.equal(mulherRes.discountCents, 500);
  assert.equal(mulherRes.subtotalCents, 1000);
  assert.equal(mulherRes.serviceFeeCents, 100);
  assert.equal(mulherRes.totalCents, 1100);
  assert.equal(mulherRes.couponCode, 'FIMDEANO');

  const homemRes = computeAuthoritativeOrder(
    [{ id: 'ingresso-homem', quantity: 1 }],
    'FIMDEANO',
    activeMs
  );
  assert.equal(homemRes.valid, true);
  assert.equal(homemRes.originalSubtotalCents, 2000);
  assert.equal(homemRes.discountCents, 500);
  assert.equal(homemRes.subtotalCents, 1500);
  assert.equal(homemRes.serviceFeeCents, 150);
  assert.equal(homemRes.totalCents, 1650);

  const bothRes = computeAuthoritativeOrder(
    [
      { id: 'ingresso-mulher', quantity: 1 },
      { id: 'ingresso-homem', quantity: 1 },
    ],
    'FIMDEANO',
    activeMs
  );
  assert.equal(bothRes.valid, true);
  assert.equal(bothRes.originalSubtotalCents, 3500);
  assert.equal(bothRes.discountCents, 1000);
  assert.equal(bothRes.subtotalCents, 2500);
  assert.equal(bothRes.serviceFeeCents, 250);
  assert.equal(bothRes.totalCents, 2750);

  const expiredMs = Date.parse('2026-12-09T21:00:00.000Z');
  const expiredRes = computeAuthoritativeOrder(
    [{ id: 'ingresso-homem', quantity: 1 }],
    'FIMDEANO',
    expiredMs
  );
  assert.equal(expiredRes.valid, false);
});

test('applies GK coupon with Mulher R$ 10,00 and Homem R$ 15,00 during 24h window', () => {
  const gkActiveMs = Date.parse('2026-12-08T23:35:00.000Z');
  const res = computeAuthoritativeOrder(
    [
      { id: 'ingresso-mulher', quantity: 1 },
      { id: 'ingresso-homem', quantity: 1 },
    ],
    'gk',
    gkActiveMs
  );
  assert.equal(res.valid, true);
  assert.equal(res.couponCode, 'GK');
  assert.equal(res.discountCents, 1000);
  assert.equal(res.subtotalCents, 2500);
  assert.equal(res.serviceFeeCents, 250);
  assert.equal(res.totalCents, 2750);

  const gkExpired = computeAuthoritativeOrder(
    [{ id: 'ingresso-mulher', quantity: 1 }],
    'GK',
    Date.parse('2026-12-09T23:35:00.000Z')
  );
  assert.equal(gkExpired.valid, false);
});

test('applies JOTAXJOTA coupon with Mulher R$ 10,00 and Homem R$ 15,00 during 48h window', () => {
  const jotaAt36hMs = Date.parse('2026-12-10T11:44:00.000Z');
  const res = computeAuthoritativeOrder(
    [
      { id: 'ingresso-mulher', quantity: 1 },
      { id: 'ingresso-homem', quantity: 1 },
    ],
    'jotaxjota',
    jotaAt36hMs
  );
  assert.equal(res.valid, true);
  assert.equal(res.couponCode, 'JOTAXJOTA');
  assert.equal(res.discountCents, 1000);
  assert.equal(res.subtotalCents, 2500);
  assert.equal(res.serviceFeeCents, 250);
  assert.equal(res.totalCents, 2750);

  const jotaExpired = computeAuthoritativeOrder(
    [{ id: 'ingresso-mulher', quantity: 1 }],
    'JOTAXJOTA',
    Date.parse('2026-12-10T23:45:00.000Z')
  );
  assert.equal(jotaExpired.valid, false);
});
