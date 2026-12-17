// ============================================================
// Bloom v3 — OPENING = STRAIGHTENING THE CURVE (experimental version, shared source for debug/*)
// - No more uOpen: each petal has its own openness via the `iOpen` attribute (0 = bud, 1 = open, > 1 allowed).
// - The bud is formed by CURVATURE (a length-preserving circular arc) + narrowing + raising the petals,
//   not by shrinking + rotating each whole petal.
// - The loading page must prepend the wind layer #defines before this block:
//   R0 · FLOW_SCALE · DRAG · WIND_AMP · WIND_PERIOD   (as in main.js/GLSL_FLOW).
// When finalized: paste this VERT_V3 block into shaders.glsl (change the marker to VERT) and remove `uOpen` from main.js.
// ============================================================

// ---------- VERT_V3 ----------
attribute vec4 iData;      // x: unused · y: s · z: mirror · w: seed
attribute vec3 iData2;     // x: curlK · y: wrapK · z: tiltK — varies per petal
attribute vec4 iRot;       // x,y: cos/sin radial direction (fixed) · z: sc^1.6 · w: sc^1.4
attribute float iOpen;     // petal's OWN openness: 0 = bud, 1 = open (>1 = overshoot)
attribute vec2 aPetal;     // u, u^1.25
attribute vec3 aBake;      // rho, rho^1.6, rho^1.4

uniform float uAmp, uEnergy, uPhase, uDrift, uTime, uWind, uLmax, uCurl, uWrap, uTilt, uBase, uOver, uLag;
uniform vec2 uGdir, uAxis, uLight;
uniform vec3 uC0, uC1, uC2, uC3, uC4, uDeep, uLightK;

varying vec4 vCol;

vec3 flow(vec2 r, float t) {
  vec2 q = r / FLOW_SCALE;
  float x = sin(q.y * 1.7 + t * 0.9) + 0.5 * sin(q.y * 3.1 - q.x * 2.3 + t * 1.4 + 1.7);
  float y = sin(q.x * 1.5 - t * 0.8 + 2.1) + 0.5 * sin(q.x * 2.9 + q.y * 2.2 - t * 1.2);
  float z = sin(q.x * 1.2 + q.y * 1.4 + t * 0.7) + 0.5 * sin(q.x * 2.6 - q.y * 1.9 - t * 1.1 + 0.6);
  return vec3(x, y, z) / 1.5;
}

void main() {
  vec2 p = position.xy;

  // --- wind layer along the petal (unchanged) ---
  float u = aPetal.x;
  float tm = uTime / WIND_PERIOD, ph = iData.w;
  float wv = sin(6.28318 * (1.6 * u - tm + 0.45 * position.z + ph)) +
             0.22 * sin(6.28318 * (3.2 * u - 2.0 * tm + 0.8 * position.z + 2.0 * ph));
  float d = WIND_AMP * uWind * aPetal.y * wv;
  p += vec2(-uAxis.y, uAxis.x) * d * 0.6 - uAxis * (d * d / (2.0 * uLmax)) * 0.6;

  // --- pose: mirror -> radial rotation -> layer scale ---
  // o may EXCEED 1.0: the petal overshoots and springs back (controlled extrapolation).
  float o = clamp(iOpen, 0.0, 1.25);
  float oc = clamp(iOpen, 0.0, 1.0);          // clamped version for alpha (prevents negative opacity)
  // FABRIC ROLL: opening travels like a fabric edge from the petal BASE to the TIP (position.z = t along the petal).
  // Higher uLag makes the tip open later relative to the base.
  float oV = clamp(o * (1.0 + uLag) - position.z * uLag, 0.0, 1.25);
  float ocV = clamp(oc * (1.0 + uLag) - position.z * uLag, 0.0, 1.0);
  // Opening follows 3 STAGGERED PHASES (more natural: one factor for the whole petal looks mechanical):
  // the base springs out first -> the edge releases -> finally the curve fully straightens.
  float oTilt = smoothstep(0.00, 0.55, oV);
  float oWrap = smoothstep(0.08, 0.85, oV);
  float oCurl = smoothstep(0.28, 1.00, oV);
  float sc = iData.y;
  float c = iRot.x, s = iRot.y;
  vec2 q = vec2(p.x * iData.z, p.y);
  vec2 r = vec2(c * q.x - s * q.y, s * q.x + c * q.y) * sc;

  // --- PETAL coordinate axes after rotation (do not use bare uAxis: each petal has its own direction) ---
  vec2 axM = vec2(uAxis.x * iData.z, uAxis.y);
  vec2 dir = vec2(c * axM.x - s * axM.y, s * axM.x + c * axM.y);
  vec2 perp = vec2(-dir.y, dir.x);
  float along = dot(r, dir);
  float across = dot(r, perp);

  // --- curl: length-preserving circular arc; total curl angle at the petal tip = curl ---
  float len = max(sc * uLmax, 1.0);            // petal grows from the CENTER (mesh origin = 0,0), not Q0
  float arc = max(along, 0.0);
  float curl = mix(uCurl * iData2.x, -0.12, oCurl);       // open: petal tip bends slightly backward
  float kk = curl / len;
  float A = abs(kk) > 1e-4 ? sin(kk * arc) / kk : arc;
  float Z = abs(kk) > 1e-4 ? (1.0 - cos(kk * arc)) / kk : 0.0;
  float bw = across * mix(uWrap * iData2.y, 1.0, oWrap);

  // --- raise the petal around the TANGENTIAL axis (perpendicular to its length): the bud stands upright ---
  float ta = uTilt * iData2.z * (1.0 - oTilt);
  float ct = cos(ta), st = sin(ta);
  float a2 = A * ct - Z * st;            // longitudinal component raised into z
  float bz = A * st + Z * ct;
  float baseR = uBase * sc * (1.0 - oTilt);  // base: closes toward the center in step with the petal base
  vec3 pos = vec3(dir * (baseR + a2) + perp * bw, bz);
  // overshoot (o > 1): the whole petal expands beyond its rest pose, visibly overshooting before returning
  pos *= 1.0 + uOver * max(o - 1.0, 0.0);

  // --- water flow + drift (unchanged) ---
  float vLight = dot(r / R0, uLight);
  float rho = aBake.x * sc;
  float anchor = aBake.y * iRot.z;
  vec3 f = flow(r + vec2(iData.w * 120.0, position.z * 45.0), uPhase - rho * 1.2);
  vec3 off = f * uAmp * uEnergy * anchor;
  off.y += uDrift * DRAG * aBake.z * iRot.w;
  float vG = clamp(dot(p, uGdir) / 520.0, 0.0, 1.0);
  float vCrest = f.z * anchor;

  vec3 col = mix(uC0, uC1, smoothstep(0.0, 0.1, vG));
  col = mix(col, uC2, smoothstep(0.1, 0.32, vG));
  col = mix(col, uC3, smoothstep(0.32, 0.65, vG));
  col = mix(col, uC4, smoothstep(0.65, 1.0, vG));
  col = mix(col, uDeep, uLightK.x * max(-vLight, 0.0));
  col = mix(col, vec3(1.0), uLightK.y * max(vLight, 0.0));
  col = mix(col, vec3(1.0), 0.25 * max(vCrest, 0.0));
  float a = mix(0.3, 1.0, smoothstep(0.0, 0.3, vG)) * mix(0.75, 1.0, ocV) *
            (1.0 + 0.4 * uEnergy) * (1.0 - uLightK.z * vLight);
  vCol = vec4(col, a);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos.xy + off.xy, pos.z + off.z + d * 0.8 * sc, 1.0);
}
