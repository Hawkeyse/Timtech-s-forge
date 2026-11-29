/**
 * The TimTech mark, in three dimensions.
 *
 * Written against raw WebGL rather than a library: our Content-Security-Policy
 * only allows scripts from this origin, and vendoring half a megabyte of
 * Three.js to spin one logo would cost more than the logo is worth. What is
 * actually needed here — a perspective matrix, two rotations and a lambert
 * term — is about a hundred lines.
 *
 * It stays inside the monochrome system: the mark is white, lit by one key
 * light and a rim light, on nothing. No hue, no texture, no reflections.
 *
 * Like the rest of the motion on this site it bows out politely — reduced
 * motion, small screens, no WebGL, a failed fetch — and the flat SVG mark is
 * always there underneath.
 */

const VERTEX_SHADER = `
attribute vec3 position;
attribute vec3 normal;

uniform mat4 projection;
uniform mat4 model;
uniform mat3 normalMatrix;

varying vec3 vNormal;
varying vec3 vView;

void main() {
  vec4 world = model * vec4(position, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-world.xyz);
  gl_Position = projection * world;
}
`;

const FRAGMENT_SHADER = `
precision mediump float;

varying vec3 vNormal;
varying vec3 vView;

uniform float opacity;

void main() {
  vec3 n = normalize(vNormal);

  // One key light, high and to the left, and a dim fill from the opposite
  // side so the unlit faces do not go completely flat.
  vec3 key = normalize(vec3(-0.45, 0.75, 0.55));
  vec3 fill = normalize(vec3(0.6, -0.25, 0.35));

  float lambert = max(dot(n, key), 0.0);
  float fillTerm = max(dot(n, fill), 0.0) * 0.22;

  // A rim term picks out the silhouette, which is what makes an extruded
  // shape read as solid rather than as a flat card.
  float rim = pow(1.0 - max(dot(n, normalize(vView)), 0.0), 2.4) * 0.55;

  float light = 0.16 + lambert * 0.78 + fillTerm + rim;
  gl_FragColor = vec4(vec3(clamp(light, 0.0, 1.0)), opacity);
}
`;

/* ── tiny matrix helpers ───────────────────────────────────────────────── */

const perspective = (fovY, aspect, near, far) => {
  const f = 1 / Math.tan(fovY / 2);
  const range = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (near + far) * range, -1,
    0, 0, 2 * near * far * range, 0,
  ]);
};

/** Model matrix: scale, rotate about Y then X, translate back from camera. */
function modelMatrix(scale, rotX, rotY, z) {
  const cx = Math.cos(rotX); const sx = Math.sin(rotX);
  const cy = Math.cos(rotY); const sy = Math.sin(rotY);

  // R = Rx * Ry, then uniform scale, then a translation down -Z.
  const m00 = cy * scale;
  const m01 = 0;
  const m02 = -sy * scale;

  const m10 = sx * sy * scale;
  const m11 = cx * scale;
  const m12 = sx * cy * scale;

  const m20 = cx * sy * scale;
  const m21 = -sx * scale;
  const m22 = cx * cy * scale;

  return new Float32Array([
    m00, m10, m20, 0,
    m01, m11, m21, 0,
    m02, m12, m22, 0,
    0, 0, z, 1,
  ]);
}

/** For a uniform scale + rotation, the normal matrix is just the rotation. */
function normalMatrixFrom(rotX, rotY) {
  const cx = Math.cos(rotX); const sx = Math.sin(rotX);
  const cy = Math.cos(rotY); const sy = Math.sin(rotY);
  return new Float32Array([
    cy, sx * sy, cx * sy,
    0, cx, -sx,
    -sy, sx * cy, cx * cy,
  ]);
}

/* ── mesh loading ──────────────────────────────────────────────────────── */

/** Parse the binary written by tools/obj-to-mesh.mjs. */
function parseMesh(buffer) {
  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== 'TTM1') throw new Error('not a TimTech mesh');

  const vertexCount = view.getUint32(4, true);
  const indexCount = view.getUint32(8, true);
  const scale = view.getFloat32(12, true);

  const headerSize = 16;
  const posBytes = vertexCount * 3 * 2;
  const norBytes = Math.ceil((vertexCount * 3) / 4) * 4;

  return {
    scale,
    positions: new Int16Array(buffer, headerSize, vertexCount * 3),
    normals: new Int8Array(buffer, headerSize + posBytes, vertexCount * 3),
    indices: new Uint16Array(buffer, headerSize + posBytes + norBytes, indexCount),
  };
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`shader: ${log}`);
  }
  return shader;
}

/* ── the renderer ──────────────────────────────────────────────────────── */

/**
 * Mount the mark into `host`.
 *
 * @param {HTMLElement} host
 * @param {object} [options]
 * @param {string} [options.src]     where the mesh lives
 * @param {number} [options.spin]    radians per second about Y
 * @returns {Promise<{ stop: () => void } | null>} null when it declined to run
 */
