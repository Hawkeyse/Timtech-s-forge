/**
 * Ambient background — a drifting field of nodes joined by hairlines when
 * they come close. It reads as a network of running processes, which is what
 * the product is, and it stays inside the monochrome system: white on black,
 * no hue, opacity doing all the work.
 *
 * The rules it plays by, because an idle marketing page has no business
 * spinning a fan:
 *   - nothing at all under `prefers-reduced-motion`;
 *   - nothing on small screens or low-core devices, where it costs the most
 *     and shows the least;
 *   - paused when the tab is hidden or the canvas has scrolled out of view;
 *   - device pixel ratio capped at 2, particle count derived from area.
 */

const MAX_DPR = 2;
const LINK_DISTANCE = 132;
const DENSITY = 15_000; // one node per this many CSS pixels of area

/** Whether this device should get the animation at all. */
export function shouldAnimate() {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  if (window.innerWidth < 720) return false;
  // Two cores usually means a phone or a very old laptop.
  if ((navigator.hardwareConcurrency || 4) <= 2) return false;
  return true;
}

/**
 * Mounts the field into `host` and starts it.
 * @returns {{ stop: () => void }}
 */
export function signalField(host, { opacity = 0.55 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'bg-field';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.opacity = String(opacity);
  host.append(canvas);

  // A browser can refuse a context (canvas blocked, memory pressure, a
  // headless renderer). The background is decoration, so it bows out rather
  // than taking the page down with it.
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) {
    canvas.remove();
    return { stop() {} };
  }

  let nodes = [];
  let width = 0;
  let height = 0;
  let frame = null;
  let running = false;

  // The pointer nudges nearby nodes, so the field feels alive rather than
  // looped. -1 parks it off-screen until the mouse actually moves.
  const pointer = { x: -1, y: -1 };

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const rect = host.getBoundingClientRect();
    width = rect.width;
    height = rect.height;

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const target = Math.min(90, Math.round((width * height) / DENSITY));
    nodes = Array.from({ length: target }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      // Slow enough that nothing ever demands attention.
      vx: (Math.random() - 0.5) * 0.22,
      vy: (Math.random() - 0.5) * 0.22,
      r: Math.random() * 1.3 + 0.6,
    }));
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);

    for (const node of nodes) {
      node.x += node.vx;
      node.y += node.vy;

      // Wrap rather than bounce: bouncing makes the edges obvious.
      if (node.x < -20) node.x = width + 20;
      if (node.x > width + 20) node.x = -20;
      if (node.y < -20) node.y = height + 20;
      if (node.y > height + 20) node.y = -20;

      let x = node.x;
      let y = node.y;

      // A gentle push away from the cursor — parallax, not repulsion.
      if (pointer.x >= 0) {
        const dx = node.x - pointer.x;
        const dy = node.y - pointer.y;
        const dist = Math.hypot(dx, dy);
        if (dist < 160 && dist > 0) {
          const push = (1 - dist / 160) * 16;
          x += (dx / dist) * push;
          y += (dy / dist) * push;
        }
      }
      node.drawX = x;
      node.drawY = y;
    }

    // Links first, so the nodes sit on top of them.
    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i++) {
      for (let k = i + 1; k < nodes.length; k++) {
        const a = nodes[i];
        const b = nodes[k];
        const dx = a.drawX - b.drawX;
        const dy = a.drawY - b.drawY;
        // Cheap rejection before the square root.
        if (Math.abs(dx) > LINK_DISTANCE || Math.abs(dy) > LINK_DISTANCE) continue;

        const dist = Math.hypot(dx, dy);
        if (dist > LINK_DISTANCE) continue;

        ctx.strokeStyle = `rgba(255,255,255,${(1 - dist / LINK_DISTANCE) * 0.16})`;
        ctx.beginPath();
        ctx.moveTo(a.drawX, a.drawY);
        ctx.lineTo(b.drawX, b.drawY);
        ctx.stroke();
      }
    }

    for (const node of nodes) {
      ctx.fillStyle = 'rgba(255,255,255,0.42)';
      ctx.beginPath();
      ctx.arc(node.drawX, node.drawY, node.r, 0, Math.PI * 2);
      ctx.fill();
    }

    frame = requestAnimationFrame(draw);
  }

  function start() {
    if (running) return;
    running = true;
    frame = requestAnimationFrame(draw);
  }

  function pause() {
    running = false;
    if (frame) cancelAnimationFrame(frame);
    frame = null;
  }

  const onPointerMove = (e) => {
    const rect = canvas.getBoundingClientRect();
    pointer.x = e.clientX - rect.left;
    pointer.y = e.clientY - rect.top;
  };
  const onPointerLeave = () => { pointer.x = -1; pointer.y = -1; };
  const onVisibility = () => (document.hidden ? pause() : start());

  let resizeTimer;
  const onResize = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 180);
  };

  resize();
  start();

  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  host.addEventListener('pointermove', onPointerMove, { passive: true });
  host.addEventListener('pointerleave', onPointerLeave, { passive: true });

  // Once the hero has scrolled away there is nothing to look at, so stop.
  let observer = null;
  if ('IntersectionObserver' in window) {
    observer = new IntersectionObserver(
      ([entry]) => (entry.isIntersecting && !document.hidden ? start() : pause()),
      { threshold: 0 },
    );
    observer.observe(host);
  }

  return {
    stop() {
      pause();
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      host.removeEventListener('pointermove', onPointerMove);
      host.removeEventListener('pointerleave', onPointerLeave);
      canvas.remove();
    },
  };
}

