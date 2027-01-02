import * as THREE from 'three';

export interface ComponentPadData {
  x: number;
  y: number;
  widthMm: number;
  heightMm: number;
  angleDeg?: number;
  shape: 'rect' | 'round' | 'oval';
  drillMm?: number;
  throughHole?: boolean;
}

export interface ComponentRenderInput {
  id: string;
  designator: string;
  name: string;
  footprint: string;
  side: 'top' | 'bottom';
  x: number;
  y: number;
  angleDeg: number;
  widthMm: number;
  depthMm: number;
  heightMm: number;
  topHeightMm?: number;
  bottomProtrusionMm?: number;
  bodyCenterOffsetMm?: { x: number; y: number };
  sizeSource?: string;
  heightSource?: string;
  modelAssetKey?: string;
  modelSource?: 'local-obj' | 'lcsc-obj' | 'eda-cli-obj' | 'procedural' | 'box';
  model3dTitle?: string;
  supplierPart?: string;
  category: string;
  pads?: ComponentPadData[];
}

interface BinaryModelHeader {
  key: string;
  title: string;
  source: string;
  lcscPart: string | null;
  triangleCount: number;
  boundsMm: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  materials: Array<{
    name: string;
    diffuse: [number, number, number];
    opacity: number;
    metallicHint: number;
    roughnessHint: number;
  }>;
  groups: Array<{
    materialIndex: number;
    startTriangle: number;
    triangleCount: number;
  }>;
}

export interface CachedBinaryModel {
  header: BinaryModelHeader;
  geometry: THREE.BufferGeometry;
  normalMaterials: THREE.MeshStandardMaterial[];
  violatedMaterials: THREE.MeshStandardMaterial[];
}

const modelPromiseCache = new Map<string, Promise<CachedBinaryModel | null>>();

/**
 * Fetches and decodes a full-fidelity binary E3DM 3D component asset from `/api/models/:assetKey`,
 * caching one shared GPU BufferGeometry and shared PBR materials per unique assetKey.
 */
export function loadBinaryModelAsset(assetKey: string): Promise<CachedBinaryModel | null> {
  let pending = modelPromiseCache.get(assetKey);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(`./api/models/${encodeURIComponent(assetKey)}`);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        if (buf.byteLength < 12) return null;

        const view = new DataView(buf);
        const magic = String.fromCharCode(
          view.getUint8(0),
          view.getUint8(1),
          view.getUint8(2),
          view.getUint8(3),
        );
        if (magic !== 'E3DM') return null;

        const headerLen = view.getUint32(4, true);
        if (8 + headerLen > buf.byteLength) return null;
        const headerStr = new TextDecoder().decode(new Uint8Array(buf, 8, headerLen)).trim();
        const header = JSON.parse(headerStr) as BinaryModelHeader;

        const floatCount = header.triangleCount * 9;
        const posOffset = 8 + headerLen;
        const normOffset = posOffset + floatCount * 4;
        if (normOffset + floatCount * 4 > buf.byteLength) return null;

        const positions = new Float32Array(buf, posOffset, floatCount);
        const normals = new Float32Array(buf, normOffset, floatCount);

        const geometry = new THREE.BufferGeometry();
        geometry.userData.shared = true;
        geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        for (const g of header.groups) {
          geometry.addGroup(g.startTriangle * 3, g.triangleCount * 3, g.materialIndex);
        }
        geometry.computeBoundingSphere();

        const normalMaterials: THREE.MeshStandardMaterial[] = [];
        const violatedMaterials: THREE.MeshStandardMaterial[] = [];

        for (const m of header.materials) {
          const [r, g, b] = m.diffuse;
          // Wavefront / EasyEDA MTL Kd colors are authored in sRGB space
          const baseColor = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
          const isTransparent = m.opacity < 0.99;
          const mat = new THREE.MeshStandardMaterial({
            color: baseColor,
            metalness: m.metallicHint,
            roughness: m.roughnessHint,
            opacity: m.opacity,
            transparent: isTransparent,
            depthWrite: !isTransparent,
            envMapIntensity: m.metallicHint >= 0.5 ? 1.35 : 0.65,
            side: THREE.DoubleSide,
          });
          mat.userData.shared = true;
          normalMaterials.push(mat);

          // Keep real multi-material detail recognizable even on violated components
          const vColor = baseColor.clone().lerp(new THREE.Color(0xef4444), 0.32);
          const vMat = new THREE.MeshStandardMaterial({
            color: vColor,
            emissive: new THREE.Color(0xdc2626),
            emissiveIntensity: 0.24,
            metalness: Math.min(0.6, m.metallicHint),
            roughness: Math.max(0.28, m.roughnessHint),
            opacity: m.opacity,
            transparent: isTransparent,
            depthWrite: !isTransparent,
            envMapIntensity: m.metallicHint >= 0.5 ? 1.1 : 0.6,
            side: THREE.DoubleSide,
          });
          vMat.userData.shared = true;
          violatedMaterials.push(vMat);
        }

        return { header, geometry, normalMaterials, violatedMaterials };
      } catch {
        return null;
      }
    })();
    modelPromiseCache.set(assetKey, pending);
  }
  return pending;
}

