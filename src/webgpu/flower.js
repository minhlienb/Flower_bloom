const petalShader = /* wgsl */ `
struct Uniforms {
  model: mat4x4<f32>, view: mat4x4<f32>, projection: mat4x4<f32>,
  motion: vec4<f32>, motion2: vec4<f32>, dirs: vec4<f32>, light: vec4<f32>,
  c0: vec4<f32>, c1: vec4<f32>, c2: vec4<f32>, c3: vec4<f32>, c4: vec4<f32>, deep: vec4<f32>, lightK: vec4<f32>,
};
@group(0) @binding(0) var<uniform> U: Uniforms;
struct In {
  @location(0) position: vec3<f32>, @location(1) petal: vec2<f32>, @location(2) bake: vec3<f32>,
  @location(3) data: vec4<f32>, @location(4) rot: vec4<f32>,
};
struct Out { @builtin(position) position: vec4<f32>, @location(0) color: vec4<f32> };
fn flow(r: vec2<f32>, t: f32) -> vec3<f32> {
  let q = r / 140.0;
  let x = sin(q.y * 1.7 + t * 0.9) + 0.5 * sin(q.y * 3.1 - q.x * 2.3 + t * 1.4 + 1.7);
  let y = sin(q.x * 1.5 - t * 0.8 + 2.1) + 0.5 * sin(q.x * 2.9 + q.y * 2.2 - t * 1.2);
  let z = sin(q.x * 1.2 + q.y * 1.4 + t * 0.7) + 0.5 * sin(q.x * 2.6 - q.y * 1.9 - t * 1.1 + 0.6);
  return vec3<f32>(x, y, z) / 1.5;
}
@vertex fn vs(v: In) -> Out {
  var p = v.position.xy;
  let tm = U.motion2.x / 3.4;
  let wv = sin(6.28318 * (1.6 * v.petal.x - tm + 0.45 * v.position.z + v.data.w)) +
    0.22 * sin(6.28318 * (3.2 * v.petal.x - 2.0 * tm + 0.8 * v.position.z + 2.0 * v.data.w));
  let d = 46.0 * U.motion2.y * v.petal.y * wv;
  let axis = U.dirs.zw;
  p += vec2<f32>(-axis.y, axis.x) * d * 0.6 - axis * (d * d / (2.0 * U.motion2.z)) * 0.6;
  let sc = v.data.y;
  let q = vec2<f32>(p.x * v.data.z, p.y);
  let r = vec2<f32>(v.rot.x * q.x - v.rot.y * q.y, v.rot.y * q.x + v.rot.x * q.y) * sc;
  let vLight = dot(r / 300.0, U.light.xy);
  let rho = v.bake.x * sc;
  let anchor = v.bake.y * v.rot.z;
  let f = flow(r + vec2<f32>(v.data.w * 120.0, v.position.z * 45.0), U.motion.z - rho * 1.2);
  var off = f * U.motion.x * U.motion.y * anchor;
  off.y += U.motion.w * 160.0 * v.bake.z * v.rot.w;
  let g = clamp(dot(p, U.dirs.xy) / 520.0, 0.0, 1.0);
  let crest = f.z * anchor;
  var col = mix(U.c0.xyz, U.c1.xyz, smoothstep(0.0, 0.1, g));
  col = mix(col, U.c2.xyz, smoothstep(0.1, 0.32, g));
  col = mix(col, U.c3.xyz, smoothstep(0.32, 0.65, g));
  col = mix(col, U.c4.xyz, smoothstep(0.65, 1.0, g));
  col = mix(col, U.deep.xyz, U.lightK.x * max(-vLight, 0.0));
  col = mix(col, vec3<f32>(1.0), U.lightK.y * max(vLight, 0.0));
  col = mix(col, vec3<f32>(1.0), 0.25 * max(crest, 0.0));
  let alpha = mix(0.3, 1.0, smoothstep(0.0, 0.3, g)) *
    (1.0 + 0.4 * U.motion.y) * (1.0 - U.lightK.z * vLight);
  var out: Out;
  out.color = vec4<f32>(col, alpha);
  var clip = U.projection * U.view * U.model * vec4<f32>(r + off.xy, off.z + d * 0.8 * sc + v.data.x, 1.0);
  clip.z = (clip.z + clip.w) * 0.5;
  out.position = clip;
  return out;
}
@fragment fn fs(v: Out) -> @location(0) vec4<f32> { return vec4<f32>(v.color.rgb, v.color.a * U.motion2.w); }
`;

