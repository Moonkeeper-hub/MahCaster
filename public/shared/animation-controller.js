export function animationController() {
  const pending = new Map();
  function cancel(element) {
    pending.get(element)?.cancel();
    pending.delete(element);
  }
  function update(element, frames, options) {
    cancel(element);
    if (!options.duration) return;
    const motion = element.animate(frames, options);
    pending.set(element, motion);
    if (element.dataset.phase === 'visible') element.dataset.phase = 'updating';
    const finish = () => {
      if (pending.get(element) !== motion) return;
      pending.delete(element);
      if (element.dataset.phase === 'updating') element.dataset.phase = 'visible';
    };
    motion.finished.then(finish, finish);
  }
  function phase(element, value) {
    element.dataset.phase = value;
    element.classList.toggle('enter', value === 'entering');
    element.classList.toggle('visible', value === 'visible' || value === 'updating');
    element.classList.toggle('exit', value === 'exiting');
  }
  function reset() {
    for (const element of pending.keys()) cancel(element);
  }
  return {update, phase, reset};
}

export function compactVisibility(root, motion) {
  let visible = false, timer;
  root.dataset.shown = 'false';
  motion.phase(root, 'hidden');
  // Establish the starting style before applying the first transition.
  root.getBoundingClientRect();
  return {
    show(next, duration) {
      if (visible === next) return;
      clearTimeout(timer);
      visible = next;
      root.dataset.shown = String(next);
      const final = next ? 'visible' : 'hidden';
      if (!duration) {
        motion.phase(root, final);
        return;
      }
      motion.phase(root, next ? 'entering' : 'exiting');
      timer = setTimeout(() => motion.phase(root, final), duration);
    },
    reset() {clearTimeout(timer);},
  };
}
