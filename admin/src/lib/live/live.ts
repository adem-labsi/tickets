// The live state of a branch (data-model §3): what GET /live answers for the dashboard, plus
// today's tickets read from GET /tickets. Each read of /live replaces it (Principle III).
import type { asset, display, effective_settings, effective_texts, live, ticket_t } from '$lib/api/types';

export interface live_data {
  server_time: string;
  branch: live['branch'];
  services: live['services'];
  priority_categories: live['priority_categories'];
  counters: live['counters'];
  queues: live['queues'];
  recent_calls: live['recent_calls'];
  settings: effective_settings;
  texts: effective_texts;
  assets: asset[];
  displays: display[];
  /** Today's tickets by id: not in /live, read from GET /tickets when `tickets` is named. */
  tickets: Map<number, ticket_t>;
  /** Today's tickets have been read at least once since the branch was selected. */
  tickets_loaded: boolean;
}

/** The state from a /live answer; today's tickets stay until they are read again. */
export function from_live(l: live, previous?: Pick<live_data, 'tickets' | 'tickets_loaded'> | null): live_data {
  return {
    server_time: l.server_time,
    branch: l.branch,
    services: l.services,
    priority_categories: l.priority_categories,
    counters: l.counters,
    queues: l.queues,
    recent_calls: l.recent_calls,
    settings: l.settings as effective_settings,
    texts: l.texts as effective_texts,
    assets: l.assets as asset[],
    displays: (l.displays ?? []) as display[],
    tickets: previous?.tickets ?? new Map(),
    tickets_loaded: previous?.tickets_loaded ?? false,
  };
}
