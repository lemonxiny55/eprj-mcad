import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exportStlBinary } from '../packages/enclosure/dist/src/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MM_TO_MIL = 1 / 0.0254;
const m = (mm) => Number((mm * MM_TO_MIL).toFixed(4));

function hex16(seed) {
  return seed.toString(16).padStart(16, '0').slice(0, 16);
}

/**
 * Adds a subdivided axis-aligned closed box [x0..x1, y0..y1, z0..z1] into a triangle list
 * so 3D collision highlighting shows crisp local face patches rather than giant whole-wall triangles.
 */
function addSubdividedBox(tris, x0, x1, y0, y1, z0, z1, nx = 4, ny = 4, nz = 2) {
  const pushQuad = (a, b, c, d) => {
    tris.push({ a, b, c }, { a, b: c, c: d });
  };

  // Bottom (-Z) and Top (+Z)
  for (let ix = 0; ix < nx; ix++) {
    const xa = x0 + ((x1 - x0) * ix) / nx;
    const xb = x0 + ((x1 - x0) * (ix + 1)) / nx;
    for (let iy = 0; iy < ny; iy++) {
      const ya = y0 + ((y1 - y0) * iy) / ny;
      const yb = y0 + ((y1 - y0) * (iy + 1)) / ny;
      // Top (+Z)
      pushQuad({ x: xa, y: ya, z: z1 }, { x: xb, y: ya, z: z1 }, { x: xb, y: yb, z: z1 }, { x: xa, y: yb, z: z1 });
      // Bottom (-Z)
      pushQuad({ x: xa, y: yb, z: z0 }, { x: xb, y: yb, z: z0 }, { x: xb, y: ya, z: z0 }, { x: xa, y: ya, z: z0 });
    }
  }

  // Front (-Y) and Back (+Y)
  for (let ix = 0; ix < nx; ix++) {
    const xa = x0 + ((x1 - x0) * ix) / nx;
    const xb = x0 + ((x1 - x0) * (ix + 1)) / nx;
    for (let iz = 0; iz < nz; iz++) {
      const za = z0 + ((z1 - z0) * iz) / nz;
      const zb = z0 + ((z1 - z0) * (iz + 1)) / nz;
      // Front (-Y)
      pushQuad({ x: xa, y: y0, z: za }, { x: xb, y: y0, z: za }, { x: xb, y: y0, z: zb }, { x: xa, y: y0, z: zb });
      // Back (+Y)
      pushQuad({ x: xb, y: y1, z: za }, { x: xa, y: y1, z: za }, { x: xa, y: y1, z: zb }, { x: xb, y: y1, z: zb });
    }
  }

  // Left (-X) and Right (+X)
  for (let iy = 0; iy < ny; iy++) {
    const ya = y0 + ((y1 - y0) * iy) / ny;
    const yb = y0 + ((y1 - y0) * (iy + 1)) / ny;
    for (let iz = 0; iz < nz; iz++) {
      const za = z0 + ((z1 - z0) * iz) / nz;
      const zb = z0 + ((z1 - z0) * (iz + 1)) / nz;
      // Left (-X)
      pushQuad({ x: x0, y: yb, z: za }, { x: x0, y: ya, z: za }, { x: x0, y: ya, z: zb }, { x: x0, y: yb, z: zb });
      // Right (+X)
      pushQuad({ x: x1, y: ya, z: za }, { x: x1, y: yb, z: za }, { x: x1, y: yb, z: zb }, { x: x1, y: ya, z: zb });
    }
  }
}

/**
 * Builds a realistic multi-feature external enclosure STL around a 56x38mm PCB:
 * - Bottom plate z = [0, 2.0] (inner cavity floor at z = 2.0mm -> auto-aligns to PCB bottom z = 0)
 * - Outer perimeter walls with a USB-C opening on the front (-Y) wall for J1
 * - Top lid ceiling at z = [16.5, 18.5] (14.5mm inner cavity clearance above PCB bottom)
 * - Internal transverse reinforcing rib hanging from the lid (dips to ribBottomZ)
 *   - In collision version: ribBottomZ = 11.2mm (9.2mm above PCB bottom) -> crashes into CE1 (12.1mm) & J2 (10.1mm)!
 *   - In fixed version: ribBottomZ = 14.9mm (12.9mm above PCB bottom) -> clears CE1 by 0.8mm & J2 by 2.8mm!
 */
