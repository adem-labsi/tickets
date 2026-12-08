import type { ServerMessage, Snapshot } from '../../../src/lib/api/types';

export const snapshotData = (over: Partial<Snapshot> = {}): Snapshot =>
  ({
    lastEventId: 10,
    serverTime: '2026-12-08T09:00:00Z',
    branch: { id: 'br_central', code: 'AG-001', name: { fr: 'Centrale' }, timezone: 'Africa/Algiers', active: true },
    services: [],
    priorityCategories: [],
    counters: [],
    queues: [],
    recentCalls: [],
    settings: { 'ui.defaultLanguage': 'fr', 'theme.primary': '#000000' },
    texts: {},
    assets: [],
    displays: [],
    ...over,
  }) as Snapshot;

export const msg = (m: object) => ({ v: 1, ts: '2026-12-08T09:00:01Z', branchId: 'br_central', ...m }) as unknown as ServerMessage;
export const snap = (over: Partial<Snapshot> = {}) => msg({ type: 'snapshot', data: snapshotData(over) });

