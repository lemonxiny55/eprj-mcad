import type { ComponentCategory, ConnectorCutoutSpec, ConnectorType, Point2D, ScrewSpec } from './ir.js';

export interface ConnectorProfile {
  connectorType: ConnectorType;
  /** Local outward mating normal when component angleDeg = 0 (Y-up). */
  localMatingNormal: Point2D;
  /** Distance from component center to front mating face along localMatingNormal (mm). */
  frontFaceOffsetMm: number;
  cutout: ConnectorCutoutSpec;
}

export interface FootprintSpec {
  widthMm: number;
  depthMm: number;
  heightMm: number;
  category: ComponentCategory;
  connector?: ConnectorProfile;
}

interface PatternRule {
  pattern: RegExp;
  resolve: (match: RegExpMatchArray, fullText: string) => FootprintSpec;
}

const RULES: PatternRule[] = [
  // USB Type-C receptacles (16P / 6P / 24P)
  {
    pattern: /(?:USB[_-]?C|TYPE[_-]?C)/i,
    resolve: () => ({
      widthMm: 9.0,
      depthMm: 7.3,
      heightMm: 3.26,
      category: 'connector',
      connector: {
        connectorType: 'usb-c',
        localMatingNormal: { x: 0, y: -1 },
        frontFaceOffsetMm: 3.65,
        cutout: {
          widthMm: 9.6,
          heightMm: 4.0,
          centerZOffsetMm: 1.63,
          openTop: false,
          minProtrusionMm: 0.2,
          maxProtrusionMm: 3.2,
          plugClearanceDepthMm: 2.8,
          requiresWallCutout: true,
        },
      },
    }),
  },
  // Micro-USB
  {
    pattern: /MICRO[_-]?USB/i,
    resolve: () => ({
      widthMm: 7.5,
      depthMm: 5.6,
      heightMm: 2.9,
      category: 'connector',
      connector: {
        connectorType: 'micro-usb',
        localMatingNormal: { x: 0, y: -1 },
        frontFaceOffsetMm: 2.8,
        cutout: {
          widthMm: 8.2,
          heightMm: 3.6,
          centerZOffsetMm: 1.45,
          openTop: false,
          minProtrusionMm: 0.3,
          maxProtrusionMm: 2.8,
          plugClearanceDepthMm: 2.6,
          requiresWallCutout: true,
        },
      },
    }),
  },
  // Side-actuated tactile switch / edge button
  {
    pattern: /(?:SIDE[_-]?(?:TACT|SW|KEY|BTN)|SW[_-]?SIDE|KEY[_-]?SIDE)/i,
    resolve: () => ({
      widthMm: 4.8,
      depthMm: 3.5,
      heightMm: 3.5,
      category: 'switch',
      connector: {
        connectorType: 'side-switch',
        localMatingNormal: { x: 0, y: -1 },
        frontFaceOffsetMm: 2.5,
        cutout: {
          widthMm: 5.4,
          heightMm: 3.8,
          centerZOffsetMm: 1.75,
          openTop: false,
          minProtrusionMm: 0.4,
          maxProtrusionMm: 3.8,
          plugClearanceDepthMm: 2.2,
          requiresWallCutout: true,
        },
      },
    }),
  },
  // Mechanical keyboard switches (Cherry MX / Kailh / Gateron)
  {
    pattern: /(?:KEY[_-]?TH|MX[_-]?SWITCH|CPG1511|CHERRY[_-]?MX|KAILH)/i,
    resolve: () => ({
      widthMm: 15.6,
      depthMm: 14.0,
      heightMm: 15.3,
      category: 'switch',
    }),
  },
  // SMD Tactile switches e.g. SW-SMD_4P-L5.1-W5.1-..._H1.5
  {
    pattern: /(?:SW[_-]?SMD|TACT|SW[_-]?6X6|KEY[_-]?6X6|BUTTON)/i,
    resolve: () => ({
      widthMm: 6.0,
      depthMm: 6.0,
      heightMm: 5.0,
      category: 'switch',
    }),
  },
  // OLED 0.96" / Female Pin Header 1xN or 2xN (vertical or right-angle)
  {
    pattern: /(?:OLED[_-]?0?96|HDR[_-]?F|HEADER[_-]?F|FEMALE[_-]?HDR)(?:[_-]?(\d+)[xX](\d+))?/i,
    resolve: (m, full) => {
      const rows = m[1] ? Number(m[1]) : 1;
      const cols = m[2] ? Number(m[2]) : /4P/i.test(full) ? 4 : 4;
      const isRightAngle = /RA|RIGHT[_-]?ANGLE|90/i.test(full);
      const width = Math.max(cols, rows) * 2.54;
      const depth = Math.min(cols, rows) * 2.54;
      return {
        widthMm: Number(width.toFixed(2)),
        depthMm: Number(Math.max(depth, 2.54).toFixed(2)),
        heightMm: isRightAngle ? 3.0 : 8.5,
        category: 'connector',
        connector: isRightAngle
          ? {
              connectorType: 'female-header',
              localMatingNormal: { x: 0, y: -1 },
              frontFaceOffsetMm: 1.27,
              cutout: {
                widthMm: Number((width + 0.8).toFixed(2)),
                heightMm: 3.8,
                centerZOffsetMm: 1.5,
                openTop: true,
                minProtrusionMm: -0.5,
                maxProtrusionMm: 4.0,
                plugClearanceDepthMm: 3.0,
                requiresWallCutout: true,
              },
            }
          : undefined,
      };
    },
  },
  // Pin Header (Male 1xN / 2xN, RA or vertical)
  {
    pattern: /(?:HDR|HEADER|PIN[_-]?HEADER)(?:[_-]?M)?(?:[_-]?(?:2\.54|254))?(?:[_-]?(\d+)[xX](\d+)|[_-]?(\d+)P)?/i,
    resolve: (m, full) => {
      const rows = m[1] ? Number(m[1]) : 1;
      const cols = m[2] ? Number(m[2]) : m[3] ? Number(m[3]) : 4;
      const isRightAngle = /RA|RIGHT[_-]?ANGLE|BENT|90/i.test(full);
      const width = Math.max(cols, rows) * 2.54;
      const depth = Math.min(cols, rows) * 2.54;
      return {
        widthMm: Number(width.toFixed(2)),
        depthMm: Number(Math.max(depth, 2.54).toFixed(2)),
        heightMm: isRightAngle ? 3.2 : 11.2,
        category: 'connector',
        connector: isRightAngle
          ? {
              connectorType: 'pin-header',
              localMatingNormal: { x: 0, y: -1 },
              frontFaceOffsetMm: 4.0,
              cutout: {
                widthMm: Number((width + 1.0).toFixed(2)),
                heightMm: 4.2,
                centerZOffsetMm: 1.6,
                openTop: true,
                minProtrusionMm: 0.0,
                maxProtrusionMm: 6.5,
                plugClearanceDepthMm: 4.0,
                requiresWallCutout: true,
              },
            }
          : undefined,
      };
    },
  },
  // JST PH / XH edge connectors
  {
    pattern: /JST[_-]?(PH|XH)[_-]?(\d+)P?/i,
    resolve: (m) => {
      const isXH = m[1].toUpperCase() === 'XH';
      const pins = Number(m[2] ?? 2);
      const pitch = isXH ? 2.5 : 2.0;
      const width = pins * pitch + (isXH ? 2.4 : 2.0);
      const depth = isXH ? 7.0 : 6.0;
      const height = isXH ? 5.75 : 4.5;
      return {
        widthMm: Number(width.toFixed(2)),
        depthMm: depth,
        heightMm: height,
        category: 'connector',
        connector: {
          connectorType: 'jst',
          localMatingNormal: { x: 0, y: -1 },
          frontFaceOffsetMm: depth / 2,
          cutout: {
            widthMm: Number((width + 0.8).toFixed(2)),
            heightMm: Number((height + 0.8).toFixed(2)),
            centerZOffsetMm: height / 2,
            openTop: false,
            minProtrusionMm: -0.5,
            maxProtrusionMm: 2.5,
            plugClearanceDepthMm: 3.0,
            requiresWallCutout: true,
          },
        },
      };
    },
  },
  // DC Barrel Jack
  {
    pattern: /(?:DC[_-]?(?:JACK|005|POWER)|BARREL[_-]?JACK)/i,
    resolve: () => ({
      widthMm: 9.0,
      depthMm: 14.4,
      heightMm: 11.0,
      category: 'connector',
      connector: {
        connectorType: 'dc-jack',
        localMatingNormal: { x: 0, y: -1 },
        frontFaceOffsetMm: 7.2,
        cutout: {
          widthMm: 9.8,
          heightMm: 11.6,
          centerZOffsetMm: 5.5,
          openTop: false,
          minProtrusionMm: 0.0,
          maxProtrusionMm: 3.5,
          plugClearanceDepthMm: 4.0,
          requiresWallCutout: true,
        },
      },
    }),
  },
  // Micro-SD Slot
  {
    pattern: /(?:MICRO[_-]?SD|TF[_-]?CARD|SD[_-]?SLOT)/i,
    resolve: () => ({
      widthMm: 14.8,
      depthMm: 15.0,
      heightMm: 1.9,
      category: 'connector',
      connector: {
        connectorType: 'sd-card',
        localMatingNormal: { x: 0, y: -1 },
        frontFaceOffsetMm: 7.5,
        cutout: {
          widthMm: 15.4,
          heightMm: 2.8,
          centerZOffsetMm: 1.0,
          openTop: false,
          minProtrusionMm: -0.4,
          maxProtrusionMm: 2.0,
          plugClearanceDepthMm: 2.6,
          requiresWallCutout: true,
        },
      },
    }),
  },
  // Electrolytic capacitors with dimension suffix e.g. CAP-ELEC-10x13.5 or CP_D8xH10.5
  {
    pattern: /(?:CAP[_-]?ELEC|ELEC[_-]?CAP|CP[_-]?Radial|C[_-]?ELEC|CAP[_-]?TH)[^\d]*(\d+(?:\.\d+)?)[xX](\d+(?:\.\d+)?)/i,
    resolve: (m) => {
      const d = Number(m[1]);
      const h = Number(m[2]);
      return { widthMm: d, depthMm: d, heightMm: h, category: 'electrolytic' };
    },
  },
  {
    pattern: /(?:CAP[_-]?ELEC|ELEC[_-]?CAP|ELECTROLYTIC)/i,
    resolve: () => ({ widthMm: 8.0, depthMm: 8.0, heightMm: 10.5, category: 'electrolytic' }),
  },
  // Power inductors e.g. IND-SMD-12x12x8 or IND-10x10x14
  {
    pattern: /(?:IND|INDUCTOR|CHOKE)[^\d]*(\d+(?:\.\d+)?)[xX](\d+(?:\.\d+)?)(?:[xX](\d+(?:\.\d+)?))?/i,
    resolve: (m) => {
      const w = Number(m[1]);
      const d = Number(m[2]);
      const h = m[3] ? Number(m[3]) : Math.min(w, d) * 0.75;
      return { widthMm: w, depthMm: d, heightMm: Number(h.toFixed(2)), category: 'inductor' };
    },
  },
  // Wireless modules
  {
    pattern: /ESP32(?:[_-]?S3)?[_-]?WROOM/i,
    resolve: () => ({ widthMm: 18.0, depthMm: 25.5, heightMm: 3.1, category: 'module' }),
  },
  // Standard SMD passives (also matches C0805, R0805, LED0603, L0805, etc.)
  {
    pattern: /(?:^|[^0-9A-Za-z]|[RCLD]|LED|CAP|RES)0201(?![0-9])/i,
    resolve: () => ({ widthMm: 0.6, depthMm: 0.3, heightMm: 0.25, category: 'passive' }),
  },
  {
    pattern: /(?:^|[^0-9A-Za-z]|[RCLD]|LED|CAP|RES)0402(?![0-9])/i,
    resolve: () => ({ widthMm: 1.0, depthMm: 0.5, heightMm: 0.4, category: 'passive' }),
  },
  {
    pattern: /(?:^|[^0-9A-Za-z]|[RCLD]|LED|CAP|RES)0603(?![0-9])/i,
    resolve: (_m, full) => ({
      widthMm: 1.6,
      depthMm: 0.8,
      heightMm: /\bC0603|CAP/i.test(full) ? 0.8 : 0.55,
      category: 'passive',
    }),
  },
  {
    pattern: /(?:^|[^0-9A-Za-z]|[RCLD]|LED|CAP|RES)0805(?![0-9])/i,
    resolve: (_m, full) => ({
      widthMm: 2.0,
      depthMm: 1.25,
      heightMm: /\bC0805|CAP/i.test(full) ? 1.25 : 0.6,
      category: 'passive',
    }),
  },
  {
    pattern: /(?:^|[^0-9A-Za-z]|[RCLD]|LED|CAP|RES)1206(?![0-9])/i,
    resolve: (_m, full) => ({
      widthMm: 3.2,
      depthMm: 1.6,
      heightMm: /\bC1206|CAP/i.test(full) ? 1.25 : 0.7,
      category: 'passive',
    }),
  },
  {
    pattern: /(?:^|[^0-9A-Za-z]|[RCLD]|LED|CAP|RES)1210(?![0-9])/i,
    resolve: () => ({ widthMm: 3.2, depthMm: 2.5, heightMm: 1.1, category: 'passive' }),
  },
  {
    pattern: /(?:^|[^0-9A-Za-z]|[RCLD]|LED|CAP|RES)2512(?![0-9])/i,
    resolve: () => ({ widthMm: 6.3, depthMm: 3.2, heightMm: 0.7, category: 'passive' }),
  },
  // Discrete semiconductors
  { pattern: /SOT[_-]?23[_-]?[56]/i, resolve: () => ({ widthMm: 2.9, depthMm: 2.8, heightMm: 1.2, category: 'ic' }) },
  { pattern: /SOT[_-]?23/i, resolve: () => ({ widthMm: 2.9, depthMm: 2.4, heightMm: 1.1, category: 'ic' }) },
  { pattern: /SOT[_-]?223/i, resolve: () => ({ widthMm: 6.5, depthMm: 7.0, heightMm: 1.7, category: 'ic' }) },
  { pattern: /SOD[_-]?123/i, resolve: () => ({ widthMm: 3.7, depthMm: 1.6, heightMm: 1.2, category: 'passive' }) },
  // IC packages
  { pattern: /SOIC[_-]?8|SOP[_-]?8/i, resolve: () => ({ widthMm: 5.0, depthMm: 6.0, heightMm: 1.75, category: 'ic' }) },
  { pattern: /SOIC[_-]?16|SOP[_-]?16/i, resolve: () => ({ widthMm: 10.0, depthMm: 6.0, heightMm: 1.75, category: 'ic' }) },
  { pattern: /TSSOP[_-]?16/i, resolve: () => ({ widthMm: 5.0, depthMm: 6.4, heightMm: 1.2, category: 'ic' }) },
  { pattern: /QFN[_-]?16/i, resolve: () => ({ widthMm: 3.0, depthMm: 3.0, heightMm: 0.9, category: 'ic' }) },
  { pattern: /QFN[_-]?24/i, resolve: () => ({ widthMm: 4.0, depthMm: 4.0, heightMm: 0.9, category: 'ic' }) },
  { pattern: /QFN[_-]?32/i, resolve: () => ({ widthMm: 5.0, depthMm: 5.0, heightMm: 0.9, category: 'ic' }) },
  { pattern: /QFN[_-]?48/i, resolve: () => ({ widthMm: 7.0, depthMm: 7.0, heightMm: 0.9, category: 'ic' }) },
  { pattern: /LQFP[_-]?32/i, resolve: () => ({ widthMm: 9.0, depthMm: 9.0, heightMm: 1.6, category: 'ic' }) },
  { pattern: /LQFP[_-]?48/i, resolve: () => ({ widthMm: 9.0, depthMm: 9.0, heightMm: 1.6, category: 'ic' }) },
  { pattern: /LQFP[_-]?64/i, resolve: () => ({ widthMm: 12.0, depthMm: 12.0, heightMm: 1.6, category: 'ic' }) },
  { pattern: /TO[_-]?252|DPAK/i, resolve: () => ({ widthMm: 6.6, depthMm: 10.0, heightMm: 2.3, category: 'ic' }) },
  { pattern: /TO[_-]?220/i, resolve: () => ({ widthMm: 10.2, depthMm: 4.6, heightMm: 19.0, category: 'ic' }) },
  { pattern: /CRYSTAL|XTAL[_-]?3225/i, resolve: () => ({ widthMm: 3.2, depthMm: 2.5, heightMm: 0.8, category: 'passive' }) },
];

