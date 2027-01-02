import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'examples', 'models');

/**
 * Shared EasyEDA-compatible inline-MTL Wavefront OBJ builder.
 * All meshes are authored directly in millimeters (Z-up, centered XY around 0, seated at Z >= 0)
 * with outward-facing CCW triangles and physically-tuned sRGB materials (standard `d 1.0`).
 */
const MATERIALS = {
  steel: { kd: [0.82, 0.84, 0.87], ks: [0.72, 0.72, 0.74] }, // Brushed stainless / tin shield
  silver: { kd: [0.86, 0.87, 0.89], ks: [0.78, 0.78, 0.80] }, // Bright tinned leads / aluminum can
  gold: { kd: [0.92, 0.74, 0.20], ks: [0.76, 0.62, 0.16] }, // Gold header pins & USB-C contacts
  epoxy: { kd: [0.16, 0.18, 0.21], ks: [0.06, 0.06, 0.07] }, // Matte IC black epoxy
  plastic: { kd: [0.11, 0.13, 0.16], ks: [0.05, 0.05, 0.06] }, // Matte black nylon/PBT housing
  ferrite: { kd: [0.24, 0.26, 0.29], ks: [0.10, 0.10, 0.11] }, // Shielded ferrite inductor core
  ceramic: { kd: [0.68, 0.46, 0.26], ks: [0.18, 0.14, 0.10] }, // Warm MLCC ceramic capacitor body
  resistor: { kd: [0.14, 0.17, 0.22], ks: [0.08, 0.08, 0.10] }, // Dark chip resistor overcoat
  marking: { kd: [0.94, 0.95, 0.96], ks: [0.16, 0.16, 0.16] }, // White silkscreen / pin-1 mark
  amber: { kd: [0.88, 0.66, 0.14], ks: [0.18, 0.15, 0.08] }, // Tactile switch yellow-amber button
  polarity: { kd: [0.12, 0.22, 0.38], ks: [0.12, 0.14, 0.18] }, // Electrolytic negative stripe
};

class ObjBuilder {
  constructor(title) {
    this.title = title;
    this.verts = [];
    this.buckets = new Map();
  }

  addVert(x, y, z) {
    this.verts.push([
      Number(x.toFixed(4)),
      Number(y.toFixed(4)),
      Number(z.toFixed(4)),
    ]);
    return this.verts.length; // 1-indexed
  }

  addTri(mat, i0, i1, i2) {
    let list = this.buckets.get(mat);
    if (!list) {
      list = [];
      this.buckets.set(mat, list);
    }
    list.push([i0, i1, i2]);
  }

  addQuad(mat, i0, i1, i2, i3) {
    this.addTri(mat, i0, i1, i2);
    this.addTri(mat, i0, i2, i3);
  }

  /** Axis-aligned closed box [x0..x1, y0..y1, z0..z1] with outward CCW faces. */
  addBox(mat, x0, x1, y0, y1, z0, z1) {
    if (x1 <= x0 + 1e-5 || y1 <= y0 + 1e-5 || z1 <= z0 + 1e-5) return;
    const v000 = this.addVert(x0, y0, z0);
    const v100 = this.addVert(x1, y0, z0);
    const v110 = this.addVert(x1, y1, z0);
    const v010 = this.addVert(x0, y1, z0);
    const v001 = this.addVert(x0, y0, z1);
    const v101 = this.addVert(x1, y0, z1);
    const v111 = this.addVert(x1, y1, z1);
    const v011 = this.addVert(x0, y1, z1);

    this.addQuad(mat, v001, v101, v111, v011); // +Z top
    this.addQuad(mat, v010, v110, v100, v000); // -Z bottom
    this.addQuad(mat, v000, v100, v101, v001); // -Y front
    this.addQuad(mat, v110, v010, v011, v111); // +Y back
    this.addQuad(mat, v010, v000, v001, v011); // -X left
    this.addQuad(mat, v100, v110, v111, v101); // +X right
  }