function buildExternalShellMesh(ribBottomZ) {
  const tris = [];
  const ox0 = -2.6;
  const ox1 = 58.6;
  const oy0 = -2.6;
  const oy1 = 40.6;
  const ix0 = -0.6;
  const ix1 = 56.6;
  const iy0 = -0.6;
  const iy1 = 38.6;

  const zFloorTop = 2.0;
  const zLidBot = 16.5;
  const zLidTop = 18.5;

  // 1. Bottom base plate (z = 0 .. 2.0)
  addSubdividedBox(tris, ox0, ox1, oy0, oy1, 0, zFloorTop, 6, 4, 1);

  // 2. Left wall, Right wall, Back wall (z = 2.0 .. 16.5)
  addSubdividedBox(tris, ox0, ix0, iy0, oy1, zFloorTop, zLidBot, 1, 6, 4);
  addSubdividedBox(tris, ix1, ox1, iy0, oy1, zFloorTop, zLidBot, 1, 6, 4);
  addSubdividedBox(tris, ix0, ix1, iy1, oy1, zFloorTop, zLidBot, 6, 1, 4);

  // 3. Front wall with precise USB-C port cutout (x = 22.5 .. 33.5, z = 3.2 .. 8.2)
  addSubdividedBox(tris, ox0, 22.5, oy0, iy0, zFloorTop, zLidBot, 3, 1, 4);
  addSubdividedBox(tris, 33.5, ox1, oy0, iy0, zFloorTop, zLidBot, 3, 1, 4);
  addSubdividedBox(tris, 22.5, 33.5, oy0, iy0, zFloorTop, 3.2, 2, 1, 1);
  addSubdividedBox(tris, 22.5, 33.5, oy0, iy0, 8.2, zLidBot, 2, 1, 2);

  // 4. Top lid plate (z = 16.5 .. 18.5)
  addSubdividedBox(tris, ox0, ox1, oy0, oy1, zLidBot, zLidTop, 6, 4, 1);

  // 5. Internal top-lid reinforcing rib (fine subdivision so ONLY colliding rib patch highlights crimson!)
  addSubdividedBox(tris, 18.0, 49.0, 19.0, 24.5, ribBottomZ, zLidBot, 12, 4, 4);

  return { triangles: tris };
}

const CASE4_MODEL_CATALOG = {
  '0603:R': { devUuid: 'd400000000000001', model: 'res-0603', title: 'RES-0603', sizeMm: [1.6, 0.8, 0.55] },
  '0603:C': { devUuid: 'd400000000000002', model: 'cap-0603', title: 'CAP-0603', sizeMm: [1.6, 0.8, 0.55] },
  '0805': { devUuid: 'd400000000000003', model: 'cap-0805', title: 'CAP-0805', sizeMm: [2.0, 1.25, 0.6] },
  'QFN-32': { devUuid: 'd400000000000005', model: 'qfn-32', title: 'QFN-32', sizeMm: [5.0, 5.0, 0.9] },
  'USB-C-16P': { devUuid: 'd400000000000009', model: 'usb-c-16p', title: 'USB-C-16P', sizeMm: [9.0, 7.3, 3.26] },
  'OLED-096-4P': { devUuid: 'd40000000000000b', model: 'oled-096-4p', title: 'OLED-096-4P', sizeMm: [10.16, 2.54, 8.5] },
  'CAP-ELEC-10x10.5': { devUuid: 'd40000000000000d', model: 'cap-elec-10x10.5', title: 'CAP-ELEC-10x10.5', sizeMm: [10.0, 10.0, 10.5] },
};

function resolveCase4Model(c) {
  if (c.footprint === '0603') {
    return c.designator.startsWith('R') ? CASE4_MODEL_CATALOG['0603:R'] : CASE4_MODEL_CATALOG['0603:C'];
  }
  return CASE4_MODEL_CATALOG[c.footprint] ?? null;
}

