// The sample announcement of an uploaded voice pack (data-model §10, research R14): download the
// zip, read pack.json, and list the clips of the sample call in the pack's language.
import { api, call } from '$lib/api/client';
import { callClips, parsePack, type VoicePack } from './sequence';
import { unzip } from './unzip';

export interface Sample {
  pack: VoicePack;
  ticket: string;
  counter: number;
  /** Clip file names, in the order they are played. */
  clips: string[];
  /** Parts of the call the pack has no recording for (skipped, as on the TV). */
  missing: string[];
  files: Map<string, Uint8Array>;
}

/** Why a sample cannot be built: `unreadable` zip or no usable `pack.json`. */
export class SampleError extends Error {
  constructor(readonly reason: 'unreadable' | 'no_pack') {
    super(reason);
    this.name = 'SampleError';
  }
}

/** The sample call built from the files of a pack. */
export function sampleFrom(files: Map<string, Uint8Array>, sampleCall: { ticket: string; counter: number }): Sample {
  const raw = files.get('pack.json');
  let json: unknown = null;
  try {
    json = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
  } catch {
    /* no pack */
  }
  const pack = parsePack(json);
  if (!pack) throw new SampleError('no_pack');
  const { clips, missing } = callClips(pack, sampleCall.ticket, sampleCall.counter, (f) => files.has(f));
  return { pack, ...sampleCall, clips, missing, files };
}

/** Download a voice pack and build its sample. Throws `ApiError` or `SampleError`. */
export async function loadSample(assetId: string, sampleCall: { ticket: string; counter: number }): Promise<Sample> {
  const data = await call(api.GET('/assets/{assetId}/file', { params: { path: { assetId } }, parseAs: 'arrayBuffer' }));
  let files: Map<string, Uint8Array>;
  try {
    files = await unzip(data as ArrayBuffer);
  } catch {
    throw new SampleError('unreadable');
  }
  return sampleFrom(files, sampleCall);
}