  addCenteredBox(mat, cx, cy, z0, w, d, h) {
    this.addBox(mat, cx - w * 0.5, cx + w * 0.5, cy - d * 0.5, cy + d * 0.5, z0, z0 + h);
  }

  /** Closed prism extruded along Z from a 2D CCW polygon. */
  addPrism(mat, pts, z0, z1) {
    if (pts.length < 3 || z1 <= z0 + 1e-5) return;
    const n = pts.length;
    const bot = pts.map(([x, y]) => this.addVert(x, y, z0));
    const top = pts.map(([x, y]) => this.addVert(x, y, z1));

    // Side walls
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.addQuad(mat, bot[i], bot[j], top[j], top[i]);
    }
    // Fan-triangulate convex top & bottom caps around centroid
    const cx = pts.reduce((s, p) => s + p[0], 0) / n;
    const cy = pts.reduce((s, p) => s + p[1], 0) / n;
    const cTop = this.addVert(cx, cy, z1);
    const cBot = this.addVert(cx, cy, z0);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      this.addTri(mat, cTop, top[i], top[j]);
      this.addTri(mat, cBot, bot[j], bot[i]);
    }
  }

  /** Vertical closed cylinder (or frustum) centered at (cx, cy). */
  addCylinder(mat, cx, cy, rBot, rTop, z0, z1, segs = 28) {
    const bot = [];
    const top = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      bot.push(this.addVert(cx + ca * rBot, cy + sa * rBot, z0));
      top.push(this.addVert(cx + ca * rTop, cy + sa * rTop, z1));
    }
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.addQuad(mat, bot[i], bot[j], top[j], top[i]);
    }
    const cTop = this.addVert(cx, cy, z1);
    const cBot = this.addVert(cx, cy, z0);
    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.addTri(mat, cTop, top[i], top[j]);
      this.addTri(mat, cBot, bot[j], bot[i]);
    }
  }

  /** Bent gull-wing lead emerging along +/-Y or +/-X from IC body edge down to z=0 pad foot. */
  addGullWingLead(mat, axis, dir, lateralPos, bodyEdge, outerEdge, bodyZ, leadW, leadT) {
    const mid = bodyEdge + (outerEdge - bodyEdge) * 0.42;
    const knee = bodyEdge + (outerEdge - bodyEdge) * 0.56;
    if (axis === 'y') {
      const yA = dir > 0 ? bodyEdge : mid;
      const yB = dir > 0 ? mid : bodyEdge;
      const yK0 = dir > 0 ? mid - leadT * 0.35 : knee;
      const yK1 = dir > 0 ? knee : mid + leadT * 0.35;
      const yF0 = dir > 0 ? knee - leadT * 0.35 : outerEdge;
      const yF1 = dir > 0 ? outerEdge : knee + leadT * 0.35;
      this.addBox(mat, lateralPos - leadW * 0.5, lateralPos + leadW * 0.5, yA, yB, bodyZ - leadT, bodyZ);
      this.addBox(mat, lateralPos - leadW * 0.5, lateralPos + leadW * 0.5, yK0, yK1, 0, bodyZ);
      this.addBox(mat, lateralPos - leadW * 0.5, lateralPos + leadW * 0.5, yF0, yF1, 0, leadT);
    } else {
      const xA = dir > 0 ? bodyEdge : mid;
      const xB = dir > 0 ? mid : bodyEdge;
      const xK0 = dir > 0 ? mid - leadT * 0.35 : knee;
      const xK1 = dir > 0 ? knee : mid + leadT * 0.35;
      const xF0 = dir > 0 ? knee - leadT * 0.35 : outerEdge;
      const xF1 = dir > 0 ? outerEdge : knee + leadT * 0.35;
      this.addBox(mat, xA, xB, lateralPos - leadW * 0.5, lateralPos + leadW * 0.5, bodyZ - leadT, bodyZ);
      this.addBox(mat, xK0, xK1, lateralPos - leadW * 0.5, lateralPos + leadW * 0.5, 0, bodyZ);
      this.addBox(mat, xF0, xF1, lateralPos - leadW * 0.5, lateralPos + leadW * 0.5, 0, leadT);
    }
  }

  toObjString() {
    const out = [`# eprj-mcad built-in offline 3D component model: ${this.title}`, `# Units: mm, Z-up`];
    for (const matName of this.buckets.keys()) {
      const m = MATERIALS[matName];
      out.push(`newmtl ${matName}`);
      out.push(`Ka ${m.kd[0]} ${m.kd[1]} ${m.kd[2]}`);
      out.push(`Kd ${m.kd[0]} ${m.kd[1]} ${m.kd[2]}`);
      out.push(`Ks ${m.ks[0]} ${m.ks[1]} ${m.ks[2]}`);
      out.push('d 1.0');
      out.push('endmtl');
    }
    for (const [x, y, z] of this.verts) {
      out.push(`v ${x} ${y} ${z}`);
    }
    for (const [matName, tris] of this.buckets.entries()) {
      out.push(`usemtl ${matName}`);
      for (const [a, b, c] of tris) {
        out.push(`f ${a} ${b} ${c}`);
      }
    }
    return out.join('\n') + '\n';
  }
}

