const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const targets = document.querySelectorAll('a[href], button:enabled, .stack .sectitle');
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
const pool = [];
let previousX, previousY, midX, midY, frame;

function drawTrail(now) {
  // Sample Cuberto's visible position so the trail never leads the dot.
  const {x, y} = follower.pos;
  if (Math.hypot(x - previousX, y - previousY) > .5) {
    const endX = (previousX + x) / 2;
    const endY = (previousY + y) / 2;
    const path = pool.pop() ?? document.createElementNS(ns, 'path');
    path.setAttribute('d', `M${midX} ${midY}Q${previousX} ${previousY} ${endX} ${endY}`);
    path.born = now;
    trail.append(path);
    midX = endX;
    midY = endY;
    previousX = x;
    previousY = y;
  }
  while (trail.firstChild && now - trail.firstChild.born >= 180) {
    pool.push(trail.removeChild(trail.firstChild));
  }
  for (const path of trail.children) {
    path.setAttribute('opacity', .18 * (1 - ((now - path.born) / 180) ** 4));
  }
  frame = trail.firstChild || now - lastMove < 220 ? requestAnimationFrame(drawTrail) : 0;
}

function guide() {
  if (!follower) return;
  let nearest = Infinity, angle;
  for (const target of targets) {
    const section = target.closest('.sec');
    if (section && !section.classList.contains('vin')) continue;
    const box = target.getBoundingClientRect();
    if (!box.width || box.bottom < 0 || box.top > innerHeight) continue;
    const dx = box.left + box.width / 2 - x;
    const dy = box.top + box.height / 2 - y;
    const distance = Math.hypot(dx, dy);
    if (distance < nearest && (section || distance < 180) &&
        target.checkVisibility?.({opacityProperty: !section}) !== false) {
      nearest = distance;
      angle = Math.atan2(dy, dx);
    }
  }
  follower.el.classList.toggle('guiding', angle !== undefined);
  if (angle !== undefined) follower.inner.style.setProperty('--bearing', `${angle}rad`);
}

function reset() {
  overlay.classList.remove('open');
  if (!follower) return;
  cancelAnimationFrame(frame);
  frame = 0;
  trail.replaceChildren();
  trail.remove();
  follower.destroy();
  follower = null;
  document.documentElement.classList.remove('has-cursor');
}

window.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || event.target.closest('input, textarea, [contenteditable]')) return reset();
  x = event.clientX;
  y = event.clientY;
  if (overlay.classList.contains('open') !== !!event.target.closest('.vin .stack')) updateOverlay(event.target);
  if (reduced.matches) return;
  lastMove = performance.now();
  if (!follower) {
    follower = new MouseFollower({initialPos: [x, y], speed: .22, skewing: 2});
    follower.el.before(trail);
    follower.el.setAttribute('aria-hidden', 'true');
    if (event.target.closest('a, button')) follower.addState('-pointer');
    document.documentElement.classList.add('has-cursor');
  }
  if (!frame) {
    previousX = midX = follower.pos.x;
    previousY = midY = follower.pos.y;
    frame = requestAnimationFrame(drawTrail);
  }
  guide();
});
window.addEventListener('pointerdown', event => {
  if (event.pointerType !== 'mouse') reset();
});
function refreshOverlay() {
  if (overlay.classList.contains('open')) updateOverlay(document.elementFromPoint(x, y));
}
function refreshCursor() {
  refreshOverlay();
  guide();
}
const activation = new MutationObserver(refreshCursor);
for (const section of document.querySelectorAll('.sec:has(.stack, a[href], button:enabled)')) {
  activation.observe(section, {attributeFilter: ['class']});
}
window.addEventListener('resize', refreshCursor);
window.addEventListener('scroll', refreshCursor, {passive: true});
window.addEventListener('blur', reset);
document.documentElement.addEventListener('pointerleave', reset);
reduced.addEventListener('change', reset);
