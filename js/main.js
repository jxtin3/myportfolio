// Portfolio interactions: theme toggle, hero photo, scroll reveal, active nav link, copy email, typed greeting, stat counters.
const root = document.documentElement;

/* Theme toggle: the new theme opens as a circle from the button, and the choice is saved. */
const toggle = document.getElementById('theme-toggle');
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Runs fn now, or once the intro splash (js/intro.js) has handed the page over.
const afterIntro = (fn) => (document.documentElement.classList.contains('has-intro') ? document.addEventListener('intro:end', fn, { once: true }) : fn());

toggle?.addEventListener('click', () => {
  const current = root.dataset.theme || (systemDark.matches ? 'dark' : 'light');
  const next = current === 'dark' ? 'light' : 'dark';
  const apply = () => {
    root.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { /* storage blocked: theme still switches */ }
  };
  if (!document.startViewTransition || reducedMotion.matches) return apply();

  const box = toggle.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.style.setProperty('--reveal-x', `${x}px`);
  root.style.setProperty('--reveal-y', `${y}px`);
  root.style.setProperty('--reveal-r', `${radius}px`);
  root.classList.add('theme-switch');
  document.startViewTransition(apply).finished.finally(() => root.classList.remove('theme-switch'));
});

/* Hero photo: always shown as fine grain (tens of thousands of 1-pixel grey dots), painted once
   onto a still canvas inside the photo. Under the pointer the dots move to a window-sized canvas:
   the ones near the cursor drift away like dust and trail its movement, then ease back, and the
   still canvas takes over again. 2D canvas, no library. The animation runs only while the pointer
   is over the photo (and until the dots settle), never with reduced motion. */
