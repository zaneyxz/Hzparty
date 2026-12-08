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

// Cupom FIMDEANO: Mulher R$ 10,00 e Homem R$ 15,00, válido por 24 horas
// Janela oficial: 08/12/2026 17:28 (BRT) até 09/12/2026 17:28 (BRT)
// Cupom GK: mesmos descontos (Mulher R$ 10,00 e Homem R$ 15,00), válido por 24 horas
// Janela oficial: 08/12/2026 20:29 (BRT) até 09/12/2026 20:29 (BRT)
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
    return {
      valid: false,
      reason: 'expired',
      message: `O cupom ${coupon.code} expirou (prazo de 24 horas encerrado).`,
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
