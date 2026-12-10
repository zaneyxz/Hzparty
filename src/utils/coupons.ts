import type { TicketReservation } from '../types/hz';
import {
  deduplicateTicketOrders,
  filterReservationsByPeriod,
  type PeriodFilter,
} from './promoters.ts';

export type CouponDiscountMode = 'fixed_price' | 'percent';

export interface DiscountCoupon {
  id?: string;
  code: string;
  discountMode?: CouponDiscountMode;
  promoPriceCentsByBatch: Record<string, number>;
  percentOff?: number;
  validFromIso: string;
  validUntilIso: string;
  description: string;
  active?: boolean;
  deleted?: boolean;
  isCustom?: boolean;
}

export interface CouponValidationResult {
  valid: boolean;
  coupon?: DiscountCoupon;
  reason?: 'empty' | 'not-found' | 'inactive' | 'not-started' | 'expired';
  message?: string;
  remainingMs?: number;
}

export type CouponStatus = 'ativo' | 'inativo' | 'expirado' | 'agendado' | 'historico';

export interface CouponStats {
  code: string;
  description: string;
  discountMode: CouponDiscountMode;
  percentOff: number;
  status: CouponStatus;
  active: boolean;
  isCustom: boolean;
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

export const REGULAR_MULHER_CENTS = 1500;
export const REGULAR_HOMEM_CENTS = 2000;
export const COUPON_CODE_REGEX = /^[A-Z0-9]{2,24}$/;

// Cupom FIMDEANO: Mulher R$ 10,00 e Homem R$ 15,00, válido por 24 horas
// Janela oficial: 08/12/2026 17:28 (BRT) até 09/12/2026 17:28 (BRT)
// Cupom GK: mesmos descontos (Mulher R$ 10,00 e Homem R$ 15,00), válido por 24 horas
// Janela oficial: 08/12/2026 20:29 (BRT) até 09/12/2026 20:29 (BRT)
// Cupom JOTAXJOTA: mesmos descontos (Mulher R$ 10,00 e Homem R$ 15,00), válido por 48 horas
// Janela oficial: 08/12/2026 20:44 (BRT) até 10/12/2026 20:44 (BRT)
export const ACTIVE_DISCOUNT_COUPONS: DiscountCoupon[] = [
  {
    code: 'FIMDEANO',
    discountMode: 'fixed_price',
    promoPriceCentsByBatch: {
      'ingresso-mulher': 1000,
      'ingresso-homem': 1500,
    },
    percentOff: 0,
    validFromIso: '2026-12-08T20:28:00.000Z',
    validUntilIso: '2026-12-09T20:28:00.000Z',
    description: 'Mulher R$ 10,00 e Homem R$ 15,00 (válido por 24 horas)',
    active: true,
    deleted: false,
  },
  {
    code: 'GK',
    discountMode: 'fixed_price',
    promoPriceCentsByBatch: {
      'ingresso-mulher': 1000,
      'ingresso-homem': 1500,
    },
    percentOff: 0,
    validFromIso: '2026-12-08T23:29:00.000Z',
    validUntilIso: '2026-12-09T23:29:00.000Z',
    description: 'Mulher R$ 10,00 e Homem R$ 15,00 (válido por 24 horas)',
    active: true,
    deleted: false,
  },
  {
    code: 'JOTAXJOTA',
    discountMode: 'fixed_price',
    promoPriceCentsByBatch: {
      'ingresso-mulher': 1000,
      'ingresso-homem': 1500,
    },
    percentOff: 0,
    validFromIso: '2026-12-08T23:44:00.000Z',
    validUntilIso: '2026-12-10T23:44:00.000Z',
    description: 'Mulher R$ 10,00 e Homem R$ 15,00 (válido por 48 horas)',
    active: true,
    deleted: false,
  },
];

export function normalizeCouponCode(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 24);
}

