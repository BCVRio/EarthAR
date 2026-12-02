// Pointer input shared by every mode: drag = rotate, pinch / wheel = resize, tap = pick.
export function bindPointer(el, { rotate, scale, tap }) {
  const pts = new Map();
  let moved = 0, downAt = 0, pinch = 0;
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved = 0; downAt = performance.now(); }
    pinch = 0;
  });
  el.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pts.size === 1) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 6) rotate(dx, dy);
    } else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) scale(d / pinch);
      pinch = d; moved = 99;
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId); pinch = 0;
    if (pts.size === 0 && e.type === 'pointerup' && moved <= 6 && performance.now() - downAt < 450) tap(e.clientX, e.clientY);
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => { e.preventDefault(); scale(Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
}
