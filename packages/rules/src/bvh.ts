import type { Point3D } from './types.js';

export interface TriangleLike {
  a: Point3D;
  b: Point3D;
  c: Point3D;
}

export interface TriangleMeshLike {
  triangles: TriangleLike[];
}

export interface Aabb3D {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

interface BvhNode {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  left: BvhNode | null;
  right: BvhNode | null;
  start: number;
  count: number;
}

const MAX_LEAF_TRIANGLES = 8;

function aabbOverlaps(node: BvhNode, box: Aabb3D): boolean {
  return (
    node.maxX >= box.minX &&
    node.minX <= box.maxX &&
    node.maxY >= box.minY &&
    node.minY <= box.maxY &&
    node.maxZ >= box.minZ &&
    node.minZ <= box.maxZ
  );
}

/**
 * Deterministic top-down AABB-BVH for fast millisecond Triangle-vs-OBB pruning
 * on multi-thousand-triangle external STL meshes.
 */
export class TriangleBvh {
  readonly triangleCount: number;
  private readonly indices: Int32Array;
  private readonly triMinX: Float64Array;
  private readonly triMinY: Float64Array;
  private readonly triMinZ: Float64Array;
  private readonly triMaxX: Float64Array;
  private readonly triMaxY: Float64Array;
  private readonly triMaxZ: Float64Array;
  private readonly centX: Float64Array;
  private readonly centY: Float64Array;
  private readonly centZ: Float64Array;
  private readonly root: BvhNode | null;

  constructor(mesh: TriangleMeshLike) {
    const n = mesh.triangles.length;
    this.triangleCount = n;
    this.indices = new Int32Array(n);
    this.triMinX = new Float64Array(n);
    this.triMinY = new Float64Array(n);
    this.triMinZ = new Float64Array(n);
    this.triMaxX = new Float64Array(n);
    this.triMaxY = new Float64Array(n);
    this.triMaxZ = new Float64Array(n);
    this.centX = new Float64Array(n);
    this.centY = new Float64Array(n);
    this.centZ = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const { a, b, c } = mesh.triangles[i];
      this.indices[i] = i;
      this.triMinX[i] = Math.min(a.x, b.x, c.x);
      this.triMinY[i] = Math.min(a.y, b.y, c.y);
      this.triMinZ[i] = Math.min(a.z, b.z, c.z);
      this.triMaxX[i] = Math.max(a.x, b.x, c.x);
      this.triMaxY[i] = Math.max(a.y, b.y, c.y);
      this.triMaxZ[i] = Math.max(a.z, b.z, c.z);
      this.centX[i] = (a.x + b.x + c.x) / 3;
      this.centY[i] = (a.y + b.y + c.y) / 3;
      this.centZ[i] = (a.z + b.z + c.z) / 3;
    }

    this.root = n > 0 ? this.buildNode(0, n) : null;
  }

  private buildNode(start: number, count: number): BvhNode {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;

    let cMinX = Infinity;
    let cMinY = Infinity;
    let cMinZ = Infinity;
    let cMaxX = -Infinity;
    let cMaxY = -Infinity;
    let cMaxZ = -Infinity;

    for (let i = start; i < start + count; i++) {
      const idx = this.indices[i];
      if (this.triMinX[idx] < minX) minX = this.triMinX[idx];
      if (this.triMinY[idx] < minY) minY = this.triMinY[idx];
      if (this.triMinZ[idx] < minZ) minZ = this.triMinZ[idx];
      if (this.triMaxX[idx] > maxX) maxX = this.triMaxX[idx];
      if (this.triMaxY[idx] > maxY) maxY = this.triMaxY[idx];
      if (this.triMaxZ[idx] > maxZ) maxZ = this.triMaxZ[idx];

      const cx = this.centX[idx];
      const cy = this.centY[idx];
      const cz = this.centZ[idx];
      if (cx < cMinX) cMinX = cx;
      if (cy < cMinY) cMinY = cy;
      if (cz < cMinZ) cMinZ = cz;
      if (cx > cMaxX) cMaxX = cx;
      if (cy > cMaxY) cMaxY = cy;
      if (cz > cMaxZ) cMaxZ = cz;
    }

    if (count <= MAX_LEAF_TRIANGLES) {
      return { minX, minY, minZ, maxX, maxY, maxZ, left: null, right: null, start, count };
    }

    const extX = cMaxX - cMinX;
    const extY = cMaxY - cMinY;
    const extZ = cMaxZ - cMinZ;
    const maxExt = Math.max(extX, extY, extZ);

    if (maxExt < 1e-7) {
      return { minX, minY, minZ, maxX, maxY, maxZ, left: null, right: null, start, count };
    }

    const centArr = maxExt === extX ? this.centX : maxExt === extY ? this.centY : this.centZ;
    const splitVal =
      maxExt === extX
        ? (cMinX + cMaxX) * 0.5
        : maxExt === extY
          ? (cMinY + cMaxY) * 0.5
          : (cMinZ + cMaxZ) * 0.5;

    // In-place Hoare-style partition around spatial midpoint
    let leftCursor = start;
    let rightCursor = start + count - 1;
    while (leftCursor <= rightCursor) {
      if (centArr[this.indices[leftCursor]] < splitVal) {
        leftCursor++;
      } else {
        const tmp = this.indices[leftCursor];
        this.indices[leftCursor] = this.indices[rightCursor];
        this.indices[rightCursor] = tmp;
        rightCursor--;
      }
    }

    let leftCount = leftCursor - start;
    if (leftCount === 0 || leftCount === count) {
      leftCount = count >> 1;
    }

    const left = this.buildNode(start, leftCount);
    const right = this.buildNode(start + leftCount, count - leftCount);
    return { minX, minY, minZ, maxX, maxY, maxZ, left, right, start: 0, count: 0 };
  }

  queryAabb(box: Aabb3D): number[] {
    if (!this.root) return [];
    const hits: number[] = [];
    const stack: BvhNode[] = [this.root];

    while (stack.length > 0) {
      const node = stack.pop()!;
      if (!aabbOverlaps(node, box)) continue;

      if (node.left === null && node.right === null) {
        const end = node.start + node.count;
        for (let i = node.start; i < end; i++) {
          const idx = this.indices[i];
          if (
            this.triMaxX[idx] >= box.minX &&
            this.triMinX[idx] <= box.maxX &&
            this.triMaxY[idx] >= box.minY &&
            this.triMinY[idx] <= box.maxY &&
            this.triMaxZ[idx] >= box.minZ &&
            this.triMinZ[idx] <= box.maxZ
          ) {
            hits.push(idx);
          }
        }
      } else {
        if (node.right) stack.push(node.right);
        if (node.left) stack.push(node.left);
      }
    }

    return hits;
  }
}
