/* global document, location, MutationObserver, ResizeObserver */
import { studies } from './studies.js?v=construction';
const params = new URLSearchParams(location.search),
  phone = params.get('mode') === 'phone',
  dark = params.get('theme') === 'dark';
const grid = document.querySelector('.contact-grid');
grid.classList.toggle('phone-sheet', phone);
const results = [];
const batch = Number(params.get('batch') || 1);
const selected = studies.slice((batch - 1) * 6, batch * 6);
const pagination = document.createElement('nav');
pagination.className = 'pagination';
pagination.setAttribute('aria-label', 'Contact sheet pages');
pagination.innerHTML = Array.from(
  { length: Math.ceil(studies.length / 6) },
  (_, i) =>
    `<a href="?batch=${i + 1}&mode=${phone ? 'phone' : 'desktop'}&theme=${dark ? 'dark' : 'light'}" ${i + 1 === batch ? 'aria-current=page' : ''}>${i + 1}</a>`,
).join('');
grid.before(pagination);
for (const s of selected) {
  const card = document.createElement('article');
  card.innerHTML = `<a href="view.html?id=${s.id}&mode=${phone ? 'mobile' : 'desktop'}&theme=${dark ? 'dark' : 'light'}"><div class="contact-frame"><iframe title="${s.name}" src="study.html?id=${s.id}&theme=${dark ? 'dark' : 'light'}" width="${phone ? 390 : 1440}" height="${phone ? 844 : 950}" tabindex="-1"></iframe></div><h2>${String(s.id).padStart(2, '0')} / ${s.name}</h2></a><div class="check-status">Loading…</div>`;
  const frame = card.querySelector('iframe');
  frame.addEventListener('load', async () => {
    const doc = frame.contentDocument;
    if (!doc) {
      card.querySelector('.check-status').innerHTML =
        '<a href="' + frame.src + '">Open this composition independently</a>';
      return;
    }
    const footer = await new Promise((resolve) => {
      const existing = doc.querySelector('footer');
      if (existing) return resolve(existing);
      const observer = new MutationObserver(() => {
        const ready = doc.querySelector('footer');
        if (ready) {
          observer.disconnect();
          clearTimeout(timeout);
          resolve(ready);
        }
      });
      const timeout = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, 5000);
      observer.observe(doc.documentElement, { childList: true, subtree: true });
    });
    await doc.fonts.ready;
    if (!footer) {
      card.querySelector('.check-status').textContent = 'Missing composition';
      return;
    }
    const win = frame.contentWindow;
    if (phone) frame.height = Math.max(844, Math.ceil(footer.getBoundingClientRect().height));
    const scale = () => {
      const box = card.querySelector('.contact-frame');
      const ratio = box.clientWidth / Number(frame.width);
      frame.style.transform = `scale(${ratio})`;
      box.style.height = Number(frame.height) * ratio + 'px';
    };
    new ResizeObserver(scale).observe(card.querySelector('.contact-frame'));
    scale();
    const groups = [...doc.querySelectorAll('.nav-group')];
    const links = groups.flatMap((g) => [...g.querySelectorAll('a')]);
    const faults = [];
    if (groups.length !== 4 || links.length !== 16) faults.push('directory count');
    if (
      links.some(
        (x) =>
          parseFloat(win.getComputedStyle(x).fontSize) < 14 ||
          x.getBoundingClientRect().height < 43.5,
      )
    )
      faults.push('link type/target');
    if (
      links.some((x) => {
        const r = x.getBoundingClientRect();
        return (
          r.left < 0 ||
          r.right > Number(frame.width) + 1 ||
          r.bottom > footer.getBoundingClientRect().bottom + 1
        );
      })
    )
      faults.push('link clipping');
    for (let i = 0; i < groups.length; i++)
      for (let j = i + 1; j < groups.length; j++) {
        const a = groups[i].getBoundingClientRect(),
          b = groups[j].getBoundingClientRect();
        if (
          a.left < b.right - 1 &&
          a.right > b.left + 1 &&
          a.top < b.bottom - 1 &&
          a.bottom > b.top + 1
        )
          faults.push('group overlap');
      }
    const status = {
      id: s.id,
      name: s.name,
      width: Number(frame.width),
      height: Number(frame.height),
      faults,
    };
    results.push(status);
    card.querySelector('.check-status').textContent = faults.length
      ? 'Review: ' + faults.join(', ')
      : '4 groups · 16 links · no clipping';
    document.querySelector('.checks').textContent =
      `${results.length} of ${selected.length} layouts checked · ${results.filter((x) => x.faults.length).length} need review`;
  });
  grid.append(card);
}
