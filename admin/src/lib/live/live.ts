// The live state of a branch (data-model §3): what GET /live answers for the dashboard, plus
// today's tickets read from GET /tickets. Each read of /live replaces it (Principle III).
import type { Asset, Display, EffectiveSettings, EffectiveTexts, Live, Ticket } from '$lib/api/types';

export interface LiveData {
  serverTime: string;
  branch: Live['branch'];
  services: Live['services'];
  priorityCategories: Live['priorityCategories'];
  counters: Live['counters'];
  queues: Live['queues'];
  recentCalls: Live['recentCalls'];
  settings: EffectiveSettings;
  texts: EffectiveTexts;
  assets: Asset[];
  displays: Display[];
  /** Today's tickets by id: not in /live, read from GET /tickets when `tickets` is named. */
  tickets: Map<string, Ticket>;
  /** Today's tickets have been read at least once since the branch was selected. */
  ticketsLoaded: boolean;
}

/** The state from a /live answer; today's tickets stay until they are read again. */
export function fromLive(l: Live, previous?: Pick<LiveData, 'tickets' | 'ticketsLoaded'> | null): LiveData {
  return {
    serverTime: l.serverTime,
    branch: l.branch,
    services: l.services,
    priorityCategories: l.priorityCategories,
    counters: l.counters,
    queues: l.queues,
    recentCalls: l.recentCalls,
    settings: l.settings as EffectiveSettings,
    texts: l.texts as EffectiveTexts,
    assets: l.assets as Asset[],
    displays: (l.displays ?? []) as Display[],
    tickets: previous?.tickets ?? new Map(),
    ticketsLoaded: previous?.ticketsLoaded ?? false,
  };
}
