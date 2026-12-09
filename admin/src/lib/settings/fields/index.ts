// `setting_type` → field component (research R8). A new setting in settings.json needs no
// dashboard change as long as its type is one of these twelve.
import type { Component } from 'svelte';
import type { setting_type } from '$lib/api/types';
import AssetField from './AssetField.svelte';
import BooleanField from './BooleanField.svelte';
import ColorField from './ColorField.svelte';
import EnumField from './EnumField.svelte';
import EnumListField from './EnumListField.svelte';
import HolidaysField from './HolidaysField.svelte';
import I18nTextField from './I18nTextField.svelte';
import NumberField from './NumberField.svelte';
import QrContentField from './QrContentField.svelte';
import StringField from './StringField.svelte';
import TicketBlocksField from './TicketBlocksField.svelte';
import TimeField from './TimeField.svelte';
import WeeklyHoursField from './WeeklyHoursField.svelte';
import type { setting_field_props } from './types';

export type { setting_field_props };

export const FIELDS: Record<setting_type, Component<setting_field_props>> = {
  boolean: BooleanField,
  integer: NumberField,
  number: NumberField,
  string: StringField,
  enum: EnumField,
  enumList: EnumListField,
  i18nText: I18nTextField,
  color: ColorField,
  time: TimeField,
  weeklyHours: WeeklyHoursField,
  holidays: HolidaysField,
  asset: AssetField,
};

/**
 * Settings whose value has more meaning than its type says get their own control (US7). The
 * value and its checks stay those of the type.
 */
export const BY_KEY: Readonly<Record<string, Component<setting_field_props>>> = {
  'ticket.fields': TicketBlocksField,
  'ticket.qr_content': QrContentField,
};

/** The control of a setting: its own if it has one, else the one of its type. */
export const field_of = (def: { key: string; type: setting_type }): Component<setting_field_props> => BY_KEY[def.key] ?? FIELDS[def.type];

/** Types whose control is a group of inputs (the row's label names the group, not one input). */
export const GROUPED: ReadonlySet<setting_type> = new Set(['enumList', 'i18nText', 'weeklyHours', 'holidays']);