function buildCase4Epcb2() {
  const lines = [];
  let ticket = 1;
  const push = (outer, inner) => {
    lines.push(`${JSON.stringify(outer)}||${JSON.stringify(inner)}`);
  };

  const components = [
    { designator: 'J1', name: 'USB-C-16P', value: 'USB-C', footprint: 'USB-C-16P', x: 28.0, y: 3.0, angle: 0 },
    { designator: 'CE1', name: '470uF/25V', value: '470uF', footprint: 'CAP-ELEC-10x10.5', x: 28.0, y: 22.0, angle: 0 },
    { designator: 'J2', name: 'OLED-096-4P', value: 'OLED-I2C', footprint: 'OLED-096-4P', x: 43.0, y: 20.5, angle: 0 },
    { designator: 'U1', name: 'STM32G431CBU6', value: 'MCU', footprint: 'QFN-32', x: 14.0, y: 19.0, angle: 0 },
    { designator: 'C1', name: '100nF', value: '100nF', footprint: '0603', x: 14.0, y: 12.0, angle: 0 },
    { designator: 'C2', name: '10uF', value: '10uF', footprint: '0805', x: 14.0, y: 27.0, angle: 0 },
    { designator: 'R1', name: '10k', value: '10k', footprint: '0603', x: 38.0, y: 12.0, angle: 0 },
  ];

  // Emit deduplicated DEVICE sections binding each footprint to offline examples/models/<model>.obj
  const emittedDevices = new Set();
  for (const c of components) {
    const spec = resolveCase4Model(c);
    if (!spec || emittedDevices.has(spec.devUuid)) continue;
    emittedDevices.add(spec.devUuid);
    const [sx, sy, sz] = spec.sizeMm;
    push(
      { type: 'DOCHEAD', ticket: 1 },
      {
        docType: 'DEVICE',
        client: '1f0f511a4641034c',
        uuid: spec.devUuid,
        updateTime: 1777537222142,
        version: '1777537222142',
      },
    );
    push(
      { type: 'META', ticket: 1, id: 'META' },
      {
        title: spec.title,
        source: '',
        tags: [],
        images: [],
        attributes: {
          '3D Model': spec.model,
          '3D Model Title': spec.title,
          '3D Model Transform': `${m(sx)},${m(sy)},${m(sz)},0,0,0,0,0,0`,
        },
      },
    );
  }

  push(
    { type: 'DOCHEAD', ticket: ticket++ },
    {
      docType: 'PCB',
      client: '1f0f511a4641034c',
      uuid: 'a400000000000001',
      updateTime: 1777537222142,
      version: '1777537222142',
    },
  );
  push(
    { type: 'CANVAS', ticket: 1, id: 'CANVAS' },
    {
      originX: 0,
      originY: 0,
      unit: 'mm',
      gridXSize: 10,
      gridYSize: 10,
      snapXSize: 1,
      snapYSize: 1,
      altSnapXSize: 0.1,
      altSnapYSize: 0.1,
      gridType: 'GRID',
      multiGridType: 'GRID',
      multiGridRatio: 10,
      highlightValue: 0.5,
      layerBrightness: 'NORMAL',
    },
  );
  push(
    { type: 'META', ticket: 1, id: 'META' },
    {
      board: 'b400000000000001',
      parent: '',
      title: 'ControllerBoard',
      source: '',
      zIndex: null,
      folder: '',
    },
  );
  push({ type: 'BOARD', ticket: ticket++, id: 'BOARD' }, { path: [['R', 0, m(38), m(56), m(38), 0, 0]] });
  push(
    { type: 'LAYER_PHYS', ticket: ticket++, id: '["LAYER_PHYS",361]' },
    {
      material: 'FR-4',
      thickness: 16,
      permittivity: 4.5,
      lossTangent: 0.02,
      isKeepIsland: false,
      zIndex: 1,
    },
  );

  const holes = [
    { designator: 'H1', x: 4.5, y: 4.5, drillMm: 2.7, padMm: 5.0, spec: 'M2.5' },
    { designator: 'H2', x: 51.5, y: 4.5, drillMm: 2.7, padMm: 5.0, spec: 'M2.5' },
    { designator: 'H3', x: 51.5, y: 33.5, drillMm: 2.7, padMm: 5.0, spec: 'M2.5' },
    { designator: 'H4', x: 4.5, y: 33.5, drillMm: 2.7, padMm: 5.0, spec: 'M2.5' },
  ];

  let idSeq = 0x40000001;
  for (const h of holes) {
    const id = hex16(idSeq++);
    push(
      { type: 'PAD', ticket: ticket++, id },
      {
        partitionId: null,
        groupId: 0,
        layerId: 12,
        locked: false,
        zIndex: -1,
        netName: '',
        num: h.designator,
        centerX: m(h.x),
        centerY: m(h.y),
        padAngle: 0,
        hole: { holeType: 'ROUND', width: m(h.drillMm), height: m(h.drillMm) },
        defaultPad: { padType: 'ELLIPSE', width: m(h.padMm), height: m(h.padMm) },
        specialPad: [],
        padOffsetX: 0,
        padOffsetY: 0,
        relativeAngle: 0,
        plated: false,
        padType: 'NORMAL',
        topSolderExpansion: null,
        bottomSolderExpansion: null,
        topPasteExpansion: null,
        bottomPasteExpansion: null,
        connectMode: null,
        spokeSpace: null,
        spokeWidth: null,
        spokeAngle: null,
        padLen: 0,
        attrsMap: { Designator: h.designator, Spec: h.spec },
      },
    );
  }

  for (const c of components) {
    const compId = hex16(idSeq++);
    const spec = resolveCase4Model(c);
    push(
      { type: 'COMPONENT', ticket: ticket++, id: compId },
      {
        partitionId: null,
        groupId: 0,
        layerId: 1,
        locked: false,
        zIndex: -1,
        x: m(c.x),
        y: m(c.y),
        angle: c.angle,
        attrs: {
          DeviceName: JSON.stringify({ uuid: spec?.devUuid ?? '', name: c.name, source: '' }),
          Devices: '[]',
          Footprints: '[]',
        },
        footprintPrimitives: true,
      },
    );

    const attrs = [
      ['Designator', c.designator, true],
      ['Name', c.name, false],
      ['Value', c.value, false],
      ['Footprint', c.footprint, false],
      ...(spec ? [['Device', spec.devUuid, false]] : []),
    ];
    let attrIdx = 1;
    for (const [key, value, visible] of attrs) {
      const attrId = `${compId}${attrIdx.toString(16).padStart(6, '0')}`;
      attrIdx++;
      push(
        { type: 'ATTR', ticket: ticket++, id: attrId },
        {
          locked: false,
          zIndex: null,
          layerId: 3,
          parentId: compId,
          x: null,
          y: null,
          key,
          value,
          keyVisible: false,
          valueVisible: visible,
          fontFamily: 'default',
          fontSize: 40,
          strokeWidth: 6,
          bold: false,
          italic: false,
          origin: 'CENTER_MIDDLE',
          angle: 0,
          reverse: false,
          expansion: 0,
          mirror: false,
        },
      );
    }
  }

  return lines.map((l, idx) => (idx < lines.length - 1 ? `${l}|` : l)).join('\n') + '\n';
}

