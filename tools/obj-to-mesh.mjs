/**
 * Turn a Blender OBJ export into the compact binary the site ships.
 *
 *   node tools/obj-to-mesh.mjs base.obj public/assets/models/logo.mesh
 *
 * The source is 2.5 MB of ASCII for a logo — far too much to put in front of
 * a visitor. This welds the vertices, quantises positions to 16-bit and
 * normals to 8-bit, and writes a header plus three typed arrays, which is
 * roughly a fifth of the size and parses in one pass with no allocation
 * beyond the arrays themselves.
 *
 * The model is centred on its own bounding box and scaled so its longest axis
 * is 1, so the renderer never has to know anything about the original units.
 *
 * Layout (little-endian):
 *   magic     4 bytes  "TTM1"
 *   vertexCount  u32
 *   indexCount   u32
 *   scale        f32    multiply positions by this to get unit space
 *   positions    i16 * 3 * vertexCount
 *   normals      i8  * 3 * vertexCount   (padded to 4-byte alignment)
 *   indices      u16 * indexCount
 */
import fs from 'node:fs';

const [, , input, output] = process.argv;
if (!input || !output) {
  console.error('usage: node tools/obj-to-mesh.mjs <input.obj> <output.mesh>');
  process.exit(1);
}

const source = fs.readFileSync(input, 'utf8');

const positions = [];
const normals = [];
const faces = [];

for (const line of source.split('\n')) {
  if (line.charCodeAt(0) !== 118 && line.charCodeAt(0) !== 102) continue; // v or f

  if (line.startsWith('v ')) {
    const [, x, y, z] = line.split(/\s+/);
    positions.push(+x, +y, +z);
  } else if (line.startsWith('vn ')) {
    const [, x, y, z] = line.split(/\s+/);
    normals.push(+x, +y, +z);
  } else if (line.startsWith('f ')) {
    // `f v/vt/vn v/vt/vn …`, and Blender exports quads as well as triangles.
    const corners = line.trim().split(/\s+/).slice(1).map((token) => {
      const [v, , n] = token.split('/');
      return { v: Number(v) - 1, n: n ? Number(n) - 1 : -1 };
    });
    // Fan-triangulate: these faces are planar, so a fan is exact.
    for (let i = 1; i < corners.length - 1; i++) {
      faces.push(corners[0], corners[i], corners[i + 1]);
    }
  }
}

console.log(`parsed ${positions.length / 3} positions, ${normals.length / 3} normals, ${faces.length / 3} triangles`);

/* ── weld: one vertex per unique position+normal pair ─────────────────── */

const lookup = new Map();
const outPos = [];
const outNor = [];
const indices = [];

for (const corner of faces) {
  const key = `${corner.v}|${corner.n}`;
  let index = lookup.get(key);

  if (index === undefined) {
    index = outPos.length / 3;
    lookup.set(key, index);
    outPos.push(positions[corner.v * 3], positions[corner.v * 3 + 1], positions[corner.v * 3 + 2]);
    if (corner.n >= 0 && normals.length) {
      outNor.push(normals[corner.n * 3], normals[corner.n * 3 + 1], normals[corner.n * 3 + 2]);
    } else {
      outNor.push(0, 0, 1);
    }
  }
  indices.push(index);
}

const vertexCount = outPos.length / 3;
console.log(`welded to ${vertexCount} vertices, ${indices.length} indices`);

if (vertexCount > 65535) {
  console.error('more than 65535 vertices — this writer only emits 16-bit indices');
  process.exit(1);
}

/* ── centre and scale ──────────────────────────────────────────────────── */

const min = [Infinity, Infinity, Infinity];
const max = [-Infinity, -Infinity, -Infinity];
for (let i = 0; i < outPos.length; i += 3) {
  for (let axis = 0; axis < 3; axis++) {
    min[axis] = Math.min(min[axis], outPos[i + axis]);
    max[axis] = Math.max(max[axis], outPos[i + axis]);
  }
}
const centre = min.map((v, i) => (v + max[i]) / 2);
const longest = Math.max(...max.map((v, i) => v - min[i]));

console.log(`bounds ${max.map((v, i) => (v - min[i]).toFixed(3)).join(' x ')} — centring and scaling to 1`);

// 16-bit signed positions: ±32767 maps to ±0.5 of the longest axis.
const QUANT = 32767;
const posArray = new Int16Array(vertexCount * 3);
for (let i = 0; i < vertexCount; i++) {
  for (let axis = 0; axis < 3; axis++) {
    const centred = (outPos[i * 3 + axis] - centre[axis]) / longest; // −0.5 … 0.5
    posArray[i * 3 + axis] = Math.max(-QUANT, Math.min(QUANT, Math.round(centred * 2 * QUANT)));
  }
}

// 8-bit normals are plenty for lighting; the error is well under a degree.
const norArray = new Int8Array(vertexCount * 3);
for (let i = 0; i < vertexCount; i++) {
  let [x, y, z] = [outNor[i * 3], outNor[i * 3 + 1], outNor[i * 3 + 2]];
  const length = Math.hypot(x, y, z) || 1;
  x /= length; y /= length; z /= length;
  norArray[i * 3] = Math.max(-127, Math.min(127, Math.round(x * 127)));
  norArray[i * 3 + 1] = Math.max(-127, Math.min(127, Math.round(y * 127)));
  norArray[i * 3 + 2] = Math.max(-127, Math.min(127, Math.round(z * 127)));
}

const indexArray = new Uint16Array(indices);

/* ── write ─────────────────────────────────────────────────────────────── */

const headerSize = 16;
const posBytes = posArray.byteLength;
const norBytes = Math.ceil(norArray.byteLength / 4) * 4; // keep the next array aligned
const indexBytes = indexArray.byteLength;

const buffer = Buffer.alloc(headerSize + posBytes + norBytes + indexBytes);
buffer.write('TTM1', 0, 'ascii');
buffer.writeUInt32LE(vertexCount, 4);
buffer.writeUInt32LE(indexArray.length, 8);
// Positions are stored at 2× so they use the full range; the renderer halves it.
buffer.writeFloatLE(0.5 / QUANT, 12);

Buffer.from(posArray.buffer, posArray.byteOffset, posBytes).copy(buffer, headerSize);
Buffer.from(norArray.buffer, norArray.byteOffset, norArray.byteLength).copy(buffer, headerSize + posBytes);
Buffer.from(indexArray.buffer, indexArray.byteOffset, indexBytes).copy(buffer, headerSize + posBytes + norBytes);

fs.mkdirSync(new URL('.', `file://${output.replace(/\\/g, '/')}`).pathname.replace(/^\/([A-Za-z]:)/, '$1'), { recursive: true });
fs.writeFileSync(output, buffer);

const sourceSize = fs.statSync(input).size;
console.log(`wrote ${output} — ${(buffer.length / 1024).toFixed(0)} KB (from ${(sourceSize / 1024 / 1024).toFixed(1)} MB, ${Math.round((1 - buffer.length / sourceSize) * 100)}% smaller)`);