function chamferRectPts(w, d, c) {
  const hw = w * 0.5;
  const hd = d * 0.5;
  return [
    [-hw + c, -hd],
    [hw - c, -hd],
    [hw, -hd + c],
    [hw, hd - c],
    [hw - c, hd],
    [-hw + c, hd],
    [-hw, hd - c],
    [-hw, -hd + c],
  ];
}

// 1. 0603 Chip Resistor (1.60 x 0.80 x 0.55 mm)
function buildChipResistor(title, w, d, h) {
  const b = new ObjBuilder(title);
  const cap = w * 0.22;
  b.addBox('resistor', -w * 0.5 + cap * 0.85, w * 0.5 - cap * 0.85, -d * 0.48, d * 0.48, 0.02, h - 0.02);
  b.addBox('silver', -w * 0.5, -w * 0.5 + cap, -d * 0.5, d * 0.5, 0, h);
  b.addBox('silver', w * 0.5 - cap, w * 0.5, -d * 0.5, d * 0.5, 0, h);
  b.addCenteredBox('marking', 0, 0, h - 0.025, w * 0.34, d * 0.28, 0.025);
  return b.toObjString();
}

// 2. MLCC Ceramic Capacitor (0603 / 0805)
function buildChipCapacitor(title, w, d, h) {
  const b = new ObjBuilder(title);
  const cap = w * 0.23;
  b.addBox('ceramic', -w * 0.5 + cap * 0.85, w * 0.5 - cap * 0.85, -d * 0.48, d * 0.48, 0.02, h - 0.02);
  b.addBox('silver', -w * 0.5, -w * 0.5 + cap, -d * 0.5, d * 0.5, 0, h);
  b.addBox('silver', w * 0.5 - cap, w * 0.5, -d * 0.5, d * 0.5, 0, h);
  return b.toObjString();
}

// 3. SOT-23 (2.90 x 2.40 x 1.10 mm)
function buildSot23() {
  const b = new ObjBuilder('SOT-23');
  b.addCenteredBox('epoxy', 0, 0, 0.14, 2.90, 1.32, 0.96);
  // 2 leads on -Y, 1 lead on +Y reaching +/-1.20mm
  b.addGullWingLead('silver', 'y', -1, -0.95, -0.66, -1.20, 0.48, 0.42, 0.15);
  b.addGullWingLead('silver', 'y', -1, 0.95, -0.66, -1.20, 0.48, 0.42, 0.15);
  b.addGullWingLead('silver', 'y', 1, 0, 0.66, 1.20, 0.48, 0.42, 0.15);
  return b.toObjString();
}

