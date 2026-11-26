/* Intro splash: particles spread across the screen, gather into "It's me Justine", hold for a beat, then
   bursts toward the viewer while the page rises in behind it. Plays once per browser session.
   The head script decides whether it plays (html.has-intro); this module only runs the show. */
import * as THREE from 'three';
import { animate } from 'motion';

const root = document.documentElement;
const overlay = document.querySelector('.intro');

if (overlay && root.classList.contains('has-intro')) {
  window.__introStarted = true; // tells the head script's safety timer that the show is on
  try { sessionStorage.setItem('intro-seen', '1'); } catch { }
  run().catch((error) => { console.warn('Intro skipped:', error); finish(); });
} else {
  overlay?.remove();
}

/* Ends the intro at once (a failure, or the very last step of a normal run). */
function finish() {
  root.classList.remove('has-intro');
  overlay?.remove();
  document.dispatchEvent(new Event('intro:end'));
}

/* The colour a CSS variable resolves to right now, as 0–1 sRGB (handles light-dark()). */
function cssColor(name) {
  const probe = document.createElement('span');
  probe.style.color = `var(${name})`;
  overlay.append(probe);
  const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
  probe.remove();
  return [r / 255, g / 255, b / 255];
}

/* Draws the two lines on a 2D canvas and keeps one point per `step` pixels of ink. */
function sampleText(step) {
  const W = 1200, H = 560;
  const ctx = Object.assign(document.createElement('canvas'), { width: W, height: H })
    .getContext('2d', { willReadFrequently: true });
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f00';
  ctx.font = '600 120px Archivo, system-ui, sans-serif';
  ctx.fillText('It’s me', W / 2, 175);
  ctx.fillStyle = '#00f';
  ctx.font = '700 260px Archivo, system-ui, sans-serif';
  ctx.fillText('Justine', W / 2, 455);

  const { data } = ctx.getImageData(0, 0, W, H);
  const points = [];
  let minX = W, maxX = 0, minY = H, maxY = 0;
  for (let y = 0; y < H; y += step) {
    for (let x = 0; x < W; x += step) {
      const i = (y * W + x) * 4;
      if (data[i + 3] < 140) continue;
      points.push(x, y, data[i] > data[i + 2] ? 0 : 1); // 0 = "It's me", 1 = "Justine"
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return { points, width: maxX - minX, height: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

const vertexShader = /* glsl */ `
  attribute vec3 aStart;  // spread position: x, y as a share of the viewport, z as a share of the camera distance
  attribute vec3 aColor;
  attribute vec4 aRand;
  uniform float uSpread;
  uniform float uProgress;
  uniform float uExit;
  uniform float uTime;
  uniform float uPx;
  uniform float uDpr;
  uniform float uCam;
  uniform vec2 uView;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float phase = aRand.z * 6.2832;

    // Spread: every point fades in somewhere across the screen and drifts there, twinkling.
    float appear = clamp((uSpread - aRand.w * 0.5) / 0.5, 0.0, 1.0);
    vec3 from = vec3(aStart.xy * uView, aStart.z * uCam);
    from.xy += vec2(sin(uTime * 0.7 + phase), cos(uTime * 0.55 + phase * 1.3)) * 18.0;

    // Gather: each point streams to its place in the letters on its own delay, curving in.
    float t = clamp((uProgress - aRand.x * 0.45) / 0.55, 0.0, 1.0);
    t = t * t * (3.0 - 2.0 * t);
    vec3 p = mix(from, position, t);
    float swirl = (1.0 - t) * (1.0 - t) * (aRand.y - 0.5) * 2.4;
    float s = sin(swirl), c = cos(swirl);
    p.xy = mat2(c, -s, s, c) * p.xy;

    // At rest the letters breathe a little in depth.
    p.z += sin(uTime * 1.6 + phase) * 6.0 * t;

    // Exit: every point flies toward the camera and spreads out as it goes.
    float e = clamp((uExit - aRand.w * 0.35) / 0.65, 0.0, 1.0);
    e = e * e;
    p.xy *= 1.0 + e * (0.5 + aRand.y);
    p.z += e * uCam * 0.85 * (0.55 + 0.4 * aRand.z);

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
    float size = mix(0.6 + aRand.w * 0.9, 1.0, t) * (0.4 + 0.6 * appear);
    gl_PointSize = min(uPx * uDpr * size * (10.0 / -mv.z), 48.0 * uDpr);

    float twinkle = mix(0.55 + 0.45 * sin(uTime * 2.5 + phase * 7.0), 1.0, t);
    vColor = aColor;
    vAlpha = appear * twinkle * (0.6 + 0.4 * t) * (1.0 - e);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float r = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.3, r) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

async function run() {
  // The letters need the real font; give it a moment, then go with whatever has loaded.
  await Promise.race([
    Promise.all([document.fonts.load('700 260px Archivo'), document.fonts.load('600 120px Archivo')]),
    new Promise((resolve) => setTimeout(resolve, 1200)),
  ]);

  const canvas = overlay.querySelector('.intro__canvas');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'high-performance' });
  } catch {
    finish(); // no WebGL: skip straight to the page
    return;
  }
  renderer.setClearColor(0x000000, 0);
  const dpr = Math.min(devicePixelRatio, 2);
  renderer.setPixelRatio(dpr);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  camera.position.z = 10;

  // Particles: positions are in text pixels, centred; the group scale maps them to the screen.
  const step = innerWidth < 640 ? 4 : 3;
  const text = sampleText(step);
  const count = text.points.length / 3;
  const accent = cssColor('--accent');
  const ink = cssColor('--text');

  const position = new Float32Array(count * 3);
  const start = new Float32Array(count * 3);
  const color = new Float32Array(count * 3);
  const rand = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const x = text.points[i * 3] - text.cx;
    const y = -(text.points[i * 3 + 1] - text.cy);
    position.set([x, y, 0], i * 3);

    // Start scattered over the whole screen (a little past its edges), at mixed depths.
    start.set([(Math.random() - 0.5) * 1.2, (Math.random() - 0.5) * 1.2, (Math.random() - 0.6) * 0.8], i * 3);

    color.set(text.points[i * 3 + 2] === 0 ? accent : ink, i * 3);
    // x: gather delay; y, z, w: free randomness
    rand.set([Math.random(), Math.random(), Math.random(), Math.random()], i * 4);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setAttribute('aStart', new THREE.BufferAttribute(start, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  geometry.setAttribute('aRand', new THREE.BufferAttribute(rand, 4));

  const uniforms = {
    uSpread: { value: 0 },
    uView: { value: new THREE.Vector2(1, 1) },
    uProgress: { value: 0 },
    uExit: { value: 0 },
    uTime: { value: 0 },
    uPx: { value: 1 },
    uDpr: { value: dpr },
    uCam: { value: 1000 },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader, uniforms, transparent: true, depthWrite: false, depthTest: false,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false; // the shader moves points far from their bounding sphere
  const group = new THREE.Group();
  group.add(points);
  scene.add(group);

  const fit = () => {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const viewH = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const viewW = viewH * camera.aspect;
    const scale = Math.min((viewW * 0.84) / text.width, (viewH * 0.46) / text.height);
    group.scale.setScalar(scale);
    uniforms.uCam.value = camera.position.z / scale; // camera distance, in text pixels
    uniforms.uView.value.set(viewW / scale, viewH / scale); // the visible area at the letters' depth, in text pixels
    uniforms.uPx.value = step * scale * (h / viewH) * 1.05; // dot diameter in CSS px at the letters' depth
  };
  fit();
  addEventListener('resize', fit);

  // A gentle tilt toward the pointer while the words are on screen.
  let tiltX = 0, tiltY = 0;
  const onPointer = (event) => {
    tiltY = (event.clientX / innerWidth - 0.5) * 0.35;
    tiltX = (event.clientY / innerHeight - 0.5) * 0.25;
  };
  addEventListener('pointermove', onPointer);

  const spin = { y: -0.35, x: 0.12 };
  const timer = new THREE.Timer();
  timer.connect(document);
  renderer.setAnimationLoop(() => {
    timer.update();
    uniforms.uTime.value = timer.getElapsed();
    group.rotation.y += (spin.y + tiltY - group.rotation.y) * 0.12;
    group.rotation.x += (spin.x + tiltX - group.rotation.x) * 0.12;
    renderer.render(scene, camera);
  });

  overlay.classList.add('is-playing');
  const running = [];
  const track = (animation) => { running.push(animation); return animation; };

  // Leaving: the burst, the page rising in under the fading overlay, then the clean-up.
  let leaving = false;
  const leave = async (quick = false) => {
    if (leaving) return;
    leaving = true;
    running.forEach((animation) => animation.stop());
    removeEventListener('keydown', onKey);
    overlay.removeEventListener('click', onClick);

    const speed = quick ? 0.55 : 1;
    if (quick) {
      animate(uniforms.uSpread.value, 1, { duration: 0.2, onUpdate: (v) => { uniforms.uSpread.value = v; } });
      animate(uniforms.uProgress.value, 1, { duration: 0.3, onUpdate: (v) => { uniforms.uProgress.value = v; } });
    }
    animate(spin.x, 0, { duration: 0.4, onUpdate: (v) => { spin.x = v; } });
    animate(spin.y, 0, { duration: 0.4, onUpdate: (v) => { spin.y = v; } });
    root.classList.remove('has-intro'); // .rise entrances and scrolling resume now
    document.dispatchEvent(new Event('intro:end'));
    animate(overlay.querySelector('.intro__skip'), { opacity: 0 }, { duration: 0.2 });
    animate(0, 1, { duration: 1.1 * speed, ease: [0.55, 0, 0.75, 0.2], onUpdate: (v) => { uniforms.uExit.value = v; } });
    await animate(overlay, { opacity: 0 }, { duration: 0.6 * speed, delay: 0.45 * speed, ease: 'easeOut' });

    renderer.setAnimationLoop(null);
    removeEventListener('resize', fit);
    removeEventListener('pointermove', onPointer);
    timer.dispose();
    geometry.dispose();
    material.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    overlay.remove();
  };
  const onKey = (event) => { if (event.key !== 'Tab') leave(true); };
  const onClick = () => leave(true);
  addEventListener('keydown', onKey);
  overlay.addEventListener('click', onClick);

  // Spread: the particles fade in all over the screen and drift for a moment.
  track(animate(0, 1, { duration: 0.9, ease: 'easeOut', onUpdate: (v) => { uniforms.uSpread.value = v; } }));
  track(animate(overlay.querySelector('.intro__skip'), { opacity: [0, 1] }, { duration: 0.5, delay: 0.6 }));
  // Gather: they stream together into the words, which turn to face the viewer as they form.
  const gatherAt = 0.8;
  track(animate(0.12, 0, { type: 'spring', visualDuration: 2, bounce: 0.25, delay: gatherAt, onUpdate: (v) => { spin.x = v; } }));
  track(animate(-0.35, 0, { type: 'spring', visualDuration: 2.2, bounce: 0.2, delay: gatherAt, onUpdate: (v) => { spin.y = v; } }));
  const gather = track(animate(0, 1, {
    duration: 2.2, delay: gatherAt, ease: [0.4, 0, 0.2, 1], onUpdate: (v) => { uniforms.uProgress.value = v; },
  }));
  await gather;
  if (leaving) return;
  await new Promise((resolve) => setTimeout(resolve, 700)); // hold
  leave();
}
