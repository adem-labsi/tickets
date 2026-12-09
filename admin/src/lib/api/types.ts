// Short names for the contract types generated from contracts/ (see scripts/gen-types.mjs).
import type { components } from './generated/openapi';
import type * as EV from './generated/events';

export type schemas = components['schemas'];

export type id = schemas['id'];
export type role = schemas['role'];
export type lang = schemas['lang'];
export type i18n_text = schemas['i18n_text'];
export type user = schemas['user'];
export type branch_t = schemas['branch'];
export type service = schemas['service'];
export type counter = schemas['counter'];
export type ticket_t = schemas['ticket'];
export type queue_summary = schemas['queue_summary'];
export type asset = schemas['asset'];
export type asset_kind = schemas['asset_kind'];
export type asset_reference = schemas['asset_reference'];
export type display = schemas['display'];
export type display_command_name = schemas['display_command_name'];
export type ad = schemas['ad'];
export type ad_kind = schemas['ad_kind'];
export type playlist = schemas['playlist'];
export type playlist_item = schemas['playlist_item'];
export type playlist_schedule = schemas['playlist_schedule'];
export type setting_definition = schemas['setting_definition'];
export type setting_type = schemas['setting_type'];
export type setting_scope = schemas['setting_scope'];
export type setting_value = schemas['setting_value'];
export type validation_issue = schemas['validation_issue'];
export type validation_issue_code = schemas['validation_issue_code'];
export type effective_settings = schemas['effective_settings'];
export type effective_texts = schemas['effective_texts'];
export type text_definition = schemas['text_definition'];
export type text_override = schemas['text_override'];
export type text_scope = schemas['text_scope'];
export type i18n_text_partial = schemas['i18n_text_partial'];
export type full_text = schemas['full_text'];
export type stats_summary = schemas['stats_summary'];
export type stats_metric = schemas['stats_metric'];
export type stats_series = schemas['stats_series'];
export type stats_breakdown_row = schemas['stats_breakdown_row'];
export type audit_entry = schemas['audit_entry'];

/** Name of an event on GET /events: the table that changed. */
export type event_name = EV.event_name;
/** What GET /live answers. */
export type live = EV.live;
export type pending_command = EV.pending_command;
