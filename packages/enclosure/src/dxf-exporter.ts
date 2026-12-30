import type { BoardGeometry, Point2D } from '@eprj-mcad/parser';
import type { EnclosureResult } from './types.js';

function pushPair(lines: string[], code: number, value: string | number): void {
  lines.push(String(code), String(value));
}

function addClosedPolyline(lines: string[], layer: string, pts: Point2D[], color?: number): void {
  if (pts.length < 3) return;
  pushPair(lines, 0, 'POLYLINE');
  pushPair(lines, 8, layer);
  if (color !== undefined) pushPair(lines, 62, color);
  pushPair(lines, 66, 1);
  pushPair(lines, 70, 1); // closed polyline

  for (const p of pts) {
    pushPair(lines, 0, 'VERTEX');
    pushPair(lines, 8, layer);
    pushPair(lines, 10, p.x.toFixed(4));
    pushPair(lines, 20, p.y.toFixed(4));
    pushPair(lines, 30, '0.0');
  }

  pushPair(lines, 0, 'SEQEND');
  pushPair(lines, 8, layer);
}

function addCircle(lines: string[], layer: string, cx: number, cy: number, radius: number, color?: number): void {
  pushPair(lines, 0, 'CIRCLE');
  pushPair(lines, 8, layer);
  if (color !== undefined) pushPair(lines, 62, color);
  pushPair(lines, 10, cx.toFixed(4));
  pushPair(lines, 20, cy.toFixed(4));
  pushPair(lines, 30, '0.0');
  pushPair(lines, 40, radius.toFixed(4));
}

function addText(lines: string[], layer: string, x: number, y: number, height: number, text: string): void {
  pushPair(lines, 0, 'TEXT');
  pushPair(lines, 8, layer);
  pushPair(lines, 10, x.toFixed(4));
  pushPair(lines, 20, y.toFixed(4));
  pushPair(lines, 30, '0.0');
  pushPair(lines, 40, height.toFixed(3));
  pushPair(lines, 1, text);
}

/**
 * Exports a clean AutoCAD R12 (AC1009) 2D DXF drawing containing:
 * - ENCLOSURE_OUTER & ENCLOSURE_INNER plan contours
 * - PCB_OUTLINE reference contour
 * - MOUNTING_HOLES (drill + standoff outer rings)
 * - CONNECTOR_CUTOUTS (projected plan slot markers + side elevation cutout rectangles)
 */
export function exportEnclosureDxf(board: BoardGeometry, enclosure: EnclosureResult): string {
  const lines: string[] = [];

  // HEADER section (AC1009 = R12, universally readable by AutoCAD, FreeCAD, LibreCAD, Fusion, SolidWorks)
  pushPair(lines, 0, 'SECTION');
  pushPair(lines, 2, 'HEADER');
  pushPair(lines, 9, '$ACADVER');
  pushPair(lines, 1, 'AC1009');
  pushPair(lines, 9, '$INSUNITS');
  pushPair(lines, 70, 4); // Millimeters
  pushPair(lines, 0, 'ENDSEC');

  // TABLES section (Layer definitions)
  pushPair(lines, 0, 'SECTION');
  pushPair(lines, 2, 'TABLES');
  pushPair(lines, 0, 'TABLE');
  pushPair(lines, 2, 'LAYER');
  pushPair(lines, 70, 6);

  const layers: Array<{ name: string; color: number }> = [
    { name: 'ENCLOSURE_OUTER', color: 7 },
    { name: 'ENCLOSURE_INNER', color: 8 },
    { name: 'PCB_OUTLINE', color: 3 },
    { name: 'MOUNTING_HOLES', color: 1 },
    { name: 'CONNECTOR_CUTOUTS', color: 5 },
    { name: 'ANNOTATIONS', color: 2 },
  ];

  for (const l of layers) {
    pushPair(lines, 0, 'LAYER');
    pushPair(lines, 2, l.name);
    pushPair(lines, 70, 0);
    pushPair(lines, 62, l.color);
    pushPair(lines, 6, 'CONTINUOUS');
  }

  pushPair(lines, 0, 'ENDTAB');
  pushPair(lines, 0, 'ENDSEC');

  // ENTITIES section
  pushPair(lines, 0, 'SECTION');
  pushPair(lines, 2, 'ENTITIES');

  addClosedPolyline(lines, 'ENCLOSURE_OUTER', enclosure.outerOutline);
  addClosedPolyline(lines, 'ENCLOSURE_INNER', enclosure.innerOutline);
  addClosedPolyline(lines, 'PCB_OUTLINE', board.outline);

  for (const st of enclosure.standoffs) {
    addCircle(lines, 'MOUNTING_HOLES', st.x, st.y, st.pilotRadiusMm);
    addCircle(lines, 'MOUNTING_HOLES', st.x, st.y, st.outerRadiusMm);
    addText(lines, 'ANNOTATIONS', st.x + st.outerRadiusMm + 0.5, st.y, 1.5, `${st.designator} (${st.spec})`);
  }

  // Plan-view cutout markers + side-view cutout rectangles laid out to the right of the plan view
  const planMaxX = enclosure.validation.bounds.maxX;
  const planMinY = enclosure.validation.bounds.minY;
  let elevCursorX = planMaxX + 15;

  for (const cut of enclosure.cutouts) {
    const nx = cut.outwardNormal.x;
    const ny = cut.outwardNormal.y;
    const tx = -ny;
    const ty = nx;
    const hw = cut.widthMm * 0.5;
    const wall = enclosure.config.wallThicknessMm;
    const c = cut.centerXY;

    // Plan projection rectangle across wall thickness
    const rectPts: Point2D[] = [
      { x: c.x - tx * hw, y: c.y - ty * hw },
      { x: c.x + tx * hw, y: c.y + ty * hw },
      { x: c.x + tx * hw + nx * wall, y: c.y + ty * hw + ny * wall },
      { x: c.x - tx * hw + nx * wall, y: c.y - ty * hw + ny * wall },
    ];
    addClosedPolyline(lines, 'CONNECTOR_CUTOUTS', rectPts);

    // Side-elevation view of this cutout (width x height from zBottom to zTop)
    const elevPanelW = cut.widthMm + 8;
    const elevPanelH = enclosure.totalHeightMm;
    addClosedPolyline(lines, 'ENCLOSURE_OUTER', [
      { x: elevCursorX, y: planMinY },
      { x: elevCursorX + elevPanelW, y: planMinY },
      { x: elevCursorX + elevPanelW, y: planMinY + elevPanelH },
      { x: elevCursorX, y: planMinY + elevPanelH },
    ]);
    addClosedPolyline(lines, 'CONNECTOR_CUTOUTS', [
      { x: elevCursorX + 4, y: planMinY + cut.zBottomMm },
      { x: elevCursorX + 4 + cut.widthMm, y: planMinY + cut.zBottomMm },
      { x: elevCursorX + 4 + cut.widthMm, y: planMinY + cut.zTopMm },
      { x: elevCursorX + 4, y: planMinY + cut.zTopMm },
    ]);
    addText(
      lines,
      'ANNOTATIONS',
      elevCursorX,
      planMinY - 3.5,
      1.8,
      `${cut.designator} ${cut.widthMm.toFixed(1)}x${cut.heightMm.toFixed(1)}mm (Z:${cut.zBottomMm.toFixed(1)}-${cut.zTopMm.toFixed(1)})`,
    );

    elevCursorX += elevPanelW + 10;
  }

  pushPair(lines, 0, 'ENDSEC');
  pushPair(lines, 0, 'EOF');

  return `${lines.join('\n')}\n`;
}
