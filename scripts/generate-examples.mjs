import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MM_TO_MIL = 1 / 0.0254;
const m = (mm) => Number((mm * MM_TO_MIL).toFixed(4));

function hex16(seed) {
  return seed.toString(16).padStart(16, '0').slice(0, 16);
}

const MODEL_CATALOG = {
  '0603:R': { devUuid: 'd000000000000001', model: 'res-0603', title: 'RES-0603', sizeMm: [1.6, 0.8, 0.55] },
  '0603:C': { devUuid: 'd000000000000002', model: 'cap-0603', title: 'CAP-0603', sizeMm: [1.6, 0.8, 0.55] },
  '0805': { devUuid: 'd000000000000003', model: 'cap-0805', title: 'CAP-0805', sizeMm: [2.0, 1.25, 0.6] },
  'SOT-23': { devUuid: 'd000000000000004', model: 'sot-23', title: 'SOT-23', sizeMm: [2.9, 2.4, 1.1] },
  'QFN-32': { devUuid: 'd000000000000005', model: 'qfn-32', title: 'QFN-32', sizeMm: [5.0, 5.0, 0.9] },
  'SOIC-8': { devUuid: 'd000000000000006', model: 'soic-8', title: 'SOIC-8', sizeMm: [5.0, 6.0, 1.75] },
  'LQFP-48': { devUuid: 'd000000000000007', model: 'lqfp-48', title: 'LQFP-48', sizeMm: [9.0, 9.0, 1.6] },
  'TO-252': { devUuid: 'd000000000000008', model: 'to-252', title: 'TO-252', sizeMm: [6.6, 10.0, 2.3] },
  'USB-C-16P': { devUuid: 'd000000000000009', model: 'usb-c-16p', title: 'USB-C-16P', sizeMm: [9.0, 7.3, 3.26] },
  'SIDE-TACT-SWITCH': {
    devUuid: 'd00000000000000a',
    model: 'side-tact-switch',
    title: 'SIDE-TACT-SWITCH',
    sizeMm: [4.8, 4.25, 3.5],
    offMm: [0, -0.375, 0],
  },
  'OLED-096-4P': { devUuid: 'd00000000000000b', model: 'oled-096-4p', title: 'OLED-096-4P', sizeMm: [10.16, 2.54, 8.5] },
  'HDR-M-2.54-1x4-RA': {
    devUuid: 'd00000000000000c',
    model: 'hdr-m-254-1x4-ra',
    title: 'HDR-M-2.54-1x4-RA',
    sizeMm: [10.16, 5.27, 3.2],
    offMm: [0, -1.365, 0],
  },
  'CAP-ELEC-10x10.5': { devUuid: 'd00000000000000d', model: 'cap-elec-10x10.5', title: 'CAP-ELEC-10x10.5', sizeMm: [10.0, 10.0, 10.5] },
  'CAP-ELEC-10x14.5': { devUuid: 'd00000000000000e', model: 'cap-elec-10x14.5', title: 'CAP-ELEC-10x14.5', sizeMm: [10.0, 10.0, 14.5] },
  'IND-SMD-12x12x13.2': { devUuid: 'd00000000000000f', model: 'ind-smd-12x12x13.2', title: 'IND-SMD-12x12x13.2', sizeMm: [12.0, 12.0, 13.2] },
};

function resolveModelSpec(c) {
  if (c.footprint === '0603') {
    return c.designator.startsWith('R') ? MODEL_CATALOG['0603:R'] : MODEL_CATALOG['0603:C'];
  }
  return MODEL_CATALOG[c.footprint] ?? null;
}

function buildEpcb2({ docUuid, boardUuid, title, boardPath, holes, components }) {
  const lines = [];
  let ticket = 1;

  const push = (outer, inner) => {
    lines.push(`${JSON.stringify(outer)}||${JSON.stringify(inner)}`);
  };

  // Emit deduplicated DEVICE sections binding each footprint to offline examples/models/<model>.obj
  const emittedDevices = new Set();
  for (const c of components) {
    const spec = resolveModelSpec(c);
    if (!spec || emittedDevices.has(spec.devUuid)) continue;
    emittedDevices.add(spec.devUuid);
    const [sx, sy, sz] = spec.sizeMm;
    const [ox, oy, oz] = spec.offMm ?? [0, 0, 0];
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
          '3D Model Transform': `${m(sx)},${m(sy)},${m(sz)},0,0,0,${m(ox)},${m(oy)},${m(oz)}`,
        },
      },
    );
  }

  push(
    { type: 'DOCHEAD', ticket: ticket++ },
    {
      docType: 'PCB',
      client: '1f0f511a4641034c',
      uuid: docUuid,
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
      board: boardUuid,
      parent: '',
      title,
      source: '',
      zIndex: null,
      folder: '',
    },
  );
  push({ type: 'BOARD', ticket: ticket++, id: 'BOARD' }, { path: boardPath });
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

  let idSeq = 0x10000001;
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
        plated: Boolean(h.plated),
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
    const spec = resolveModelSpec(c);
    push(
      { type: 'COMPONENT', ticket: ticket++, id: compId },
      {
        partitionId: null,
        groupId: 0,
        layerId: c.side === 'bottom' ? 2 : 1,
        locked: false,
        zIndex: -1,
        x: m(c.x),
        y: m(c.y),
        angle: c.angle ?? 0,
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
      ['Value', c.value ?? c.name, false],
      ['Footprint', c.footprint, false],
      ...(spec ? [['Device', spec.devUuid, false]] : []),
      ...(c.heightMm ? [['HEIGHT', `${c.heightMm}mm`, false]] : []),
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
          layerId: c.side === 'bottom' ? 4 : 3,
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
          mirror: c.side === 'bottom',
        },
      );
    }
  }

  // EasyEDA Pro 3.x format: every line except the very last ends with '|' + LF
  return lines.map((l, idx) => (idx < lines.length - 1 ? `${l}|` : l)).join('\n') + '\n';
}

