const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const clickable = 'a[href], button:enabled, input:is([type="radio"], [type="checkbox"], [type="button"], [type="submit"], [type="reset"]):enabled, summary, [role="button"], [role="link"], [onclick]';
const nativeFields = 'dialog, textarea, select, [contenteditable], input:not([type="radio"]):not([type="checkbox"]):not([type="button"]):not([type="submit"]):not([type="reset"])';
const targets = document.querySelectorAll(`main :is(${clickable}, .stack, .project)`);
const overlay = document.createElement('div');
overlay.className = 'stack-overlay';
overlay.setAttribute('aria-hidden', 'true');
const label = document.createElement('span');
label.textContent = 'main stack';
overlay.append(label, 'GSAP\nUX\nTailwind CSS\nCSS\nHTML\nReactJS');
document.body.append(overlay);
let follower, x, y, lastMove;

function updateOverlay(target) {
  const stack = target?.closest('.vin .stack');
  if (!stack) {
    overlay.classList.remove('open');
    return;
  }
  const title = stack.querySelector('.sectitle').getBoundingClientRect();
  const size = Math.min(innerWidth * .34, innerHeight * .58);
  const top = Math.max(16, Math.min(innerHeight - size - 16, title.top + title.height / 2 - size * .67));
  const left = Math.min(title.right, innerWidth - size - 16);
  const bounds = stack.getBoundingClientRect();
  stack.style.setProperty('--cut-x', `${left - bounds.left}px`);
  stack.style.setProperty('--cut-y', `${top - bounds.top}px`);
  stack.style.setProperty('--cut-size', `${size}px`);
  overlay.style.transform = `translate(${left}px,${top}px)`;
  overlay.style.width = `${size}px`;
  overlay.classList.add('open');
}
const ns = 'http://www.w3.org/2000/svg';
const trail = document.createElementNS(ns, 'svg');
trail.classList.add('cursor-trail');
trail.setAttribute('aria-hidden', 'true');
const guideLayer = document.createElementNS(ns, 'svg');
guideLayer.classList.add('cursor-guide');
guideLayer.setAttribute('aria-hidden', 'true');
guideLayer.setAttribute('hidden', '');
const guidePath = document.createElementNS(ns, 'path');
guidePath.setAttribute('pathLength', '1');
guidePath.setAttribute('stroke-dasharray', '1 1');
const petalArrow = 'M4 3 C18 8 23 21 40 25 C47 29 29 29 24 34 C17 41 20 49 13 44 C5 36 12 17 4 3 Z';
guideLayer.append(guidePath);
const pool = [];
const TRAIL_LIFE = 650, GUIDE_OUT = 1000, GUIDE_HOLD = 200, GUIDE_BACK = 900;
let previousX, previousY, midX, midY, frame, guideTarget, guideStarted, guided = false, pressed = false;
let debugLayer, debugBox, debugPoint;

function anchorX(box) {
  return Math.max(box.left, Math.min(x, box.right));
}

function anchorY(box) {
  return Math.max(box.top, Math.min(y, box.bottom));
}

function updateDebug(box, ax, ay) {
  if (!debugLayer) return;
  if (!follower || !guideTarget || pressed) {
    debugLayer.setAttribute('hidden', '');
    return;
  }
  box ??= guideTarget.getBoundingClientRect();
  ax ??= anchorX(box);
  ay ??= anchorY(box);
  debugBox.setAttribute('x', box.left);
  debugBox.setAttribute('y', box.top);
  debugBox.setAttribute('width', box.width);
  debugBox.setAttribute('height', box.height);
  debugPoint.setAttribute('cx', ax);
  debugPoint.setAttribute('cy', ay);
  debugLayer.removeAttribute('hidden');
}

function placeCursor(px, py, angle = 0) {
  follower.setter.x(px);
  follower.setter.y(py);
  follower.setter.rotation(angle);
  follower.setter.inner.rotation(-angle);
  const over = overlay.classList.contains('open') && overlay.getBoundingClientRect();
  follower.el.classList.toggle('on-stack-overlay', !!over &&
    px >= over.left && px <= over.right && py >= over.top && py <= over.bottom);
}

function stopGuide() {
  guideStarted = 0;
  guided = false;
  guideLayer.setAttribute('hidden', '');
  if (follower) placeCursor(x, y);
}

