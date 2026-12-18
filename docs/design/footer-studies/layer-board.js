/* global document */
import { studies } from './studies.js?v=construction';
const grid = document.querySelector('#layer-grid');
grid.innerHTML = studies
  .filter((study) => study.id >= 25)
  .map(
    (study) =>
      `<article class="study-card"><div class="preview-wrap"><img src="assets/previews/desktop-${study.id}.jpg" alt="${study.name} composition preview" draggable="false"><a class="preview-link" href="view.html?id=${study.id}" aria-label="Open ${study.name}"></a></div><h2>${study.id} / ${study.name}</h2><p>${study.idea}</p><div class="study-actions"><a href="view.html?id=${study.id}">Watch construction</a><a href="view.html?id=${study.id}&mode=mobile">Phone</a><a href="view.html?id=${study.id}&theme=dark">Dark theme</a></div></article>`,
  )
  .join('');
