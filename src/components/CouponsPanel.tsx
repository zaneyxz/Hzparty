import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  DollarSign,
  Eye,
  Percent,
  RefreshCw,
  Tag,
  Ticket,
} from 'lucide-react';
import type { TicketReservation } from '../types/hz';
import {
  ACTIVE_DISCOUNT_COUPONS,
  computeCouponStats,
  formatCouponExpiryPtBr,
  formatCouponRemaining,
  type CouponStats,
} from '../utils/coupons';
import type { PeriodFilter, PeriodPreset } from '../utils/promoters';
import { formatBRL } from '../utils/ticketing';

interface CouponsPanelProps {
  reservations: TicketReservation[];
  onSyncPendingPayments: () => Promise<{
    checked: number;
    approved: number;
    cancelled: number;
  }>;
}

const PERIOD_OPTIONS: { id: PeriodPreset; label: string }[] = [
  { id: 'todos', label: 'Todo o período' },
  { id: 'hoje', label: 'Hoje' },
  { id: '7d', label: 'Últimos 7 dias' },
  { id: '30d', label: 'Últimos 30 dias' },
  { id: 'personalizado', label: 'Período personalizado' },
];

function renderOrderStatusMeta(status: TicketReservation['status']): {
  label: string;
  className: string;
} {
  if (status === 'validado') {
    return { label: 'Pago · Validado', className: 'text-emerald-400' };
  }
  if (status === 'pago') {
    return { label: 'Pago (Aprovado)', className: 'text-emerald-400' };
  }
  if (status === 'cancelado') {
    return { label: 'Cancelado', className: 'text-[#FDA4AF]' };
  }
  return { label: 'Aguardando Pix', className: 'text-amber-300' };
}