async function main() {
  const case4Dir = path.join(ROOT, 'examples/case-4-external-shell-collision');
  await fs.mkdir(path.join(case4Dir, 'pcb'), { recursive: true });

  const manifest = {
    formatVersion: '3.0',
    title: 'external-shell-collision',
    boards: [{ title: 'ControllerBoard', pcb: 'pcb/ControllerBoard.epcb2' }],
    generator: 'eprj-mcad-v2-examples',
  };
  await fs.writeFile(
    path.join(case4Dir, 'external-shell-collision.eprj3'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  await fs.writeFile(path.join(case4Dir, 'pcb', 'ControllerBoard.epcb2'), buildCase4Epcb2(), 'utf8');

  // External STL 1: Internal reinforcing rib dips to z=11.2mm (9.2mm above PCB bottom) -> crashes CE1 & J2!
  const collisionMesh = buildExternalShellMesh(11.2);
  await fs.writeFile(
    path.join(case4Dir, 'external-shell-collision.stl'),
    exportStlBinary(collisionMesh, 'eprj-mcad case-4 internal-rib collision shell'),
  );

  // External STL 2: Internal rib raised/trimmed to z=14.9mm (12.9mm above PCB bottom) -> 0 collisions!
  const fixedMesh = buildExternalShellMesh(14.9);
  await fs.writeFile(
    path.join(case4Dir, 'external-shell-fixed.stl'),
    exportStlBinary(fixedMesh, 'eprj-mcad case-4 internal-rib fixed shell'),
  );

  console.log(
    `Generated case-4-external-shell-collision: collision.stl (${collisionMesh.triangles.length} tris), fixed.stl (${fixedMesh.triangles.length} tris)`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
