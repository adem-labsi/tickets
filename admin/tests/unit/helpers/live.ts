import type { live, ticket_t } from '../../../src/lib/api/types';

/** A /live answer for the dashboard of br_central. */
export const live_data = (over: Partial<live> = {}): live =>
  ({
    server_time: '2026-12-08T09:00:00Z',
    branch: { id: 'br_central', code: 'AG-001', name: { fr: 'Centrale' }, timezone: 'Africa/Algiers', active: true },
    services: [],
    priority_categories: [],
    counters: [],
    queues: [],
    recent_calls: [],
    settings: { 'ui.default_language': 'fr', 'theme.primary': '#000000' },
    texts: {},
    assets: [],
    displays: [],
    ...over,
  }) as live;

export const ticket = (over: Partial<ticket_t> = {}): ticket_t => ({
  id: 'tk_1',
  branch_id: 'br_central',
  number: 'A001',
  service_id: 'svc_a',
  seq: 1,
  priority_category_id: null,
  status: 'waiting',
  issued_at: '2026-12-08T09:00:00Z',
  called_at: null,
  serving_at: null,
  finished_at: null,
  counter_id: null,
  agent_user_id: null,
  recall_count: 0,
  miss_count: 0,
  grace_until: null,
  transferred_from_service_id: null,
  position: 1,
  estimated_wait_sec: 120,
  ...over,
});
