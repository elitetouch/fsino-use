'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { brand } from '@/config/brand';

type Tone = 'color' | 'white';

interface Props {
  className?: string;
  /** Width in px. Height auto-scales to preserve aspect ratio. */
  size?: number;
  /** Optional fixed height instead of width — useful when you need pixel-perfect
   *  vertical alignment in a topbar of a known height. */
  height?: number;
  tone?: Tone;
}

/**
 * Official Farm Support Innovation logo. Source priority: /logo.svg
 * (vector master) with onError fallback to /logo.png. The wordmark is
 * baked into the source artwork, so no extra text is layered on. Render
 * at >= 100px wide in dense layouts so the wordmark stays readable.
 *
 * THE PNG WAS THE PRIMARY SOURCE. It is 919x889 and 328 KB, and the
 * largest place it is rendered is the invite screen at 180px wide; the
 * topbar, which every signed-in farmer loads on every page, renders it
 * at 36px high. So every phone downloaded 328 KB to draw a 36px mark,
 * and the service worker precached it on first boot, which is the
 * slowest moment there is.
 *
 * /logo.svg is the same artwork: three paths, no fonts and no embedded
 * raster, 29 KB. Eleven times lighter AND sharp at every size the app
 * uses, including the 128px auth screen on a 3x phone where the PNG was
 * already being upscaled past its own resolution. Checked side by side
 * against the PNG at 36, 128 and 180px and under tone="white".
 *
 * THE SVG ALSO HAD AN OPAQUE BACKDROP, and that was a live bug sitting
 * in the fallback path. A fourth path, `fill="rgb(254,254,254)"`, drew
 * the whole canvas white behind the mark. Under the tone="white" filter
 * chain an opaque backdrop inverts to an opaque white SQUARE, so if the
 * PNG had ever failed on the auth screen or the marketing footer the
 * fallback would have painted a white block over a dark green panel.
 * Nobody saw it because the fallback only fires when the PNG 404s. The
 * backdrop is gone, which is also 26 KB of the saving.
 *
 * The PNG stays as the onError fallback. It costs nothing while it is
 * not fetched.
 *
 * `tone="white"` recolours opaque pixels to white via filter chain — same
 * geometry, pure white tone, for use on dark/photographic backgrounds.
 */
export function Logo({ className, size = 120, height, tone = 'color' }: Props) {
  const [src, setSrc] = useState<string>('/logo.svg');

  // When `height` is provided we lock vertical size and let width auto-scale —
  // this is what topbars need for pixel-perfect alignment. When only `size`
  // is provided we lock the width and the height adjusts (the older API).
  const inlineStyle: React.CSSProperties =
    height !== undefined
      ? { height: `${height}px`, width: 'auto' }
      : { height: 'auto' };

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={brand.name}
      {...(height !== undefined ? {} : { width: size })}
      style={{
        ...inlineStyle,
        ...(tone === 'white'
          ? {
              filter:
                'brightness(0) invert(1) drop-shadow(0 1px 2px rgba(0,0,0,0.18))',
            }
          : null),
      }}
      className={cn('block select-none object-contain', className)}
      onError={() => {
        if (src !== '/logo.png') setSrc('/logo.png');
      }}
      draggable={false}
    />
  );
}
