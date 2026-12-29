// Inhale, full hold, exhale, empty hold (seconds) from the original Breath study.
const rhythms = {
  box: [3, 3, 3, 3],
  equal: [2.7, 0, 2.7, 0],
  pursed: [2.5, 0, 5.5, 0],
};
const phases = ['Inhale', 'Hold', 'Exhale', 'Hold'];
// Leave room for the cue and pause control inside the contracted ring.
const restScale = .58;
const poses = [{scale: 1}, {color: '#ff8457'}, {scale: restScale}, {color: '#57d8ff'}];

export function initBreath() {
  const demo = document.getElementById('breath');
  const project = demo.closest('.project');
  const trigger = project.querySelector('.project-trigger');
  const action = project.querySelector('.project-action span');
  const orb = demo.querySelector('.breath-orb');
  const hand = demo.querySelector('.breath-hand');
  const cue = demo.querySelector('.breath-cue');
  const timing = demo.querySelector('.breath-timing');
  const toggle = demo.querySelector('.breath-toggle');
  let cycle, pinned = false, hovered = false, suppressFocus = false;

  function setRhythm() {
    const durations = rhythms[demo.querySelector('input:checked').value];
    const paused = cycle?.paused() ?? false;
    cycle?.kill();
    gsap.set(orb, {scale: restScale, color: '#57d8ff'});
    gsap.set(hand, {rotation: 0});
    const inhale = () => { cue.textContent = phases[0]; };
    inhale();
    cycle = gsap.timeline({repeat: -1, paused, onRepeat: inhale});
    const steps = [];
    durations.forEach((duration, i) => {
      if (!duration) return;
      steps.push(`${phases[i]} ${duration}s`);
      if (i) cycle.call(() => { cue.textContent = phases[i]; });
      cycle.to(orb, {...poses[i], duration, ease: 'power2.inOut'});
    });
    cycle.to(hand, {rotation: 360, duration: cycle.duration(), ease: 'none'}, 0);
    timing.textContent = steps.join(' · ');
  }

  function setOpen(open) {
    const wasOpen = !demo.inert;
    project.classList.toggle('is-open', open);
    demo.inert = !open;
    trigger.setAttribute('aria-expanded', String(open));
    action.textContent = pinned ? 'Close' : open ? 'Keep open' : 'Explore';
    if (open && !wasOpen) setRhythm();
    if (!open && wasOpen) {
      cycle.kill();
      cycle = null;
      toggle.textContent = 'Pause';
    }
  }

  project.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'mouse') return;
    hovered = true;
    setOpen(true);
  });
  project.addEventListener('pointerleave', event => {
    if (event.pointerType !== 'mouse') return;
    hovered = false;
    if (!pinned && !project.contains(document.activeElement)) setOpen(false);
  });
  project.addEventListener('focusin', () => {
    if (!suppressFocus) setOpen(true);
  });
  project.addEventListener('focusout', event => {
    if (!project.contains(event.relatedTarget) && !hovered && !pinned) setOpen(false);
  });
  trigger.addEventListener('click', () => {
    pinned = !pinned;
    setOpen(pinned);
  });
  project.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || demo.inert) return;
    event.preventDefault();
    pinned = false;
    setOpen(false);
    suppressFocus = true;
    trigger.focus({preventScroll: true});
    suppressFocus = false;
  });
  demo.addEventListener('change', setRhythm);
  toggle.addEventListener('click', () => {
    cycle.paused(!cycle.paused());
    toggle.textContent = cycle.paused() ? 'Resume' : 'Pause';
  });
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) return;
    pinned = false;
    hovered = false;
    setOpen(false);
  }).observe(project);
}
