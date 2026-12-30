import type { ScrewSpec } from '@eprj-mcad/parser';

export interface ScrewStandardDims {
  spec: ScrewSpec;
  nominalDrillMm: number;
  /** Standard pan/socket head outer diameter (ISO 7045 / GB/T 818 / DIN 912). */
  headDiameterMm: number;
  /** Standard flat washer outer diameter (DIN 125 / GB/T 97.1). */
  washerDiameterMm: number;
  /** Recommended 3D-printed standoff boss outer diameter (mm). */
  bossOuterDiameterMm: number;
  /** Recommended self-tapping / M-screw pilot bore diameter in FDM boss (mm). */
  bossPilotDiameterMm: number;
}

export const SCREW_STANDARDS: Record<Exclude<ScrewSpec, 'CUSTOM'>, ScrewStandardDims> = {
  M2: {
    spec: 'M2',
    nominalDrillMm: 2.2,
    headDiameterMm: 4.0,
    washerDiameterMm: 5.0,
    bossOuterDiameterMm: 5.2,
    bossPilotDiameterMm: 1.75,
  },
  'M2.5': {
    spec: 'M2.5',
    nominalDrillMm: 2.7,
    headDiameterMm: 5.0,
    washerDiameterMm: 6.0,
    bossOuterDiameterMm: 6.0,
    bossPilotDiameterMm: 2.2,
  },
  M3: {
    spec: 'M3',
    nominalDrillMm: 3.2,
    headDiameterMm: 6.0,
    washerDiameterMm: 7.0,
    bossOuterDiameterMm: 6.8,
    bossPilotDiameterMm: 2.7,
  },
  M4: {
    spec: 'M4',
    nominalDrillMm: 4.3,
    headDiameterMm: 7.6,
    washerDiameterMm: 9.0,
    bossOuterDiameterMm: 8.6,
    bossPilotDiameterMm: 3.6,
  },
};

export function getScrewDimensions(spec: ScrewSpec, drillDiameterMm: number): ScrewStandardDims {
  if (spec !== 'CUSTOM') {
    return SCREW_STANDARDS[spec];
  }
  const head = Number(Math.max(drillDiameterMm * 1.85, drillDiameterMm + 1.8).toFixed(2));
  return {
    spec: 'CUSTOM',
    nominalDrillMm: drillDiameterMm,
    headDiameterMm: head,
    washerDiameterMm: Number((head + 1.0).toFixed(2)),
    bossOuterDiameterMm: Number((drillDiameterMm + 3.2).toFixed(2)),
    bossPilotDiameterMm: Number(Math.max(1.4, drillDiameterMm - 0.5).toFixed(2)),
  };
}