/**
 * Applies exact PCB instance placement (matching parser `transformLocalPositionsToWorld`):
 * - Top: rotZ(angleDeg) then translate(x, y, boardThicknessMm)
 * - Bottom: rotY(180deg) (mirrors X and flips +Z -> -Z while keeping right-handed winding),
 *           then rotZ(angleDeg), then translate(x, y, 0).
 */
export function applyComponentInstanceTransform(
  obj: THREE.Object3D,
  comp: Pick<ComponentRenderInput, 'x' | 'y' | 'angleDeg' | 'side'>,
  boardThicknessMm: number,
): void {
  const radZ = (comp.angleDeg * Math.PI) / 180;
  if (comp.side === 'bottom') {
    obj.position.set(comp.x, comp.y, 0);
    obj.rotation.order = 'ZYX';
    obj.rotation.set(0, Math.PI, radZ);
  } else {
    obj.position.set(comp.x, comp.y, boardThicknessMm);
    obj.rotation.order = 'XYZ';
    obj.rotation.set(0, 0, radZ);
  }
}

export function getWorldBodyCenter(comp: ComponentRenderInput): { x: number; y: number } {
  const off = comp.bodyCenterOffsetMm;
  if (!off || (Math.abs(off.x) < 1e-5 && Math.abs(off.y) < 1e-5)) {
    return { x: comp.x, y: comp.y };
  }
  const lx = comp.side === 'bottom' ? -off.x : off.x;
  const ly = off.y;
  const rad = (comp.angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: comp.x + lx * c - ly * s,
    y: comp.y + lx * s + ly * c,
  };
}

function makeMat(
  color: number,
  metalness: number,
  roughness: number,
  violated: boolean,
  opacity = 1,
): THREE.MeshStandardMaterial {
  const base = new THREE.Color(color);
  return new THREE.MeshStandardMaterial({
    color: violated ? base.clone().lerp(new THREE.Color(0xef4444), 0.58) : base,
    emissive: violated ? 0x991b1b : 0x000000,
    emissiveIntensity: violated ? 0.5 : 0,
    metalness: violated ? Math.min(0.45, metalness) : metalness,
    roughness,
    opacity,
    transparent: opacity < 0.99,
    envMapIntensity: metalness >= 0.5 ? 1.3 : 0.85,
  });
}

function addBoxPart(
  parent: THREE.Group,
  w: number,
  d: number,
  h: number,
  x: number,
  y: number,
  zBottom: number,
  mat: THREE.Material,
  componentId: string,
): void {
  if (w <= 0.02 || d <= 0.02 || h <= 0.02) return;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, d, h), mat);
  mesh.position.set(x, y, zBottom + h * 0.5);
  mesh.userData.componentId = componentId;
  parent.add(mesh);
}

/**
 * Procedural multi-material 3D fallback generator for components without an `.obj` asset
 * (offline mode or custom passives). Built in local footprint frame (z=0 = PCB mounting surface).
 */
