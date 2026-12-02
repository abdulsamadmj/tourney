import React, { useMemo } from 'react';
import { encodeQr, qrToSvgPath, type QrEcc } from '@/lib/qr/qrcode';

export interface QrCodeProps {
  /** Text to encode (UTF-8). */
  value: string;
  /** Rendered width/height in px. */
  size?: number;
  /** Error-correction level. */
  ecc?: QrEcc;
  className?: string;
  /** Accessible label; defaults to "QR code". */
  title?: string;
}

/**
 * Inline SVG QR code. Always black on white (with a 4-module quiet zone) whatever the
 * theme, so phone cameras can scan it.
 */
export const QrCode: React.FC<QrCodeProps> = ({ value, size = 192, ecc = 'M', className = '', title }) => {
  const { size: viewSize, d } = useMemo(() => qrToSvgPath(encodeQr(value, ecc)), [value, ecc]);
  const label = title ?? 'QR code';
  return (
    <svg
      role="img"
      aria-label={label}
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      shapeRendering="crispEdges"
      className={className}
    >
      <title>{label}</title>
      <rect width={viewSize} height={viewSize} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
};

export default QrCode;
