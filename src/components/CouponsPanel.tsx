import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Calendar,
  Clock,
  DollarSign,
  Edit3,
  Eye,
  Loader2,
  Percent,
  Plus,
  Power,
  RefreshCw,
  Tag,
  Ticket,
  Trash2,
} from 'lucide-react';
import type { TicketReservation } from '../types/hz';
import {
  addDurationHoursIso,
  computeCouponStats,
  formatCouponBenefitLabel,
  formatCouponExpiryPtBr,
  formatCouponRemaining,
  fromDateTimeLocalValue,
  normalizeCouponCode,
  REGULAR_HOMEM_CENTS,
  REGULAR_MULHER_CENTS,
  toDateTimeLocalValue,
  validateCouponInput,
  type CouponDiscountMode,
  type CouponStats,
  type DiscountCoupon,
} from '../utils/coupons';
import type { PeriodFilter, PeriodPreset } from '../utils/promoters';
import { formatBRL } from '../utils/ticketing';

interface CouponsPanelProps {
  coupons: DiscountCoupon[];
  deletedCouponCodes: Set<string>;
  reservations: TicketReservation[];
  onSaveCoupon: (input: {
    code: string;
    discountMode: CouponDiscountMode;
    mulherPriceCents: number;
    homemPriceCents: number;
    percentOff: number;
    validFromIso: string;
    validUntilIso: string;
    description: string;
    active: boolean;
  }) => Promise<void>;
  onToggleCouponActive: (
    code: string,
    currentActive: boolean,
    fallbackCoupon?: DiscountCoupon
  ) => Promise<void>;
  onDeleteCoupon: (code: string) => Promise<void>;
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

const DURATION_PRESETS = [
  { hours: 12, label: '12h' },
  { hours: 24, label: '24h' },
  { hours: 48, label: '48h' },
  { hours: 72, label: '72h' },
  { hours: 168, label: '7 dias' },
];

const PERCENT_PRESETS = [5, 10, 15, 20, 30, 50];

function parseReaisToCents(raw: string): number {
  const normalized = raw.replace(/\s+/g, '').replace(',', '.');
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0) return NaN;
  return Math.round(num * 100);
}

