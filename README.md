# Fleur — Real-time 3D Web Portfolio

**Minh Liên** — Freelance Creative Developer · Remote

**Live: <https://minhlienb.vercel.app>**

A single-page portfolio: an 18-petal flower built with Three.js and custom WebGPU/WGSL shaders, with a WebGL/GLSL fallback and scroll-driven motion.

## Measured highlights

- 18 instanced petals · 60,462 line segments · Three.js r128 scene graph with custom vertex/fragment shaders
- Spring-physics motion; per-section color transitions via two compositing-only DOM layers — no repaint
- Compact FPS display: `?fps=1`, or toggle it in the console with `flower.showFPS()` / `flower.showFPS(false)`
- Built-in HUD: live fps / p95 / p99 frame-time — open [`?stats=1`](https://minhlienb.vercel.app/?stats=1) to see the measurements
- Static deploy, no build step

## Explore

- DevTools console: `flower.getState()` · `flower.stats()`
- Full technical case study (Vietnamese): [docs/Readme.md](docs/Readme.md)

## Contact

minhlien2077@gmail.com · [github.com/minhlienb](https://github.com/minhlienb)

## License

Source © 2026 Bùi Minh Liên — [PolyForm Noncommercial 1.0.0](LICENSE); commercial use requires permission.
Third-party: three.js (MIT) · GSAP + ScrollTrigger (GreenSock Standard) · Lenis (MIT) · Cormorant Garamond + Inter (SIL OFL 1.1) — see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