function drawGuide(now) {
  if (!guideTarget || pressed || guided) return false;

  const box = guideTarget.getBoundingClientRect();
  const tx = anchorX(box), ty = anchorY(box);
  updateDebug(box, tx, ty);
  const dx = tx - x, dy = ty - y;
  const distance = Math.hypot(dx, dy);
  if (distance < 52) {
    stopGuide();
    return false;
  }

  if (!guideStarted) guideStarted = now;
  const elapsed = now - guideStarted;
  if (elapsed >= GUIDE_OUT + GUIDE_HOLD + GUIDE_BACK) {
    guided = true;
    guideLayer.setAttribute('hidden', '');
    placeCursor(x, y);
    return false;
  }

  const ux = dx / distance, uy = dy / distance;
  const length = Math.min(140, distance - 12);
  const ex = x + ux * length, ey = y + uy * length;
  const bend = Math.min(28, length * .28);
  guidePath.setAttribute('d', `M${x} ${y} C${x + ux * length * .3 - uy * bend} ${y + uy * length * .3 + ux * bend} ${ex - ux * length * .3} ${ey - uy * length * .3} ${ex} ${ey}`);
  guideLayer.removeAttribute('hidden');

  const out = Math.min(1, elapsed / GUIDE_OUT);
  const back = Math.max(0, (elapsed - GUIDE_OUT - GUIDE_HOLD) / GUIDE_BACK);
  const drawn = elapsed < GUIDE_OUT ? 1 - (1 - out) ** 3 : 1 - back * back * (3 - 2 * back);
  guidePath.style.strokeDashoffset = 1 - drawn;
  const total = guidePath.getTotalLength();
  const at = total * drawn;
  const point = guidePath.getPointAtLength(at);
  const near = guidePath.getPointAtLength(at >= total - 1 ? Math.max(0, at - 1) : at + 1);
  const angle = at >= total - 1
    ? Math.atan2(point.y - near.y, point.x - near.x)
    : Math.atan2(near.y - point.y, near.x - point.x);
  const turn = Math.min(1, back * 5);
  let rotation = angle * 180 / Math.PI + 132 + 180 * turn * turn * (3 - 2 * turn);
  if (back > .82) {
    const settle = (back - .82) / .18;
    rotation += (Math.round(rotation / 360) * 360 - rotation) * settle * settle * (3 - 2 * settle);
  }
  placeCursor(point.x, point.y, rotation);
  return true;
}

function drawTrail(now) {
  // The freehand trail follows the physical pointer; the guide moves the cursor itself.
  const dx = x - previousX, dy = y - previousY;
  const distance = Math.hypot(dx, dy);
  if (distance > .5) {
    const endX = (previousX + x) / 2;
    const endY = (previousY + y) / 2;
    const bend = Math.min(distance * .08, 2.5) / distance;
    const path = pool.pop() ?? document.createElementNS(ns, 'path');
    path.setAttribute('d', `M${midX} ${midY}Q${previousX - dy * bend} ${previousY + dx * bend} ${endX} ${endY}`);
    path.born = now;
    trail.append(path);
    midX = endX;
    midY = endY;
    previousX = x;
    previousY = y;
  }
  while (trail.firstChild && now - trail.firstChild.born >= TRAIL_LIFE) {
    pool.push(trail.removeChild(trail.firstChild));
  }
  for (const path of trail.children) {
    const life = 1 - (now - path.born) / TRAIL_LIFE;
    path.setAttribute('opacity', .32 * life * life);
    path.setAttribute('stroke-width', .15 + .65 * life);
  }
  const guiding = drawGuide(now);
  frame = trail.firstChild || now - lastMove < 220 || guiding ? requestAnimationFrame(drawTrail) : 0;
}

function clickTarget(target) {
  const control = target?.closest(clickable);
  return control && !control.matches(':disabled') && !control.closest('[inert], [aria-disabled="true"]') ? control : null;
}

function updateLabel(target) {
  const control = clickTarget(target);
  const background = !control && document.documentElement.hasAttribute('data-cursor-background') &&
    !target?.closest('dialog, a, button, input, textarea, select, [contenteditable]') &&
    window.getSelection().isCollapsed;
  const text = control ? (control.matches('.project-trigger') ? 'Open' : 'Click') : background ? 'Click' : '';
  if (follower.inner.dataset.label !== text) follower.inner.dataset.label = text;
  follower.el.classList.toggle('has-label', !!text);
}

function selectGuide() {
  if (!follower) return;
  let nearest = Infinity, chosen = null;
  const underPointer = document.elementFromPoint(x, y);
  if (!underPointer?.closest('.stack, .project') && !clickTarget(underPointer)) {
    for (const target of targets) {
      if (target.parentElement.closest('.stack, .project') || target.matches(':disabled') ||
          target.closest('[inert], [aria-disabled="true"]')) continue;
      const section = target.closest('.sec');
      if (section && !section.classList.contains('vin')) continue;
      const box = target.getBoundingClientRect();
      if (!box.width || !box.height || box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) continue;
      const tx = anchorX(box), ty = anchorY(box);
      const distance = Math.hypot(tx - x, ty - y);
      if (distance < nearest && (section || distance < 180) &&
          target.checkVisibility?.({opacityProperty: !section}) !== false) {
        nearest = distance;
        chosen = target;
      }
    }
  }
  if (chosen !== guideTarget) {
    stopGuide();
    guideTarget = chosen;
  }
  updateDebug();
}

