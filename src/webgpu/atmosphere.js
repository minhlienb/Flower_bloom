// Native WebGPU equivalents of the baked caustics and point-sprite dust.
const fullscreen = `
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  return vec4f(p[i], 0.0, 1.0);
}
`;

const bakeShader = fullscreen + `
fn H(pos: vec2f, t: f32) -> f32 {
  let p = pos + vec2f(sin(t * 0.10), cos(t * 0.13)) * 0.15;
  return sin(p.x * 1.7 + t * 0.90) * 0.60
       + sin(p.x * 2.3 - p.y * 1.9 + t * 0.62) * 0.25
       + sin(p.y * 2.9 + t * 0.47) * 0.15;
}
fn refrDir(pos: vec2f, t: f32, L: vec3f) -> vec3f {
  let e = 0.03;
  let h = H(pos, t);
  let hx = H(pos + vec2f(e, 0.0), t);
  let hz = H(pos + vec2f(0.0, e), t);
  let n = normalize(vec3f(-(hx - h) / e, 1.0, -(hz - h) / e));
  return refract(L, n, 0.78);
}
fn hit(pos: vec2f, t: f32, L: vec3f) -> vec3f {
  let ro = vec3f(pos, 0.0);
  let rd = refrDir(pos, t, L);
  let T = -(ro.y + 0.5) / min(rd.y, -0.2);
  return ro + rd * T;
}
@fragment fn fragment(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  let p = vec2f(frag.x, 1024.0 - frag.y) / 1024.0 * 2.7;
  let t = 8.5;
  let L = normalize(vec3f(0.25 * sin(t * 0.21), -1.0, 0.18 * cos(t * 0.17)));
  let A = hit(p, t, L);
  let B = hit(p + vec2f(0.004, 0.0), t, L);
  let C = hit(p + vec2f(0.0, 0.004), t, L);
  let area = 0.5 * length(cross(B - A, C - A));
  let caust = clamp(3.2e-5 / (area + 6e-6), 0.0, 3.0) / 3.0;
  return vec4f(vec3f(caust), 1.0);
}
`;

const causticShader = fullscreen + `
struct Params { time: f32, day: f32, energy: f32, pad: f32, res: vec2f };
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@fragment fn fragment(@builtin(position) frag: vec4f) -> @location(0) vec4f {
  if (u.day < 0.01) { return vec4f(0.0); }
  let s = vec2f(frag.x, u.res.y - frag.y) / u.res.y * (1.35 / 2.7);
  let a = s + vec2f(0.22) + vec2f(u.time * 0.018, u.time * 0.012);
  let c = textureSample(tex, samp, vec2f(a.x, 1.0 - a.y)).r;
  let raw = min(c * 3.0, 3.0);
  return vec4f(0.0, 0.318, 1.0, raw * sqrt(raw) * u.day * (0.10 + 0.10 * u.energy));
}
`;

const dustShader = `
struct Params {
  modelView: mat4x4f, projection: mat4x4f,
  timing: vec4f, // time, drift, intro, pixel ratio
  sizing: vec4f, // k, spread x, opacity, unused
  color: vec4f,
  viewport: vec4f,
};
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var sprite: texture_2d<f32>;
@group(0) @binding(2) var spriteSampler: sampler;
struct Output {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) alpha: f32,
};
@vertex fn vertex(@builtin(vertex_index) vertexIndex: u32,
                 @location(0) position: vec3f, @location(1) size: f32) -> Output {
  let corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
                                vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let corner = corners[vertexIndex];
  var p = position;
  p.x *= u.sizing.y;
  let ph = size * 7.31;
  let t = u.timing.x * (0.10 + 0.06 * size);
  p.x += sin(t + ph) * 16.0;
  let intro = 1.0 - pow(1.0 - u.timing.z, 2.2);
  p.y += cos(t * 0.83 + ph) * 12.0 + u.timing.y - 560.0 * (1.0 - intro);
  p.x += sin(ph + intro * 3.6) * 45.0 * (1.0 - intro);
  let mv = u.modelView * vec4f(p, 1.0);
  var clip = u.projection * mv;
  let pointSize = clamp(size * u.timing.w * u.sizing.x / max(1.0, -mv.z), 1.0, 20.0);
  var out: Output;
  // WebGL clips the point's center before expanding its sprite.
  if (clip.w <= 0.0 || abs(clip.x) > clip.w || abs(clip.y) > clip.w || abs(clip.z) > clip.w) {
    out.position = vec4f(2.0, 2.0, 2.0, 1.0);
  } else {
    clip = vec4f(clip.xy + corner * pointSize / u.viewport.xy * clip.w, (clip.z + clip.w) * 0.5, clip.w);
    out.position = clip;
  }
  out.uv = vec2f((corner.x + 1.0) * 0.5, (1.0 - corner.y) * 0.5);
  out.alpha = 0.35 + 0.65 * (0.5 + 0.5 * sin(t * 2.3 + ph * 2.0));
  return out;
}
@fragment fn fragment(in: Output) -> @location(0) vec4f {
  let a = textureSample(sprite, spriteSampler, in.uv).a;
  return vec4f(u.color.rgb, a * in.alpha * u.sizing.z);
}
`;