const glowShader = /* wgsl */ `
struct Uniforms {
  model: mat4x4<f32>, view: mat4x4<f32>, projection: mat4x4<f32>,
  motion: vec4<f32>, halo: vec4<f32>, mid: vec4<f32>, core: vec4<f32>, streak: vec4<f32>,
};
@group(0) @binding(0) var<uniform> U: Uniforms;
@group(0) @binding(1) var tex: texture_2d<f32>;
@group(0) @binding(2) var texSampler: sampler;
struct Out { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn vs(@location(0) position: vec3<f32>, @location(1) uv: vec2<f32>) -> Out {
  var out: Out;
  var clip = U.projection * U.view * U.model * vec4<f32>(position, 1.0);
  clip.z = (clip.z + clip.w) * 0.5;
  out.position = clip; out.uv = uv; return out;
}
@fragment fn fs(v: Out) -> @location(0) vec4<f32> {
  let wob = 0.012 + 0.03 * U.motion.x;
  let uv = v.uv + (0.5 * wob) * vec2<f32>(sin(v.uv.y * 12.0 + U.motion.y * 0.9), cos(v.uv.x * 12.0 - U.motion.y * 0.7));
  let m = textureSample(tex, texSampler, uv);
  let h = m.b * m.b * m.b * m.b;
  let boost = 1.0 + 0.5 * U.motion.x;
  var c = mix(U.halo.xyz, U.mid.xyz, m.g);
  c = mix(c, U.core.xyz, m.b);
  c = mix(c, U.streak.xyz, m.a);
  c = mix(c, vec3<f32>(1.0, 0.9, 0.93), h);
  let a = max(m.r * 0.5 * boost, max(m.g * 0.85, max(m.b * 0.95, max(m.a * 0.7 * boost, h * 0.8))));
  return vec4<f32>(c, a);
}
`;