/* ── cursor spotlight ──────────────────────────────────────────────────── */

/**
 * Tracks the pointer across a group of cards and writes its position into two
 * custom properties, so the highlight itself is drawn in CSS. Positions are
 * written on the next animation frame rather than per event, so a fast mouse
 * cannot queue up more work than the screen can show.
 */
export function spotlight(selector) {
  if (!shouldAnimate()) return;

  const cards = [...document.querySelectorAll(selector)];
  if (!cards.length) return;

  let pending = false;
  let queue = [];

  const flush = () => {
    pending = false;
    for (const [card, x, y] of queue) {
      card.style.setProperty('--mx', `${x}px`);
      card.style.setProperty('--my', `${y}px`);
    }
    queue = [];
  };

  for (const card of cards) {
    card.addEventListener('pointermove', (e) => {
      const rect = card.getBoundingClientRect();
      queue.push([card, e.clientX - rect.left, e.clientY - rect.top]);
      if (!pending) { pending = true; requestAnimationFrame(flush); }
    }, { passive: true });
  }
}

/* ── count up ──────────────────────────────────────────────────────────── */

/**
 * Counts a number up when it first scrolls into view. Anything that is not a
 * plain number (an em dash, "24/7") is left exactly as written.
 */
export function countUp(selector, { duration = 900 } = {}) {
  const nodes = [...document.querySelectorAll(selector)];
  if (!nodes.length) return;

  if (!shouldAnimate() || !('IntersectionObserver' in window)) return;

  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      run(entry.target);
    }
  }, { threshold: 0.4 });

  const run = (node) => {
    const raw = node.textContent.trim();
    const match = raw.match(/^([^\d.-]*)([\d.,]+)(.*)$/s);
    if (!match) return;

    const [, prefix, digits, suffix] = match;
    const target = Number(digits.replace(/,/g, ''));
    if (!Number.isFinite(target)) return;

    const decimals = (digits.split('.')[1] || '').length;
    const started = performance.now();

    const tick = (now) => {
      const t = Math.min(1, (now - started) / duration);
      // Ease out, so it decelerates into the real figure.
      const value = target * (1 - (1 - t) ** 3);
      node.textContent = `${prefix}${value.toFixed(decimals)}${suffix}`;
      if (t < 1) requestAnimationFrame(tick);
      else node.textContent = raw;
    };
    requestAnimationFrame(tick);
  };

  nodes.forEach((n) => observer.observe(n));
}
