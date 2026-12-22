// Exact unit conversions using millimeters as canonical internal unit.
// 1 inch = 25.4 mm (exact international definition)
// 1 foot = 304.8 mm

export const MM_PER_INCH = 25.4;
export const MM_PER_FOOT = 304.8;
export const MM_PER_CM = 10;
export const MM_PER_METER = 1000;

export const DEFAULT_WALL_HEIGHT_MM = 8 * MM_PER_FOOT; // 8' 0" = 2438.4 mm

export const SNAP_PRESETS = {
  imperial: [
    { id: '1in', label: '1"', mm: 1 * MM_PER_INCH },
    { id: '3in', label: '3"', mm: 3 * MM_PER_INCH },
    { id: '6in', label: '6"', mm: 6 * MM_PER_INCH },
    { id: '1ft', label: "1'", mm: 12 * MM_PER_INCH },
  ],
  metric: [
    { id: '1cm', label: '1 cm', mm: 10 },
    { id: '5cm', label: '5 cm', mm: 50 },
    { id: '10cm', label: '10 cm', mm: 100 },
    { id: '25cm', label: '25 cm', mm: 250 },
  ],
};

export function feetToMm(ft, inches = 0) {
  return (ft * 12 + inches) * MM_PER_INCH;
}

export function metersToMm(m) {
  return m * MM_PER_METER;
}

/**
 * Format a length in mm for architectural display.
 * Imperial: e.g. 12' 6", 8' 0", 6", -2' 0"
 * Metric: e.g. 3.81 m, 2.44 m, 0.50 m
 */
export function formatLength(mm, unitSystem = 'imperial', options = {}) {
  const { compact = false, showZeroInches = true } = options;
  if (!Number.isFinite(mm)) return unitSystem === 'imperial' ? `0'` : '0 m';

  const sign = mm < -0.05 ? '-' : '';
  const absMm = Math.abs(mm);

  if (unitSystem === 'metric') {
    const meters = absMm / MM_PER_METER;
    if (compact && meters < 1 && absMm >= 1) {
      return `${sign}${Math.round(absMm / 10)} cm`;
    }
    const fixed = meters.toFixed(2);
    // Clean trailing .00 only in compact labels if requested
    if (compact && fixed.endsWith('.00')) {
      return `${sign}${Math.round(meters)} m`;
    }
    return `${sign}${fixed} m`;
  }

  // Imperial: round to nearest 1/4 inch or whole inch (nearest 1/2" if needed, clean whole inches normally)
  const totalInches = absMm / MM_PER_INCH;
  const roundedQuarter = Math.round(totalInches * 4) / 4;
  let feet = Math.floor(roundedQuarter / 12);
  let inches = roundedQuarter - feet * 12;

  if (inches >= 11.99) {
    feet += 1;
    inches = 0;
  }

  const inchStr = formatInches(inches);

  if (feet === 0) {
    return `${sign}${inchStr}"`;
  }
  if (inches === 0) {
    return showZeroInches && !compact ? `${sign}${feet}' 0"` : `${sign}${feet}'`;
  }
  return compact ? `${sign}${feet}'${inchStr}"` : `${sign}${feet}' ${inchStr}"`;
}

function formatInches(inches) {
  const whole = Math.floor(inches);
  const frac = inches - whole;
  if (Math.abs(frac) < 0.01) return String(whole);
  if (Math.abs(frac - 0.25) < 0.05) return whole ? `${whole}¼` : '¼';
  if (Math.abs(frac - 0.5) < 0.05) return whole ? `${whole}½` : '½';
  if (Math.abs(frac - 0.75) < 0.05) return whole ? `${whole}¾` : '¾';
  return inches.toFixed(1).replace(/\.0$/, '');
}

/**
 * Format an area (widthMm * depthMm) in sq ft or m².
 */
export function formatArea(widthMm, depthMm, unitSystem = 'imperial') {
  const areaMm2 = Math.max(0, widthMm) * Math.max(0, depthMm);
  if (unitSystem === 'metric') {
    const sqm = areaMm2 / (MM_PER_METER * MM_PER_METER);
    return `${sqm.toFixed(1)} m²`;
  }
  const sqft = areaMm2 / (MM_PER_FOOT * MM_PER_FOOT);
  const rounded = sqft >= 100 ? Math.round(sqft) : Number(sqft.toFixed(1));
  return `${rounded} sq ft`;
}