function renderCouponStatusBadge(coupon: CouponStats): {
  label: string;
  className: string;
} {
  if (coupon.status === 'ativo') {
    return {
      label: `Ativo · ${formatCouponRemaining(coupon.remainingMs)}`,
      className: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (coupon.status === 'agendado') {
    return {
      label: 'Agendado',
      className: 'border-amber-500/35 bg-amber-500/15 text-amber-300',
    };
  }
  if (coupon.status === 'expirado') {
    return {
      label: 'Expirado',
      className: 'border-white/15 bg-white/10 text-[#9CA3AF]',
    };
  }
  return {
    label: 'Histórico Salvo',
    className: 'border-white/15 bg-white/10 text-[#9CA3AF]',
  };
}

export function CouponsPanel({
  reservations,
  onSyncPendingPayments,
}: CouponsPanelProps) {
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('todos');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [selectedCouponCode, setSelectedCouponCode] = useState<string | null>(null);
  const [isSyncingMp, setIsSyncingMp] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);

  const periodFilter: PeriodFilter = useMemo(
    () => ({
      preset: periodPreset,
      startDate: customStartDate || undefined,
      endDate: customEndDate || undefined,
    }),
    [periodPreset, customStartDate, customEndDate]
  );

  const couponStatsList = useMemo(
    () => computeCouponStats(ACTIVE_DISCOUNT_COUPONS, reservations, periodFilter),
    [reservations, periodFilter]
  );

  const selectedCoupon: CouponStats | null = useMemo(() => {
    if (!selectedCouponCode) return null;
    return couponStatsList.find((c) => c.code === selectedCouponCode) ?? null;
  }, [couponStatsList, selectedCouponCode]);

  const overviewTotals = useMemo(() => {
    let activeCouponsCount = 0;
    let paidTicketsTotal = 0;
    let paidOrdersTotal = 0;
    let pendingOrdersTotal = 0;
    let cancelledOrdersTotal = 0;
    let paidDiscountTotalCents = 0;
    let paidRevenueTotalCents = 0;

    for (const item of couponStatsList) {
      if (item.status === 'ativo') {
        activeCouponsCount += 1;
      }
      paidTicketsTotal += item.paidTicketsCount;
      paidOrdersTotal += item.paidOrdersCount;
      pendingOrdersTotal += item.pendingPaymentsCount;
      cancelledOrdersTotal += item.cancelledPaymentsCount;
      paidDiscountTotalCents += item.paidDiscountCents;
      paidRevenueTotalCents += item.paidRevenueCents;
    }

    return {
      activeCouponsCount,
      paidTicketsTotal,
      paidOrdersTotal,
      pendingOrdersTotal,
      cancelledOrdersTotal,
      paidDiscountTotalCents,
      paidRevenueTotalCents,
    };
  }, [couponStatsList]);

  const allCouponOrders = useMemo(() => {
    const combined: TicketReservation[] = [];
    for (const c of couponStatsList) {
      for (const order of c.orders) {
        combined.push(order);
      }
    }
    combined.sort((a, b) => (b.createdAtMs ?? 0) - (a.createdAtMs ?? 0));
    return combined;
  }, [couponStatsList]);

  const handleSyncMp = async () => {
    setIsSyncingMp(true);
    setSyncFeedback(null);
    try {
      const res = await onSyncPendingPayments();
      if (res.checked === 0) {
        setSyncFeedback(
          'Nenhum pedido pendente com ID do Mercado Pago para sincronizar.'
        );
      } else {
        setSyncFeedback(
          `Sincronização concluída: ${res.checked} verificado(s) · ${res.approved} aprovado(s) · ${res.cancelled} cancelado(s).`
        );
      }
    } catch {
      setSyncFeedback('Não foi possível sincronizar os pagamentos pendentes agora.');
    } finally {
      setIsSyncingMp(false);
    }
  };

  const renderPeriodFilterBar = () => (
    <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-[#09090D] p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[#9CA3AF] uppercase">
          <Calendar className="h-3.5 w-3.5 text-[#E11D38]" aria-hidden="true" />
          Período:
        </span>
        {PERIOD_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setPeriodPreset(opt.id)}
            className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
              periodPreset === opt.id
                ? 'bg-[#E11D38] text-white'
                : 'border border-white/10 bg-[#050507] text-[#9CA3AF] hover:text-white'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {periodPreset === 'personalizado' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5 text-[#9CA3AF]">
            <span>De</span>
            <input
              type="date"
              value={customStartDate}
              onChange={(e) => setCustomStartDate(e.target.value)}
              className="min-h-[36px] rounded-md border border-white/15 bg-[#050507] px-2.5 py-1 font-mono text-xs text-white focus:border-[#E11D38] focus:outline-none"
            />
          </label>
          <label className="flex items-center gap-1.5 text-[#9CA3AF]">
            <span>Até</span>
            <input
              type="date"
              value={customEndDate}
              onChange={(e) => setCustomEndDate(e.target.value)}
              className="min-h-[36px] rounded-md border border-white/15 bg-[#050507] px-2.5 py-1 font-mono text-xs text-white focus:border-[#E11D38] focus:outline-none"
            />
          </label>
        </div>
      )}
    </div>
  );

  // INDIVIDUAL COUPON REPORT VIEW
  if (selectedCoupon) {
    const statusBadge = renderCouponStatusBadge(selectedCoupon);

    return (
      <div className="mt-8 space-y-6">
        <div className="flex flex-col justify-between gap-4 border-b border-white/10 pb-5 sm:flex-row sm:items-center">
          <div>
            <button
              type="button"
              onClick={() => setSelectedCouponCode(null)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wider text-[#E11D38] uppercase transition-colors hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Voltar para Cupons
            </button>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <h2 className="font-mono text-3xl font-extrabold tracking-wide text-white uppercase">
                {selectedCoupon.code}
              </h2>
              <span
                className={`rounded border px-2.5 py-0.5 text-[11px] font-bold uppercase ${statusBadge.className}`}
              >
                {statusBadge.label}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#9CA3AF]">
              {selectedCoupon.description}
              {selectedCoupon.validFromIso && selectedCoupon.validUntilIso && (
                <>
                  {' · '}Janela: {formatCouponExpiryPtBr(selectedCoupon.validFromIso)} até{' '}
                  {formatCouponExpiryPtBr(selectedCoupon.validUntilIso)}
                </>
              )}
            </p>
          </div>

          <button
            type="button"
            disabled={isSyncingMp}
            onClick={() => void handleSyncMp()}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 self-start rounded-md border border-white/15 bg-[#0D0D11] px-4 py-2 text-xs font-bold tracking-wider text-white uppercase transition-colors hover:border-[#E11D38] disabled:opacity-60 sm:self-auto"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[#E11D38] ${isSyncingMp ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isSyncingMp ? 'Sincronizando...' : 'Sincronizar Pagamentos MP'}
          </button>
        </div>

        {syncFeedback && (
          <p className="rounded-md border border-white/15 bg-[#0B0B10] px-4 py-2.5 text-xs text-[#E2E4E9]">
            {syncFeedback}
          </p>
        )}

        {renderPeriodFilterBar()}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="hz-card-surface rounded-xl p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
              <span>Ingressos Pagos</span>
              <Ticket className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold text-emerald-400 tabular-nums">
              {selectedCoupon.paidTicketsCount}
            </p>
            <p className="mt-1 text-xs text-[#71717A]">
              Em {selectedCoupon.paidOrdersCount} pedido(s) aprovado(s)/validado(s)
            </p>
          </div>

          <div className="hz-card-surface rounded-xl p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
              <span>Faturamento Pago</span>
              <DollarSign className="h-4 w-4 text-[#E11D38]" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold text-white tabular-nums">
              {formatBRL(selectedCoupon.paidRevenueCents)}
            </p>
            <p className="mt-1 text-xs text-[#71717A]">
              Receita líquida confirmada com este cupom
            </p>
          </div>

          <div className="hz-card-surface rounded-xl p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
              <span>Descontos Concedidos</span>
              <Percent className="h-4 w-4 text-[#E11D38]" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold text-white tabular-nums">
              {formatBRL(selectedCoupon.paidDiscountCents)}
            </p>
            <p className="mt-1 text-xs text-[#71717A]">
              Total abatido nos ingressos pagos
            </p>
          </div>

          <div className="hz-card-surface rounded-xl p-5">
            <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
              <span>Pendentes / Cancelados</span>
              <Clock className="h-4 w-4 text-amber-300" aria-hidden="true" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold text-white tabular-nums">
              <span className="text-amber-300">{selectedCoupon.pendingPaymentsCount}</span>
              <span className="mx-1.5 text-lg text-[#52525B]">/</span>
              <span className="text-[#FDA4AF]">
                {selectedCoupon.cancelledPaymentsCount}
              </span>
            </p>
            <p className="mt-1 text-xs text-[#71717A]">
              Não somam nos ingressos pagos
            </p>
          </div>
        </div>

        <div className="hz-card-surface overflow-x-auto rounded-xl">
          <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
            <h3 className="font-display text-xl font-bold text-white uppercase">
              Pedidos Salvos com {selectedCoupon.code} ({selectedCoupon.orders.length})
            </h3>
          </div>

          {selectedCoupon.orders.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm text-[#D1D5DB]">
                Nenhum pedido registrado com o cupom {selectedCoupon.code} neste período.
              </p>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                Assim que clientes aplicarem {selectedCoupon.code} na compra de ingressos,
                cada pedido pago e pendente ficará salvo aqui.
              </p>
            </div>
          ) : (
            <table className="w-full min-w-[760px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/10 text-xs tracking-wider text-[#9CA3AF] uppercase">
                  <th className="px-4 py-3 font-semibold">Pedido</th>
                  <th className="px-4 py-3 font-semibold">Comprador</th>
                  <th className="px-4 py-3 font-semibold">Ingressos</th>
                  <th className="px-4 py-3 text-right font-semibold">Qtd</th>
                  <th className="px-4 py-3 text-right font-semibold">Desconto</th>
                  <th className="px-4 py-3 text-right font-semibold">Total Pago</th>
                  <th className="px-4 py-3 font-semibold">Data e Horário</th>
                  <th className="px-4 py-3 font-semibold">Status Pagamento</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {selectedCoupon.orders.map((order) => {
                  const statusMeta = renderOrderStatusMeta(order.status);
                  return (
                    <tr key={order.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#E11D38]">
                        {order.ticketCode}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-white">{order.holderName}</p>
                        <p className="font-mono text-xs text-[#9CA3AF]">
                          {order.whatsapp || '—'}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#D1D5DB]">
                        {order.tierName}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-white tabular-nums">
                        {order.quantity}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-xs text-emerald-400 tabular-nums">
                        {order.discountCents ? `- ${formatBRL(order.discountCents)}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-white tabular-nums">
                        {formatBRL(order.totalCents)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[#D1D5DB] tabular-nums">
                        {order.createdAtFull || order.createdAt}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold">
                        <span className={statusMeta.className}>{statusMeta.label}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  }

  // COUPONS OVERVIEW
  return (
    <div className="mt-8 space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-2xl font-bold text-white uppercase">
            Cupons de Desconto
          </h2>
          <p className="mt-1 text-xs text-[#9CA3AF]">
            Controle completo salvo no Firestore com ingressos pagos, validade e
            histórico de compras por cupom.
          </p>
        </div>

        <button
          type="button"
          disabled={isSyncingMp}
          onClick={() => void handleSyncMp()}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 self-start rounded-md border border-white/15 bg-[#0D0D11] px-4 py-2 text-xs font-bold tracking-wider text-white uppercase transition-colors hover:border-[#E11D38] disabled:opacity-60 sm:self-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-[#E11D38] ${isSyncingMp ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          {isSyncingMp ? 'Sincronizando...' : 'Sincronizar Pagamentos MP'}
        </button>
      </div>

      {syncFeedback && (
        <p className="rounded-md border border-white/15 bg-[#0B0B10] px-4 py-2.5 text-xs text-[#E2E4E9]">
          {syncFeedback}
        </p>
      )}

      {renderPeriodFilterBar()}

      {/* Overview KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="hz-card-surface rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
            <span>Cupons Ativos</span>
            <Tag className="h-4 w-4 text-[#E11D38]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-white tabular-nums">
            {overviewTotals.activeCouponsCount}
          </p>
          <p className="mt-1 text-xs text-[#71717A]">
            {couponStatsList.length} cupom(ns) registrado(s)
          </p>
        </div>

        <div className="hz-card-surface rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
            <span>Ingressos Pagos c/ Cupom</span>
            <Ticket className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          </div>
          <p
            data-testid="coupons-paid-tickets-total"
            className="mt-2 font-mono text-3xl font-bold text-emerald-400 tabular-nums"
          >
            {overviewTotals.paidTicketsTotal}
          </p>
          <p className="mt-1 text-xs text-[#71717A]">
            Em {overviewTotals.paidOrdersTotal} pedido(s) pago(s)
          </p>
        </div>

        <div className="hz-card-surface rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
            <span>Pendentes / Cancelados</span>
            <Clock className="h-4 w-4 text-amber-300" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-white tabular-nums">
            <span className="text-amber-300">{overviewTotals.pendingOrdersTotal}</span>
            <span className="mx-1.5 text-lg text-[#52525B]">/</span>
            <span className="text-[#FDA4AF]">{overviewTotals.cancelledOrdersTotal}</span>
          </p>
          <p className="mt-1 text-xs text-[#71717A]">
            Aguardando Pix ou expirados
          </p>
        </div>

        <div className="hz-card-surface rounded-xl p-5">
          <div className="flex items-center justify-between text-xs text-[#9CA3AF]">
            <span>Faturamento Pago c/ Cupom</span>
            <DollarSign className="h-4 w-4 text-[#E11D38]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-mono text-3xl font-bold text-white tabular-nums">
            {formatBRL(overviewTotals.paidRevenueTotalCents)}
          </p>
          <p className="mt-1 text-xs text-[#71717A] tabular-nums">
            Descontos aplicados: {formatBRL(overviewTotals.paidDiscountTotalCents)}
          </p>
        </div>
      </div>

      {/* Coupons Summary Table */}
      <div className="hz-card-surface overflow-x-auto rounded-xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h3 className="font-display text-xl font-bold text-white uppercase">
            Desempenho por Cupom
          </h3>
          <span className="text-xs text-[#9CA3AF]">
            Contagem oficial apenas de pedidos pagos/validados
          </span>
        </div>

        <table className="w-full min-w-[820px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-white/10 text-xs tracking-wider text-[#9CA3AF] uppercase">
              <th className="px-4 py-3 font-semibold">Cupom</th>
              <th className="px-4 py-3 font-semibold">Status & Validade</th>
              <th className="px-4 py-3 text-right font-semibold">Ingressos Pagos</th>
              <th className="px-4 py-3 text-right font-semibold">Pend. / Cancel.</th>
              <th className="px-4 py-3 text-right font-semibold">Desconto Pago</th>
              <th className="px-4 py-3 text-right font-semibold">Receita Paga</th>
              <th className="px-4 py-3 text-right font-semibold">Pedidos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/10">
            {couponStatsList.map((coupon) => {
              const badge = renderCouponStatusBadge(coupon);
              return (
                <tr key={coupon.code} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3.5">
                    <span className="inline-block rounded border border-[#E11D38]/40 bg-[#E11D38]/12 px-2.5 py-0.5 font-mono text-xs font-bold tracking-wider text-white">
                      {coupon.code}
                    </span>
                    <p className="mt-1 text-xs text-[#9CA3AF]">
                      {coupon.mulherPriceCents !== undefined &&
                      coupon.homemPriceCents !== undefined
                        ? `Mulher ${formatBRL(coupon.mulherPriceCents)} · Homem ${formatBRL(coupon.homemPriceCents)}`
                        : coupon.description}
                    </p>
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-block rounded border px-2 py-0.5 text-[11px] font-bold uppercase ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                    {coupon.validFromIso && coupon.validUntilIso && (
                      <p className="mt-1 font-mono text-[11px] text-[#71717A]">
                        {formatCouponExpiryPtBr(coupon.validFromIso)} →{' '}
                        {formatCouponExpiryPtBr(coupon.validUntilIso)}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <p
                      data-testid={`coupon-paid-${coupon.code}`}
                      className="font-mono text-lg font-bold text-emerald-400 tabular-nums"
                    >
                      {coupon.paidTicketsCount}
                    </p>
                    <p className="text-[11px] text-[#71717A]">
                      {coupon.paidOrdersCount} pedido(s) pago(s)
                    </p>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums">
                    <span className="text-amber-300">{coupon.pendingPaymentsCount}</span>
                    <span className="mx-1 text-[#52525B]">/</span>
                    <span className="text-[#FDA4AF]">{coupon.cancelledPaymentsCount}</span>
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold text-[#D1D5DB] tabular-nums">
                    {formatBRL(coupon.paidDiscountCents)}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono font-semibold text-white tabular-nums">
                    {formatBRL(coupon.paidRevenueCents)}
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => setSelectedCouponCode(coupon.code)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded border border-white/15 bg-[#121218] px-3 py-1 text-xs font-semibold text-white transition-colors hover:border-[#E11D38]"
                    >
                      <Eye className="h-3.5 w-3.5 text-[#E11D38]" aria-hidden="true" />
                      Ver pedidos ({coupon.ordersCount})
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Saved Coupon Orders History */}
      <div className="hz-card-surface overflow-x-auto rounded-xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <h3 className="font-display text-xl font-bold text-white uppercase">
            Histórico Salvo de Compras com Cupom ({allCouponOrders.length})
          </h3>
        </div>

        {allCouponOrders.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-[#D1D5DB]">
              Nenhuma compra utilizando cupom foi registrada ainda neste período.
            </p>
            <p className="mt-1 text-xs text-[#9CA3AF]">
              Todas as compras realizadas com cupom ficam salvas permanentemente aqui e
              contabilizadas por código.
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[780px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs tracking-wider text-[#9CA3AF] uppercase">
                <th className="px-4 py-3 font-semibold">Pedido</th>
                <th className="px-4 py-3 font-semibold">Cupom</th>
                <th className="px-4 py-3 font-semibold">Comprador</th>
                <th className="px-4 py-3 font-semibold">Ingressos</th>
                <th className="px-4 py-3 text-right font-semibold">Qtd</th>
                <th className="px-4 py-3 text-right font-semibold">Desconto</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {allCouponOrders.map((order) => {
                const statusMeta = renderOrderStatusMeta(order.status);
                return (
                  <tr key={order.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-[#E11D38]">
                      {order.ticketCode}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded border border-[#E11D38]/35 bg-[#E11D38]/12 px-2 py-0.5 font-mono text-xs font-bold text-white">
                        {order.couponCode}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-white">{order.holderName}</p>
                      <p className="font-mono text-xs text-[#9CA3AF]">
                        {order.whatsapp || '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-[#D1D5DB]">
                      {order.tierName}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-white tabular-nums">
                      {order.quantity}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-emerald-400 tabular-nums">
                      {order.discountCents ? `- ${formatBRL(order.discountCents)}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-white tabular-nums">
                      {formatBRL(order.totalCents)}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      <span className={statusMeta.className}>{statusMeta.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
