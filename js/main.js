// Portfolio interactions: theme toggle, scroll reveal, active nav link, copy email.
const root = document.documentElement;

/* Theme toggle: the new theme opens as a circle from the button, and the choice is saved. */
const toggle = document.getElementById('theme-toggle');
const systemDark = matchMedia('(prefers-color-scheme: dark)');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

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

/* Copy email: the button confirms for two seconds. */
document.querySelectorAll('[data-copy]').forEach((button) => {
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(button.dataset.copy);
      button.textContent = 'Copied';
      setTimeout(() => { button.textContent = 'Copy'; }, 2000);
    } catch { /* clipboard blocked: the email link beside the button still works */ }
  });
});