// 4. QFN-32 (5.00 x 5.00 x 0.90 mm)
function buildQfn32() {
  const b = new ObjBuilder('QFN-32');
  b.addPrism('epoxy', chamferRectPts(4.96, 4.96, 0.16), 0.03, 0.84);
  b.addPrism('epoxy', chamferRectPts(4.78, 4.78, 0.14), 0.84, 0.90);
  b.addCylinder('marking', -1.85, 1.85, 0.24, 0.24, 0.88, 0.90, 14);
  // 8 perimeter pads per side
  for (let i = 0; i < 8; i++) {
    const t = (i - 3.5) * 0.5;
    b.addCenteredBox('silver', t, -2.41, 0, 0.24, 0.18, 0.22);
    b.addCenteredBox('silver', t, 2.41, 0, 0.24, 0.18, 0.22);
    b.addCenteredBox('silver', -2.41, t, 0, 0.18, 0.24, 0.22);
    b.addCenteredBox('silver', 2.41, t, 0, 0.18, 0.24, 0.22);
  }
  return b.toObjString();
}

// 5. SOIC-8 (5.00 x 6.00 x 1.75 mm)
function buildSoic8() {
  const b = new ObjBuilder('SOIC-8');
  b.addPrism('epoxy', chamferRectPts(5.00, 3.92, 0.2), 0.18, 1.65);
  b.addPrism('epoxy', chamferRectPts(4.76, 3.68, 0.18), 1.65, 1.75);
  b.addCylinder('marking', -1.85, -1.25, 0.30, 0.30, 1.72, 1.75, 14);
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 1.27;
    b.addGullWingLead('silver', 'y', -1, x, -1.96, -3.00, 0.82, 0.42, 0.20);
    b.addGullWingLead('silver', 'y', 1, x, 1.96, 3.00, 0.82, 0.42, 0.20);
  }
  return b.toObjString();
}

// 6. LQFP-48 (9.00 x 9.00 x 1.60 mm)
function buildLqfp48() {
  const b = new ObjBuilder('LQFP-48');
  b.addPrism('epoxy', chamferRectPts(7.00, 7.00, 0.28), 0.12, 1.46);
  b.addPrism('epoxy', chamferRectPts(6.68, 6.68, 0.24), 1.46, 1.60);
  b.addCylinder('marking', -2.45, 2.45, 0.36, 0.36, 1.57, 1.60, 16);
  for (let i = 0; i < 12; i++) {
    const t = (i - 5.5) * 0.5;
    b.addGullWingLead('silver', 'y', -1, t, -3.50, -4.50, 0.78, 0.22, 0.16);
    b.addGullWingLead('silver', 'y', 1, t, 3.50, 4.50, 0.78, 0.22, 0.16);
    b.addGullWingLead('silver', 'x', -1, t, -3.50, -4.50, 0.78, 0.22, 0.16);
    b.addGullWingLead('silver', 'x', 1, t, 3.50, 4.50, 0.78, 0.22, 0.16);
  }
  return b.toObjString();
}

// 7. TO-252 / DPAK (6.60 x 10.00 x 2.30 mm)
function buildTo252() {
  const b = new ObjBuilder('TO-252');
  // Exposed rear heatsink tab (+Y side up to +5.0mm)
  b.addBox('silver', -2.65, 2.65, 1.80, 5.00, 0.0, 0.52);
  // Matte black molded package body
  b.addPrism('epoxy', chamferRectPts(6.60, 6.10, 0.25), 0.05, 2.30);
  // Front 2 bent power leads (-Y side down to -5.0mm) + middle stub
  b.addGullWingLead('silver', 'y', -1, -2.28, -3.05, -5.00, 0.92, 0.78, 0.26);
  b.addGullWingLead('silver', 'y', -1, 2.28, -3.05, -5.00, 0.92, 0.78, 0.26);
  b.addBox('silver', -0.45, 0.45, -3.75, -3.05, 0.40, 0.92);
  return b.toObjString();
}

