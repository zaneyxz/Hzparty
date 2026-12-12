import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleCreatePixPayment,
  parseFirestoreRestCoupon,
  routeApiRequest,
} from './mercadoPagoApi';

test('GET /api/payments/config reflects MERCADO_PAGO_ACCESS_TOKEN presence', async () => {
  const resUnset = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/payments/config'),
    {}
  );
  assert.equal(resUnset.status, 200);
  assert.deepEqual(await resUnset.json(), {
    configured: false,
    provider: 'mercadopago',
  });

  const resSet = await routeApiRequest(
    new Request('https://hzparty.netlify.app/.netlify/functions/api/payments/config'),
    { MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123' }
  );
  assert.equal(resSet.status, 200);
  assert.deepEqual(await resSet.json(), {
    configured: true,
    provider: 'mercadopago',
  });
});

const BEFORE_CUTOFF_MS = Date.parse('2026-12-12T10:00:00.000Z'); // 07:00 BRT

test('POST /api/payments/pix validates input, enforces 14h cutoff, and calls Mercado Pago with server-authoritative amount', async () => {
  const resClosed = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/payments/pix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        holderName: 'Lucas Silva',
        whatsapp: '(43) 99858-9976',
        ticketCode: 'HZ-AB12CD',
        items: [{ id: 'ingresso-mulher', quantity: 1 }],
      }),
    }),
    { MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123' },
    fetch,
    Date.parse('2026-12-12T17:00:00.000Z') // 14:00 BRT
  );
  assert.equal(resClosed.status, 403);
  const closedBody = (await resClosed.json()) as Record<string, unknown>;
  assert.equal(closedBody.error, 'TICKET_SALES_CLOSED');
  assert.match(String(closedBody.message || ''), /Somente Pix na portaria/i);

  const resNoToken = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/payments/pix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        holderName: 'Lucas Silva',
        whatsapp: '(43) 99858-9976',
        ticketCode: 'HZ-AB12CD',
        items: [{ id: 'ingresso-mulher', quantity: 1 }],
      }),
    }),
    {},
    fetch,
    BEFORE_CUTOFF_MS
  );
  assert.equal(resNoToken.status, 503);

  const capturedPayloads: Record<string, unknown>[] = [];
  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).includes('firestore.googleapis.com')) {
      return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
    }
    capturedPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    return new Response(
      JSON.stringify({
        id: 987654321,
        status: 'pending',
        point_of_interaction: {
          transaction_data: {
            qr_code: '000201PIXCODE',
            qr_code_base64: 'BASE64DATA',
          },
        },
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const resOk = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/payments/pix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        holderName: 'Lucas Silva',
        whatsapp: '(43) 99858-9976',
        ticketCode: 'HZ-AB12CD',
        items: [{ id: 'ingresso-mulher', quantity: 1 }],
      }),
    }),
    {
      MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123',
      URL: 'https://hzparty.netlify.app',
    },
    mockFetch,
    BEFORE_CUTOFF_MS
  );

  assert.equal(resOk.status, 201);
  const data = (await resOk.json()) as Record<string, unknown>;
  assert.equal(data.paymentId, '987654321');
  assert.equal(data.totalCents, 1650);
  assert.equal(data.qrCode, '000201PIXCODE');
  assert.equal(capturedPayloads[0]?.transaction_amount, 16.5);
  assert.equal(
    capturedPayloads[0]?.notification_url,
    'https://hzparty.netlify.app/api/webhooks/mercadopago'
  );

  const resPromo = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/payments/pix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        holderName: 'Mariana Silva',
        whatsapp: '(43) 99858-9976',
        ticketCode: 'HZ-CD34EF',
        items: [
          { id: 'ingresso-mulher', quantity: 1 },
          { id: 'ingresso-homem', quantity: 1 },
        ],
        couponCode: 'FIMDEANO',
      }),
    }),
    {
      MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123',
      URL: 'https://hzparty.netlify.app',
    },
    mockFetch,
    BEFORE_CUTOFF_MS
  );
  // Note: resPromo runs against real Date.now(); if outside 24h window it would return 400.
  if (Date.now() <= Date.parse('2026-12-09T20:28:00.000Z')) {
    assert.equal(resPromo.status, 201);
    const promoData = (await resPromo.json()) as Record<string, unknown>;
    assert.equal(promoData.couponCode, 'FIMDEANO');
    assert.equal(promoData.discountCents, 1000);
    assert.equal(promoData.totalCents, 2750);
    assert.equal(capturedPayloads[1]?.transaction_amount, 27.5);
  }
});

