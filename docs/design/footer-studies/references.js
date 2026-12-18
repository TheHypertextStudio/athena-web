/* global document, history, location */
const refs = await fetch('references.json').then((r) => r.json());
const direct = await fetch('direct.json')
  .then((r) => r.json())
  .catch(() => []);
const params = new URLSearchParams(location.search);
const category = document.querySelector('#category');
category.value = params.get('category') || 'all';
const dialog = document.querySelector('dialog');
const close = document.querySelector('.close-dialog');
close.addEventListener('click', () => dialog.close());
function render() {
  const filtered = refs.filter(
    (r) => category.value === 'all' || r.categories.includes(category.value),
  );
  const page = Number(params.get('page') || 1),
    all = params.has('all');
  const shown = all ? filtered : filtered.slice((page - 1) * 10, page * 10);
  document.querySelector('#count').textContent = `${shown.length} of ${filtered.length} references`;
  const grid = document.querySelector('#reference-grid');
  grid.replaceChildren(...shown.map(card));
  const pagination = document.querySelector('.pagination');
  pagination.innerHTML = Array.from(
    { length: Math.ceil(filtered.length / 10) },
    (_, i) =>
      `<a href="?page=${i + 1}&category=${category.value}" ${i + 1 === page ? 'aria-current="page"' : ''}>${i + 1}</a>`,
  ).join('');
  document.querySelector('#direct-grid').replaceChildren(...direct.map(card));
}
function card(r) {
  const el = document.createElement('article');
  el.className = 'reference';
  el.innerHTML = `<button class="enlarge-reference" aria-label="Enlarge ${r.name}"><img loading="eager" draggable="false" src="${r.image}" alt="${r.name} footer reference"></button><h2>${r.id ? String(r.id).padStart(2, '0') + ' / ' : ''}${r.name}</h2><div class="meta"><span>${r.categories.join(' · ')}</span><span class="source-links"><a href="${r.source}" target="_blank" rel="noreferrer">Reference</a><a href="${r.url}" target="_blank" rel="noreferrer">Live site</a>${r.mobile ? '<button class="mobile-reference">Mobile original</button>' : ''}</span></div>${r.note ? `<p>${r.note}</p>` : ''}`;
  el.querySelector('button').addEventListener('click', () => {
    dialog.querySelector('h2').textContent = r.name;
    dialog.querySelector('img').src = r.image;
    dialog.querySelector('img').alt = r.name + ' footer';
    dialog.querySelector('p').textContent = r.note || '';
    dialog.querySelector('a').href = r.source;
    dialog.showModal();
  });
  const mobile = el.querySelector('.mobile-reference');
  if (mobile)
    mobile.addEventListener('click', () => {
      dialog.querySelector('h2').textContent = r.name + ' / Mobile';
      dialog.querySelector('img').src = r.mobile;
      dialog.querySelector('img').alt = r.name + ' mobile footer';
      dialog.querySelector('p').textContent = r.note || '';
      dialog.querySelector('a').href = r.source;
      dialog.showModal();
    });
  return el;
}
category.addEventListener('change', () => {
  params.delete('page');
  params.set('category', category.value);
  history.replaceState(null, '', '?' + params);
  render();
});
render();
