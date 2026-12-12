import {
  ACTIVE_DISCOUNT_COUPONS,
  calculateCouponDiscountCents,
  validateDiscountCoupon,
  type DiscountCoupon,
} from './coupons.ts';
import {
  isTicketSalesClosed,
  TICKET_SALES_CLOSED_MESSAGE,
} from './salesWindow.ts';

export interface RequestedTicketItem {
  id: string;
  quantity: number;
}

export interface AuthoritativeOrderLine {
  id: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

export interface AuthoritativeOrderResult {
  valid: boolean;
  error?: string;
  lines: AuthoritativeOrderLine[];
  totalQuantity: number;
  originalSubtotalCents: number;
  discountCents: number;
  couponCode?: string;
  subtotalCents: number;
  serviceFeeCents: number;
  totalCents: number;
  tierSummary: string;
}

const AUTHORITATIVE_CATALOG: Record<
  string,
  { name: string; priceCents: number; maxPerOrder: number }
> = {
  'ingresso-mulher': {
    name: 'Ingresso Mulher',
    priceCents: 1500,
    maxPerOrder: 6,
  },
  'ingresso-homem': {
    name: 'Ingresso Homem',
    priceCents: 2000,
    maxPerOrder: 6,
  },
};

export function computeAuthoritativeOrder(
  items: RequestedTicketItem[],
  couponCode?: string,
  nowMs: number = Date.now(),
  couponsOverride: DiscountCoupon[] = ACTIVE_DISCOUNT_COUPONS
): AuthoritativeOrderResult {
  const emptyFail = (error: string): AuthoritativeOrderResult => ({
    valid: false,
    error,
    lines: [],
    totalQuantity: 0,
    originalSubtotalCents: 0,
    discountCents: 0,
    subtotalCents: 0,
    serviceFeeCents: 0,
    totalCents: 0,
    tierSummary: '',
  });

  if (isTicketSalesClosed(nowMs)) {
    return emptyFail(TICKET_SALES_CLOSED_MESSAGE);
  }

  if (!Array.isArray(items) || items.length === 0) {
    return emptyFail('Selecione ao menos 1 ingresso válido.');
  }

  const aggregated = new Map<string, number>();
  for (const item of items) {
    const spec = AUTHORITATIVE_CATALOG[item.id];
    if (!spec) {
      return emptyFail(`Tipo de ingresso desconhecido: ${item.id}`);
    }
    const qty = Math.floor(Number(item.quantity) || 0);
    if (qty <= 0) continue;
    const prev = aggregated.get(item.id) ?? 0;
    aggregated.set(item.id, Math.min(spec.maxPerOrder, prev + qty));
  }

  const lines: AuthoritativeOrderLine[] = [];
  let totalQuantity = 0;
  let originalSubtotalCents = 0;

  for (const [id, qty] of aggregated.entries()) {
    const spec = AUTHORITATIVE_CATALOG[id];
    const lineTotalCents = qty * spec.priceCents;
    lines.push({
      id,
      name: spec.name,
      quantity: qty,
      unitPriceCents: spec.priceCents,
      lineTotalCents,
    });
    totalQuantity += qty;
    originalSubtotalCents += lineTotalCents;
  }

  if (totalQuantity <= 0 || totalQuantity > 12) {
    return emptyFail('Quantidade de ingressos fora do limite permitido (1 a 12).');
  }

  let discountCents = 0;
  let appliedCouponCode: string | undefined;

  if (typeof couponCode === 'string' && couponCode.trim().length > 0) {
    const check = validateDiscountCoupon(couponCode, nowMs, couponsOverride);
    if (!check.valid || !check.coupon) {
      return emptyFail(check.message || 'Cupom inválido ou expirado.');
    }
    discountCents = calculateCouponDiscountCents(check.coupon, lines);
    appliedCouponCode = check.coupon.code;
  }

  const subtotalCents = Math.max(0, originalSubtotalCents - discountCents);
  const serviceFeeCents = Math.round(subtotalCents * 0.1);
  const totalCents = subtotalCents + serviceFeeCents;
  const baseSummary = lines.map((l) => `${l.quantity}x ${l.name}`).join(' + ');
  const tierSummary = appliedCouponCode
    ? `${baseSummary} · Cupom ${appliedCouponCode}`
    : baseSummary;

  return {
    valid: true,
    lines,
    totalQuantity,
    originalSubtotalCents,
    discountCents,
    couponCode: appliedCouponCode,
    subtotalCents,
    serviceFeeCents,
    totalCents,
    tierSummary,
  };
}

export function splitFullName(fullName: string): {
  firstName: string;
  lastName: string;
  displayName: string;
} {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] ?? 'Convidado';
  const lastName = parts.length > 1 ? parts.slice(1).join(' ') : 'HZPARTY';
  const lastInitial = parts.length > 1 ? ` ${parts[parts.length - 1][0]}.` : '';
  const displayName = `${firstName}${lastInitial}`.slice(0, 80);
  return { firstName, lastName, displayName };
}

export function buildMercadoPagoPixPayload(params: {
  totalCents: number;
  ticketCode: string;
  holderName: string;
  notificationUrl?: string;
}) {
  const { firstName, lastName } = splitFullName(params.holderName);
  const payload: Record<string, unknown> = {
    transaction_amount: Number((params.totalCents / 100).toFixed(2)),
    description: `HZ PARTY 12/12 - Ingresso ${params.ticketCode}`,
    payment_method_id: 'pix',
    external_reference: params.ticketCode,
    payer: {
      email: 'ingressos@hzparty.com.br',
      first_name: firstName,
      last_name: lastName,
    },
  };

  if (params.notificationUrl && params.notificationUrl.startsWith('https://')) {
    payload.notification_url = params.notificationUrl;
  }

  return payload;
}

export function normalizeMercadoPagoStatus(
  mpStatus: string | undefined
): 'aguardando-pagamento' | 'pago' {
  if (mpStatus === 'approved') {
    return 'pago';
  }
  return 'aguardando-pagamento';
}