export function createAtmospherePasses(device, format, sampleCount = 4) {
  const normalBlend = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  };
  const additiveBlend = {
    color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  };
  function pipeline(code, targetFormat, blend, buffers = [], samples = sampleCount) {
    const module = device.createShaderModule({ code });
    return device.createRenderPipeline({
      layout: 'auto',
      vertex: { module, entryPoint: 'vertex', buffers },
      fragment: { module, entryPoint: 'fragment', targets: [{ format: targetFormat, ...(blend && { blend }) }] },
      primitive: { topology: 'triangle-list' },
      multisample: { count: samples },
    });
  }
  const bakePipeline = pipeline(bakeShader, 'rgba8unorm', null, [], 1);
  const causticPipeline = pipeline(causticShader, format, normalBlend);
  const dustPipeline = pipeline(dustShader, format, additiveBlend, [
    { arrayStride: 12, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] },
    { arrayStride: 4, stepMode: 'instance', attributes: [{ shaderLocation: 1, offset: 0, format: 'float32' }] },
  ]);
  const causticSampler = device.createSampler({ addressModeU: 'mirror-repeat', addressModeV: 'mirror-repeat', minFilter: 'linear', magFilter: 'linear' });
  const dustSampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear' });
  const causticsCache = new Map();
  const dustCache = new Map();
  const spriteCache = new Map();
  const matrix = new THREE.Matrix4();
  let disposed = false;

  function uniformBuffer(size) {
    return device.createBuffer({ size, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }
  function vertexBuffer(array) {
    const buffer = device.createBuffer({ size: array.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, array);
    return buffer;
  }
  function createCaustics({ scene, camera, U }) {
    const texture = device.createTexture({ size: [1024, 1024], format: 'rgba8unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    const encoder = device.createCommandEncoder();
    const bake = encoder.beginRenderPass({ colorAttachments: [{ view: texture.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    bake.setPipeline(bakePipeline);
    bake.draw(3);
    bake.end();
    device.queue.submit([encoder.finish()]);
    let textureDisposed = false;
    const cauRT = { texture, dispose() { if (!textureDisposed) { texture.destroy(); textureDisposed = true; } } };
    const cauU = { uDay: { value: 0 }, uTime: U.uTime, uEnergy: U.uEnergy,
      uRes: { value: new THREE.Vector2(1, 1) }, uTex: { value: texture } };
    const caustics = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: cauU, transparent: true, depthWrite: false, depthTest: false }));
    caustics.frustumCulled = false;
    caustics.renderOrder = -1;
    caustics.userData.webgpuPass = 'caustics';
    scene.add(camera);
    camera.add(caustics);
    const buffer = uniformBuffer(32);
    const bindGroup = device.createBindGroup({ layout: causticPipeline.getBindGroupLayout(0), entries: [
      { binding: 0, resource: { buffer } }, { binding: 1, resource: texture.createView() }, { binding: 2, resource: causticSampler },
    ] });
    causticsCache.set(caustics, { buffer, bindGroup, cauRT, data: new Float32Array(8) });
    return { caustics, cauU, cauRT };
  }
  function drawCaustics(pass, object) {
    const entry = causticsCache.get(object);
    const u = object.material.uniforms;
    const data = entry.data;
    data[0] = u.uTime.value; data[1] = u.uDay.value; data[2] = u.uEnergy.value;
    data[4] = u.uRes.value.x; data[5] = u.uRes.value.y;
    device.queue.writeBuffer(entry.buffer, 0, data);
    pass.setPipeline(causticPipeline);
    pass.setBindGroup(0, entry.bindGroup);
    pass.draw(3);
  }
  function spriteTexture(sprite) {
    let texture = spriteCache.get(sprite);
    if (!texture) {
      const { data, width, height } = sprite.image;
      texture = device.createTexture({ size: [width, height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      device.queue.writeTexture({ texture }, data, { bytesPerRow: width * 4, rowsPerImage: height }, [width, height]);
      spriteCache.set(sprite, texture);
    }
    return texture;
  }
  function drawDust(pass, object, camera, width, height) {
    let entry = dustCache.get(object);
    const u = object.material.uniforms;
    if (!entry) {
      const buffer = uniformBuffer(192);
      const position = vertexBuffer(object.geometry.attributes.position.array);
      const size = vertexBuffer(object.geometry.attributes.aSize.array);
      const texture = spriteTexture(u.uSprite.value);
      const bindGroup = device.createBindGroup({ layout: dustPipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: { buffer } }, { binding: 1, resource: texture.createView() }, { binding: 2, resource: dustSampler },
      ] });
      entry = { buffer, position, size, bindGroup, data: new Float32Array(48) };
      dustCache.set(object, entry);
    }
    const data = entry.data;
    matrix.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld);
    data.set(matrix.elements, 0);
    data.set(camera.projectionMatrix.elements, 16);
    data[32] = u.uTime.value; data[33] = u.uDrift.value; data[34] = u.uIntro.value; data[35] = u.uPixel.value;
    data[36] = u.uK.value; data[37] = u.uSpreadX.value; data[38] = u.uOpacity.value;
    const color = u.uColor.value;
    data[40] = color.r; data[41] = color.g; data[42] = color.b;
    data[44] = width; data[45] = height;
    device.queue.writeBuffer(entry.buffer, 0, data);
    const range = object.geometry.drawRange;
    const count = Math.max(0, Math.min(range.count, object.geometry.attributes.position.count - range.start));
    pass.setPipeline(dustPipeline);
    pass.setBindGroup(0, entry.bindGroup);
    pass.setVertexBuffer(0, entry.position);
    pass.setVertexBuffer(1, entry.size);
    pass.draw(6, count, 0, range.start);
  }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const [object, entry] of causticsCache) {
      entry.buffer.destroy(); entry.cauRT.dispose();
      if (object.parent) object.parent.remove(object);
      object.geometry.dispose(); object.material.dispose();
    }
    for (const entry of dustCache.values()) { entry.buffer.destroy(); entry.position.destroy(); entry.size.destroy(); }
    for (const texture of spriteCache.values()) texture.destroy();
    causticsCache.clear(); dustCache.clear(); spriteCache.clear();
  }
  return { createCaustics, drawCaustics, drawDust, dispose };
}
