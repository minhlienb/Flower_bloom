// Caustics — baked tile + screen-space quad attached to the camera. Extracted from main.js; behavior unchanged.
// The caustic tile is baked once on load; at runtime, sample 2 drifting UV layers and multiply by uDay/uEnergy.
// Attached directly to the camera and written in clip space, so no matrix is needed.

// Caustics: bake 1 tile (2.7 wave units) using the refracted-ray model, then sample
// 1 drifting UV layer at runtime. Mirrored wrapping hides seams at tile edges.
export function bakeCausticTile(renderer, size, phase) {
  const rt = new THREE.WebGLRenderTarget(size, size, {
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat, type: THREE.UnsignedByteType,
    depthBuffer: false, stencilBuffer: false,
  });
  rt.texture.wrapS = rt.texture.wrapT = THREE.MirroredRepeatWrapping;
  rt.texture.generateMipmaps = false;

  const bakeScene = new THREE.Scene();
  const bakeCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const bakeMat = new THREE.ShaderMaterial({
    uniforms: { uPhase: { value: phase || 0 } },
    depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: [
      'uniform float uPhase;',
      'varying vec2 vUv;',
      'float H(vec2 p, float t) {',                    // original wave field: 3 overlapping sine waves at different frequencies
      '  p += vec2(sin(t * 0.10), cos(t * 0.13)) * 0.15;',
      '  return sin(p.x * 1.7 + t * 0.90) * 0.60',
      '       + sin(p.x * 2.3 - p.y * 1.9 + t * 0.62) * 0.25',
      '       + sin(p.y * 2.9 + t * 0.47) * 0.15;',
      '}',
      'vec3 refrDir(vec2 pos, float t, vec3 L) {',
      '  float e = 0.03;',
      '  float h  = H(pos, t);',
      '  float hx = H(pos + vec2(e, 0.0), t);',
      '  float hz = H(pos + vec2(0.0, e), t);',
      '  vec3 n = normalize(vec3(-(hx - h) / e, 1.0, -(hz - h) / e));',
      '  return refract(L, n, 0.78);',
      '}',
      'vec3 hit(vec2 pos, float t, vec3 L) {',
      '  vec3 ro = vec3(pos, 0.0);',
      '  vec3 rd = refrDir(pos, t, L);',
      '  float T = -(ro.y + 0.5) / min(rd.y, -0.2);',
      '  return ro + rd * T;',
      '}',
      'void main() {',
      '  vec2 p = vUv * 2.7;',
      '  float t = uPhase;',
      '  vec3 L = normalize(vec3(0.25 * sin(t * 0.21), -1.0, 0.18 * cos(t * 0.17)));',
      '  vec3 A = hit(p, t, L);',
      '  vec3 B = hit(p + vec2(0.004, 0.0), t, L);',
      '  vec3 C = hit(p + vec2(0.0, 0.004), t, L);',
      '  float area = 0.5 * length(cross(B - A, C - A));',
      '  float caust = clamp(3.2e-5 / (area + 6e-6), 0.0, 3.0) / 3.0;',  // store linearly in 0..1; apply pow at runtime
      '  gl_FragColor = vec4(vec3(caust), 1.0);',
      '}',
    ].join('\n'),
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bakeMat);
  bakeScene.add(quad);

  // RenderTarget viewport dimensions are in DEVICE pixels. Do not use renderer.setViewport(size, size): three
  // multiplies those values by pixelRatio, so when pixelRatio < 1 (screens > 1200p) the bake covers only ~size*pr;
  // the rest of the tile is black, creating hard black bands or streaks on the paper background. Set rt.viewport directly.
  rt.viewport.set(0, 0, size, size);
  rt.scissor.set(0, 0, size, size);
  const prevTarget = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  renderer.setScissorTest(false);
  renderer.render(bakeScene, bakeCam);
  renderer.setRenderTarget(prevTarget);   // three restores the viewport to the canvas size

  quad.geometry.dispose(); bakeMat.dispose();
  return rt;
}

// Create the caustic quad: return { caustics, cauU, cauRT }. cauU.uTime/uEnergy are shared with the flower uniforms.
export function createCaustics({ renderer, scene, camera, U }) {
  if (renderer.isWebGPURenderer) return renderer.createCaustics({ scene, camera, U });
  const cauRT = bakeCausticTile(renderer, 1024, 8.5);
  const cauU = { uDay: { value: 0 }, uTime: U.uTime, uEnergy: U.uEnergy,
                 uRes: { value: new THREE.Vector2(1, 1) }, uTex: { value: cauRT.texture } };
  const caustics = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    uniforms: cauU, transparent: true, depthWrite: false, depthTest: false,
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.9999, 1.0); }',
    // 1 slowly drifting tile layer; wave density matches the old ray-marching version.
    fragmentShader: [
      'uniform sampler2D uTex;',
      'uniform float uTime, uDay, uEnergy;',
      'uniform vec2 uRes;',
      'void main(){',
      '  if (uDay < 0.01) { gl_FragColor = vec4(0.0); return; }',
      '  vec2 s = gl_FragCoord.xy / uRes.y * (1.35 / 2.7);',  // tile coordinates: uniform wave density at every aspect ratio
      '  vec2 a = s + vec2(0.22, 0.22) + vec2(uTime * 0.018, uTime * 0.012);',
      '  float c = texture2D(uTex, a).r;',
      '  float raw = min(c * 3.0, 3.0);',
      '  float caust = raw * sqrt(raw);',                          // raw^1.5, cheaper than pow
      '  gl_FragColor = vec4(vec3(0.0, 0.318, 1.0), caust * uDay * (0.10 + 0.10 * uEnergy));',
      '}',
    ].join('\n'),
  }));
  caustics.frustumCulled = false; caustics.renderOrder = -1;      // draw BEFORE the flower: ripples sit beneath the petals
  scene.add(camera); camera.add(caustics);                        // camera must be in the scene for its child to be active
  return { caustics, cauU, cauRT };
}