/**
 * Parse a user-entered dimension string into millimeters.
 * Supports:
 *   12' 6", 12'6", 12' 6, 12.5', 150", 12 6 (imperial)
 *   3.5m, 350cm, 3500mm, 3.5 (metric)
 * Returns null if unparseable.
 */
export function parseLength(raw, unitSystem = 'imperial') {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return unitSystem === 'metric' ? raw * MM_PER_METER : raw * MM_PER_FOOT;
  }
  const str = String(raw ?? '').trim().toLowerCase();
  if (!str) return null;

  // Explicit metric units always work regardless of active unitSystem
  const mmMatch = str.match(/^(-?\d+(?:\.\d+)?)\s*mm$/);
  if (mmMatch) return parseFloat(mmMatch[1]);

  const cmMatch = str.match(/^(-?\d+(?:\.\d+)?)\s*cm$/);
  if (cmMatch) return parseFloat(cmMatch[1]) * MM_PER_CM;

  const mMatch = str.match(/^(-?\d+(?:\.\d+)?)\s*m$/);
  if (mMatch) return parseFloat(mMatch[1]) * MM_PER_METER;

  // Feet & inches: 12' 6", 12'6, -8' 3.5", 12ft 6in
  const ftInMatch = str.match(
    /^(-?)\s*(\d+(?:\.\d+)?)\s*(?:'|ft|feet)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in|inches)?)?$/
  );
  if (ftInMatch) {
    const sign = ftInMatch[1] === '-' ? -1 : 1;
    const ft = parseFloat(ftInMatch[2]);
    const inch = ftInMatch[3] ? parseFloat(ftInMatch[3]) : 0;
    return sign * (ft * 12 + inch) * MM_PER_INCH;
  }

  // Inches only: 96", 96in
  const inMatch = str.match(/^(-?\d+(?:\.\d+)?)\s*(?:"|in|inches)$/);
  if (inMatch) {
    return parseFloat(inMatch[1]) * MM_PER_INCH;
  }

  // Two space-separated numbers in imperial => feet inches (e.g. "12 6" => 12' 6")
  if (unitSystem === 'imperial') {
    const twoNum = str.match(/^(-?)\s*(\d+)\s+(\d+(?:\.\d+)?)$/);
    if (twoNum) {
      const sign = twoNum[1] === '-' ? -1 : 1;
      return sign * (parseFloat(twoNum[2]) * 12 + parseFloat(twoNum[3])) * MM_PER_INCH;
    }
  }

  // Plain number => feet in imperial, meters in metric
  const plain = str.match(/^(-?\d+(?:\.\d+)?)$/);
  if (plain) {
    const val = parseFloat(plain[1]);
    return unitSystem === 'metric' ? val * MM_PER_METER : val * MM_PER_FOOT;
  }

  return null;
}

/**
 * Grid spacing (minor and major lines in mm) appropriate for current unit system and zoom.
 */
export function getGridSpacing(unitSystem, pxPerMm) {
  if (unitSystem === 'metric') {
    // Choose minor grid so it's between 16px and 60px on screen
    const candidates = [
      { minor: 100, major: 1000 },   // 10 cm / 1 m
      { minor: 250, major: 1000 },   // 25 cm / 1 m
      { minor: 500, major: 2000 },   // 50 cm / 2 m
      { minor: 1000, major: 5000 },  // 1 m / 5 m
      { minor: 2000, major: 10000 }, // 2 m / 10 m
    ];
    for (const c of candidates) {
      if (c.minor * pxPerMm >= 16) return c;
    }
    return candidates[candidates.length - 1];
  }

  // Imperial
  const candidates = [
    { minor: 6 * MM_PER_INCH, major: 2 * MM_PER_FOOT },   // 6" / 2'
    { minor: 1 * MM_PER_FOOT, major: 4 * MM_PER_FOOT },   // 1' / 4'
    { minor: 2 * MM_PER_FOOT, major: 8 * MM_PER_FOOT },   // 2' / 8'
    { minor: 4 * MM_PER_FOOT, major: 16 * MM_PER_FOOT },  // 4' / 16'
    { minor: 8 * MM_PER_FOOT, major: 32 * MM_PER_FOOT },  // 8' / 32'
  ];
  for (const c of candidates) {
    if (c.minor * pxPerMm >= 16) return c;
  }
  return candidates[candidates.length - 1];
}
