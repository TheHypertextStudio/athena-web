import { initializeNavigation } from '@docket/marketing-sites/navigation';

initializeNavigation({ collapseAt: 640 });

const illustrations = document.querySelectorAll('.story-scene');
const sceneObserver = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      sceneObserver.unobserve(entry.target);
    }
  },
  { threshold: 0.2 },
);
illustrations.forEach((illustration) => {
  sceneObserver.observe(illustration);
});

/** Reveal the directory material with ordinary document scrolling, without moving reading text. */
const footer = document.querySelector<HTMLElement>('.closing-athena');
const stage = footer?.querySelector<HTMLElement>('.closing-stage');
const directorySurface = footer?.querySelector<HTMLElement>('.closing-directory-surface');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const compactViewport = window.matchMedia('(max-width: 700px)');
let scheduled = false;
let visible = true;

function paintReveal(): void {
  scheduled = false;
  if (!visible || !footer || !stage || !footer.classList.contains('has-reveal')) return;
  const atPageBottom =
    window.scrollY >= document.documentElement.scrollHeight - window.innerHeight - 8;
  const start = window.innerHeight * 0.55;
  const distance = Math.max(1, window.innerHeight * 0.5);
  const progress = atPageBottom
    ? 1
    : Math.max(0, Math.min(1, (start - footer.getBoundingClientRect().top) / distance));
  stage.style.setProperty('--reveal', String(progress * progress * (3 - 2 * progress)));
}

function requestReveal(): void {
  if (scheduled) return;
  scheduled = true;
  window.requestAnimationFrame(paintReveal);
}

function measureReveal(): void {
  if (!footer || !stage || !directorySurface) return;
  const enabled = !reducedMotion.matches && !compactViewport.matches;
  footer.classList.toggle('has-reveal', enabled);
  if (!enabled) {
    stage.style.setProperty('--reveal', '1');
    return;
  }
  const surface = stage.getBoundingClientRect();
  const target = directorySurface.getBoundingClientRect();
  stage
    .querySelectorAll<HTMLElement>('.closing-invitation h2, .closing-invitation > p')
    .forEach((text) => {
      text.style.setProperty('--copy-top', `${text.getBoundingClientRect().top - surface.top}px`);
    });
  stage.style.setProperty('--reveal-top', `${target.top - surface.top}px`);
  stage.style.setProperty('--reveal-right', `${surface.right - target.right}px`);
  stage.style.setProperty('--reveal-bottom', `${surface.bottom - target.bottom}px`);
  stage.style.setProperty('--reveal-left', `${target.left - surface.left}px`);
  requestReveal();
}

if (footer && stage && directorySurface) {
  const invitation = footer.querySelector<HTMLElement>('.closing-invitation');
  const resizeObserver = new ResizeObserver(measureReveal);
  measureReveal();
  window.addEventListener('scroll', requestReveal, { passive: true });
  window.addEventListener('resize', measureReveal);
  window.visualViewport?.addEventListener('resize', measureReveal);
  window.addEventListener('pageshow', measureReveal);
  reducedMotion.addEventListener('change', measureReveal);
  compactViewport.addEventListener('change', measureReveal);
  void document.fonts.ready.then(measureReveal);
  resizeObserver.observe(stage);
  if (invitation) resizeObserver.observe(invitation);
  resizeObserver.observe(directorySurface);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) requestReveal();
  }).observe(footer);
}

const waitlistForm = document.querySelector<HTMLFormElement>('[data-waitlist-form]');
if (waitlistForm) {
  const emailInput = waitlistForm.querySelector<HTMLInputElement>('input[name="email"]');
  const submitButton = waitlistForm.querySelector<HTMLButtonElement>('[type="submit"]');
  const statusEl = waitlistForm.querySelector<HTMLElement>('[data-waitlist-status]');
  const endpoint = waitlistForm.getAttribute('action') ?? '';
  const rawLabel = submitButton?.textContent.trim() ?? '';
  const defaultLabel = rawLabel.length > 0 ? rawLabel : 'Request access';

  const setStatus = (message: string, tone: 'success' | 'info' | 'error'): void => {
    if (!statusEl) return;
    statusEl.textContent = message;
    statusEl.dataset['tone'] = tone;
    statusEl.hidden = false;
  };

  const handleSubmit = async (): Promise<void> => {
    if (!emailInput || !submitButton) return;
    const rawEmail = emailInput.value.trim();
    if (!rawEmail || !emailInput.checkValidity()) {
      setStatus('Enter a valid email address to join the waitlist.', 'error');
      emailInput.focus();
      return;
    }
    submitButton.disabled = true;
    submitButton.textContent = 'Requesting…';
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: rawEmail, product: 'athena', source: 'athena-site' }),
      });
      if (!response.ok) {
        setStatus(
          response.status === 422 || response.status === 400
            ? 'Enter a valid email address to join the waitlist.'
            : 'Unable to save your request right now. Please try again shortly.',
          'error',
        );
        return;
      }
      const data = (await response.json()) as { status?: string };
      if (data.status === 'already_joined') {
        setStatus('You are already on the Athena waitlist.', 'info');
      } else {
        setStatus('You are on the Athena waitlist. We will reach out as spots open.', 'success');
        emailInput.value = '';
      }
    } catch {
      setStatus('Unable to reach the waitlist service right now. Please try again.', 'error');
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = defaultLabel;
    }
  };

  waitlistForm.addEventListener('submit', (event) => {
    event.preventDefault();
    void handleSubmit();
  });
}
