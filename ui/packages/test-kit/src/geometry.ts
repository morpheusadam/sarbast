/** A box as measured by getBoundingClientRect, keyed by its data-geo tag. */
export interface GeoBox {
  geo: string;
  x: number;
  width: number;
}

export interface MirrorMismatch {
  geo: string;
  expectedX: number;
  actualX: number;
}

/**
 * UXR-R06: with the same strings, a box in RTL must sit where its LTR twin
 * sits mirrored: x_rtl = viewport_width - x_ltr - width (within `tolerance` px).
 */
export function mirrorMismatches(
  ltr: readonly GeoBox[],
  rtl: readonly GeoBox[],
  viewportWidth: number,
  tolerance = 1,
): MirrorMismatch[] {
  const byGeo = new Map(rtl.map((b) => [b.geo, b]));
  const out: MirrorMismatch[] = [];
  for (const box of ltr) {
    const twin = byGeo.get(box.geo);
    const expectedX = viewportWidth - box.x - box.width;
    if (!twin || Math.abs(twin.x - expectedX) > tolerance) {
      out.push({ geo: box.geo, expectedX, actualX: twin ? twin.x : Number.NaN });
    }
  }
  return out;
}