export function lookupFootprintSpec(
  footprint: string,
  name = '',
  value = '',
): FootprintSpec | null {
  const combined = `${footprint} ${name} ${value}`;
  for (const rule of RULES) {
    const match = combined.match(rule.pattern);
    if (match) {
      return rule.resolve(match, combined);
    }
  }
  return null;
}

export interface ParsedTitleDimensions {
  widthMm?: number;
  depthMm?: number;
  heightMm?: number;
}

/**
 * Extracts standardized physical dimensions encoded in EasyEDA / LCSC 3D Model Titles & Footprint names,
 * e.g. `KEY-TH_L15.6-W14.0-H15.3`, `SW-SMD_4P-L5.1-W5.1-P3.70-LS6.5-TL_H1.5`, `C0805_L2.0-W1.3-H1.3`.
 */
export function parseDimensionsFromTitle(raw: string): ParsedTitleDimensions | null {
  if (!raw) return null;
  const lMatch = raw.match(/(?:^|[_-])L(\d+(?:\.\d+)?)(?=$|[_-])/i);
  const wMatch = raw.match(/(?:^|[_-])W(\d+(?:\.\d+)?)(?=$|[_-])/i);
  const hMatch = raw.match(/(?:^|[_-])H(\d+(?:\.\d+)?)(?=$|[_-])/i);
  const lsMatch = raw.match(/(?:^|[_-])LS(\d+(?:\.\d+)?)(?=$|[_-])/i);

  const l = lMatch ? Number(lMatch[1]) : undefined;
  const w = wMatch ? Number(wMatch[1]) : undefined;
  const h = hMatch ? Number(hMatch[1]) : undefined;
  const ls = lsMatch ? Number(lsMatch[1]) : undefined;

  if (!l && !w && !h) return null;

  let widthMm = l;
  let depthMm = w;
  if (ls && widthMm && depthMm) {
    if (/LQFP|TQFP|QFP/i.test(raw)) {
      widthMm = Math.max(widthMm, ls);
      depthMm = Math.max(depthMm, ls);
    } else {
      depthMm = Math.max(depthMm, ls);
    }
  }

  return {
    ...(widthMm && widthMm > 0 ? { widthMm } : {}),
    ...(depthMm && depthMm > 0 ? { depthMm } : {}),
    ...(h && h > 0 ? { heightMm: h } : {}),
  };
}

export function hasProceduralModelSupport(category: ComponentCategory): boolean {
  return (
    category === 'passive' ||
    category === 'ic' ||
    category === 'connector' ||
    category === 'switch' ||
    category === 'electrolytic' ||
    category === 'inductor' ||
    category === 'module'
  );
}

export function classifyScrewSpec(drillDiameterMm: number, hint?: string): ScrewSpec {
  if (hint) {
    const upper = hint.toUpperCase();
    if (upper.includes('M2.5')) return 'M2.5';
    if (upper.includes('M2')) return 'M2';
    if (upper.includes('M3')) return 'M3';
    if (upper.includes('M4')) return 'M4';
  }
  if (drillDiameterMm >= 1.8 && drillDiameterMm <= 2.45) return 'M2';
  if (drillDiameterMm > 2.45 && drillDiameterMm <= 2.95) return 'M2.5';
  if (drillDiameterMm > 2.95 && drillDiameterMm <= 3.65) return 'M3';
  if (drillDiameterMm > 3.65 && drillDiameterMm <= 4.75) return 'M4';
  return 'CUSTOM';
}
