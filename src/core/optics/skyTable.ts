/**
 * The sky table file, `public/data/sky-<id>.bin` (written by the pipeline:
 * orrery_pipeline/data/sky.py, which documents the method): one per catalogue atmosphere,
 * holding multiple scattering and the ozone air mass on a grid (`SkyTable`,
 * core/optics/atmosphere.ts).
 *
 * Format (version 1, little-endian):
 *
 *     offset 0   magic  "ORSK"
 *            4   u16    version = 1
 *            6   u16    number of parameters P
 *            8   u32    width W (samples in μ)
 *           12   u32    height H (samples in h)
 *           16   f64[P] the catalogue values the table was built from (SKY_TABLE_PARAMETERS)
 *       16 + 8P  f32[W·H·4]  RGBA samples, row by row from h = 0
 */

import type { AtmosphereInputs, SkyTable } from './atmosphere';

/** The parameters recorded in the file, in order. */
export const SKY_TABLE_PARAMETERS = [
  'radiusKm',
  'topKm',
  'sunAngularRadius',
  'groundAlbedo',
  'rayleighDepthR',
  'rayleighDepthG',
  'rayleighDepthB',
  'rayleighScaleHeightKm',
  'mieDepthR',
  'mieDepthG',
  'mieDepthB',
  'mieSingleScatteringAlbedo',
  'mieAsymmetry',
  'mieScaleHeightKm',
  'ozoneDepthR',
  'ozoneDepthG',
  'ozoneDepthB',
  'ozoneCentreKm',
  'ozoneHalfWidthKm',
] as const;

export interface SkyTableFile {
  /** In SKY_TABLE_PARAMETERS order. */
  readonly parameters: readonly number[];
  readonly table: SkyTable;
}

/** Read a sky table file; throws on anything but a well-formed version 1 file. */
export function parseSkyTable(buf: ArrayBuffer): SkyTableFile {
  if (buf.byteLength < 16) throw new Error('Not a sky table');
  const view = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== 'ORSK') throw new Error('Not a sky table');
  const version = view.getUint16(4, true);
  if (version !== 1) throw new Error(`Sky table version ${version}`);
  const count = view.getUint16(6, true);
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  if (count !== SKY_TABLE_PARAMETERS.length || width < 2 || height < 2) {
    throw new Error('Unexpected sky table layout');
  }
  const start = 16 + 8 * count;
  if (buf.byteLength !== start + width * height * 16) {
    throw new Error('Sky table size does not match its header');
  }
  const parameters = Array.from({ length: count }, (_, i) => view.getFloat64(16 + 8 * i, true));
  // A copy, aligned and in the platform's byte order (all current platforms are little-endian).
  const data = new Float32Array(buf.slice(start));
  return { parameters, table: { width, height, data } };
}

/**
 * The parameters a table built for this atmosphere must record, as the pipeline derives them
 * from the catalogue (atmo_from_catalogue): a table whose parameters differ is stale.
 */
export function skyTableParameters(
  inputs: AtmosphereInputs,
  groundAlbedo: number,
  radiusKm: number,
  topKm: number,
  sunAngularRadius: number,
): number[] {
  const m = inputs.mie;
  const o = inputs.ozone;
  return [
    radiusKm,
    topKm,
    sunAngularRadius,
    groundAlbedo,
    ...inputs.rayleighOpticalDepth,
    inputs.rayleighScaleHeightKm,
    ...(m ? m.opticalDepth : [0, 0, 0]),
    m?.singleScatteringAlbedo ?? 0,
    m?.asymmetry ?? 0,
    m?.scaleHeightKm ?? 0,
    ...(o ? o.opticalDepth : [0, 0, 0]),
    o?.centreKm ?? 0,
    o?.halfWidthKm ?? 0,
  ];
}