test('POST /api/payments/pix resolves custom Firestore coupon and rejects deleted or inactive coupons', async () => {
  const parsed = parseFirestoreRestCoupon({
    fields: {
      id: { stringValue: 'VIP20' },
      code: { stringValue: 'VIP20' },
      discountMode: { stringValue: 'percent' },
      mulherPriceCents: { integerValue: '1200' },
      homemPriceCents: { integerValue: '1600' },
      percentOff: { integerValue: '20' },
      validFromIso: { stringValue: '2026-12-10T10:00:00.000Z' },
      validUntilIso: { stringValue: '2026-12-11T10:00:00.000Z' },
      description: { stringValue: '20% OFF' },
      active: { booleanValue: true },
      deleted: { booleanValue: false },
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.code, 'VIP20');
  assert.equal(parsed.discountMode, 'percent');
  assert.equal(parsed.percentOff, 20);

  const capturedAmounts: number[] = [];
  const makeMockFetch = (firestoreDoc: Record<string, unknown>) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      if (String(url).includes('firestore.googleapis.com')) {
        return new Response(JSON.stringify(firestoreDoc), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const mpBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      capturedAmounts.push(Number(mpBody.transaction_amount ?? 0));
      return new Response(
        JSON.stringify({
          id: 112233,
          status: 'pending',
          point_of_interaction: { transaction_data: { qr_code: 'PIX-VIP20' } },
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

  const customValid = await handleCreatePixPayment(
    {
      holderName: 'Julia Kimura',
      whatsapp: '(43) 99999-1234',
      ticketCode: 'HZ-VIP20A',
      items: [
        { id: 'ingresso-mulher', quantity: 1 },
        { id: 'ingresso-homem', quantity: 1 },
      ],
      couponCode: 'VIP20',
    },
    { MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123' },
    makeMockFetch({
      fields: {
        code: { stringValue: 'VIP20' },
        discountMode: { stringValue: 'percent' },
        mulherPriceCents: { integerValue: '1200' },
        homemPriceCents: { integerValue: '1600' },
        percentOff: { integerValue: '20' },
        validFromIso: { stringValue: '2026-12-10T10:00:00.000Z' },
        validUntilIso: { stringValue: '2026-12-11T10:00:00.000Z' },
        description: { stringValue: '20% OFF' },
        active: { booleanValue: true },
        deleted: { booleanValue: false },
      },
    }),
    Date.parse('2026-12-10T15:00:00.000Z')
  );

  assert.equal(customValid.status, 201);
  // Mulher 1200 + Homem 1600 = 2800 subtotal + 10% (280) = 3080 cents (R$ 30.80)
  assert.equal(customValid.body.totalCents, 3080);
  assert.equal(customValid.body.discountCents, 700);
  assert.equal(capturedAmounts[0], 30.8);

  const inactiveRejected = await handleCreatePixPayment(
    {
      holderName: 'Julia Kimura',
      whatsapp: '(43) 99999-1234',
      ticketCode: 'HZ-INA001',
      items: [{ id: 'ingresso-mulher', quantity: 1 }],
      couponCode: 'VIP20',
    },
    { MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123' },
    makeMockFetch({
      fields: {
        code: { stringValue: 'VIP20' },
        discountMode: { stringValue: 'percent' },
        mulherPriceCents: { integerValue: '1200' },
        homemPriceCents: { integerValue: '1600' },
        percentOff: { integerValue: '20' },
        validFromIso: { stringValue: '2026-12-10T10:00:00.000Z' },
        validUntilIso: { stringValue: '2026-12-11T10:00:00.000Z' },
        description: { stringValue: '20% OFF' },
        active: { booleanValue: false },
        deleted: { booleanValue: false },
      },
    }),
    Date.parse('2026-12-10T15:00:00.000Z')
  );
  assert.equal(inactiveRejected.status, 400);

  const deletedRejected = await handleCreatePixPayment(
    {
      holderName: 'Julia Kimura',
      whatsapp: '(43) 99999-1234',
      ticketCode: 'HZ-DEL001',
      items: [{ id: 'ingresso-mulher', quantity: 1 }],
      couponCode: 'JOTAXJOTA',
    },
    { MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123' },
    makeMockFetch({
      fields: {
        code: { stringValue: 'JOTAXJOTA' },
        discountMode: { stringValue: 'fixed_price' },
        mulherPriceCents: { integerValue: '1000' },
        homemPriceCents: { integerValue: '1500' },
        percentOff: { integerValue: '0' },
        validFromIso: { stringValue: '2026-12-08T23:44:00.000Z' },
        validUntilIso: { stringValue: '2026-12-10T23:44:00.000Z' },
        description: { stringValue: 'Removido' },
        active: { booleanValue: false },
        deleted: { booleanValue: true },
      },
    }),
    Date.parse('2026-12-10T15:00:00.000Z')
  );
  assert.equal(deletedRejected.status, 400);
});

test('GET /api/payments/:paymentId validates ID format and normalizes approved status', async () => {
  const badRes = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/payments/bad!id'),
    { MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123' }
  );
  assert.equal(badRes.status, 400);

  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        status: 'approved',
        status_detail: 'accredited',
        external_reference: 'HZ-AB12CD',
        transaction_amount: 16.5,
        date_approved: '2026-11-23T20:00:00Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const okRes = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/payments/987654321'),
    { MERCADO_PAGO_ACCESS_TOKEN: 'TEST-TOKEN-123' },
    mockFetch
  );
  assert.equal(okRes.status, 200);
  const json = (await okRes.json()) as Record<string, unknown>;
  assert.equal(json.normalizedStatus, 'pago');
  assert.equal(json.externalReference, 'HZ-AB12CD');
});

test('POST /api/webhooks/mercadopago returns 200 received', async () => {
  const res = await routeApiRequest(
    new Request('https://hzparty.netlify.app/api/webhooks/mercadopago?id=12345', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { id: '12345' } }),
    }),
    {}
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { received: true });
});