const photo = document.querySelector('.hero-l__photo');
const photoImg = photo?.querySelector('img');
const photoCtx = photo && photoImg ? document.createElement('canvas').getContext('2d') : null;
if (photoCtx) {
  const ctx = photoCtx;
  const canvas = ctx.canvas;
  const GAP = 1.1;         // CSS px between dots (smaller = denser grain; each dot is 1 screen pixel)
  const RADIUS = 150;      // how far the cursor reaches
  const PUSH = 4;          // how hard it pushes the dots out of the way
  const WAKE = 0.12;       // how much the dots get dragged along with the cursor's movement
  const FOLLOW = 0.2;      // how quickly the push catches up with the cursor (lower = smoother)
  const SPRING = 0.02;     // pull back to the photo (lower = slower, softer return)
  const FRICTION = 0.82;   // velocity kept each frame (lower = less bounce)
  const RETURN_SPRING = 0.15, RETURN_FRICTION = 0.6; // after the pointer leaves: a quick snap home
  const DIM_RANGE = 40;    // a dot pushed this far (CSS px) from home is at its faintest...
  const DIM_FLOOR = 0.3;   // ...this opacity, so the pushed dots never pile up into a bright ring

  // The canvas covers the whole window (landing.css .photo-dust), so dots can fly anywhere on screen.
  // It lives on <body>: inside the hero, an animated ancestor could trap a fixed element in its box.
  canvas.className = 'photo-dust';
  canvas.setAttribute('aria-hidden', 'true');
  document.body.append(canvas);

  // The still picture: the same dots at rest, on a canvas laid over the <img>, so it scrolls with the page.
  const still = document.createElement('canvas');
  still.className = 'hero-l__dots';
  still.setAttribute('aria-hidden', 'true');
  photo.append(still);

  // Dot positions are in CSS px from the photo's top-left corner; draw() adds where the photo is on screen.
  let count = 0, homeX, homeY, x, y, vx, vy, color, grey, weight;
  let offsetX = 0, offsetY = 0; // where the <img> sits inside the figure
  let pixels, buffer, dpr = 1, drawn = null; // drawn: [x0, y0, x1, y1] of last frame's dots, in canvas px
  // The dark backing behind the dots (landing.css .is-dotted) is painted on the moving canvas too,
  // but only as dense as the dots still are in each small cell: where the cursor clears the dots
  // away, the page shows through instead of a black hole.
  const CELL = 4; // CSS px
  let cellsX = 0, cellsY = 0, homeCells, nowCells, cellShare, cellAlpha, rowFrom, rowTo, noise, imgW = 0, imgH = 0;
  let ready = null, active = false, frame = 0, last = 0;
  let targetX = 0, targetY = 0, pointerX = 0, pointerY = 0, moveX = 0, moveY = 0;

  // Sample the photo once into dots: home position, colour and "lightness" for each.
  const build = async () => {
    await photoImg.decode().catch(() => {});
    const w = photoImg.clientWidth, h = photoImg.clientHeight;
    offsetX = photoImg.offsetLeft + photoImg.clientLeft;
    offsetY = photoImg.offsetTop + photoImg.clientTop;

    // Sample at screen resolution, so dots closer than 1 CSS px still each get their own colour.
    dpr = Math.min(devicePixelRatio || 1, 2);
    const sw = Math.round(w * dpr), sh = Math.round(h * dpr);
    const sample = document.createElement('canvas').getContext('2d');
    sample.canvas.width = sw;
    sample.canvas.height = sh;
    sample.beginPath();
    sample.roundRect(0, 0, sw, sh, (parseFloat(getComputedStyle(photoImg).borderTopLeftRadius) || 0) * dpr);
    sample.clip();
    sample.drawImage(photoImg, 0, 0, sw, sh);
    const data = sample.getImageData(0, 0, sw, sh).data;

    // One dot per GAP×GAP cell, at a random spot inside it, so the grain has no visible grid.
    const cols = Math.floor(w / GAP), rows = Math.floor(h / GAP), max = cols * rows;
    homeX = new Float32Array(max); homeY = new Float32Array(max);
    color = new Uint32Array(max); grey = new Uint8Array(max); weight = new Float32Array(max);
    count = 0;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const sx = (col + Math.random()) * GAP, sy = (row + Math.random()) * GAP;
        const p = (Math.min((sy * dpr) | 0, sh - 1) * sw + Math.min((sx * dpr) | 0, sw - 1)) * 4;
        if (data[p + 3] < 128) continue; // outside the rounded corners
        homeX[count] = offsetX + sx;
        homeY[count] = offsetY + sy;
        // Grey, with the same weights as CSS grayscale() on the photo, so dots and photo match.
        // Plus a little random noise per dot, to carry the photo's film grain into the dots.
        const luma = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
        const g = Math.max(0, Math.min(255, Math.round(luma + (Math.random() - 0.5) * 36)));
        grey[count] = g;
        color[count] = (255 << 24) | (g << 16) | (g << 8) | g; // ABGR
        weight[count] = 0.3 + Math.random() ** 2 * 1.9; // most stay near, a few blow far: a wide, dusty spray
        count++;
      }
    }
    x = homeX.slice(0, count); y = homeY.slice(0, count);
    vx = new Float32Array(count); vy = new Float32Array(count);

    // Backing: how many dots each cell holds at rest, and per screen row where the rounded corners end.
    cellsX = Math.ceil(w / CELL); cellsY = Math.ceil(h / CELL);
    const cells = cellsX * cellsY;
    homeCells = new Uint16Array(cells); nowCells = new Uint16Array(cells);
    cellShare = new Float32Array(cells); cellAlpha = new Uint8Array(cells);
    // A fixed random threshold per pixel: a half-cleared cell becomes grain, not a grey square.
    noise = new Uint8Array(sw * sh);
    for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 255) | 0;
    for (let i = 0; i < count; i++) homeCells[(((homeY[i] - offsetY) / CELL) | 0) * cellsX + (((homeX[i] - offsetX) / CELL) | 0)]++;
    imgW = sw; imgH = sh;
    rowFrom = new Int32Array(sh); rowTo = new Int32Array(sh);
    for (let row = 0; row < sh; row++) {
      let from = 0, to = sw - 1;
      while (from <= to && data[(row * sw + from) * 4 + 3] < 128) from++;
      while (to >= from && data[(row * sw + to) * 4 + 3] < 128) to--;
      rowFrom[row] = from; rowTo[row] = to;
    }
  };

  // Paint the dots at rest onto the still canvas, then let it replace the <img> (landing.css .is-dotted).
  const paintStill = () => {
    const sw = Math.round(photoImg.clientWidth * dpr), sh = Math.round(photoImg.clientHeight * dpr);
    still.width = sw; still.height = sh;
    Object.assign(still.style, {
      left: `${offsetX}px`, top: `${offsetY}px`,
      width: `${photoImg.clientWidth}px`, height: `${photoImg.clientHeight}px`,
    });
    const image = new ImageData(sw, sh), out = new Uint32Array(image.data.buffer);
    for (let i = 0; i < count; i++) {
      const px = Math.round((homeX[i] - offsetX) * dpr), py = Math.round((homeY[i] - offsetY) * dpr);
      if (px < sw && py < sh) out[py * sw + px] = color[i];
    }
    still.getContext('2d').putImageData(image, 0, 0);
    photo.classList.add('is-dotted');
  };
  const refresh = () => (ready = build().then(paintStill));
  refresh();

  // Keep the canvas the size of the window (it may have been resized since the last frame).
  const fit = () => {
    const width = Math.round(document.documentElement.clientWidth * dpr);
    const height = Math.round(document.documentElement.clientHeight * dpr);
    if (canvas.width === width && canvas.height === height && pixels) return;
    canvas.width = width; canvas.height = height;
    pixels = ctx.createImageData(width, height);
    buffer = new Uint32Array(pixels.data.buffer);
    drawn = null;
  };

  const draw = () => {
    fit();
    const cw = canvas.width, ch = canvas.height;
    // Only touch the area the dots cover: wipe last frame's box, draw, then upload old box + new box.
    if (drawn) for (let row = drawn[1]; row <= drawn[3]; row++) buffer.fill(0, row * cw + drawn[0], row * cw + drawn[2] + 1);
    const at = photo.getBoundingClientRect(), left = at.left, top = at.top, scale = dpr; // read once, not per dot
    let x0 = cw, y0 = ch, x1 = -1, y1 = -1;

    // Backing first: each cell as dark as the share of its dots still there (full at rest, so the
    // hand-over to and from the still canvas, over the CSS backing, stays invisible).
    nowCells.fill(0);
    const pw = imgW / scale, ph = imgH / scale;
    for (let i = 0; i < count; i++) {
      const cx = x[i] - offsetX, cy = y[i] - offsetY;
      if (cx >= 0 && cy >= 0 && cx < pw && cy < ph) nowCells[((cy / CELL) | 0) * cellsX + ((cx / CELL) | 0)]++;
    }
    for (let c = 0; c < nowCells.length; c++) cellShare[c] = homeCells[c] ? Math.min(1, nowCells[c] / homeCells[c]) : 0;
    // Soften with the 8 neighbours, so the edge of the cleared area is a gradient, not steps.
    for (let cy = 0; cy < cellsY; cy++) {
      for (let cx = 0; cx < cellsX; cx++) {
        const c = cy * cellsX + cx;
        if (!homeCells[c]) { cellAlpha[c] = 0; continue; }
        let sum = 0, n = 0;
        for (let oy = Math.max(0, cy - 1); oy <= Math.min(cellsY - 1, cy + 1); oy++) {
          for (let ox = Math.max(0, cx - 1); ox <= Math.min(cellsX - 1, cx + 1); ox++) {
            const o = oy * cellsX + ox;
            if (homeCells[o]) { sum += cellShare[o]; n++; }
          }
        }
        cellAlpha[c] = (sum / n * 255) | 0;
      }
    }
    const imgX = Math.round((left + offsetX) * scale), imgY = Math.round((top + offsetY) * scale);
    for (let row = 0; row < imgH; row++) {
      const sy = imgY + row;
      if (sy < 0 || sy >= ch) continue;
      const from = Math.max(rowFrom[row], -imgX), to = Math.min(rowTo[row], cw - 1 - imgX);
      if (from > to) continue;
      const cellRow = (((row / scale) / CELL) | 0) * cellsX, base = sy * cw + imgX, grain = row * imgW;
      for (let col = from; col <= to; col++) {
        // At rest every cell is full (255 beats every threshold), so this is the solid CSS backing.
        buffer[base + col] = cellAlpha[cellRow + (((col / scale) / CELL) | 0)] > noise[grain + col] ? 0xFF0F0E0E : 0; // #0E0E0F, ABGR
      }
      if (imgX + from < x0) x0 = imgX + from; if (imgX + to > x1) x1 = imgX + to;
      if (sy < y0) y0 = sy; if (sy > y1) y1 = sy;
    }

    for (let i = 0; i < count; i++) { // each dot is a single screen pixel
      const px = Math.round((left + x[i]) * scale), py = Math.round((top + y[i]) * scale);
      if (px < 0 || py < 0 || px >= cw || py >= ch) continue;
      // The further a dot is pushed from home, the more it fades into the page, so the scatter never glows.
      const moved = Math.abs(x[i] - homeX[i]) + Math.abs(y[i] - homeY[i]);
      if (moved < 0.5) buffer[py * cw + px] = color[i];
      else {
        const a = (255 * Math.max(DIM_FLOOR, 1 - moved / DIM_RANGE)) | 0, g = grey[i];
        buffer[py * cw + px] = (a << 24) | (g << 16) | (g << 8) | g;
      }
      if (px < x0) x0 = px; if (px > x1) x1 = px;
      if (py < y0) y0 = py; if (py > y1) y1 = py;
    }
    const now = x1 >= 0 ? [x0, y0, x1, y1] : null;
    const dirty = drawn && now
      ? [Math.min(drawn[0], x0), Math.min(drawn[1], y0), Math.max(drawn[2], x1), Math.max(drawn[3], y1)]
      : drawn || now;
    if (dirty) ctx.putImageData(pixels, 0, 0, dirty[0], dirty[1], dirty[2] - dirty[0] + 1, dirty[3] - dirty[1] + 1);
    drawn = now;
  };

  // One physics step, scaled by dt (1 = one 60 Hz frame) so it feels the same on 120 Hz screens.
  // Returns how far the dots still are from home.
  const step = (dt) => {
    // The push point glides after the cursor instead of jumping to it.
    const follow = 1 - (1 - FOLLOW) ** dt;
    const nextX = pointerX + (targetX - pointerX) * follow, nextY = pointerY + (targetY - pointerY) * follow;
    moveX = (nextX - pointerX) / dt; moveY = (nextY - pointerY) / dt;
    pointerX = nextX; pointerY = nextY;

    const r2 = RADIUS * RADIUS;
    const spring = (active ? SPRING : RETURN_SPRING) * dt, keep = (active ? FRICTION : RETURN_FRICTION) ** dt;
    let restless = 0;
    for (let i = 0; i < count; i++) {
      let ax = (homeX[i] - x[i]) * spring, ay = (homeY[i] - y[i]) * spring;
      if (active) {
        const dx = x[i] - pointerX, dy = y[i] - pointerY, d2 = dx * dx + dy * dy;
        if (d2 < r2) {
          const d = Math.sqrt(d2) || 1, t = 1 - d / RADIUS, falloff = t * t * weight[i] * dt; // soft edge
          ax += (dx / d) * PUSH * falloff + moveX * WAKE * falloff;
          ay += (dy / d) * PUSH * falloff + moveY * WAKE * falloff;
        }
      }
      vx[i] = (vx[i] + ax) * keep; vy[i] = (vy[i] + ay) * keep;
      x[i] += vx[i] * dt; y[i] += vy[i] * dt;
      restless = Math.max(restless, Math.abs(homeX[i] - x[i]) + Math.abs(homeY[i] - y[i]));
    }
    return restless;
  };

  const tick = (now) => {
    frame = 0;
    const dt = last ? Math.min((now - last) / (1000 / 60), 3) : 1;
    last = now;
    const restless = step(dt);
    if (!active && restless < 0.3) {
      x.set(homeX.subarray(0, count)); y.set(homeY.subarray(0, count));
      vx.fill(0); vy.fill(0);
      draw();
      last = 0;
      // Settled: hand back to the still canvas (the same dots, same places) and stop until the next hover.
      photo.classList.remove('is-particles');
      canvas.classList.remove('is-on');
      return;
    }
    draw();
    frame = requestAnimationFrame(tick);
  };

  const track = (event) => {
    const at = photo.getBoundingClientRect();
    targetX = event.clientX - at.left;
    targetY = event.clientY - at.top;
  };

  photo.addEventListener('pointerenter', (event) => {
    if (reducedMotion.matches) return;
    active = true;
    ready.then(() => {
      if (!active) return;
      track(event);
      if (!frame) { pointerX = targetX; pointerY = targetY; draw(); frame = requestAnimationFrame(tick); }
      photo.classList.add('is-particles');
      canvas.classList.add('is-on');
    });
  });
  photo.addEventListener('pointermove', (event) => { if (active) track(event); });
  // The dots spring home; tick() swaps back to the still canvas once they have settled.
  const release = () => { active = false; };
  photo.addEventListener('pointerleave', release);
  photo.addEventListener('pointercancel', release);
  // Backups for a missed pointerleave (the pointer left the window, or the tab lost focus).
  document.addEventListener('pointerover', (event) => { if (active && !photo.contains(event.target)) release(); });
  document.documentElement.addEventListener('pointerleave', release);
  addEventListener('blur', release);

  // A new photo size needs new dots: rebuild once resizing pauses, and never mid-animation.
  let lastWidth = 0, resizeTimer = 0;
  const rebuildLater = () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => (frame ? rebuildLater() : refresh()), 150);
  };
  new ResizeObserver(([entry]) => {
    const width = Math.round(entry.contentRect.width);
    if (lastWidth && width !== lastWidth) rebuildLater();
    lastWidth = width;
  }).observe(photo);
}

