// Keep the original CSS easing curves and the stagger's deliberately uneven order.
const DURATION = 1.1;
const BLUR = 7;
const ROTATION = 4;

export function createTitleMotion(sections) {
  // An unsplit heading remains readable if one of the animation scripts fails to load.
  if (!window.gsap || !window.SplitText || !window.CustomEase) return null;

  gsap.registerPlugin(SplitText, CustomEase);
  const fadeEase = CustomEase.create('fleur-title-fade', '.25,.1,.25,1');
  const moveEase = CustomEase.create('fleur-title-move', '.22,.9,.26,1');
  let lean = false;
  const motions = sections.map(section => {
    const title = section.querySelector('.sectitle');
    if (!title) return null;
    const text = title.textContent;
    let position = 0;
    const split = SplitText.create(title, {type: 'chars', charsClass: 'ch', tag: 'span', smartWrap: true});
    const chars = split.chars.map(char => {
      const index = text.indexOf(char.textContent, position);
      const i = [...text.slice(0, index)].length;
      position = index + char.textContent.length;
      const delay = (i * 55 + (i % 3) * 90) / 1000;
      char.style.transitionDelay = `${delay}s`; // Preserve the original per-character color delay.
      return {char, delay};
    });
    return {title, split, chars, timeline: null, active: false};
  });

  function setActive(index, active) {
    const motion = motions[index];
    if (!motion) return;
    motion.active = active;
    motion.timeline?.kill();
    const timeline = motion.timeline = gsap.timeline();
    const targetOpacity = active ? 1 : 0;
    const targetRotation = active ? 0 : ROTATION;
    const targetY = active ? 0 : parseFloat(getComputedStyle(motion.title).fontSize) * .3;
    for (const {char, delay} of motion.chars) {
      const opacity = +gsap.getProperty(char, 'opacity');
      const rotation = +gsap.getProperty(char, 'rotation');
      // CSS shortens a transition reversed midway by the fraction remaining.
      const fadeDuration = DURATION * Math.min(1, Math.abs(targetOpacity - opacity));
      const moveDuration = DURATION * Math.min(1, Math.abs(targetRotation - rotation) / ROTATION);
      timeline.to(char, {opacity: targetOpacity, duration: fadeDuration, ease: fadeEase}, delay);
      timeline.to(char, {y: targetY, rotation: targetRotation, duration: moveDuration, ease: moveEase}, delay);
      if (!lean) timeline.to(char, {filter: `blur(${active ? 0 : BLUR}px)`, duration: fadeDuration, ease: fadeEase}, delay);
    }
  }

  function setLean(next) {
    if (next === lean) return;
    lean = next;
    for (const motion of motions) {
      if (!motion) continue;
      if (lean) {
        gsap.killTweensOf(motion.chars.map(({char}) => char), 'filter');
        motion.chars.forEach(({char}) => char.style.removeProperty('filter'));
        continue;
      }
      const timeline = motion.timeline;
      const playing = timeline?.isActive();
      const elapsed = playing ? timeline.time() : 0;
      for (const {char, delay} of motion.chars) {
        const opacity = +gsap.getProperty(char, 'opacity');
        gsap.set(char, {filter: `blur(${BLUR * (1 - opacity)}px)`});
        if (playing) {
          const duration = DURATION * Math.min(1, Math.abs((motion.active ? 1 : 0) - opacity));
          timeline.to(char, {filter: `blur(${motion.active ? 0 : BLUR}px)`, duration, ease: fadeEase}, Math.max(delay, elapsed));
        }
      }
    }
  }

  function dispose() {
    motions.forEach(motion => {
      if (!motion) return;
      motion.timeline?.kill();
      motion.split.revert();
    });
  }

  return {setActive, setLean, dispose};
}
