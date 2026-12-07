import React, { useId } from 'react';

export const APP_NAME = 'Grabbit';
export const APP_TAGLINE = 'Desktop Media Utility';
export const APP_VERSION = '1.0';

export const BRAND_LOGO_BG = '#050918';
export const BRAND_LOGO_DEEP_BLUE = '#0932D6';
export const BRAND_LOGO_ROYAL_BLUE = '#135DF5';
export const BRAND_LOGO_BLUE = '#2CB0FF';
export const BRAND_LOGO_SKY = '#82E0FF';
export const BRAND_LOGO_CYAN = '#D4F7FF';

export const APP_ICON_IMAGE_URL: string | null = null;

export interface AppIconProps {
  size?: number;
  className?: string;
}

/**
 * Grabbit Brand Emblem:
 * Deep navy blue-black rounded-square tile with a soft top-left inner glow and
 * a sculptural royal-blue-to-cyan downward media-grab arrow caught by twin curved grip claws.
 */
export const AppIcon: React.FC<AppIconProps> = ({ size = 24, className = '' }) => {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');

  if (APP_ICON_IMAGE_URL) {
    return React.createElement('img', {
      src: APP_ICON_IMAGE_URL,
      alt: `${APP_NAME} icon`,
      width: size,
      height: size,
      className: `shrink-0 rounded-[22%] object-contain ${className}`,
      style: { width: size, height: size },
    });
  }

  const tileBgId = `grabbit-tile-bg-${uid}`;
  const innerGlowId = `grabbit-inner-glow-${uid}`;
  const centerGlowId = `grabbit-center-glow-${uid}`;
  const tileRimId = `grabbit-tile-rim-${uid}`;
  const arrowGradId = `grabbit-arrow-${uid}`;
  const leftClawGradId = `grabbit-claw-l-${uid}`;
  const rightClawGradId = `grabbit-claw-r-${uid}`;

  // Bold, smooth downward media-grab arrow plunging into the capture grip
  const arrowPath =
    'M32 12.2C34.3 12.2 36.1 14 36.1 16.3V21.5C36.1 23.3 37.4 24.1 38.9 23.6C40.6 23 42.4 23.9 43 25.6C43.5 27.1 43 28.8 41.8 29.9L34.5 36.9C33.1 38.2 30.9 38.2 29.5 36.9L22.2 29.9C21 28.8 20.5 27.1 21 25.6C21.6 23.9 23.4 23 25.1 23.6C26.6 24.1 27.9 23.3 27.9 21.5V16.3C27.9 14 29.7 12.2 32 12.2Z';

  // Left sculpted capture claw sweeping inward to catch & hold media
  const leftClawPath =
    'M14.4 28.2C12 32.6 11.7 38 13.8 43C16.1 48.6 21 51.8 26.5 51.8C28.6 51.8 30 50.1 30 47.9C30 45.7 28.6 44 26.5 43.8C22.9 43.4 20.3 41.1 19 37.8C17.9 34.9 17.6 31.8 17.5 29.1C17.4 27.5 15.3 26.8 14.4 28.2Z';

  // Right sculpted capture claw (mirror of left)
  const rightClawPath =
    'M49.6 28.2C52 32.6 52.3 38 50.2 43C47.9 48.6 43 51.8 37.5 51.8C35.4 51.8 34 50.1 34 47.9C34 45.7 35.4 44 37.5 43.8C41.1 43.4 43.7 41.1 45 37.8C46.1 34.9 46.4 31.8 46.5 29.1C46.6 27.5 48.7 26.8 49.6 28.2Z';

  return React.createElement(
    'svg',
    {
      width: size,
      height: size,
      viewBox: '0 0 64 64',
      fill: 'none',
      'aria-hidden': 'true',
      className: `shrink-0 ${className}`,
    },
    React.createElement(
      'defs',
      null,
      React.createElement(
        'linearGradient',
        { id: tileBgId, x1: '4', y1: '2', x2: '60', y2: '62', gradientUnits: 'userSpaceOnUse' },
        React.createElement('stop', { offset: '0%', stopColor: '#162B66' }),
        React.createElement('stop', { offset: '34%', stopColor: '#0D1940' }),
        React.createElement('stop', { offset: '70%', stopColor: '#070E24' }),
        React.createElement('stop', { offset: '100%', stopColor: '#040814' })
      ),
      React.createElement(
        'radialGradient',
        { id: innerGlowId, cx: '24%', cy: '18%', r: '72%' },
        React.createElement('stop', { offset: '0%', stopColor: '#2D5CE0', stopOpacity: '0.42' }),
        React.createElement('stop', { offset: '45%', stopColor: '#16338A', stopOpacity: '0.16' }),
        React.createElement('stop', { offset: '100%', stopColor: '#040814', stopOpacity: '0' })
      ),
      React.createElement(
        'radialGradient',
        { id: centerGlowId, cx: '52%', cy: '48%', r: '46%' },
        React.createElement('stop', { offset: '0%', stopColor: '#1D78FF', stopOpacity: '0.20' }),
        React.createElement('stop', { offset: '62%', stopColor: '#0E3AA8', stopOpacity: '0.07' }),
        React.createElement('stop', { offset: '100%', stopColor: '#040814', stopOpacity: '0' })
      ),
      React.createElement(
        'linearGradient',
        { id: tileRimId, x1: '4', y1: '4', x2: '58', y2: '60', gradientUnits: 'userSpaceOnUse' },
        React.createElement('stop', { offset: '0%', stopColor: '#74B9FF', stopOpacity: '0.72' }),
        React.createElement('stop', { offset: '28%', stopColor: '#3B74E8', stopOpacity: '0.38' }),
        React.createElement('stop', { offset: '65%', stopColor: '#19327A', stopOpacity: '0.26' }),
        React.createElement('stop', { offset: '100%', stopColor: '#0A1433', stopOpacity: '0.62' })
      ),
      React.createElement(
        'linearGradient',
        { id: arrowGradId, x1: '24', y1: '38', x2: '40', y2: '12', gradientUnits: 'userSpaceOnUse' },
        React.createElement('stop', { offset: '0%', stopColor: BRAND_LOGO_ROYAL_BLUE }),
        React.createElement('stop', { offset: '42%', stopColor: BRAND_LOGO_BLUE }),
        React.createElement('stop', { offset: '78%', stopColor: BRAND_LOGO_SKY }),
        React.createElement('stop', { offset: '100%', stopColor: BRAND_LOGO_CYAN })
      ),
      React.createElement(
        'linearGradient',
        { id: leftClawGradId, x1: '14', y1: '50', x2: '26', y2: '27', gradientUnits: 'userSpaceOnUse' },
        React.createElement('stop', { offset: '0%', stopColor: BRAND_LOGO_DEEP_BLUE }),
        React.createElement('stop', { offset: '48%', stopColor: BRAND_LOGO_ROYAL_BLUE }),
        React.createElement('stop', { offset: '100%', stopColor: '#48C4FF' })
      ),
      React.createElement(
        'linearGradient',
        { id: rightClawGradId, x1: '36', y1: '51', x2: '51', y2: '28', gradientUnits: 'userSpaceOnUse' },
        React.createElement('stop', { offset: '0%', stopColor: '#144AE8' }),
        React.createElement('stop', { offset: '46%', stopColor: '#2FA2FF' }),
        React.createElement('stop', { offset: '82%', stopColor: BRAND_LOGO_SKY }),
        React.createElement('stop', { offset: '100%', stopColor: BRAND_LOGO_CYAN })
      )
    ),
    // Rounded-square deep navy tile with layered soft inner glow
    React.createElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '61',
      height: '61',
      rx: '15',
      fill: `url(#${tileBgId})`,
    }),
    React.createElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '61',
      height: '61',
      rx: '15',
      fill: `url(#${innerGlowId})`,
    }),
    React.createElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '61',
      height: '61',
      rx: '15',
      fill: `url(#${centerGlowId})`,
    }),
    React.createElement('rect', {
      x: '1.5',
      y: '1.5',
      width: '61',
      height: '61',
      rx: '15',
      stroke: `url(#${tileRimId})`,
      strokeWidth: '1.05',
    }),
    // Soft symbol depth shadow
    React.createElement('path', {
      d: arrowPath,
      transform: 'translate(0 1.6)',
      fill: '#020512',
      fillOpacity: '0.42',
    }),
    React.createElement('path', {
      d: leftClawPath,
      transform: 'translate(0 1.6)',
      fill: '#020512',
      fillOpacity: '0.42',
    }),
    React.createElement('path', {
      d: rightClawPath,
      transform: 'translate(0 1.6)',
      fill: '#020512',
      fillOpacity: '0.42',
    }),
    // Twin sculpted capture grip claws
    React.createElement('path', {
      d: leftClawPath,
      fill: `url(#${leftClawGradId})`,
    }),
    React.createElement('path', {
      d: rightClawPath,
      fill: `url(#${rightClawGradId})`,
    }),
    // Downward media-grab arrow
    React.createElement('path', {
      d: arrowPath,
      fill: `url(#${arrowGradId})`,
    })
  );
};

export const APP_ICON = AppIcon;