/* Scroll reveal: each .reveal block fades in once, the first time it enters the viewport. */
const revealer = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    entry.target.classList.add('is-visible');
    revealer.unobserve(entry.target);
  }
}, { rootMargin: '0px 0px -10% 0px' });
document.querySelectorAll('.reveal').forEach((el) => revealer.observe(el));

/* Active nav link: highlight the section crossing the middle of the screen. */
const navLinks = document.querySelectorAll('.nav a');
const spy = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    navLinks.forEach((link) => {
      if (link.hash === `#${entry.target.id}`) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    });
  }
}, { rootMargin: '-45% 0px -50% 0px' });
document.querySelectorAll('main section[id]').forEach((section) => spy.observe(section));

/* Navigation drawer (small screens): a modal <dialog> whose sheet slides in from the right.
   Opening and closing scroll a snap container; the dialog closes once the sheet has scrolled out. */
const drawer = document.getElementById('drawer');
if (drawer) {
  const openBtn = document.getElementById('drawer-open');
  const scroller = drawer.querySelector('.drawer__scroller');
  const sheet = drawer.querySelector('.drawer__sheet');

  const openDrawer = () => {
    drawer.showModal();
    openBtn?.setAttribute('aria-expanded', 'true');
    scroller.scrollTo({ left: scroller.scrollWidth, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  };
  const closeDrawer = () => scroller.scrollTo({ left: 0 });

  openBtn?.addEventListener('click', openDrawer);
  document.getElementById('drawer-close')?.addEventListener('click', closeDrawer);

  // Once the sheet has slid into view, scrolling it back out closes the dialog.
  // (Right after showModal() the sheet is still off-screen, so that first report is ignored.)
  // A sheet that only touches the edge still counts as "intersecting", so compare the ratio instead.
  const minVisible = 1 / innerWidth;
  let seen = false;
  const state = new IntersectionObserver((entries) => {
    const { intersectionRatio } = entries.at(-1);
    if (intersectionRatio >= minVisible) seen = true;
    else if (seen && drawer.open) drawer.close();
  }, { root: drawer, threshold: [minVisible, 1] });
  state.observe(sheet);

  drawer.addEventListener('close', () => {
    seen = false;
    openBtn?.setAttribute('aria-expanded', 'false');
    scroller.scrollLeft = 0;
  });

  // Escape and taps outside the sheet slide it closed instead of closing instantly.
  drawer.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDrawer();
  });
  drawer.addEventListener('click', (event) => {
    if (!sheet.contains(event.target)) closeDrawer();
  });
  drawer.querySelectorAll('.drawer__nav a').forEach((link) => link.addEventListener('click', () => drawer.close()));

  // Backdrop fade without scroll-driven animations.
  if (!CSS.supports('animation-timeline: scroll()')) {
    scroller.addEventListener('scroll', () => {
      drawer.style.setProperty('--drawer-backdrop', Math.min(1, scroller.scrollLeft / sheet.offsetWidth));
    }, { passive: true });
  }
}