function queueFrame() {
  if (frame || !follower) return;
  previousX = midX = x;
  previousY = midY = y;
  frame = requestAnimationFrame(drawTrail);
}

function reset() {
  overlay.classList.remove('open');
  if (!follower) return;
  cancelAnimationFrame(frame);
  frame = 0;
  trail.replaceChildren();
  trail.remove();
  guideLayer.setAttribute('hidden', '');
  guideLayer.remove();
  guideTarget = null;
  guideStarted = 0;
  guided = pressed = false;
  clearTimeout(follower.visibleInt);
  follower.destroy();
  follower = null;
  updateDebug();
  document.documentElement.classList.remove('has-cursor');
}

window.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || event.target.closest(nativeFields)) return reset();
  x = event.clientX;
  y = event.clientY;
  if (overlay.classList.contains('open') !== !!event.target.closest('.vin .stack')) updateOverlay(event.target);
  if (reduced.matches) return;
  lastMove = performance.now();
  pressed = event.buttons !== 0;
  if (!follower) {
    follower = new MouseFollower({initialPos: [x, y], speed: 0, skewing: 0});
    const arrow = document.createElementNS(ns, 'svg');
    arrow.classList.add('cursor-arrow');
    arrow.setAttribute('viewBox', '0 0 48 52');
    const shape = document.createElementNS(ns, 'path');
    shape.setAttribute('d', petalArrow);
    arrow.append(shape);
    follower.el.append(arrow);
    follower.el.before(trail, guideLayer);
    follower.el.setAttribute('aria-hidden', 'true');
    if (event.target.closest('a, button')) follower.addState('-pointer');
    document.documentElement.classList.add('has-cursor');
  }
  selectGuide();
  updateLabel(event.target);
  if (guided && guideTarget && !pressed) {
    guideStarted = 0;
    guided = false;
  }
  if (pressed || !guideTarget) placeCursor(x, y);
  queueFrame();
});
window.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse') return reset();
  pressed = true;
  x = event.clientX;
  y = event.clientY;
  lastMove = performance.now();
  if (follower) {
    stopGuide();
    selectGuide();
    queueFrame();
  }
});
window.addEventListener('pointerup', event => {
  if (event.pointerType !== 'mouse') return;
  pressed = false;
  lastMove = performance.now();
  if (follower) {
    selectGuide();
    queueFrame();
  }
});
function refreshOverlay() {
  if (overlay.classList.contains('open')) updateOverlay(document.elementFromPoint(x, y));
}
function refreshCursor() {
  refreshOverlay();
  if (follower) {
    lastMove = performance.now();
    selectGuide();
    updateLabel(document.elementFromPoint(x, y));
    if (pressed || !guideTarget) placeCursor(x, y);
    queueFrame();
  }
}
const activation = new MutationObserver(refreshCursor);
for (const section of document.querySelectorAll('.sec')) {
  activation.observe(section, {attributeFilter: ['class']});
}
for (const element of document.querySelectorAll('main [inert]')) {
  activation.observe(element, {attributeFilter: ['inert']});
}
activation.observe(document.documentElement, {attributeFilter: ['data-cursor-background']});
document.addEventListener('selectionchange', () => {
  if (follower) updateLabel(document.elementFromPoint(x, y));
});
window.addEventListener('resize', refreshCursor);
window.addEventListener('scroll', refreshCursor, {passive: true});
window.addEventListener('blur', reset);
document.documentElement.addEventListener('pointerleave', reset);
reduced.addEventListener('change', reset);

window.cursorDebug = {
  enable() {
    if (debugLayer) return;
    debugLayer = document.createElementNS(ns, 'svg');
    debugLayer.classList.add('cursor-debug');
    debugLayer.setAttribute('aria-hidden', 'true');
    debugBox = document.createElementNS(ns, 'rect');
    debugPoint = document.createElementNS(ns, 'circle');
    debugPoint.setAttribute('r', '5');
    debugLayer.append(debugBox, debugPoint);
    document.body.append(debugLayer);
    updateDebug();
  },
  disable() {
    if (!debugLayer) return;
    debugLayer.remove();
    debugLayer = debugBox = debugPoint = null;
  },
  state() {
    const box = guideTarget?.getBoundingClientRect();
    const matrix = follower && new DOMMatrixReadOnly(getComputedStyle(follower.el).transform);
    return {
      enabled: !!debugLayer,
      visible: !!debugLayer && !debugLayer.hasAttribute('hidden'),
      target: guideTarget ?? null,
      bounds: box ? {left: box.left, top: box.top, right: box.right, bottom: box.bottom} : null,
      anchor: box ? {x: anchorX(box), y: anchorY(box)} : null,
      pointer: follower ? {x, y} : null,
      cursor: matrix ? {x: matrix.e, y: matrix.f} : null,
    };
  },
};
if (new URLSearchParams(location.search).get('cursorDebug') === '1') window.cursorDebug.enable();
