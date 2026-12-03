// Pointer input shared by every mode: drag = rotate, pinch / wheel = resize, tap = pick.
// Two fingers also report a twist (radians, clockwise on screen) and a shared drag.
export function bindPointer(el, { rotate, scale, tap, twist, drag2 }) {
  const pts = new Map();
  let moved = 0, downAt = 0, pinch = 0, ang = null, mid = null;
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { moved = 0; downAt = performance.now(); }
    pinch = 0; ang = null; mid = null;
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
      const an = Math.atan2(b.y - a.y, b.x - a.x); const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (ang != null && d > 40) { let da = an - ang; if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI; if (da) twist?.(da); }
      if (mid) { const mx = m.x - mid.x, my = m.y - mid.y; if (mx || my) drag2?.(mx, my); }
      ang = an; mid = m;
    }
  });
  const up = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId); pinch = 0; ang = null; mid = null;
    if (pts.size === 0 && e.type === 'pointerup' && moved <= 6 && performance.now() - downAt < 450) tap(e.clientX, e.clientY);
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('wheel', (e) => { e.preventDefault(); scale(Math.exp(-e.deltaY * 0.0012)); }, { passive: false });
}
