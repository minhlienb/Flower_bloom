// Distant water dust — Points + prebaked sprite. Extracted from main.js; behavior unchanged.
// Not attached to the group (which rotates/spins) — dust belongs to the background and stays fixed in world space,
// drifting slowly upward with scroll (DUST.driftK) and fading as the white paper (sec5) appears.

// Dust: bake a soft spot into the sprite once — fragments need only 1 texture fetch instead of smoothstep.
export function bakeDustSprite(size) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5, dy = (y + 0.5) / size - 0.5;
      const d = Math.hypot(dx, dy);
      let t = Math.max(0, Math.min(1, (d - 0.5) / -0.5));
      t = t * t * (3 - 2 * t);
      const o = (y * size + x) * 4;
      data[o] = data[o + 1] = data[o + 2] = 255;
      data[o + 3] = Math.round(t * t * 255);
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

// Create the distant dust layer: return { dust, dustU, dustSprite, DUST }. uTime/uColor are shared with the flower uniforms.
export function createDust({ scene, U }) {
  const DUST = { n: 80, spread: 1200, zMin: -520, zMax: -170, k: 5000, opacity: 0.55, driftK: 0.08 };
  let sd = 20261025;                                  // fixed LCG: same dust layout on every load
  const rnd = () => (sd = (sd * 1103515245 + 12345) % 2147483648) / 2147483648;
  const makeGeometry = (count, spread, zMin, zMax) => {
    const geometry = new THREE.BufferGeometry();
    const dp = new Float32Array(count * 3), ds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      dp[i * 3] = (rnd() - 0.5) * spread;
      dp[i * 3 + 1] = (rnd() - 0.5) * spread * 0.75;
      dp[i * 3 + 2] = zMin + rnd() * (zMax - zMin);
      ds[i] = 1.0 + rnd() * 1.2;
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(ds, 1));
    return geometry;
  };
  const dustGeo = makeGeometry(DUST.n, DUST.spread, DUST.zMin, DUST.zMax);
  const dustSprite = bakeDustSprite(64);              // dust spot baked once: fragments need only 1 texture fetch
  const dustU = { uTime: U.uTime, uDrift: { value: 0 }, uIntro: { value: 0 }, uOpacity: { value: DUST.opacity },
                  uPixel: { value: 1 }, uK: { value: DUST.k }, uSpreadX: { value: 1 },
                  uColor: U.uC4, uSprite: { value: dustSprite } };   // dust color follows the flower palette
  const dust = new THREE.Points(dustGeo, new THREE.ShaderMaterial({
    uniforms: dustU, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    vertexShader: [
      'uniform float uTime, uDrift, uIntro, uPixel, uK, uSpreadX;',
      'attribute float aSize;',
      'varying float vA;',
      'void main(){',
      '  vec3 p = position;',
      '  p.x *= uSpreadX;',                                // narrow screens: compress horizontally to maintain dust density
      '  float ph = aSize * 7.31;',                       // individual particle phases give each a different drift
      '  float t = uTime * (0.10 + 0.06 * aSize);',
      '  p.x += sin(t + ph) * 16.0;',
      '  float intro = 1.0 - pow(1.0 - uIntro, 2.2);',
      '  p.y += cos(t * 0.83 + ph) * 12.0 + uDrift - 560.0 * (1.0 - intro);',
      '  p.x += sin(ph + intro * 3.6) * 45.0 * (1.0 - intro);',
      '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
      '  gl_PointSize = clamp(aSize * uPixel * uK / max(1.0, -mv.z), 1.0, 20.0);',  // farther -> smaller (actual depth)
      '  gl_Position = projectionMatrix * mv;',
      '  vA = 0.35 + 0.65 * (0.5 + 0.5 * sin(t * 2.3 + ph * 2.0));',  // slow, out-of-phase twinkling
      '}',
    ].join('\n'),
    fragmentShader: [
      'uniform vec3 uColor; uniform float uOpacity; uniform sampler2D uSprite;',
      'varying float vA;',
      'void main(){',
      '  float a = texture2D(uSprite, gl_PointCoord).a;',  // soft spot baked into the sprite
      '  gl_FragColor = vec4(uColor, a * vA * uOpacity);',
      '}',
    ].join('\n'),
  }));
  dust.frustumCulled = false;
  dust.renderOrder = -0.5; scene.add(dust);   // draw before the glow so its halo covers the dust like mist
  // A sparse foreground layer shares the material and moves faster across the frame as the camera orbits.
  const foregroundDust = new THREE.Points(makeGeometry(45, 1000, 160, 320), dust.material);
  foregroundDust.frustumCulled = false;
  foregroundDust.renderOrder = 4;
  scene.add(foregroundDust);
  return { dust, foregroundDust, dustU, dustSprite, DUST };
}