// 8. USB-C 16-Pin Receptacle (9.00 x 7.30 x 3.26 mm, mating opening at -Y)
function buildUsbC16P() {
  const b = new ObjBuilder('USB-C-16P');
  const w = 9.0;
  const d = 7.3;
  const h = 3.26;
  const yFront = -d * 0.5; // -3.65
  const yBack = d * 0.5; // +3.65
  const t = 0.34; // stainless steel shell thickness

  // Rounded-corner outer stainless steel shell built as top/bottom/left/right walls + beveled corners
  // Bottom, Top, Left, Right shell walls around recessed mouth (from yFront to yBack - 0.5)
  const shellBack = yBack - 0.45;
  b.addBox('steel', -w * 0.5 + 0.5, w * 0.5 - 0.5, yFront, shellBack, 0, t); // bottom
  b.addBox('steel', -w * 0.5 + 0.5, w * 0.5 - 0.5, yFront, shellBack, h - t, h); // top
  b.addBox('steel', -w * 0.5, -w * 0.5 + 0.55, yFront, shellBack, 0.45, h - 0.45); // left wall
  b.addBox('steel', w * 0.5 - 0.55, w * 0.5, yFront, shellBack, 0.45, h - 0.45); // right wall
  // 4 corner bevel bridges along Y
  b.addBox('steel', -w * 0.5 + 0.16, -w * 0.5 + 0.65, yFront, shellBack, 0.14, 0.55);
  b.addBox('steel', w * 0.5 - 0.65, w * 0.5 - 0.16, yFront, shellBack, 0.14, 0.55);
  b.addBox('steel', -w * 0.5 + 0.16, -w * 0.5 + 0.65, yFront, shellBack, h - 0.55, h - 0.14);
  b.addBox('steel', w * 0.5 - 0.65, w * 0.5 - 0.16, yFront, shellBack, h - 0.55, h - 0.14);
  // Rear metal closure shield
  b.addBox('steel', -w * 0.5 + 0.2, w * 0.5 - 0.2, shellBack - 0.35, shellBack, 0.25, h - 0.25);

  // Dark recessed cavity backstop + internal center mating tongue
  b.addBox('plastic', -w * 0.5 + 0.55, w * 0.5 - 0.55, shellBack - 1.3, shellBack - 0.35, t, h - t);
  b.addBox('plastic', -3.35, 3.35, yFront + 0.85, shellBack - 1.2, h * 0.5 - 0.34, h * 0.5 + 0.34);

  // Gold contact fingers along top & bottom of tongue
  for (let i = 0; i < 8; i++) {
    const x = (i - 3.5) * 0.72;
    b.addCenteredBox('gold', x, yFront + 2.4, h * 0.5 + 0.34, 0.28, 2.8, 0.08);
    b.addCenteredBox('gold', x, yFront + 2.4, h * 0.5 - 0.42, 0.28, 2.8, 0.08);
  }

  // Rear 16-pin SMD lead row protruding slightly to +Y (yBack = +3.65)
  for (let i = 0; i < 12; i++) {
    const x = (i - 5.5) * 0.56;
    b.addBox('silver', x - 0.14, x + 0.14, shellBack, yBack, 0, 0.28);
  }
  // 4 side mounting leg brackets
  b.addBox('steel', -w * 0.5, -w * 0.5 + 0.42, -2.5, -1.6, 0, 0.6);
  b.addBox('steel', w * 0.5 - 0.42, w * 0.5, -2.5, -1.6, 0, 0.6);
  b.addBox('steel', -w * 0.5, -w * 0.5 + 0.42, 1.3, 2.2, 0, 0.6);
  b.addBox('steel', w * 0.5 - 0.42, w * 0.5, 1.3, 2.2, 0, 0.6);

  return b.toObjString();
}

// 9. Side Tactile Switch (4.80 x 4.25 x 3.50 mm overall: 3.50mm body + 0.75mm front actuator plunger to -2.50mm)
function buildSideTactSwitch() {
  const b = new ObjBuilder('SIDE-TACT-SWITCH');
  // Main black housing (y = -1.75 .. +1.75)
  b.addBox('plastic', -2.30, 2.30, -1.75, 1.75, 0.05, 3.15);
  // Stainless steel top clamp cover
  b.addBox('steel', -2.40, 2.40, -1.70, 1.70, 3.15, 3.50);
  b.addBox('steel', -2.40, -2.18, -1.25, 1.45, 0.0, 3.25);
  b.addBox('steel', 2.18, 2.40, -1.25, 1.45, 0.0, 3.25);
  // Side-actuated plunger button protruding 0.75mm beyond housing to -Y = -2.50mm
  b.addBox('amber', -1.15, 1.15, -2.50, -1.75, 0.95, 2.55);
  // 2 rear silver SMD solder legs
  b.addBox('silver', -1.85, -1.25, 1.45, 1.75, 0.0, 0.32);
  b.addBox('silver', 1.25, 1.85, 1.45, 1.75, 0.0, 0.32);
  return b.toObjString();
}

