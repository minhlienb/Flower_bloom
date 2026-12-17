const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const links = document.querySelectorAll('a[href], button:enabled');
let follower, x, y, lastMove;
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
    path.setAttribute('opacity', .55 * (1 - ((now - path.born) / 180) ** 4));
  }
  frame = trail.firstChild || now - lastMove < 220 ? requestAnimationFrame(drawTrail) : 0;
}

function guide() {
  if (!follower) return;
  let nearest = 180, angle;
  for (const link of links) {
    const box = link.getBoundingClientRect();
    if (!box.width || box.bottom < 0 || box.top > innerHeight) continue;
    const dx = box.left + box.width / 2 - x;
    const dy = box.top + box.height / 2 - y;
    const distance = Math.hypot(dx, dy);
    if (distance < nearest && link.checkVisibility?.({opacityProperty: true}) !== false) {
      nearest = distance;
      angle = Math.atan2(dy, dx);
    }
  }
  follower.el.classList.toggle('guiding', angle !== undefined);
  if (angle !== undefined) follower.inner.style.setProperty('--bearing', `${angle}rad`);
}

function reset() {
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
  if (event.pointerType !== 'mouse' || reduced.matches || event.target.closest('input, textarea, [contenteditable]')) return reset();
  x = event.clientX;
  y = event.clientY;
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
window.addEventListener('scroll', guide, {passive: true});
window.addEventListener('blur', reset);
document.documentElement.addEventListener('pointerleave', reset);
reduced.addEventListener('change', reset);
