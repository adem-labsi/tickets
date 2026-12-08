// Short names for the contract types generated from contracts/ (see scripts/gen-types.mjs).
import type { components } from './generated/openapi';
import type * as WS from './generated/ws';

export type Schemas = components['schemas'];

export type Id = Schemas['Id'];
export type Role = Schemas['Role'];
export type Lang = Schemas['Lang'];
export type I18nText = Schemas['I18nText'];
export type User = Schemas['User'];
export type Branch = Schemas['Branch'];
export type Service = Schemas['Service'];
export type Counter = Schemas['Counter'];
export type Ticket = Schemas['Ticket'];
export type QueueSummary = Schemas['QueueSummary'];
export type Asset = Schemas['Asset'];
export type AssetKind = Schemas['AssetKind'];
export type AssetReference = Schemas['AssetReference'];
export type Display = Schemas['Display'];
export type DisplayCommandName = Schemas['DisplayCommandName'];
export type Ad = Schemas['Ad'];
export type AdKind = Schemas['AdKind'];
export type Playlist = Schemas['Playlist'];
export type PlaylistItem = Schemas['PlaylistItem'];
export type PlaylistSchedule = Schemas['PlaylistSchedule'];
export type SettingDefinition = Schemas['SettingDefinition'];
export type SettingType = Schemas['SettingType'];
export type SettingScope = Schemas['SettingScope'];
export type SettingValue = Schemas['SettingValue'];
export type ValidationIssue = Schemas['ValidationIssue'];
export type ValidationIssueCode = Schemas['ValidationIssueCode'];
export type EffectiveSettings = Schemas['EffectiveSettings'];
export type EffectiveTexts = Schemas['EffectiveTexts'];
export type TextDefinition = Schemas['TextDefinition'];
export type TextOverride = Schemas['TextOverride'];
export type TextScope = Schemas['TextScope'];
export type I18nTextPartial = Schemas['I18nTextPartial'];
export type FullText = Schemas['FullText'];
export type StatsSummary = Schemas['StatsSummary'];
export type StatsMetric = Schemas['StatsMetric'];
export type StatsSeries = Schemas['StatsSeries'];
export type StatsBreakdownRow = Schemas['StatsBreakdownRow'];
export type AuditEntry = Schemas['AuditEntry'];

export type ServerMessage = WS.BankQueueWebSocketProtocolV1;
export type ClientMessage = WS.ClientMessage;
export type Snapshot = WS.Snapshot;
export type MessageOf<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;