export function buildProceduralComponentGroup(comp: ComponentRenderInput, violated: boolean): THREE.Group {
  const grp = new THREE.Group();
  const w = Math.max(0.3, comp.widthMm);
  const d = Math.max(0.3, comp.depthMm);
  const h = Math.max(0.2, comp.heightMm);
  const ox = comp.bodyCenterOffsetMm?.x ?? 0;
  const oy = comp.bodyCenterOffsetMm?.y ?? 0;
  const fpUpper = `${comp.footprint} ${comp.name} ${comp.model3dTitle ?? ''}`.toUpperCase();

  const silverMetal = makeMat(0xd4d9e2, 0.88, 0.22, violated);
  const goldMetal = makeMat(0xe0b94b, 0.9, 0.2, violated);
  const darkEpoxy = makeMat(0x1e242e, 0.08, 0.62, violated);
  const blackPlastic = makeMat(0x141922, 0.06, 0.68, violated);

  const sub = new THREE.Group();
  sub.position.set(ox, oy, 0);
  grp.add(sub);

  if (comp.category === 'electrolytic') {
    const baseH = Math.min(0.6, h * 0.12);
    const radius = Math.min(w, d) * 0.48;
    addBoxPart(sub, w * 0.98, d * 0.98, baseH, 0, 0, 0, blackPlastic, comp.id);
    const canH = Math.max(0.3, h - baseH);
    const canGeo = new THREE.CylinderGeometry(radius, radius, canH, 28);
    canGeo.rotateX(Math.PI / 2);
    const can = new THREE.Mesh(canGeo, makeMat(0x283548, 0.25, 0.42, violated));
    can.position.set(0, 0, baseH + canH * 0.5);
    can.userData.componentId = comp.id;
    sub.add(can);

    // Brushed aluminum top disc
    const capGeo = new THREE.CylinderGeometry(radius * 0.92, radius * 0.92, 0.18, 28);
    capGeo.rotateX(Math.PI / 2);
    const cap = new THREE.Mesh(capGeo, silverMetal);
    cap.position.set(0, 0, h - 0.08);
    cap.userData.componentId = comp.id;
    sub.add(cap);

    // Polarity stripe band on -X side
    addBoxPart(sub, radius * 0.25, radius * 0.6, canH * 0.92, -radius * 0.88, 0, baseH + 0.05, silverMetal, comp.id);
    return grp;
  }

  if (comp.category === 'connector') {
    if (/USB|TYPE[_-]?C|SD|TF/i.test(fpUpper)) {
      // Metallic shield housing + recessed dark cavity + central tongue
      addBoxPart(sub, w, d * 0.92, h, 0, d * 0.04, 0, silverMetal, comp.id);
      addBoxPart(sub, w * 0.78, 0.8, h * 0.58, 0, -d * 0.45, h * 0.22, blackPlastic, comp.id);
      addBoxPart(sub, w * 0.56, 1.2, h * 0.16, 0, -d * 0.38, h * 0.42, darkEpoxy, comp.id);
      return grp;
    }

    // Pin header / OLED female header / JST
    const isFemale = /OLED|HDR[_-]?F|FEMALE/i.test(fpUpper);
    const shroudH = isFemale ? h : Math.min(2.54, h * 0.32);
    addBoxPart(sub, w, d, shroudH, 0, 0, 0, blackPlastic, comp.id);
    const pinCount = Math.max(2, Math.min(12, Math.round(Math.max(w, d) / 2.54)));
    const alongX = w >= d;
    if (!isFemale) {
      const span = (alongX ? w : d) - 2.54;
      for (let i = 0; i < pinCount; i++) {
        const t = pinCount === 1 ? 0 : (i / (pinCount - 1) - 0.5) * span;
        addBoxPart(
          sub,
          0.64,
          0.64,
          h,
          alongX ? t : 0,
          alongX ? 0 : t,
          0,
          goldMetal,
          comp.id,
        );
      }
    } else {
      // Recessed pin socket slots on top of female header
      addBoxPart(sub, w * 0.86, d * 0.42, 0.2, 0, 0, shroudH - 0.12, goldMetal, comp.id);
    }
    return grp;
  }

  if (comp.category === 'switch') {
    if (/KEY[_-]?TH|MX|CPG1511/i.test(fpUpper)) {
      // Mechanical key switch: base + sloped housing + cross-stem actuator
      addBoxPart(sub, w, d, h * 0.38, 0, 0, 0, blackPlastic, comp.id);
      addBoxPart(sub, w * 0.86, d * 0.86, h * 0.3, 0, 0, h * 0.38, makeMat(0x334155, 0.12, 0.45, violated), comp.id);
      const stemColor = makeMat(0xd97706, 0.1, 0.4, violated);
      addBoxPart(sub, 4.1, 1.3, h * 0.32, 0, 0, h * 0.68, stemColor, comp.id);
      addBoxPart(sub, 1.3, 4.1, h * 0.32, 0, 0, h * 0.68, stemColor, comp.id);
      return grp;
    }
    // Tactile switch: metal cover + dark base + raised actuator button
    addBoxPart(sub, w * 0.9, d * 0.9, h * 0.55, 0, 0, 0, blackPlastic, comp.id);
    addBoxPart(sub, w * 0.86, d * 0.86, h * 0.15, 0, 0, h * 0.55, silverMetal, comp.id);
    const btnGeo = new THREE.CylinderGeometry(Math.min(w, d) * 0.26, Math.min(w, d) * 0.26, h * 0.3, 18);
    btnGeo.rotateX(Math.PI / 2);
    const btn = new THREE.Mesh(btnGeo, makeMat(0x475569, 0.1, 0.5, violated));
    btn.position.set(0, 0, h * 0.85);
    btn.userData.componentId = comp.id;
    sub.add(btn);
    return grp;
  }

  if (comp.category === 'ic') {
    const isQuad = /LQFP|TQFP|QFP|QFN/i.test(fpUpper);
    const bodyScale = /QFN/i.test(fpUpper) ? 0.96 : 0.72;
    const bw = w * bodyScale;
    const bd = d * bodyScale;
    const lift = /QFN/i.test(fpUpper) ? 0 : Math.min(0.18, h * 0.15);
    addBoxPart(sub, bw, bd, h - lift, 0, 0, lift, darkEpoxy, comp.id);

    // Pin-1 indicator dot
    const dotGeo = new THREE.CylinderGeometry(Math.min(bw, bd) * 0.08, Math.min(bw, bd) * 0.08, 0.06, 12);
    dotGeo.rotateX(Math.PI / 2);
    const dot = new THREE.Mesh(dotGeo, makeMat(0xe2e8f0, 0.1, 0.5, violated));
    dot.position.set(-bw * 0.34, -bd * 0.34, h + 0.02);
    dot.userData.componentId = comp.id;
    sub.add(dot);

    // Metallic lead rails along 2 or 4 sides
    if (!/QFN/i.test(fpUpper)) {
      const leadH = Math.min(0.28, h * 0.32);
      const sideLeadY = (d - bd) * 0.5;
      addBoxPart(sub, bw * 0.84, sideLeadY, leadH, 0, -(bd + sideLeadY) * 0.5, 0, silverMetal, comp.id);
      addBoxPart(sub, bw * 0.84, sideLeadY, leadH, 0, (bd + sideLeadY) * 0.5, 0, silverMetal, comp.id);
      if (isQuad) {
        const sideLeadX = (w - bw) * 0.5;
        addBoxPart(sub, sideLeadX, bd * 0.84, leadH, -(bw + sideLeadX) * 0.5, 0, 0, silverMetal, comp.id);
        addBoxPart(sub, sideLeadX, bd * 0.84, leadH, (bw + sideLeadX) * 0.5, 0, 0, silverMetal, comp.id);
      }
    }
    return grp;
  }

  if (comp.category === 'inductor') {
    addBoxPart(sub, w * 0.96, d * 0.96, h, 0, 0, 0, makeMat(0x2d3748, 0.18, 0.58, violated), comp.id);
    addBoxPart(sub, w * 0.14, d * 0.72, h * 0.35, -w * 0.44, 0, 0, silverMetal, comp.id);
    addBoxPart(sub, w * 0.14, d * 0.72, h * 0.35, w * 0.44, 0, 0, silverMetal, comp.id);
    return grp;
  }

  if (comp.category === 'module') {
    const pcbH = Math.min(0.8, h * 0.28);
    addBoxPart(sub, w, d, pcbH, 0, 0, 0, makeMat(0x0f3d2e, 0.12, 0.55, violated), comp.id);
    addBoxPart(sub, w * 0.88, d * 0.68, h - pcbH, 0, -d * 0.12, pcbH, silverMetal, comp.id);
    return grp;
  }

  if (comp.category === 'passive') {
    if (/CRYSTAL|XTAL/i.test(fpUpper)) {
      addBoxPart(sub, w, d, h * 0.45, 0, 0, 0, darkEpoxy, comp.id);
      addBoxPart(sub, w * 0.92, d * 0.92, h * 0.55, 0, 0, h * 0.45, silverMetal, comp.id);
      return grp;
    }
    const alongX = w >= d;
    const capLen = (alongX ? w : d) * 0.22;
    const isLed = /LED/i.test(fpUpper) || /^LED/i.test(comp.designator);
    const isRes = /^R\d/i.test(comp.designator) || /R0\d0\d/i.test(fpUpper);
    const bodyColor = isLed ? 0xf1f5f9 : isRes ? 0x1e293b : 0xb47b44;
    const bodyMat = makeMat(bodyColor, 0.1, 0.52, violated);

    if (alongX) {
      addBoxPart(sub, w - capLen * 1.8, d, h * (isLed ? 0.55 : 0.96), 0, 0, 0, bodyMat, comp.id);
      addBoxPart(sub, capLen, d * 1.01, h, -(w - capLen) * 0.5, 0, 0, silverMetal, comp.id);
      addBoxPart(sub, capLen, d * 1.01, h, (w - capLen) * 0.5, 0, 0, silverMetal, comp.id);
      if (isLed) {
        addBoxPart(sub, w * 0.45, d * 0.72, h * 0.45, 0, 0, h * 0.55, makeMat(0xf59e0b, 0.05, 0.2, violated, 0.85), comp.id);
      }
    } else {
      addBoxPart(sub, w, d - capLen * 1.8, h * (isLed ? 0.55 : 0.96), 0, 0, 0, bodyMat, comp.id);
      addBoxPart(sub, w * 1.01, capLen, h, 0, -(d - capLen) * 0.5, 0, silverMetal, comp.id);
      addBoxPart(sub, w * 1.01, capLen, h, 0, (d - capLen) * 0.5, 0, silverMetal, comp.id);
      if (isLed) {
        addBoxPart(sub, w * 0.72, d * 0.45, h * 0.45, 0, 0, h * 0.55, makeMat(0xf59e0b, 0.05, 0.2, violated, 0.85), comp.id);
      }
    }
    return grp;
  }

  // Generic box fallback
  addBoxPart(sub, w, d, h, 0, 0, 0, makeMat(0x4b5563, 0.15, 0.65, violated), comp.id);
  return grp;
}

