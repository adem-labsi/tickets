// What every setting field component receives (research R8): one component per `setting_type`,
// chosen by `index.ts`. The row around it (label, help, source, "use the level above", the
// error at the setting's own key) is `SettingRow.svelte`; a field shows the errors of the
// parts under its key (`<key>.fr`, `<key>.<day>.<range>`, `<key>.<index>.date`).
import type { asset, setting_definition } from '$lib/api/types';

export interface setting_field_props {
  def: setting_definition;
  value: unknown;
  /** Replace the whole value (the form checks it at once). */
  set: (value: unknown) => void;
  readonly: boolean;
  /** Id of the main control (the row's label points to it). */
  id: string;
  /** Ids of the row's help and error, for the main control. */
  describedby?: string;
  /** The value at the setting's own key is wrong. */
  invalid: boolean;
  /** Text of the error at a path under the key, if any. */
  error_text: (path: string) => string | undefined;
  /** The bank's assets (asset settings). */
  assets: asset[];
}