// 10. OLED 4-Pin 2.54mm Female Header (10.16 x 2.54 x 8.50 mm, seated cleanly at Z >= 0)
function buildOledHeader4P() {
  const b = new ObjBuilder('OLED-096-4P');
  const w = 10.16;
  const d = 2.54;
  const h = 8.50;
  // Main black female shroud body up to z=7.90
  b.addBox('plastic', -w * 0.5, w * 0.5, -d * 0.5, d * 0.5, 0.25, h - 0.60);
  // Top socket rim walls around 4 distinct square socket openings
  b.addBox('plastic', -w * 0.5, w * 0.5, -d * 0.5, -0.60, h - 0.60, h);
  b.addBox('plastic', -w * 0.5, w * 0.5, 0.60, d * 0.5, h - 0.60, h);
  for (let i = 0; i <= 4; i++) {
    const xDiv = -w * 0.5 + i * 2.54;
    const x0 = Math.max(-w * 0.5, xDiv - 0.55);
    const x1 = Math.min(w * 0.5, xDiv + 0.55);
    b.addBox('plastic', x0, x1, -0.60, 0.60, h - 0.60, h);
  }
  // 4 gold socket contacts inside top wells + 4 gold base mounting pads
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 2.54;
    b.addCenteredBox('gold', x, 0, h - 0.72, 0.85, 0.85, 0.22);
    b.addCenteredBox('gold', x, 0, 0, 0.64, 0.64, 0.28);
  }
  return b.toObjString();
}

// 11. Right-Angle 1x4 2.54mm Male Pin Header (10.16 x 5.27 x 3.20 mm: insulator [-1.27..+1.27], gold pins to -4.00mm)
function buildHeader1x4RA() {
  const b = new ObjBuilder('HDR-M-2.54-1x4-RA');
  const w = 10.16;
  // Black plastic insulator block centered at y=0 ([-1.27 .. +1.27])
  b.addBox('plastic', -w * 0.5, w * 0.5, -1.27, 1.27, 0.30, 2.84);
  // 4 right-angle bent gold square pins (0.64x0.64mm) protruding forward to y = -4.00mm
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 2.54;
    // Vertical PCB leg at y=0 + knee + horizontal mating pin extending out to -4.00mm
    b.addCenteredBox('gold', x, 0.0, 0, 0.64, 0.64, 1.92);
    b.addBox('gold', x - 0.32, x + 0.32, -4.00, 0.32, 1.28, 1.92);
  }
  // Subtle top indexing ridge reaching z=3.20mm
  b.addBox('plastic', -w * 0.46, w * 0.46, -0.85, 0.85, 2.84, 3.20);
  return b.toObjString();
}

