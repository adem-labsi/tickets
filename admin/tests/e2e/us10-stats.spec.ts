// US10: on the mock's generated history, a period's key figures, a chart over time, a
// breakdown and the export file. Per-agent figures and the agent column are for bank admins.
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { addDays, periodBounds, presetPeriod } from '../../src/lib/stats/query';
import { expect, loginAs, test } from './fixtures';

const TZ = 'Africa/Algiers';

async function serverNow(page: Page): Promise<number> {
  const h = await (await page.request.get('/api/v1/health')).json();
  return Date.parse(h.serverTime);
}

/** The server's own figures for a period, to compare with the page. */
async function summary(page: Page, period: { from: string; to: string }, branchId?: string) {
  const params = new URLSearchParams({ ...periodBounds(period, TZ), ...(branchId ? { branchId } : {}) });
  return (await page.request.get(`/api/v1/stats/summary?${params}`)).json();
}

async function download(page: Page, format: 'xlsx' | 'csv') {
  await page.locator('select[name=format]').selectOption(format);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('stats-export').click()]);
  const bytes = await readFile((await file.path())!);
  return { name: file.suggestedFilename(), bytes };
}

test('a manager measures their branch, without per-agent figures', async ({ page }) => {
  await loginAs(page, 'manager');
  const period = presetPeriod('last7', await serverNow(page), TZ);
  const expected = await summary(page, period, 'br_central');
  expect(expected.issued).toBeGreaterThan(0);

  const started = Date.now();
  await page.goto('stats?branch=br_central');
  const issued = page.locator('[data-testid=stats-summary] [data-figure=issued]');
  await expect(issued).toHaveAttribute('data-value', String(expected.issued), { timeout: 3000 });
  expect(Date.now() - started).toBeLessThan(3000); // US10 AS1
  await expect(page.locator('[data-figure=served]')).toHaveAttribute('data-value', String(expected.served));
  await expect(page.locator('input[name=from]')).toHaveValue(period.from);
  await expect(page.locator('input[name=to]')).toHaveValue(period.to);
  // One branch only: no "all branches" choice.
  await expect(page.locator('select[name=scope]')).toHaveCount(0);

  // A chart over time, one point per day, and the same numbers as a table.
  await expect(page.getByTestId('stats-chart').locator('svg')).toBeVisible();
  expect(await page.getByTestId('stats-chart').locator('tbody tr').count()).toBeGreaterThanOrEqual(7);
  await page.locator('select[name=metric]').selectOption('avgWaitSec');
  await expect(page.getByTestId('stats-chart')).toHaveAttribute('data-metric', 'avgWaitSec');

  // Breakdowns: by service, then by hour of day. No per-agent breakdown (US10 AS3).
  const by = page.locator('select[name=by]');
  const offered = await by.locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  expect(offered).toEqual(['service', 'counter', 'hourOfDay']);
  await expect(page.locator('[data-testid=stats-breakdown] tr[data-key=svc_cash]')).toBeVisible();
  await by.selectOption('hourOfDay');
  await expect(page.locator('[data-testid=stats-breakdown] tr[data-key="09"]')).toBeVisible();

  // Export: Excel by default, CSV on request, named after the period; no agent column.
  await expect(page.locator('select[name=format]')).toHaveValue('xlsx');
  const xlsx = await download(page, 'xlsx');
  expect(xlsx.name).toBe(`tickets-${period.from}-${period.to}.xlsx`);
  expect(xlsx.bytes.subarray(0, 2).toString()).toBe('PK');
  const csv = await download(page, 'csv');
  expect(csv.name).toBe(`tickets-${period.from}-${period.to}.csv`);
  const header = csv.bytes.toString('utf8').replace(/^﻿/, '').split(/\r?\n/)[0]!.split(',');
  expect(header).toContain('number');
  expect(header).not.toContain('agent');
});

test('a bank admin sees all branches, by branch and by agent', async ({ page }) => {
  await loginAs(page, 'admin');
  const period = presetPeriod('last7', await serverNow(page), TZ);
  const central = await summary(page, period, 'br_central');
  const all = await summary(page, period);
  expect(all.issued).toBeGreaterThan(central.issued);

  await page.goto('stats?branch=br_central');
  const issued = page.locator('[data-testid=stats-summary] [data-figure=issued]');
  await expect(issued).toHaveAttribute('data-value', String(central.issued));

  // No branch chosen: the figures cover every branch and break down by branch (US10 AS2).
  await page.locator('select[name=scope]').selectOption('all');
  await expect(page).toHaveURL(/scope=all/);
  await expect(issued).toHaveAttribute('data-value', String(all.issued));
  const by = page.locator('select[name=by]');
  await expect(by).toHaveValue('branch');
  await expect(page.locator('[data-testid=stats-breakdown] tr[data-key=br_central]')).toBeVisible();
  await expect(page.locator('[data-testid=stats-breakdown] tr[data-key=br_east]')).toBeVisible();

  await by.selectOption('agent');
  await expect(page.locator('[data-testid=stats-breakdown] tbody tr').first()).toBeVisible();
  await expect(page.locator('[data-testid=stats-breakdown] tr[data-key]')).not.toHaveCount(0);

  // One day with history (the mock has none on Fridays and Saturdays): the chart counts per hour.
  let day = period.to;
  while ((await summary(page, { from: day, to: day })).issued === 0) day = addDays(day, -1);
  await page.locator('input[name=from]').fill(day);
  await page.locator('input[name=to]').fill(day);
  await expect(page.locator('select[name=preset]')).toHaveValue(day === period.to ? 'today' : day === addDays(period.to, -1) ? 'yesterday' : 'custom');
  await expect(page.getByTestId('stats-chart')).toHaveAttribute('data-interval', 'hour');
  expect(await page.getByTestId('stats-chart').locator('tbody tr').count()).toBe(24);

  const csv = await download(page, 'csv');
  const header = csv.bytes.toString('utf8').replace(/^﻿/, '').split(/\r?\n/)[0]!.split(',');
  expect(header).toContain('agent');
});

test('a period without tickets says there is no data', async ({ page }) => {
  await loginAs(page, 'manager');
  const day = addDays(presetPeriod('today', await serverNow(page), TZ).from, -60);
  await page.goto('stats?branch=br_central');
  await expect(page.locator('[data-figure=issued]')).toBeVisible();

  await page.locator('input[name=from]').fill(day);
  await page.locator('input[name=to]').fill(day);
  await expect(page.getByTestId('stats-empty')).toBeVisible();
  await expect(page.getByTestId('stats-summary')).toHaveCount(0);
  await expect(page.getByTestId('stats-chart')).toHaveCount(0);
  await expect(page.getByTestId('stats-breakdown')).toHaveCount(0);

  // A period that ends before it starts is refused before any call.
  await page.locator('input[name=from]').fill(addDays(day, 2));
  await expect(page.getByTestId('stats-period-error')).toBeVisible();
});
