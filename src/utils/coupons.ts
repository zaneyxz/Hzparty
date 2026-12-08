import type { TicketReservation } from '../types/hz';
import {
  deduplicateTicketOrders,
  filterReservationsByPeriod,
  type PeriodFilter,
} from './promoters';

export interface DiscountCoupon {
  code: string;
  promoPriceCentsByBatch: Record<string, number>;
  validFromIso: string;
  validUntilIso: string;
  description: string;
}

export interface CouponValidationResult {
  valid: boolean;
  coupon?: DiscountCoupon;
  reason?: 'empty' | 'not-found' | 'not-started' | 'expired';
  message?: string;
  remainingMs?: number;
}

export type CouponStatus = 'ativo' | 'expirado' | 'agendado' | 'historico';

export interface CouponStats {
  code: string;
  description: string;
  status: CouponStatus;
  validFromIso?: string;
  validUntilIso?: string;
  remainingMs: number;
  mulherPriceCents?: number;
  homemPriceCents?: number;
  ordersCount: number;
  totalTicketsCount: number;
  /** Ingressos efetivamente pagos (status pago ou validado) utilizando este cupom */
  paidTicketsCount: number;
  paidOrdersCount: number;
  pendingPaymentsCount: number;
  cancelledPaymentsCount: number;
  paidDiscountCents: number;
  paidRevenueCents: number;
  orders: TicketReservation[];
}

// Cupom FIMDEANO: Mulher R$ 10,00 e Homem R$ 15,00, válido por 24 horas
// Janela oficial: 08/12/2026 17:28 (BRT) até 09/12/2026 17:28 (BRT)
// Cupom GK: mesmos descontos (Mulher R$ 10,00 e Homem R$ 15,00), válido por 24 horas
// Janela oficial: 08/12/2026 20:29 (BRT) até 09/12/2026 20:29 (BRT)
// Cupom JOTAXJOTA: mesmos descontos (Mulher R$ 10,00 e Homem R$ 15,00), válido por 48 horas
// Janela oficial: 08/12/2026 20:44 (BRT) até 10/12/2026 20:44 (BRT)
export const ACTIVE_DISCOUNT_COUPONS: DiscountCoupon[] = [
  {
    code: 'FIMDEANO',
    promoPriceCentsByBatch: {
      'ingresso-mulher': 1000,
      'ingresso-homem': 1500,
    },
    validFromIso: '2026-12-08T20:28:00.000Z',
    validUntilIso: '2026-12-09T20:28:00.000Z',
    description: 'Mulher R$ 10,00 e Homem R$ 15,00 (válido por 24 horas)',
  },
  {
    code: 'GK',
    promoPriceCentsByBatch: {
      'ingresso-mulher': 1000,
      'ingresso-homem': 1500,
    },
    validFromIso: '2026-12-08T23:29:00.000Z',
    validUntilIso: '2026-12-09T23:29:00.000Z',
    description: 'Mulher R$ 10,00 e Homem R$ 15,00 (válido por 24 horas)',
  },
  {
    code: 'JOTAXJOTA',
    promoPriceCentsByBatch: {
      'ingresso-mulher': 1000,
      'ingresso-homem': 1500,
    },
    validFromIso: '2026-12-08T23:44:00.000Z',
    validUntilIso: '2026-12-10T23:44:00.000Z',
    description: 'Mulher R$ 10,00 e Homem R$ 15,00 (válido por 48 horas)',
  },
];

export function getCouponUnitPriceCents(
  coupon: DiscountCoupon,
  batchId: string,
  regularUnitPriceCents: number
): number {
  const promo = coupon.promoPriceCentsByBatch[batchId];
  if (typeof promo !== 'number' || !Number.isFinite(promo)) {
    return regularUnitPriceCents;
  }
  return Math.max(0, Math.min(regularUnitPriceCents, Math.round(promo)));
}

export function calculateCouponDiscountCents(
  coupon: DiscountCoupon,
  items: Array<{ id: string; quantity: number; unitPriceCents: number }>
): number {
  let totalDiscount = 0;
  for (const item of items) {
    if (item.quantity <= 0) continue;
    const effectiveUnit = getCouponUnitPriceCents(
      coupon,
      item.id,
      item.unitPriceCents
    );
    totalDiscount += Math.max(0, item.unitPriceCents - effectiveUnit) * item.quantity;
  }
  return totalDiscount;
}

export function normalizeCouponCode(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 24);
}

export function validateDiscountCoupon(
  rawCode: string,
  nowMs: number = Date.now(),
  coupons: DiscountCoupon[] = ACTIVE_DISCOUNT_COUPONS
): CouponValidationResult {
  const code = normalizeCouponCode(rawCode);
  if (!code) {
    return {
      valid: false,
      reason: 'empty',
      message: 'Informe o código do cupom.',
    };
  }

  const coupon = coupons.find((c) => c.code.toUpperCase() === code);
  if (!coupon) {
    return {
      valid: false,
      reason: 'not-found',
      message: `Cupom "${code}" inválido ou não encontrado.`,
    };
  }

  const validFromMs = Date.parse(coupon.validFromIso);
  const validUntilMs = Date.parse(coupon.validUntilIso);

  if (!Number.isFinite(validFromMs) || !Number.isFinite(validUntilMs)) {
    return {
      valid: false,
      reason: 'not-found',
      message: 'Configuração de validade do cupom inválida.',
    };
  }

  if (nowMs < validFromMs) {
    return {
      valid: false,
      reason: 'not-started',
      message: `O cupom ${coupon.code} ainda não entrou em vigor.`,
    };
  }

  if (nowMs > validUntilMs) {
    const durationHours = Math.max(
      1,
      Math.round((validUntilMs - validFromMs) / 3600000)
    );
    return {
      valid: false,
      reason: 'expired',
      message: `O cupom ${coupon.code} expirou (prazo de ${durationHours} horas encerrado).`,
    };
  }

  return {
    valid: true,
    coupon,
    remainingMs: Math.max(0, validUntilMs - nowMs),
  };
}