export async function logo3d(host, { src = '/assets/models/logo.mesh', spin = 0.34 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'logo3d';
  canvas.setAttribute('aria-hidden', 'true');

  const gl = canvas.getContext('webgl', {
    alpha: true, antialias: true, premultipliedAlpha: false, powerPreference: 'low-power',
  }) || canvas.getContext('experimental-webgl');

  if (!gl) return null;

  let mesh;
  try {
    const response = await fetch(src);
    if (!response.ok) throw new Error(`mesh ${response.status}`);
    mesh = parseMesh(await response.arrayBuffer());
  } catch {
    return null; // the flat mark stays; nobody sees a broken canvas
  }

  host.append(canvas);

  /* program */
  const program = gl.createProgram();
  try {
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  } catch {
    canvas.remove();
    return null;
  }
  gl.useProgram(program);

  /* buffers */
  const positionBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
  const positionLocation = gl.getAttribLocation(program, 'position');
  gl.enableVertexAttribArray(positionLocation);
  // Normalised int16: the GPU maps it back to −1…1, and `scale` finishes it.
  gl.vertexAttribPointer(positionLocation, 3, gl.SHORT, true, 0, 0);

  const normalBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);
  const normalLocation = gl.getAttribLocation(program, 'normal');
  gl.enableVertexAttribArray(normalLocation);
  gl.vertexAttribPointer(normalLocation, 3, gl.BYTE, true, 0, 0);

  const indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

  const uProjection = gl.getUniformLocation(program, 'projection');
  const uModel = gl.getUniformLocation(program, 'model');
  const uNormal = gl.getUniformLocation(program, 'normalMatrix');
  const uOpacity = gl.getUniformLocation(program, 'opacity');

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  /* framing */

  // `vertexAttribPointer(..., normalized: true)` already divides the int16 by
  // 32767, so the shader sees −1…1. Multiplying by `scale * 32767` converts
  // that back to the unit-box coordinates the converter wrote, where the mark
  // is 1.0 wide. Getting this wrong silently doubles the model.
  const unitScale = mesh.scale * 32767;

  // The mark's own proportions in unit space, used to frame it at any aspect.
  const modelWidth = 1;
  const modelHeight = 0.75;
  const FOV = 0.62;
  const halfFov = Math.tan(FOV / 2);
  const FILL = 0.82; // how much of the frame the mark should occupy

  /** Pull the camera back just far enough that the mark fits, either axis. */
  const distanceFor = (aspect) => Math.max(
    modelWidth / (FILL * 2 * halfFov * aspect),
    modelHeight / (FILL * 2 * halfFov),
    1.35,
  );

  /* state */
  let width = 0;
  let height = 0;
  let frame = null;
  let running = false;
  let fadedIn = 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  let angle = 0;
  let last = 0;

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = host.getBoundingClientRect();
    width = Math.max(1, rect.width);
    height = Math.max(1, rect.height);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  function draw(now) {
    const delta = last ? Math.min((now - last) / 1000, 0.1) : 0.016;
    last = now;

    angle += spin * delta;
    // Ease the pointer, so moving the mouse nudges rather than snaps.
    pointer.x += (pointer.tx - pointer.x) * 0.06;
    pointer.y += (pointer.ty - pointer.y) * 0.06;
    fadedIn = Math.min(1, fadedIn + delta * 1.1);

    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const aspect = width / height;
    // Far enough back that a turning mark never clips its own corners.
    const zoom = distanceFor(aspect) * 1.18;

    const rotY = angle + pointer.x * 0.5;
    const rotX = -0.18 + pointer.y * 0.34;

    gl.uniformMatrix4fv(uProjection, false, perspective(FOV, aspect, 0.1, 40));
    gl.uniformMatrix4fv(uModel, false, modelMatrix(unitScale, rotX, rotY, -zoom));
    gl.uniformMatrix3fv(uNormal, false, normalMatrixFrom(rotX, rotY));
    gl.uniform1f(uOpacity, fadedIn);

    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);

    frame = requestAnimationFrame(draw);
  }

  const start = () => { if (!running) { running = true; last = 0; frame = requestAnimationFrame(draw); } };
  const pause = () => { running = false; if (frame) cancelAnimationFrame(frame); frame = null; };

  const onPointerMove = (event) => {
    const rect = host.getBoundingClientRect();
    pointer.tx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    pointer.ty = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
  };
  const onPointerLeave = () => { pointer.tx = 0; pointer.ty = 0; };
  const onVisibility = () => (document.hidden ? pause() : start());

  let resizeTimer;
  const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 160); };

  resize();
  start();
  host.classList.add('has-logo3d');

  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  host.addEventListener('pointermove', onPointerMove, { passive: true });
  host.addEventListener('pointerleave', onPointerLeave, { passive: true });

  let observer = null;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(
      ([entry]) => (entry.isIntersecting && !document.hidden ? start() : pause()),
      { threshold: 0 },
    );
    observer.observe(host);
  }

  return {
    stop() {
      pause();
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerleave', onPointerLeave);
      host.classList.remove('has-logo3d');
      canvas.remove();
    },
  };
}

export default logo3d;
