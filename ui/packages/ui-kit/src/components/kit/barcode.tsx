import { code128Path } from "@sotun/kit";

/** Scannable Code 128 bars, always black on white. Renders nothing for text it cannot encode. */
export function Barcode({ value, className }: { value: string; className?: string }) {
  const symbol = code128Path(value, 100);
  if (!symbol) return null;
  return (
    <svg
      viewBox={`0 0 ${symbol.width} 100`}
      preserveAspectRatio="none"
      shapeRendering="crispEdges"
      role="img"
      aria-label={value}
      className={className}
    >
      <rect width={symbol.width} height="100" fill="#fff" />
      <path d={symbol.d} fill="#000" />
    </svg>
  );
}