/* Copy email: the button confirms for two seconds. */
document.querySelectorAll('[data-copy]').forEach((button) => {
  const label = button.textContent;
  let reset;
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied ✓';
      clearTimeout(reset);
      reset = setTimeout(() => { button.textContent = label; }, 2000);
    } catch { /* clipboard blocked: the Mail button beside it still works */ }
  });
});

/* Hero greeting: types itself out after the entrance, and again when the pointer moves onto the
   greeting or the name. The full text sits in a visually hidden copy for screen readers. */
const typed = document.querySelector('[data-type]');
if (typed && !reducedMotion.matches) {
  const text = typed.dataset.type;
  let timer;
  const typeOut = (delay = 0) => {
    clearTimeout(timer);
    typed.textContent = '';
    typed.classList.add('is-typing');
    let i = 0;
    const next = () => {
      typed.textContent = text.slice(0, ++i);
      if (i < text.length) timer = setTimeout(next, 65 + Math.random() * 45);
      else typed.classList.remove('is-typing');
    };
    timer = setTimeout(next, delay);
  };
  afterIntro(() => typeOut(350));
  const hello = typed.closest('p');
  for (const el of [hello, hello.nextElementSibling]) {
    el?.addEventListener('pointerenter', () => {
      if (!typed.classList.contains('is-typing')) typeOut();
    });
  }
}

/* Stats: each number counts up from zero whenever the strip scrolls into view, and again on hover. */
const counters = document.querySelectorAll('[data-count]');
if (counters.length && !reducedMotion.matches) {
  const countUp = (el) => {
    const target = Number(el.dataset.count);
    const suffix = el.dataset.suffix ?? '';
    const start = performance.now();
    const duration = 900 + Math.min(target, 100) * 6; // bigger numbers count a little longer
    cancelAnimationFrame(el.raf);
    const frame = (now) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - t) ** 3;
      el.textContent = Math.round(target * eased) + (t === 1 ? suffix : '');
      if (t < 1) el.raf = requestAnimationFrame(frame);
    };
    el.raf = requestAnimationFrame(frame);
  };
  const reset = (el) => { cancelAnimationFrame(el.raf); el.textContent = '0'; };
  counters.forEach(reset);
  const counterSpy = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) countUp(entry.target);
      else if (entry.boundingClientRect.top > 0) reset(entry.target); // back below the fold: count again next time
    }
  }, { threshold: 1 });
  afterIntro(() => counters.forEach((el) => counterSpy.observe(el)));
  counters.forEach((el) => {
    el.parentElement.addEventListener('pointerenter', () => countUp(el));
  });
}