export function formatCouponExpiryPtBr(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(ts));
}

export function formatCouponRemaining(remainingMs: number): string {
  const totalMinutes = Math.max(1, Math.floor(remainingMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) {
    return `${minutes}min restantes`;
  }
  return `${hours}h ${String(minutes).padStart(2, '0')}min restantes`;
}

/**
 * Computes persistent coupon usage & paid-ticket stats from Firestore reservations.
 * Only effectively paid orders (status === 'pago' || status === 'validado') count
 * toward paidTicketsCount, paidOrdersCount, paidDiscountCents, and paidRevenueCents.
 * Preserves historical coupons found in Firestore even if no longer active.
 */
export function computeCouponStats(
  coupons: DiscountCoupon[] = ACTIVE_DISCOUNT_COUPONS,
  reservations: TicketReservation[] = [],
  periodFilter: PeriodFilter = { preset: 'todos' },
  now: Date = new Date()
): CouponStats[] {
  const nowMs = now.getTime();
  const uniqueOrders = deduplicateTicketOrders(reservations);
  const periodOrders = filterReservationsByPeriod(uniqueOrders, periodFilter, now);

  const buckets = new Map<
    string,
    {
      coupon: DiscountCoupon | null;
      code: string;
      orders: TicketReservation[];
    }
  >();

  for (const coupon of coupons) {
    const code = normalizeCouponCode(coupon.code);
    if (!code) continue;
    buckets.set(code, {
      coupon,
      code,
      orders: [],
    });
  }

  for (const order of periodOrders) {
    const rawCode = order.couponCode ? normalizeCouponCode(order.couponCode) : '';
    if (!rawCode) continue;

    if (!buckets.has(rawCode)) {
      buckets.set(rawCode, {
        coupon: null,
        code: rawCode,
        orders: [],
      });
    }
    buckets.get(rawCode)!.orders.push(order);
  }

  const stats: CouponStats[] = Array.from(buckets.values()).map((bucket) => {
    let totalTicketsCount = 0;
    let paidTicketsCount = 0;
    let paidOrdersCount = 0;
    let pendingPaymentsCount = 0;
    let cancelledPaymentsCount = 0;
    let paidDiscountCents = 0;
    let paidRevenueCents = 0;

    for (const order of bucket.orders) {
      totalTicketsCount += order.quantity;
      if (order.status === 'pago' || order.status === 'validado') {
        paidTicketsCount += order.quantity;
        paidOrdersCount += 1;
        paidDiscountCents += order.discountCents ?? 0;
        paidRevenueCents += order.totalCents;
      } else if (order.status === 'cancelado') {
        cancelledPaymentsCount += 1;
      } else {
        pendingPaymentsCount += 1;
      }
    }

    let status: CouponStatus = 'historico';
    let remainingMs = 0;
    if (bucket.coupon) {
      const fromMs = Date.parse(bucket.coupon.validFromIso);
      const untilMs = Date.parse(bucket.coupon.validUntilIso);
      if (Number.isFinite(fromMs) && Number.isFinite(untilMs)) {
        if (nowMs < fromMs) {
          status = 'agendado';
        } else if (nowMs > untilMs) {
          status = 'expirado';
        } else {
          status = 'ativo';
          remainingMs = Math.max(0, untilMs - nowMs);
        }
      }
    }

    const sortedOrders = [...bucket.orders].sort(
      (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)
    );

    return {
      code: bucket.code,
      description:
        bucket.coupon?.description ?? 'Cupom histórico salvo nos pedidos',
      status,
      validFromIso: bucket.coupon?.validFromIso,
      validUntilIso: bucket.coupon?.validUntilIso,
      remainingMs,
      mulherPriceCents: bucket.coupon?.promoPriceCentsByBatch['ingresso-mulher'],
      homemPriceCents: bucket.coupon?.promoPriceCentsByBatch['ingresso-homem'],
      ordersCount: sortedOrders.length,
      totalTicketsCount,
      paidTicketsCount,
      paidOrdersCount,
      pendingPaymentsCount,
      cancelledPaymentsCount,
      paidDiscountCents,
      paidRevenueCents,
      orders: sortedOrders,
    };
  });

  const statusOrder: Record<CouponStatus, number> = {
    ativo: 0,
    agendado: 1,
    expirado: 2,
    historico: 3,
  };

  stats.sort((a, b) => {
    const statusDiff = statusOrder[a.status] - statusOrder[b.status];
    if (statusDiff !== 0) return statusDiff;
    if (b.paidTicketsCount !== a.paidTicketsCount) {
      return b.paidTicketsCount - a.paidTicketsCount;
    }
    const bEnd = b.validUntilIso ? Date.parse(b.validUntilIso) : 0;
    const aEnd = a.validUntilIso ? Date.parse(a.validUntilIso) : 0;
    if (bEnd !== aEnd) return bEnd - aEnd;
    return a.code.localeCompare(b.code, 'pt-BR');
  });

  return stats;
}