function formatCentsToInputReais(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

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
  if (coupon.status === 'inativo') {
    return {
      label: 'Desativado',
      className: 'border-amber-500/35 bg-amber-500/10 text-amber-300',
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
  coupons,
  deletedCouponCodes,
  reservations,
  onSaveCoupon,
  onToggleCouponActive,
  onDeleteCoupon,
  onSyncPendingPayments,
}: CouponsPanelProps) {
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('todos');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [selectedCouponCode, setSelectedCouponCode] = useState<string | null>(null);

  // Add / Edit Coupon form states
  const [showForm, setShowForm] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [formCode, setFormCode] = useState('');
  const [formDiscountMode, setFormDiscountMode] =
    useState<CouponDiscountMode>('fixed_price');
  const [formMulherReais, setFormMulherReais] = useState('10,00');
  const [formHomemReais, setFormHomemReais] = useState('15,00');
  const [formPercentOff, setFormPercentOff] = useState('10');
  const [formStartLocal, setFormStartLocal] = useState('');
  const [formEndLocal, setFormEndLocal] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);
  const [formFeedback, setFormFeedback] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Row actions & MP sync state
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [confirmDeleteCode, setConfirmDeleteCode] = useState<string | null>(null);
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
    () =>
      computeCouponStats(
        coupons,
        reservations,
        periodFilter,
        new Date(),
        deletedCouponCodes
      ),
    [coupons, reservations, periodFilter, deletedCouponCodes]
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

  const formLivePreview = useMemo(() => {
    const startIso = fromDateTimeLocalValue(formStartLocal);
    const endIso = fromDateTimeLocalValue(formEndLocal);
    if (!startIso || !endIso) return null;

    if (formDiscountMode === 'percent') {
      const pct = Math.max(1, Math.min(95, Math.round(Number(formPercentOff) || 0)));
      if (!pct) return null;
      return formatCouponBenefitLabel({
        code: formCode || 'PREVIEW',
        discountMode: 'percent',
        promoPriceCentsByBatch: {},
        percentOff: pct,
        validFromIso: startIso,
        validUntilIso: endIso,
        description: '',
      });
    }

    const mCents = parseReaisToCents(formMulherReais);
    const hCents = parseReaisToCents(formHomemReais);
    if (!Number.isFinite(mCents) || !Number.isFinite(hCents)) return null;
    return formatCouponBenefitLabel({
      code: formCode || 'PREVIEW',
      discountMode: 'fixed_price',
      promoPriceCentsByBatch: {
        'ingresso-mulher': Math.min(REGULAR_MULHER_CENTS, mCents),
        'ingresso-homem': Math.min(REGULAR_HOMEM_CENTS, hCents),
      },
      percentOff: 0,
      validFromIso: startIso,
      validUntilIso: endIso,
      description: '',
    });
  }, [
    formCode,
    formDiscountMode,
    formMulherReais,
    formHomemReais,
    formPercentOff,
    formStartLocal,
    formEndLocal,
  ]);

  const openCreateForm = () => {
    const nowIso = new Date().toISOString();
    const endIso = addDurationHoursIso(nowIso, 24);
    setEditingCode(null);
    setFormCode('');
    setFormDiscountMode('fixed_price');
    setFormMulherReais('10,00');
    setFormHomemReais('15,00');
    setFormPercentOff('10');
    setFormStartLocal(toDateTimeLocalValue(nowIso));
    setFormEndLocal(toDateTimeLocalValue(endIso));
    setFormActive(true);
    setFormError(null);
    setFormFeedback(null);
    setShowForm(true);
  };

  const openEditForm = (stat: CouponStats) => {
    const source = coupons.find((c) => normalizeCouponCode(c.code) === stat.code);
    const nowIso = new Date().toISOString();
    const startIso = stat.validFromIso || source?.validFromIso || nowIso;
    const endIso =
      stat.validUntilIso || source?.validUntilIso || addDurationHoursIso(startIso, 24);

    setEditingCode(stat.code);
    setFormCode(stat.code);
    setFormDiscountMode(stat.discountMode);
    setFormMulherReais(formatCentsToInputReais(stat.mulherPriceCents ?? 1000));
    setFormHomemReais(formatCentsToInputReais(stat.homemPriceCents ?? 1500));
    setFormPercentOff(String(stat.percentOff > 0 ? stat.percentOff : 10));
    setFormStartLocal(toDateTimeLocalValue(startIso));
    setFormEndLocal(toDateTimeLocalValue(endIso));
    setFormActive(stat.active);
    setFormError(null);
    setFormFeedback(null);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingCode(null);
    setFormError(null);
  };

  const handleApplyDurationShortcut = (hours: number) => {
    const startIso = fromDateTimeLocalValue(formStartLocal) || new Date().toISOString();
    if (!formStartLocal) {
      setFormStartLocal(toDateTimeLocalValue(startIso));
    }
    const endIso = addDurationHoursIso(startIso, hours);
    setFormEndLocal(toDateTimeLocalValue(endIso));
  };

  const handleSaveCouponSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormFeedback(null);

    const startIso = fromDateTimeLocalValue(formStartLocal);
    const endIso = fromDateTimeLocalValue(formEndLocal);
    if (!startIso || !endIso) {
      setFormError('Selecione datas e horários válidos de início e término.');
      return;
    }

    const mulherPriceCents =
      formDiscountMode === 'fixed_price'
        ? parseReaisToCents(formMulherReais)
        : REGULAR_MULHER_CENTS;
    const homemPriceCents =
      formDiscountMode === 'fixed_price'
        ? parseReaisToCents(formHomemReais)
        : REGULAR_HOMEM_CENTS;

    const validation = validateCouponInput(
      {
        code: editingCode ?? formCode,
        discountMode: formDiscountMode,
        mulherPriceCents,
        homemPriceCents,
        percentOff: Number(formPercentOff),
        validFromIso: startIso,
        validUntilIso: endIso,
        active: formActive,
      },
      coupons,
      editingCode ?? undefined
    );

    if (!validation.valid || !validation.cleanCoupon) {
      setFormError(validation.error || 'Dados do cupom inválidos.');
      return;
    }

    setIsSaving(true);
    try {
      await onSaveCoupon(validation.cleanCoupon);
      setFormFeedback(
        editingCode
          ? `Cupom ${validation.cleanCoupon.code} atualizado com sucesso no Firebase.`
          : `Cupom ${validation.cleanCoupon.code} criado e salvo no Firebase.`
      );
      setShowForm(false);
      setEditingCode(null);
    } catch {
      setFormError(
        'Não foi possível salvar o cupom no Firebase. Verifique suas permissões de administrador.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (stat: CouponStats) => {
    const source = coupons.find((c) => normalizeCouponCode(c.code) === stat.code);
    if (!source) return;
    setBusyCode(stat.code);
    setFormFeedback(null);
    try {
      await onToggleCouponActive(stat.code, stat.active, source);
      setFormFeedback(
        `Cupom ${stat.code} ${stat.active ? 'desativado' : 'ativado'} com sucesso.`
      );
    } finally {
      setBusyCode(null);
    }
  };

  const handleConfirmDelete = async (code: string) => {
    setBusyCode(code);
    setFormFeedback(null);
    try {
      await onDeleteCoupon(code);
      setConfirmDeleteCode(null);
      if (selectedCouponCode === code) {
        setSelectedCouponCode(null);
      }
      setFormFeedback(`Cupom ${code} removido com sucesso.`);
    } finally {
      setBusyCode(null);
    }
  };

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
            Adicione ou remova cupons, defina horários de validade e configure descontos
            em tempo real no Firebase.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isSyncingMp}
            onClick={() => void handleSyncMp()}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md border border-white/15 bg-[#0D0D11] px-4 py-2 text-xs font-bold tracking-wider text-white uppercase transition-colors hover:border-[#E11D38] disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[#E11D38] ${isSyncingMp ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            {isSyncingMp ? 'Sincronizando...' : 'Sincronizar Pagamentos MP'}
          </button>

          <button
            type="button"
            data-testid="open-add-coupon-btn"
            onClick={openCreateForm}
            className="hz-crimson-button inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md px-4 py-2 text-xs font-bold tracking-wider text-white uppercase"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Adicionar Cupom
          </button>
        </div>
      </div>

      {syncFeedback && (
        <p className="rounded-md border border-white/15 bg-[#0B0B10] px-4 py-2.5 text-xs text-[#E2E4E9]">
          {syncFeedback}
        </p>
      )}

      {formFeedback && (
        <p className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300">
          {formFeedback}
        </p>
      )}

      {/* Add / Edit Coupon Form */}
      {showForm && (
        <form
          onSubmit={handleSaveCouponSubmit}
          className="hz-card-surface rounded-xl border border-[#E11D38]/40 p-6"
        >
          <div className="flex items-center justify-between border-b border-white/10 pb-4">
            <div>
              <p className="text-[11px] font-semibold tracking-[0.14em] text-[#E11D38] uppercase">
                {editingCode ? 'Editar Cupom' : 'Novo Cupom de Desconto'}
              </p>
              <h3 className="mt-1 font-display text-2xl font-bold text-white uppercase">
                {editingCode
                  ? `Configurar ${editingCode}`
                  : 'Cadastrar Cupom, Horários e Desconto'}
              </h3>
            </div>
            <button
              type="button"
              onClick={closeForm}
              className="rounded-md border border-white/15 px-3 py-1.5 text-xs font-semibold text-[#D1D5DB] hover:border-white/30 hover:text-white"
            >
              Fechar
            </button>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Code & Discount Mode */}
            <div className="space-y-4 lg:col-span-6">
              <div>
                <label
                  htmlFor="coupon-form-code"
                  className="block text-xs font-semibold tracking-wider text-[#D1D5DB] uppercase"
                >
                  Código do Cupom
                </label>
                <input
                  id="coupon-form-code"
                  type="text"
                  value={formCode}
                  disabled={Boolean(editingCode)}
                  onChange={(e) => setFormCode(normalizeCouponCode(e.target.value))}
                  placeholder="Ex.: VIP20, SEXTA10"
                  maxLength={24}
                  className="mt-1.5 min-h-[44px] w-full rounded-md border border-white/15 bg-[#050507] px-3.5 py-2 font-mono text-sm font-bold tracking-wider text-white uppercase focus:border-[#E11D38] focus:outline-none disabled:opacity-60"
                />
                <p className="mt-1 text-[11px] text-[#71717A]">
                  Apenas letras e números sem espaços (2 a 24 caracteres).
                </p>
              </div>

              <div>
                <span className="block text-xs font-semibold tracking-wider text-[#D1D5DB] uppercase">
                  Modelo de Desconto
                </span>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setFormDiscountMode('fixed_price')}
                    className={`min-h-[42px] rounded-md border px-3 py-2 text-xs font-bold uppercase transition-colors ${
                      formDiscountMode === 'fixed_price'
                        ? 'border-[#E11D38] bg-[#E11D38]/15 text-white'
                        : 'border-white/15 bg-[#050507] text-[#9CA3AF] hover:text-white'
                    }`}
                  >
                    Valor Promocional (R$)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormDiscountMode('percent')}
                    className={`min-h-[42px] rounded-md border px-3 py-2 text-xs font-bold uppercase transition-colors ${
                      formDiscountMode === 'percent'
                        ? 'border-[#E11D38] bg-[#E11D38]/15 text-white'
                        : 'border-white/15 bg-[#050507] text-[#9CA3AF] hover:text-white'
                    }`}
                  >
                    Porcentagem (% OFF)
                  </button>
                </div>
              </div>

              {formDiscountMode === 'fixed_price' ? (
                <div className="space-y-3 rounded-lg border border-white/10 bg-[#050507] p-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="coupon-mulher-price"
                        className="block text-xs font-semibold text-[#D1D5DB]"
                      >
                        Valor Mulher (R$)
                      </label>
                      <input
                        id="coupon-mulher-price"
                        type="text"
                        inputMode="decimal"
                        value={formMulherReais}
                        onChange={(e) => setFormMulherReais(e.target.value)}
                        placeholder="10,00"
                        className="mt-1.5 min-h-[42px] w-full rounded-md border border-white/15 bg-[#0B0B10] px-3 py-2 font-mono text-sm font-semibold text-white focus:border-[#E11D38] focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-[#71717A]">
                        Original: R$ 15,00
                      </p>
                    </div>
                    <div>
                      <label
                        htmlFor="coupon-homem-price"
                        className="block text-xs font-semibold text-[#D1D5DB]"
                      >
                        Valor Homem (R$)
                      </label>
                      <input
                        id="coupon-homem-price"
                        type="text"
                        inputMode="decimal"
                        value={formHomemReais}
                        onChange={(e) => setFormHomemReais(e.target.value)}
                        placeholder="15,00"
                        className="mt-1.5 min-h-[42px] w-full rounded-md border border-white/15 bg-[#0B0B10] px-3 py-2 font-mono text-sm font-semibold text-white focus:border-[#E11D38] focus:outline-none"
                      />
                      <p className="mt-1 text-[11px] text-[#71717A]">
                        Original: R$ 20,00
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setFormMulherReais('10,00');
                        setFormHomemReais('15,00');
                      }}
                      className="rounded border border-white/15 bg-[#0B0B10] px-2.5 py-1 text-[11px] font-semibold text-[#D1D5DB] hover:border-[#E11D38] hover:text-white"
                    >
                      Padrão R$ 10 / R$ 15
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormMulherReais('12,00');
                        setFormHomemReais('16,00');
                      }}
                      className="rounded border border-white/15 bg-[#0B0B10] px-2.5 py-1 text-[11px] font-semibold text-[#D1D5DB] hover:border-[#E11D38] hover:text-white"
                    >
                      R$ 12 / R$ 16
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormMulherReais('8,00');
                        setFormHomemReais('12,00');
                      }}
                      className="rounded border border-white/15 bg-[#0B0B10] px-2.5 py-1 text-[11px] font-semibold text-[#D1D5DB] hover:border-[#E11D38] hover:text-white"
                    >
                      R$ 8 / R$ 12
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 rounded-lg border border-white/10 bg-[#050507] p-4">
                  <div>
                    <label
                      htmlFor="coupon-percent-off"
                      className="block text-xs font-semibold text-[#D1D5DB]"
                    >
                      Desconto em ambos ingressos (%)
                    </label>
                    <input
                      id="coupon-percent-off"
                      type="number"
                      min={1}
                      max={95}
                      value={formPercentOff}
                      onChange={(e) => setFormPercentOff(e.target.value)}
                      className="mt-1.5 min-h-[42px] w-full rounded-md border border-white/15 bg-[#0B0B10] px-3 py-2 font-mono text-sm font-semibold text-white focus:border-[#E11D38] focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PERCENT_PRESETS.map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setFormPercentOff(String(pct))}
                        className={`rounded border px-2.5 py-1 font-mono text-xs font-semibold ${
                          Number(formPercentOff) === pct
                            ? 'border-[#E11D38] bg-[#E11D38]/20 text-white'
                            : 'border-white/15 bg-[#0B0B10] text-[#9CA3AF] hover:text-white'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Schedule & Horários */}
            <div className="space-y-4 lg:col-span-6">
              <div className="rounded-lg border border-white/10 bg-[#050507] p-4 space-y-4">
                <p className="text-xs font-semibold tracking-wider text-[#D1D5DB] uppercase">
                  Horários e Validade do Cupom
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="coupon-start-datetime"
                      className="block text-xs font-semibold text-[#D1D5DB]"
                    >
                      Início (Data e Hora)
                    </label>
                    <input
                      id="coupon-start-datetime"
                      type="datetime-local"
                      value={formStartLocal}
                      onChange={(e) => setFormStartLocal(e.target.value)}
                      className="mt-1.5 min-h-[42px] w-full rounded-md border border-white/15 bg-[#0B0B10] px-3 py-2 font-mono text-xs text-white focus:border-[#E11D38] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="coupon-end-datetime"
                      className="block text-xs font-semibold text-[#D1D5DB]"
                    >
                      Término (Data e Hora)
                    </label>
                    <input
                      id="coupon-end-datetime"
                      type="datetime-local"
                      value={formEndLocal}
                      onChange={(e) => setFormEndLocal(e.target.value)}
                      className="mt-1.5 min-h-[42px] w-full rounded-md border border-white/15 bg-[#0B0B10] px-3 py-2 font-mono text-xs text-white focus:border-[#E11D38] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <span className="block text-[11px] font-semibold text-[#9CA3AF]">
                    Atalhos de duração (calcula o término a partir do início):
                  </span>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {DURATION_PRESETS.map((preset) => (
                      <button
                        key={preset.hours}
                        type="button"
                        onClick={() => handleApplyDurationShortcut(preset.hours)}
                        className="rounded border border-white/15 bg-[#0B0B10] px-2.5 py-1.5 font-mono text-xs font-semibold text-[#D1D5DB] transition-colors hover:border-[#E11D38] hover:text-white"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {formLivePreview && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">
                  <span className="font-semibold uppercase tracking-wider">
                    Prévia no checkout:
                  </span>{' '}
                  <span className="font-mono font-bold text-white">
                    {formLivePreview}
                  </span>
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[#D1D5DB]">
                <input
                  type="checkbox"
                  checked={formActive}
                  onChange={(e) => setFormActive(e.target.checked)}
                  className="h-4 w-4 rounded border-white/20 bg-[#050507] accent-[#E11D38]"
                />
                <span>Cupom ativo para aplicação imediata no checkout</span>
              </label>
            </div>
          </div>

          {formError && (
            <p
              role="alert"
              className="mt-4 rounded-md border border-[#E11D38]/40 bg-[#E11D38]/10 px-3.5 py-2.5 text-xs text-[#FDA4AF]"
            >
              {formError}
            </p>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-white/10 pt-4">
            <button
              type="button"
              onClick={closeForm}
              className="min-h-[42px] rounded-md border border-white/15 bg-[#050507] px-4 py-2 text-xs font-semibold text-[#D1D5DB] uppercase hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="hz-crimson-button inline-flex min-h-[42px] items-center justify-center gap-2 rounded-md px-5 py-2 text-xs font-bold tracking-wider text-white uppercase disabled:opacity-60"
            >
              {isSaving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Salvando...
                </>
              ) : editingCode ? (
                'Salvar Alterações'
              ) : (
                'Criar e Ativar Cupom'
              )}
            </button>
          </div>
        </form>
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-5 py-4">
          <h3 className="font-display text-xl font-bold text-white uppercase">
            Cupons Cadastrados e Desempenho
          </h3>
          <span className="text-xs text-[#9CA3AF]">
            Contagem oficial apenas de pedidos pagos/validados
          </span>
        </div>

        {couponStatsList.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm text-[#D1D5DB]">
              Nenhum cupom cadastrado no momento.
            </p>
            <p className="mt-1 text-xs text-[#9CA3AF]">
              Clique em &ldquo;Adicionar Cupom&rdquo; acima para criar um cupom com
              horário de validade e desconto personalizado.
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[920px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 text-xs tracking-wider text-[#9CA3AF] uppercase">
                <th className="px-4 py-3 font-semibold">Cupom e Desconto</th>
                <th className="px-4 py-3 font-semibold">Horário & Status</th>
                <th className="px-4 py-3 text-right font-semibold">Ingressos Pagos</th>
                <th className="px-4 py-3 text-right font-semibold">Pend. / Cancel.</th>
                <th className="px-4 py-3 text-right font-semibold">Desconto Pago</th>
                <th className="px-4 py-3 text-right font-semibold">Receita Paga</th>
                <th className="px-4 py-3 text-right font-semibold">Gerenciar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {couponStatsList.map((coupon) => {
                const badge = renderCouponStatusBadge(coupon);
                const isBusy = busyCode === coupon.code;
                const isConfirmingDelete = confirmDeleteCode === coupon.code;
                const canManage = coupon.status !== 'historico';

                return (
                  <tr key={coupon.code} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3.5">
                      <span className="inline-block rounded border border-[#E11D38]/40 bg-[#E11D38]/12 px-2.5 py-0.5 font-mono text-xs font-bold tracking-wider text-white">
                        {coupon.code}
                      </span>
                      <p className="mt-1 text-xs text-[#9CA3AF]">
                        {coupon.mulherPriceCents !== undefined &&
                        coupon.homemPriceCents !== undefined
                          ? coupon.discountMode === 'percent' && coupon.percentOff > 0
                            ? `${coupon.percentOff}% OFF · Mulher ${formatBRL(coupon.mulherPriceCents)} · Homem ${formatBRL(coupon.homemPriceCents)}`
                            : `Mulher ${formatBRL(coupon.mulherPriceCents)} · Homem ${formatBRL(coupon.homemPriceCents)}`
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
                      <span className="text-[#FDA4AF]">
                        {coupon.cancelledPaymentsCount}
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-xs font-semibold text-[#D1D5DB] tabular-nums">
                      {formatBRL(coupon.paidDiscountCents)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold text-white tabular-nums">
                      {formatBRL(coupon.paidRevenueCents)}
                    </td>
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSelectedCouponCode(coupon.code)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded border border-white/15 bg-[#121218] px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:border-[#E11D38]"
                        >
                          <Eye className="h-3.5 w-3.5 text-[#E11D38]" aria-hidden="true" />
                          Pedidos ({coupon.ordersCount})
                        </button>

                        {canManage && (
                          <>
                            <button
                              type="button"
                              aria-label={`Editar cupom ${coupon.code}`}
                              disabled={isBusy}
                              onClick={() => openEditForm(coupon)}
                              className="inline-flex h-[34px] w-[34px] items-center justify-center rounded border border-white/15 bg-[#121218] text-[#D1D5DB] transition-colors hover:border-[#E11D38] hover:text-white disabled:opacity-50"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>

                            <button
                              type="button"
                              aria-label={
                                coupon.active
                                  ? `Desativar cupom ${coupon.code}`
                                  : `Ativar cupom ${coupon.code}`
                              }
                              disabled={isBusy}
                              onClick={() => void handleToggleActive(coupon)}
                              className={`inline-flex h-[34px] w-[34px] items-center justify-center rounded border transition-colors disabled:opacity-50 ${
                                coupon.active
                                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                  : 'border-amber-500/35 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                              }`}
                            >
                              <Power className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>

                            {isConfirmingDelete ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleConfirmDelete(coupon.code)}
                                  className="min-h-[34px] rounded border border-[#E11D38] bg-[#E11D38] px-2.5 py-1 text-[11px] font-bold text-white uppercase disabled:opacity-60"
                                >
                                  Remover
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteCode(null)}
                                  className="min-h-[34px] rounded border border-white/15 px-2 py-1 text-[11px] text-[#9CA3AF] hover:text-white"
                                >
                                  Não
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Remover cupom ${coupon.code}`}
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteCode(coupon.code)}
                                className="inline-flex h-[34px] w-[34px] items-center justify-center rounded border border-white/15 bg-[#121218] text-[#9CA3AF] transition-colors hover:border-[#E11D38] hover:text-[#FDA4AF] disabled:opacity-50"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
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
