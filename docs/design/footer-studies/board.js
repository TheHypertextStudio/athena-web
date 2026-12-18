/* global document, location */
import { studies } from './studies.js?v=construction';
const params = new URLSearchParams(location.search);
let brand = params.get('brand') || 'all';
const theme = { value: 'light' };

function render() {
  const grid = document.querySelector('#study-grid');
  grid.innerHTML = studies
    .filter((s) => brand === 'all' || s.brand === brand)
    .map(
      (s) =>
        `<article class="study-card"><div class="preview-wrap"><img loading="eager" src="assets/previews/desktop-${s.id}.jpg" alt="${s.name} composition preview" draggable="false"><a class="preview-link" href="view.html?id=${s.id}&theme=${theme.value}" aria-label="Open ${s.name}"></a></div><h2>${String(s.id).padStart(2, '0')} / ${s.name}</h2><p>${s.idea}</p><div class="mini-links">${s.brand === 'athena' ? 'Athena · Commissioner' : 'Docket · Onest + IBM Plex Mono'}${s.recommended ? ' · Shortlist' : ''}</div><div class="study-actions"><a href="view.html?id=${s.id}&theme=${theme.value}">Explore desktop</a><a href="view.html?id=${s.id}&mode=mobile&theme=${theme.value}">Explore phone</a><a href="study.html?id=${s.id}&theme=${theme.value}" target="_blank">Open full viewport</a></div></article>`,
    )
    .join('');

  document
    .querySelectorAll('[data-brand]')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.brand === brand)));
}
document.querySelectorAll('[data-brand]').forEach((b) =>
  b.addEventListener('click', () => {
    brand = b.dataset.brand;
    render();
  }),
);
render();