export function mergeCouponsWithDefaults(
  firestoreCoupons: DiscountCoupon[],
  defaultCoupons: DiscountCoupon[] = ACTIVE_DISCOUNT_COUPONS
): { activeList: DiscountCoupon[]; deletedCodes: Set<string> } {
  const byCode = new Map<string, DiscountCoupon>();
  const deletedCodes = new Set<string>();

  for (const def of defaultCoupons) {
    const code = normalizeCouponCode(def.code);
    if (!code) continue;
    byCode.set(code, {
      ...def,
      id: code,
      code,
      discountMode: def.discountMode ?? 'fixed_price',
      percentOff: def.percentOff ?? 0,
      active: def.active !== false,
      deleted: false,
      isCustom: false,
    });
  }

  for (const stored of firestoreCoupons) {
    const code = normalizeCouponCode(stored.code);
    if (!code) continue;
    if (stored.deleted) {
      byCode.delete(code);
      deletedCodes.add(code);
      continue;
    }
    deletedCodes.delete(code);
    byCode.set(code, {
      ...stored,
      id: stored.id || code,
      code,
      discountMode: stored.discountMode ?? 'fixed_price',
      percentOff: stored.percentOff ?? 0,
      active: stored.active !== false,
      deleted: false,
      isCustom: true,
    });
  }

  return {
    activeList: Array.from(byCode.values()),
    deletedCodes,
  };
}

export function getCouponUnitPriceCents(
  coupon: DiscountCoupon,
  batchId: string,
  regularUnitPriceCents: number
): number {
  if (
    coupon.discountMode === 'percent' &&
    typeof coupon.percentOff === 'number' &&
    Number.isFinite(coupon.percentOff) &&
    coupon.percentOff > 0
  ) {
    const pct = Math.max(1, Math.min(95, Math.round(coupon.percentOff)));
    const discounted = Math.round((regularUnitPriceCents * (100 - pct)) / 100);
    return Math.max(0, Math.min(regularUnitPriceCents, discounted));
  }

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

export function formatCouponMoneyBrl(cents: number): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100);
}

export function formatCouponBenefitLabel(
  coupon: DiscountCoupon,
  mulherRegularCents: number = REGULAR_MULHER_CENTS,
  homemRegularCents: number = REGULAR_HOMEM_CENTS
): string {
  const mulherPrice = getCouponUnitPriceCents(
    coupon,
    'ingresso-mulher',
    mulherRegularCents
  );
  const homemPrice = getCouponUnitPriceCents(
    coupon,
    'ingresso-homem',
    homemRegularCents
  );

  if (
    coupon.discountMode === 'percent' &&
    typeof coupon.percentOff === 'number' &&
    coupon.percentOff > 0
  ) {
    return `${Math.round(coupon.percentOff)}% OFF · Mulher ${formatCouponMoneyBrl(mulherPrice)} · Homem ${formatCouponMoneyBrl(homemPrice)}`;
  }

  return `Mulher ${formatCouponMoneyBrl(mulherPrice)} · Homem ${formatCouponMoneyBrl(homemPrice)}`;
}

export function buildCouponDescription(input: {
  discountMode: CouponDiscountMode;
  mulherPriceCents: number;
  homemPriceCents: number;
  percentOff: number;
  validFromIso: string;
  validUntilIso: string;
}): string {
  const fromMs = Date.parse(input.validFromIso);
  const untilMs = Date.parse(input.validUntilIso);
  const hours =
    Number.isFinite(fromMs) && Number.isFinite(untilMs) && untilMs > fromMs
      ? Math.max(1, Math.round((untilMs - fromMs) / 3600000))
      : 24;

  const durationText =
    hours % 24 === 0 && hours >= 48
      ? `${hours} horas (${hours / 24} dias)`
      : `${hours} ${hours === 1 ? 'hora' : 'horas'}`;

  if (input.discountMode === 'percent') {
    return `${Math.round(input.percentOff)}% de desconto em ambos os ingressos (válido por ${durationText})`.slice(
      0,
      160
    );
  }

  return `Mulher ${formatCouponMoneyBrl(input.mulherPriceCents)} e Homem ${formatCouponMoneyBrl(input.homemPriceCents)} (válido por ${durationText})`.slice(
    0,
    160
  );
}