// 12 & 13. SMD Aluminum Electrolytic Capacitor (10x10x10.5 or 10x10x14.5 mm)
function buildElectrolyticCap(title, dia, totalH) {
  const b = new ObjBuilder(title);
  const baseH = 0.72;
  // Chamfered black SMD baseplate (positive side has larger 45-deg chamfers on +X)
  const hw = dia * 0.5;
  const cNeg = 0.55;
  const cPos = 1.65;
  const basePts = [
    [-hw + cNeg, -hw],
    [hw - cPos, -hw],
    [hw, -hw + cPos],
    [hw, hw - cPos],
    [hw - cPos, hw],
    [-hw + cNeg, hw],
    [-hw, hw - cNeg],
    [-hw, -hw + cNeg],
  ];
  b.addPrism('plastic', basePts, 0.08, baseH);
  // 2 silver SMD solder pads underneath baseplate
  b.addBox('silver', -hw + 0.1, -1.6, -1.2, 1.2, 0.0, 0.16);
  b.addBox('silver', 1.6, hw - 0.1, -1.2, 1.2, 0.0, 0.16);
  // Cylindrical brushed aluminum can with beveled shoulder
  const rCan = dia * 0.485;
  const rTop = dia * 0.445;
  b.addCylinder('silver', 0, 0, rCan, rCan, baseH, totalH - 0.45, 28);
  b.addCylinder('silver', 0, 0, rCan, rTop, totalH - 0.45, totalH, 28);
  // Dark cathode polarity stripe band on -X side of top face & side
  b.addBox('polarity', -rCan - 0.02, -rCan * 0.55, -rCan * 0.42, rCan * 0.42, baseH + 0.2, totalH - 0.42);
  b.addBox('polarity', -rTop * 0.88, -rTop * 0.28, -rTop * 0.72, rTop * 0.72, totalH - 0.04, totalH + 0.01);
  return b.toObjString();
}

// 14. Shielded SMD Power Inductor (12.0 x 12.0 x 13.2 mm)
function buildShieldedInductor(title, w, d, h) {
  const b = new ObjBuilder(title);
  b.addPrism('ferrite', chamferRectPts(w - 0.2, d - 0.2, 1.1), 0.18, h - 0.45);
  b.addPrism('ferrite', chamferRectPts(w - 0.9, d - 0.9, 0.9), h - 0.45, h);
  // Top circular core cap ring
  b.addCylinder('plastic', 0, 0, w * 0.36, w * 0.34, h - 0.12, h + 0.01, 24);
  b.addCylinder('ferrite', 0, 0, w * 0.30, w * 0.30, h - 0.08, h + 0.02, 24);
  // 2 broad metallic terminal straps on -X and +X sides
  b.addBox('silver', -w * 0.5, -w * 0.5 + 0.55, -2.6, 2.6, 0.0, 3.6);
  b.addBox('silver', w * 0.5 - 0.55, w * 0.5, -2.6, 2.6, 0.0, 3.6);
  b.addBox('silver', -w * 0.5, -w * 0.5 + 2.2, -2.6, 2.6, 0.0, 0.22);
  b.addBox('silver', w * 0.5 - 2.2, w * 0.5, -2.6, 2.6, 0.0, 0.22);
  return b.toObjString();
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  const catalog = {
    'res-0603.obj': buildChipResistor('RES-0603', 1.6, 0.8, 0.55),
    'cap-0603.obj': buildChipCapacitor('CAP-0603', 1.6, 0.8, 0.55),
    'cap-0805.obj': buildChipCapacitor('CAP-0805', 2.0, 1.25, 0.6),
    'sot-23.obj': buildSot23(),
    'qfn-32.obj': buildQfn32(),
    'soic-8.obj': buildSoic8(),
    'lqfp-48.obj': buildLqfp48(),
    'to-252.obj': buildTo252(),
    'usb-c-16p.obj': buildUsbC16P(),
    'side-tact-switch.obj': buildSideTactSwitch(),
    'oled-096-4p.obj': buildOledHeader4P(),
    'hdr-m-254-1x4-ra.obj': buildHeader1x4RA(),
    'cap-elec-10x10.5.obj': buildElectrolyticCap('CAP-ELEC-10x10.5', 10.0, 10.5),
    'cap-elec-10x14.5.obj': buildElectrolyticCap('CAP-ELEC-10x14.5', 10.0, 14.5),
    'ind-smd-12x12x13.2.obj': buildShieldedInductor('IND-SMD-12x12x13.2', 12.0, 12.0, 13.2),
  };

  let totalBytes = 0;
  for (const [name, content] of Object.entries(catalog)) {
    const outPath = path.join(OUT_DIR, name);
    await fs.writeFile(outPath, content, 'utf8');
    totalBytes += Buffer.byteLength(content, 'utf8');
  }

  console.log(
    `Generated ${Object.keys(catalog).length} offline multi-material 3D models in examples/models/ (${(totalBytes / 1024).toFixed(1)} KB total).`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
