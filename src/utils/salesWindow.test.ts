import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatSalesRemainingLabel,
  getTicketSalesRemainingMs,
  isTicketSalesClosed,
  TICKET_SALES_CLOSE_MS,
  TICKET_SALES_CLOSED_MESSAGE,
} from './salesWindow';

test('keeps online ticket sales open before 14:00 BRT on 12/12/2026 and closes at/after 14:00 BRT', () => {
  assert.equal(TICKET_SALES_CLOSE_MS, Date.parse('2026-12-12T17:00:00.000Z'));

  const beforeMs = Date.parse('2026-12-12T16:59:59.000Z'); // 13:59:59 BRT
  assert.equal(isTicketSalesClosed(beforeMs), false);
  assert.equal(getTicketSalesRemainingMs(beforeMs), 1000);
  assert.equal(formatSalesRemainingLabel(beforeMs), '1min');

  const exactMs = Date.parse('2026-12-12T17:00:00.000Z'); // 14:00:00 BRT
  assert.equal(isTicketSalesClosed(exactMs), true);
  assert.equal(getTicketSalesRemainingMs(exactMs), 0);

  const afterMs = Date.parse('2026-12-12T18:30:00.000Z'); // 15:30:00 BRT
  assert.equal(isTicketSalesClosed(afterMs), true);
  assert.match(TICKET_SALES_CLOSED_MESSAGE, /somente pix na portaria/i);
  assert.match(TICKET_SALES_CLOSED_MESSAGE, /nome na lista/i);
});

test('formats remaining hours and minutes cleanly before 14:00 cutoff', () => {
  const twoHoursLeft = TICKET_SALES_CLOSE_MS - (2 * 60 + 15) * 60_000;
  assert.equal(formatSalesRemainingLabel(twoHoursLeft), '2h 15min');

  const exactHour = TICKET_SALES_CLOSE_MS - 3 * 3600_000;
  assert.equal(formatSalesRemainingLabel(exactHour), '3h');
});
