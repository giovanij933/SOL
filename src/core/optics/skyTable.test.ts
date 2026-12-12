import { describe, expect, it } from 'vitest';
import { parseSkyTable, SKY_TABLE_PARAMETERS, skyTableParameters } from './skyTable';

/** A small well-formed file (parameters i + 0.5, samples k/8), or one broken as asked. */
function file(
  o: {
    magic?: string;
    version?: number;
    count?: number;
    width?: number;
    height?: number;
    extra?: number;
  } = {},
): ArrayBuffer {
  const count = o.count ?? SKY_TABLE_PARAMETERS.length;
  const width = o.width ?? 3;
  const height = o.height ?? 2;
  const start = 16 + 8 * count;
  const buf = new ArrayBuffer(start + width * height * 16 + (o.extra ?? 0));
  const v = new DataView(buf);
  const magic = o.magic ?? 'ORSK';
  for (let i = 0; i < 4; i++) v.setUint8(i, magic.charCodeAt(i));
  v.setUint16(4, o.version ?? 1, true);
  v.setUint16(6, count, true);
  v.setUint32(8, width, true);
  v.setUint32(12, height, true);
  for (let i = 0; i < count; i++) v.setFloat64(16 + 8 * i, i + 0.5, true);
  for (let k = 0; k < width * height * 4; k++) v.setFloat32(start + 4 * k, k / 8, true);
  return buf;
}

describe('sky table file', () => {
  it('reads the parameters and the samples, row by row', () => {
    const f = parseSkyTable(file());
    expect(f.parameters).toHaveLength(SKY_TABLE_PARAMETERS.length);
    expect(f.parameters[0]).toBe(0.5);
    expect(f.parameters[18]).toBe(18.5);
    expect(f.table.width).toBe(3);
    expect(f.table.height).toBe(2);
    expect(f.table.data).toHaveLength(24);
    expect(f.table.data[5]).toBe(5 / 8);
    expect(f.table.data[23]).toBe(23 / 8);
  });

  it('refuses anything else', () => {
    expect(() => parseSkyTable(new ArrayBuffer(3))).toThrow('Not a sky table');
    expect(() => parseSkyTable(file({ magic: 'ORBL' }))).toThrow('Not a sky table');
    expect(() => parseSkyTable(file({ version: 2 }))).toThrow('version 2');
    expect(() => parseSkyTable(file({ count: 18 }))).toThrow('layout');
    expect(() => parseSkyTable(file({ width: 1 }))).toThrow('layout');
    expect(() => parseSkyTable(file({ extra: 4 }))).toThrow('size');
    expect(() => parseSkyTable(file().slice(0, 200))).toThrow('size');
  });

  it('records an atmosphere without aerosols or ozone with zeros in their places', () => {
    const p = skyTableParameters(
      { rayleighOpticalDepth: [0.1, 0.2, 0.3], rayleighScaleHeightKm: 8 },
      0.1,
      6371,
      80,
      0.00465,
    );
    expect(p).toHaveLength(SKY_TABLE_PARAMETERS.length);
    expect(p).toEqual([6371, 80, 0.00465, 0.1, 0.1, 0.2, 0.3, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});
