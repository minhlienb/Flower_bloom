import { createFlowerPasses } from './flower.js?v=2';
import { createAtmospherePasses } from './atmosphere.js';

const SAMPLE_COUNT = 4;

// Three.js continues to own the scene graph, camera and geometries. Only rendering is replaced.
export async function createWebGPURenderer({ preserveDrawingBuffer = false } = {}) {
  if (!navigator.gpu) return null;
  let adapter, device;
  try {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
    if (!adapter) return null;
    device = await adapter.requestDevice();
  } catch (error) {
    console.warn('WebGPU unavailable; using WebGL.', error);
    return null;
  }

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgpu');
  if (!context) {
    device.destroy();
    return null;
  }
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({
    device, format, alphaMode: 'premultiplied',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | (preserveDrawingBuffer ? GPUTextureUsage.COPY_SRC : 0),
  });
  const flower = createFlowerPasses(device, format, SAMPLE_COUNT);
  const atmosphere = createAtmospherePasses(device, format, SAMPLE_COUNT);
  const objects = [];
  let pixelRatio = 1, samples, animation, frame = 0, disposed = false, lostInfo, onLost;

  device.addEventListener('uncapturederror', event => console.error('WebGPU error:', event.error));
  device.lost.then(info => {
    if (disposed) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    animation = null;
    lostInfo = info;
    onLost?.(info);
  });

  function collect(object) {
    if ((object.isMesh || object.isLineSegments || object.isPoints) && object.material?.visible !== false) {
      objects.push(object);
    }
  }
  function tick(time) {
    if (!animation) return;
    animation(time);
    if (animation) frame = requestAnimationFrame(tick);
  }

  return {
    isWebGPURenderer: true,
    domElement: canvas,
    adapter,
    device,
    setPixelRatio(value) { pixelRatio = value; },
    getPixelRatio() { return pixelRatio; },
    setSize(width, height) {
      const w = Math.max(1, Math.floor(width * pixelRatio));
      const h = Math.max(1, Math.floor(height * pixelRatio));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      if (canvas.width === w && canvas.height === h && samples) return;
      canvas.width = w;
      canvas.height = h;
      samples?.destroy();
      samples = device.createTexture({
        size: [w, h], format, sampleCount: SAMPLE_COUNT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
    },
    setAnimationLoop(callback) {
      if (frame) cancelAnimationFrame(frame);
      animation = callback;
      frame = callback ? requestAnimationFrame(tick) : 0;
    },
    createCaustics(options) { return atmosphere.createCaustics(options); },
    onDeviceLost(callback) {
      onLost = callback;
      if (lostInfo) callback(lostInfo);
    },
    render(scene, camera) {
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      objects.length = 0;
      scene.traverseVisible(collect);
      objects.sort((a, b) => a.renderOrder - b.renderOrder || a.id - b.id);
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginRenderPass({
        colorAttachments: [{
          view: samples.createView(),
          resolveTarget: context.getCurrentTexture().createView(),
          clearValue: { r: 0, g: 0, b: 0, a: 0 },
          loadOp: 'clear', storeOp: 'discard',
        }],
      });
      for (const object of objects) {
        if (object.userData.webgpuPass === 'caustics') atmosphere.drawCaustics(pass, object);
        else if (object.isPoints) atmosphere.drawDust(pass, object, camera, canvas.width, canvas.height);
        else if (object.geometry.isInstancedBufferGeometry) flower.drawPetal(pass, object, camera);
        else if (object.material.uniforms?.uGlowTex) flower.drawGlow(pass, object, camera);
        else throw new Error(`Unsupported WebGPU scene object: ${object.type}`);
      }
      pass.end();
      device.queue.submit([encoder.finish()]);
    },
    dispose() {
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      animation = null;
      flower.dispose();
      atmosphere.dispose();
      samples?.destroy();
      context.unconfigure();
      device.destroy();
    },
  };
}