/**
 * Renders real ENIG gold SMD copper pads and plated through-hole rings directly onto PCB top/bottom faces
 * so Top View, Bottom View, and Close-Ups visually prove 1:1 pin-to-pad alignment.
 */
export function buildPcbCopperPadsGroup(
  components: ComponentRenderInput[],
  boardThicknessMm: number,
): THREE.Group {
  const grp = new THREE.Group();
  const padMat = new THREE.MeshStandardMaterial({
    color: 0xd9b24c,
    metalness: 0.86,
    roughness: 0.26,
    envMapIntensity: 1.2,
    side: THREE.DoubleSide,
  });
  const holeDarkMat = new THREE.MeshBasicMaterial({ color: 0x070d18, side: THREE.DoubleSide });

  for (const comp of components) {
    if (!comp.pads || comp.pads.length === 0) continue;
    const compGrp = new THREE.Group();
    const radZ = (comp.angleDeg * Math.PI) / 180;
    const isBottom = comp.side === 'bottom';

    compGrp.position.set(comp.x, comp.y, 0);
    compGrp.rotation.z = radZ;

    for (const pad of comp.pads) {
      const px = isBottom ? -pad.x : pad.x;
      const py = pad.y;
      const padRot = ((pad.angleDeg ?? 0) * Math.PI) / 180;
      const zLayers = pad.throughHole
        ? [boardThicknessMm + 0.018, -0.018]
        : [isBottom ? -0.018 : boardThicknessMm + 0.018];

      for (const zPos of zLayers) {
        let geo: THREE.BufferGeometry;
        if (pad.shape === 'round') {
          const rOuter = Math.max(pad.widthMm, pad.heightMm) * 0.5;
          const rInner = pad.drillMm && pad.drillMm > 0.05 ? Math.min(rOuter * 0.9, pad.drillMm * 0.5) : 0;
          geo = rInner > 0.03 ? new THREE.RingGeometry(rInner, rOuter, 20) : new THREE.CircleGeometry(rOuter, 20);
        } else {
          geo = new THREE.PlaneGeometry(pad.widthMm, pad.heightMm);
        }
        const mesh = new THREE.Mesh(geo, padMat);
        mesh.position.set(px, py, zPos);
        if (padRot !== 0) mesh.rotation.z = padRot;
        compGrp.add(mesh);

        if (pad.drillMm && pad.drillMm > 0.05) {
          const holeMesh = new THREE.Mesh(new THREE.CircleGeometry(pad.drillMm * 0.48, 16), holeDarkMat);
          holeMesh.position.set(px, py, zPos + (zPos >= 0 ? 0.004 : -0.004));
          compGrp.add(holeMesh);
        }
      }
    }

    grp.add(compGrp);
  }

  return grp;
}