async function writeProject(relDir, projectName, pcbFileName, spec) {
  const dir = path.join(ROOT, relDir);
  await fs.mkdir(path.join(dir, 'pcb'), { recursive: true });
  const manifest = {
    formatVersion: '3.0',
    title: projectName,
    boards: [{ title: spec.title, pcb: `pcb/${pcbFileName}` }],
    generator: 'eprj-mcad-examples',
  };
  await fs.writeFile(path.join(dir, `${projectName}.eprj3`), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await fs.writeFile(path.join(dir, 'pcb', pcbFileName), buildEpcb2(spec), 'utf8');
}

// Case 1: Screw Collision (Broken) & Fixed
const case1Holes = [
  { designator: 'H1', x: 5, y: 5, drillMm: 3.2, padMm: 5.8, spec: 'M3' },
  { designator: 'H2', x: 55, y: 5, drillMm: 3.2, padMm: 5.8, spec: 'M3' },
  { designator: 'H3', x: 55, y: 35, drillMm: 3.2, padMm: 5.8, spec: 'M3' },
  { designator: 'H4', x: 5, y: 35, drillMm: 3.2, padMm: 5.8, spec: 'M3' },
];
const case1CommonComps = [
  { designator: 'U2', name: 'STM32G030K8T6', value: 'MCU', footprint: 'QFN-32', x: 30, y: 20, angle: 0 },
  { designator: 'R1', name: '10k', value: '10k', footprint: '0603', x: 20, y: 20, angle: 0 },
  { designator: 'C2', name: '10uF', value: '10uF', footprint: '0805', x: 40, y: 20, angle: 90 },
  { designator: 'J1', name: 'TYPE-C-16P', value: 'USB-C', footprint: 'USB-C-16P', x: 30, y: 3.0, angle: 0 },
];

await writeProject('examples/case-1-screw-collision', 'screw-collision', 'MainBoard.epcb2', {
  docUuid: 'a100000000000001',
  boardUuid: 'b100000000000001',
  title: 'ScrewCollisionBoard',
  boardPath: [['R', 0, m(40), m(60), m(40), 0, 0]],
  holes: case1Holes,
  components: [
    ...case1CommonComps,
    // Intentionally inside M3 keepout radius (3.5mm) of H1(5,5) and H3(55,35)
    { designator: 'C1', name: '100nF', value: '100nF', footprint: '0603', x: 7.2, y: 5.0, angle: 0 },
    { designator: 'U1', name: 'SI2302', value: 'MOSFET', footprint: 'SOT-23', x: 52.8, y: 33.6, angle: 0 },
  ],
});

await writeProject('examples/case-1-screw-collision/fixed', 'screw-collision-fixed', 'MainBoard.epcb2', {
  docUuid: 'a100000000000002',
  boardUuid: 'b100000000000002',
  title: 'ScrewCollisionBoard_Fixed',
  boardPath: [['R', 0, m(40), m(60), m(40), 0, 0]],
  holes: case1Holes,
  components: [
    ...case1CommonComps,
    // Shifted cleanly outside M3 keepout radius per eprj-mcad escape vector
    { designator: 'C1', name: '100nF', value: '100nF', footprint: '0603', x: 10.2, y: 5.0, angle: 0 },
    { designator: 'U1', name: 'SI2302', value: 'MOSFET', footprint: 'SOT-23', x: 49.0, y: 31.0, angle: 0 },
  ],
});

// Case 2: Type-C + OLED Header + Side Tactile Switch + 4x M2 Sensor Shell
await writeProject('examples/case-2-typec-sensor-shell', 'typec-sensor-shell', 'SensorBoard.epcb2', {
  docUuid: 'a200000000000001',
  boardUuid: 'b200000000000001',
  title: 'TypeCSensorBoard',
  boardPath: [['R', 0, m(34), m(52), m(34), 0, m(2.0)]],
  holes: [
    { designator: 'H1', x: 4.5, y: 4.5, drillMm: 2.2, padMm: 4.2, spec: 'M2' },
    { designator: 'H2', x: 47.5, y: 4.5, drillMm: 2.2, padMm: 4.2, spec: 'M2' },
    { designator: 'H3', x: 47.5, y: 29.5, drillMm: 2.2, padMm: 4.2, spec: 'M2' },
    { designator: 'H4', x: 4.5, y: 29.5, drillMm: 2.2, padMm: 4.2, spec: 'M2' },
  ],
  components: [
    { designator: 'J1', name: 'USB-C-16P', value: 'USB-C', footprint: 'USB-C-16P', x: 26.0, y: 3.0, angle: 0 },
    { designator: 'SW1', name: 'KEY-SIDE', value: 'RESET', footprint: 'SIDE-TACT-SWITCH', x: 50.3, y: 17.0, angle: 90 },
    { designator: 'J2', name: 'OLED-096-4P', value: 'OLED-I2C', footprint: 'OLED-096-4P', x: 26.0, y: 27.5, angle: 0 },
    { designator: 'U1', name: 'ESP32-C3', value: 'MCU', footprint: 'QFN-32', x: 26.0, y: 16.5, angle: 0 },
    { designator: 'U2', name: 'SHT30', value: 'TempSensor', footprint: 'SOIC-8', x: 13.0, y: 17.0, angle: 0 },
    { designator: 'C1', name: '100nF', value: '100nF', footprint: '0603', x: 19.0, y: 12.0, angle: 0 },
    { designator: 'C2', name: '10uF', value: '10uF', footprint: '0805', x: 33.5, y: 12.0, angle: 0 },
    { designator: 'R1', name: '4.7k', value: '4.7k', footprint: '0603', x: 18.0, y: 22.0, angle: 0 },
    { designator: 'R2', name: '4.7k', value: '4.7k', footprint: '0603', x: 34.0, y: 22.0, angle: 0 },
  ],
});

// Case 3: Irregular chamfered concave L-shaped multi-hole board + tall caps/inductor + recessed USB-C
await writeProject('examples/case-3-complex-board', 'complex-board', 'ComplexBoard.epcb2', {
  docUuid: 'a300000000000001',
  boardUuid: 'b300000000000001',
  title: 'ComplexLShapedPowerBoard',
  boardPath: [[
    m(0), m(0), 'L',
    m(74), m(0),
    m(80), m(6),
    m(80), m(32),
    m(46), m(32),
    m(46), m(60),
    m(0), m(60),
    m(0), m(0),
  ]],
  holes: [
    { designator: 'H1', x: 6, y: 6, drillMm: 3.2, padMm: 5.8, spec: 'M3' },
    { designator: 'H2', x: 72, y: 6, drillMm: 3.2, padMm: 5.8, spec: 'M3' },
    { designator: 'H3', x: 74, y: 26, drillMm: 2.7, padMm: 5.0, spec: 'M2.5' },
    { designator: 'H4', x: 40, y: 54, drillMm: 2.7, padMm: 5.0, spec: 'M2.5' },
    { designator: 'H5', x: 6, y: 54, drillMm: 3.2, padMm: 5.8, spec: 'M3' },
  ],
  components: [
    // Tall components exceeding 12mm cavity height limit
    { designator: 'CE1', name: '470uF/35V', value: '470uF', footprint: 'CAP-ELEC-10x14.5', x: 20.0, y: 40.0, angle: 0 },
    { designator: 'L1', name: '22uH-10A', value: '22uH', footprint: 'IND-SMD-12x12x13.2', x: 56.0, y: 16.0, angle: 0 },
    // Intentionally recessed USB-C connector (protrusion = -1.45mm -> plug collides with 2mm shell wall!)
    { designator: 'J1', name: 'USB-C-16P', value: 'USB-C', footprint: 'USB-C-16P', x: 34.0, y: 5.1, angle: 0 },
    // Properly aligned right-angle debug header on right edge
    { designator: 'J2', name: 'DEBUG-HDR', value: '1x4-RA', footprint: 'HDR-M-2.54-1x4-RA', x: 77.8, y: 18.0, angle: 90 },
    // Normal low-profile ICs and passives
    { designator: 'U1', name: 'STM32F405RGT6', value: 'MCU', footprint: 'LQFP-48', x: 23.0, y: 20.0, angle: 0 },
    { designator: 'U2', name: 'TPS54331', value: 'BUCK', footprint: 'TO-252', x: 41.0, y: 16.0, angle: 0 },
    { designator: 'C1', name: '100nF', value: '100nF', footprint: '0603', x: 15.0, y: 28.0, angle: 0 },
    { designator: 'C2', name: '22uF', value: '22uF', footprint: '0805', x: 32.0, y: 36.0, angle: 0 },
    { designator: 'R1', name: '1k', value: '1k', footprint: '0603', x: 32.0, y: 45.0, angle: 0 },
  ],
});

console.log('Generated all 3 competition examples (4 .eprj3 projects) successfully.');
