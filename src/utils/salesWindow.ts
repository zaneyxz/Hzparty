// Fechamento oficial das vendas online: 12/12/2026 às 14:00 (Horário de Brasília, BRT / UTC-03:00)
export const TICKET_SALES_CLOSE_ISO = '2026-12-12T14:00:00-03:00';
export const TICKET_SALES_CLOSE_MS = Date.parse(TICKET_SALES_CLOSE_ISO);

export const TICKET_SALES_CLOSED_MESSAGE =
  'Vendas online encerradas às 14:00. Somente Pix na portaria e nome na lista será mais barato.';

export function isTicketSalesClosed(nowMs: number = Date.now()): boolean {
  return nowMs >= TICKET_SALES_CLOSE_MS;
}

export function getTicketSalesRemainingMs(nowMs: number = Date.now()): number {
  return Math.max(0, TICKET_SALES_CLOSE_MS - nowMs);
}

export function formatSalesRemainingLabel(nowMs: number = Date.now()): string {
  const remainingMs = getTicketSalesRemainingMs(nowMs);
  if (remainingMs <= 0) return '0min';
  const totalMinutes = Math.max(1, Math.ceil(remainingMs / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) {
    return `${minutes}min`;
  }
  if (minutes === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${String(minutes).padStart(2, '0')}min`;
}
