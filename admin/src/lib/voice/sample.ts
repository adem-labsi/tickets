// The sample announcement of an uploaded voice pack (data-model §10, research R14): download the
// zip, read pack.json, and list the clips of the sample call in the pack's language.
import { api, call } from '$lib/api/client';
import { call_clips, parse_pack, type voice_pack } from './sequence';
import { unzip } from './unzip';

export interface sample {
  pack: voice_pack;
  ticket: string;
  counter: number;
  /** Clip file names, in the order they are played. */
  clips: string[];
  /** Parts of the call the pack has no recording for (skipped, as on the TV). */
  missing: string[];
  files: Map<string, Uint8Array>;
}

/** Why a sample cannot be built: `unreadable` zip or no usable `pack.json`. */
export class sample_error extends Error {
  constructor(readonly reason: 'unreadable' | 'no_pack') {
    super(reason);
    this.name = 'sample_error';
  }
}

/** The sample call built from the files of a pack. */
export function sample_from(files: Map<string, Uint8Array>, sample_call: { ticket: string; counter: number }): sample {
  const raw = files.get('pack.json');
  let json: unknown = null;
  try {
    json = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
  } catch {
    /* no pack */
  }
  const pack = parse_pack(json);
  if (!pack) throw new sample_error('no_pack');
  const { clips, missing } = call_clips(pack, sample_call.ticket, sample_call.counter, (f) => files.has(f));
  return { pack, ...sample_call, clips, missing, files };
}

/** Download a voice pack and build its sample. Throws `api_error` or `sample_error`. */
export async function load_sample(asset_id: number, sample_call: { ticket: string; counter: number }): Promise<sample> {
  const data = await call(api.GET('/assets/{asset_id}/file', { params: { path: { asset_id } }, parseAs: 'arrayBuffer' }));
  let files: Map<string, Uint8Array>;
  try {
    files = await unzip(data as ArrayBuffer);
  } catch {
    throw new sample_error('unreadable');
  }
  return sample_from(files, sample_call);
}