export function createFlowerPasses(device, format, sampleCount = 4) {
  const buffers = new Map(), objects = new Map(), textures = new Map();
  const blend = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
  const vertexBuffer = (location, size, stepMode = 'vertex') => ({ arrayStride: size * 4, stepMode, attributes: [{ shaderLocation: location, offset: 0, format: `float32x${size}` }] });
  const petalModule = device.createShaderModule({ code: petalShader });
  const glowModule = device.createShaderModule({ code: glowShader });
  const petalBuffers = [vertexBuffer(0, 3), vertexBuffer(1, 2), vertexBuffer(2, 3), vertexBuffer(3, 4, 'instance'), vertexBuffer(4, 4, 'instance')];
  const pipeline = (module, vertexBuffers, topology, cullMode) => device.createRenderPipeline({
    layout: 'auto', vertex: { module, entryPoint: 'vs', buffers: vertexBuffers },
    fragment: { module, entryPoint: 'fs', targets: [{ format, blend }] },
    primitive: { topology, cullMode, frontFace: 'ccw' },
    multisample: { count: sampleCount },
  });
  const fillPipeline = pipeline(petalModule, petalBuffers, 'triangle-list', 'back');
  const linePipeline = pipeline(petalModule, petalBuffers, 'line-list', 'none');
  const glowPipeline = pipeline(glowModule, [vertexBuffer(0, 3), vertexBuffer(1, 2)], 'triangle-list', 'back');
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });

  function attributeBuffer(attribute, usage) {
    let entry = buffers.get(attribute);
    const size = (attribute.array.byteLength + 3) & ~3;
    if (!entry || entry.size !== size) {
      if (entry) entry.buffer.destroy();
      entry = { buffer: device.createBuffer({ size, usage: usage | GPUBufferUsage.COPY_DST }), size, version: -1 };
      buffers.set(attribute, entry);
    }
    if (entry.version !== attribute.version) {
      // WebGPU writes must be four-byte aligned, including odd-sized Uint16 indices.
      if (attribute.array.byteLength === size) device.queue.writeBuffer(entry.buffer, 0, attribute.array);
      else { const padded = new Uint8Array(size); padded.set(new Uint8Array(attribute.array.buffer, attribute.array.byteOffset, attribute.array.byteLength)); device.queue.writeBuffer(entry.buffer, 0, padded); }
      entry.version = attribute.version;
    }
    return entry.buffer;
  }
  function uniformState(object, pipe, count, texture) {
    let state = objects.get(object);
    if (!state) {
      const buffer = device.createBuffer({ size: count * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const entries = [{ binding: 0, resource: { buffer } }];
      if (texture) entries.push({ binding: 1, resource: texture.createView() }, { binding: 2, resource: sampler });
      state = { buffer, values: new Float32Array(count), group: device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }) };
      objects.set(object, state);
    }
    return state;
  }
  function matrices(values, object, camera) {
    values.set(object.matrixWorld.elements, 0); values.set(camera.matrixWorldInverse.elements, 16); values.set(camera.projectionMatrix.elements, 32);
  }
  function vec(values, offset, value) {
    values[offset] = value.x ?? value.r; values[offset + 1] = value.y ?? value.g; values[offset + 2] = value.z ?? value.b;
  }
  function indexAndDraw(pass, geometry, instances) {
    const index = geometry.index;
    if (index) {
      pass.setIndexBuffer(attributeBuffer(index, GPUBufferUsage.INDEX), index.array instanceof Uint32Array ? 'uint32' : 'uint16');
      const start = geometry.drawRange.start;
      const count = Math.min(index.count - start, geometry.drawRange.count);
      pass.drawIndexed(count, instances, start);
    } else {
      const start = geometry.drawRange.start;
      pass.draw(Math.min(geometry.attributes.position.count - start, geometry.drawRange.count), instances, start);
    }
  }
  function drawPetal(pass, object, camera) {
    const geometry = object.geometry, u = object.material.uniforms;
    const pipe = object.isLineSegments ? linePipeline : fillPipeline;
    const state = uniformState(object, pipe, 92), v = state.values;
    matrices(v, object, camera);
    v.set([u.uAmp.value, u.uEnergy.value, u.uPhase.value, u.uDrift.value, u.uTime.value, u.uWind.value, u.uLmax.value, u.uAlpha.value, u.uGdir.value.x, u.uGdir.value.y, u.uAxis.value.x, u.uAxis.value.y, u.uLight.value.x, u.uLight.value.y, 0, 0], 48);
    ['uC0', 'uC1', 'uC2', 'uC3', 'uC4', 'uDeep', 'uLightK'].forEach((name, i) => vec(v, 64 + i * 4, u[name].value));
    device.queue.writeBuffer(state.buffer, 0, v);
    pass.setPipeline(pipe); pass.setBindGroup(0, state.group);
    ['position', 'aPetal', 'aBake', 'iData', 'iRot'].forEach((name, i) => pass.setVertexBuffer(i, attributeBuffer(geometry.attributes[name], GPUBufferUsage.VERTEX)));
    indexAndDraw(pass, geometry, geometry.instanceCount);
  }
  function drawGlow(pass, object, camera) {
    const geometry = object.geometry, u = object.material.uniforms, source = u.uGlowTex.value;
    let entry = textures.get(source);
    if (!entry) {
      const image = source.image;
      const texture = device.createTexture({ size: [image.width, image.height], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      entry = { texture, version: -1 }; textures.set(source, entry);
    }
    if (entry.version !== source.version) {
      const image = source.image;
      device.queue.writeTexture({ texture: entry.texture }, image.data, { bytesPerRow: image.width * 4, rowsPerImage: image.height }, [image.width, image.height]);
      entry.version = source.version;
    }
    const state = uniformState(object, glowPipeline, 68, entry.texture), v = state.values;
    matrices(v, object, camera); v[48] = u.uEnergy.value; v[49] = u.uPhase.value;
    ['uHalo', 'uMid', 'uCore', 'uStreak'].forEach((name, i) => vec(v, 52 + i * 4, u[name].value));
    device.queue.writeBuffer(state.buffer, 0, v);
    pass.setPipeline(glowPipeline); pass.setBindGroup(0, state.group);
    pass.setVertexBuffer(0, attributeBuffer(geometry.attributes.position, GPUBufferUsage.VERTEX));
    pass.setVertexBuffer(1, attributeBuffer(geometry.attributes.uv, GPUBufferUsage.VERTEX));
    indexAndDraw(pass, geometry, 1);
  }
  function dispose() {
    for (const entry of buffers.values()) entry.buffer.destroy();
    for (const state of objects.values()) state.buffer.destroy();
    for (const entry of textures.values()) entry.texture.destroy();
    buffers.clear(); objects.clear(); textures.clear();
  }
  return { drawPetal, drawGlow, dispose };
}