export function validateCouponInput(
  input: {
    code: string;
    discountMode: CouponDiscountMode;
    mulherPriceCents: number;
    homemPriceCents: number;
    percentOff: number;
    validFromIso: string;
    validUntilIso: string;
    active: boolean;
  },
  existingCoupons: DiscountCoupon[],
  editingCode?: string
): {
  valid: boolean;
  error?: string;
  cleanCoupon?: {
    code: string;
    discountMode: CouponDiscountMode;
    mulherPriceCents: number;
    homemPriceCents: number;
    percentOff: number;
    validFromIso: string;
    validUntilIso: string;
    description: string;
    active: boolean;
  };
} {
  const cleanCode = normalizeCouponCode(input.code);
  if (!COUPON_CODE_REGEX.test(cleanCode)) {
    return {
      valid: false,
      error:
        'O código do cupom deve ter entre 2 e 24 letras ou números (ex.: VIP10, SEXTA20).',
    };
  }

  const normalizedEditing = editingCode ? normalizeCouponCode(editingCode) : undefined;
  const duplicate = existingCoupons.find(
    (c) =>
      normalizeCouponCode(c.code) === cleanCode &&
      normalizeCouponCode(c.code) !== normalizedEditing
  );
  if (duplicate) {
    return {
      valid: false,
      error: `Já existe um cupom cadastrado com o código "${cleanCode}".`,
    };
  }

  const fromMs = Date.parse(input.validFromIso);
  const untilMs = Date.parse(input.validUntilIso);
  if (!Number.isFinite(fromMs) || !Number.isFinite(untilMs)) {
    return {
      valid: false,
      error: 'Informe datas e horários válidos de início e término do cupom.',
    };
  }
  if (untilMs <= fromMs) {
    return {
      valid: false,
      error: 'O horário de término precisa ser posterior ao horário de início.',
    };
  }

  let mulherPriceCents = REGULAR_MULHER_CENTS;
  let homemPriceCents = REGULAR_HOMEM_CENTS;
  let percentOff = 0;

  if (input.discountMode === 'percent') {
    const pct = Math.round(input.percentOff);
    if (!Number.isFinite(pct) || pct < 1 || pct > 95) {
      return {
        valid: false,
        error: 'Informe uma porcentagem de desconto entre 1% e 95%.',
      };
    }
    percentOff = pct;
    mulherPriceCents = Math.round((REGULAR_MULHER_CENTS * (100 - pct)) / 100);
    homemPriceCents = Math.round((REGULAR_HOMEM_CENTS * (100 - pct)) / 100);
  } else {
    const mCents = Math.round(input.mulherPriceCents);
    const hCents = Math.round(input.homemPriceCents);
    if (
      !Number.isFinite(mCents) ||
      mCents < 100 ||
      mCents > REGULAR_MULHER_CENTS
    ) {
      return {
        valid: false,
        error: `O valor promocional Mulher deve ficar entre R$ 1,00 e ${formatCouponMoneyBrl(REGULAR_MULHER_CENTS)}.`,
      };
    }
    if (
      !Number.isFinite(hCents) ||
      hCents < 100 ||
      hCents > REGULAR_HOMEM_CENTS
    ) {
      return {
        valid: false,
        error: `O valor promocional Homem deve ficar entre R$ 1,00 e ${formatCouponMoneyBrl(REGULAR_HOMEM_CENTS)}.`,
      };
    }
    if (mCents === REGULAR_MULHER_CENTS && hCents === REGULAR_HOMEM_CENTS) {
      return {
        valid: false,
        error: 'Defina ao menos um valor promocional menor que o preço original.',
      };
    }
    mulherPriceCents = mCents;
    homemPriceCents = hCents;
  }

  const validFromIso = new Date(fromMs).toISOString();
  const validUntilIso = new Date(untilMs).toISOString();

  return {
    valid: true,
    cleanCoupon: {
      code: cleanCode,
      discountMode: input.discountMode,
      mulherPriceCents,
      homemPriceCents,
      percentOff,
      validFromIso,
      validUntilIso,
      description: buildCouponDescription({
        discountMode: input.discountMode,
        mulherPriceCents,
        homemPriceCents,
        percentOff,
        validFromIso,
        validUntilIso,
      }),
      active: Boolean(input.active),
    },
  };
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

  const coupon = coupons.find((c) => normalizeCouponCode(c.code) === code);
  if (!coupon || coupon.deleted) {
    return {
      valid: false,
      reason: 'not-found',
      message: `Cupom "${code}" inválido ou não encontrado.`,
    };
  }

  if (coupon.active === false) {
    return {
      valid: false,
      reason: 'inactive',
      message: `O cupom ${coupon.code} está desativado no momento.`,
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

export function toDateTimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fromDateTimeLocalValue(localValue: string): string | null {
  if (!localValue || !localValue.trim()) return null;
  const parsed = new Date(localValue);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function addDurationHoursIso(fromIso: string, hours: number): string {
  const startMs = Date.parse(fromIso);
  const baseMs = Number.isFinite(startMs) ? startMs : Date.now();
  return new Date(baseMs + hours * 3600_000).toISOString();
}

/**
 * Computes persistent coupon usage & paid-ticket stats from Firestore reservations.
 * Only effectively paid orders (status === 'pago' || status === 'validado') count
 * toward paidTicketsCount, paidOrdersCount, paidDiscountCents, and paidRevenueCents.
 * Preserves historical coupons found in Firestore unless explicitly deleted by Admin.
 */
export function computeCouponStats(
  coupons: DiscountCoupon[] = ACTIVE_DISCOUNT_COUPONS,
  reservations: TicketReservation[] = [],
  periodFilter: PeriodFilter = { preset: 'todos' },
  now: Date = new Date(),
  excludedDeletedCodes?: Set<string>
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
    if (coupon.deleted) continue;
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
    if (excludedDeletedCodes?.has(rawCode)) continue;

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
    const isActiveFlag = bucket.coupon ? bucket.coupon.active !== false : false;

    if (bucket.coupon) {
      if (!isActiveFlag) {
        status = 'inativo';
      } else {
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
    }

    const sortedOrders = [...bucket.orders].sort(
      (a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0)
    );

    const discountMode: CouponDiscountMode =
      bucket.coupon?.discountMode ?? 'fixed_price';
    const percentOff = bucket.coupon?.percentOff ?? 0;

    const mulherPriceCents = bucket.coupon
      ? getCouponUnitPriceCents(
          bucket.coupon,
          'ingresso-mulher',
          REGULAR_MULHER_CENTS
        )
      : undefined;
    const homemPriceCents = bucket.coupon
      ? getCouponUnitPriceCents(
          bucket.coupon,
          'ingresso-homem',
          REGULAR_HOMEM_CENTS
        )
      : undefined;

    return {
      code: bucket.code,
      description:
        bucket.coupon?.description ?? 'Cupom histórico salvo nos pedidos',
      discountMode,
      percentOff,
      status,
      active: isActiveFlag,
      isCustom: Boolean(bucket.coupon?.isCustom),
      validFromIso: bucket.coupon?.validFromIso,
      validUntilIso: bucket.coupon?.validUntilIso,
      remainingMs,
      mulherPriceCents,
      homemPriceCents,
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
    inativo: 2,
    expirado: 3,
    historico: 4,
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
