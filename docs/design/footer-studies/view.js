/* global document, history, location */
import { studies } from './studies.js?v=construction';
const refs = await fetch('references.json').then((r) => r.json());
const p = new URLSearchParams(location.search);
const select = document.querySelector('#study-select');
select.innerHTML = studies
  .map((s) => `<option value="${s.id}">${String(s.id).padStart(2, '0')} / ${s.name}</option>`)
  .join('');
select.value = p.get('id') || '1';
const mode = document.querySelector('#mode');
mode.value = p.get('mode') || 'desktop';
const theme = document.querySelector('#theme');
theme.value = p.get('theme') || 'light';
function render() {
  const s = studies.find((x) => x.id === Number(select.value));
  const url = `study.html?id=${s.id}&theme=${theme.value}`;
  document.querySelector('iframe').src = url;
  document.querySelector('iframe').title = s.name + ' footer study';
  document.querySelector('.viewer-stage').classList.toggle('mobile', mode.value === 'mobile');
  document.querySelector('#full').href = url;
  document.querySelector('#next').href =
    `view.html?id=${s.id === studies.length ? 1 : s.id + 1}&mode=${mode.value}&theme=${theme.value}`;
  document.title = s.name + ' — Footer studies';
  document.querySelector('.viewer-notes').innerHTML =
    `<h1>${String(s.id).padStart(2, '0')} / ${s.name}</h1><div class="notes-columns"><section><h2>Composition</h2><p>${s.idea}</p></section><section><h2>Phone continuity</h2><p>${s.mobile}</p></section><section><h2>Design risk</h2><p>${s.risk}</p></section></div><h2>Reference relationships</h2><div class="reference-grid">${s.refs
      .map((id) => {
        const r = refs.find((x) => x.id === id);
        return `<article class="reference"><a href="${r.source}" target="_blank" rel="noreferrer"><img src="${r.image}" alt="${r.name} reference footer" draggable="false"></a><h3>${r.name}</h3><p>${r.note}</p></article>`;
      })
      .join('')}</div>`;
  history.replaceState(null, '', `?id=${s.id}&mode=${mode.value}&theme=${theme.value}`);
}
for (const el of [select, mode, theme]) el.addEventListener('change', render);
render();

document.querySelector('#replay').addEventListener('click', render);
