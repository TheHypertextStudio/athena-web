import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { studies } from '../studies.js';
const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const font = (await readFile(new URL('assets/onest-latin.woff2', root))).toString('base64');
const draft = (await readFile(new URL('assets/docket-draft-regular.woff2', root))).toString(
  'base64',
);
const contours = await read('assets/docket-contours.json');
const tokens = await read('assets/type-tokens.css');
let base = await read('study.css');
base = base.replace(/@import[^;]+;/, '').replace(/@font-face\s*\{[^}]+\}/g, '');
let css = `@font-face{font-family:Onest;src:url(data:font/woff2;base64,${font});font-weight:100 900}@font-face{font-family:Draft;src:url(data:font/woff2;base64,${draft})}${tokens}${base}${await read('layers.css')}`;
css = css.replace(/@media([^{}]*(?:max-width|min-width)[^{}]*)\{/g, '@container$1{');
const motion = (await read('layer-motion.js'))
  .replace(/^const contours[^;]+;/, `const contours = ${contours};`)
  .replaceAll('export function ', 'function ');
let render = (await read('render-study.js'))
  .replace(/^import[^;]+;\n/gm, '')
  .replace(
    'const params = new URLSearchParams(location.search);',
    'const params = new URLSearchParams({id:String(id),theme});',
  )
  .replace(
    'const credit = () =>\n  \'<div class="credit"><hypertext-studio-credit></hypertext-studio-credit></div>\';',
    'const credit = () => \'<div class="credit">Made by <a href="https://hypertext.studio/">&lt;hypertext-studio&gt;</a></div>\';',
  );
render = render.replaceAll('http://127.0.0.1:4174/', 'https://clearthedocket.com/');
const metadata = studies.filter((study) => study.id >= 25);
// Keep live selection local; the saved artifact works without a server or external assets.
const script = `const studies=${JSON.stringify(metadata)};${motion}\nfunction renderStudy(id,theme){${render}}\nconst variant=document.querySelector('#variant'),theme=document.querySelector('#theme'),mode=document.querySelector('#mode');for(const s of studies){const option=document.createElement('option');option.value=s.id;option.textContent=s.name;variant.append(option);}function show(){renderStudy(Number(variant.value),theme.value);document.querySelector('#artifact-stage').classList.toggle('phone',mode.value==='phone');const s=studies.find(s=>s.id===Number(variant.value));document.querySelector('#composition-note').textContent=s.idea;}for(const el of [variant,theme,mode])el.addEventListener('change',show);document.querySelector('#replay').addEventListener('click',show);show();`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Docket construction and layered footer studies</title><style>${css}\nbody{background:#e7ece8;font-family:Onest,sans-serif}.artifact-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:20px;padding:20px 24px;background:#f2f3ec;color:#253f4b}.artifact-toolbar label{display:flex;align-items:center;gap:8px;font-size:14px}.artifact-toolbar select,.artifact-toolbar button{font:inherit;min-height:44px;border:1px solid #9cafa9;border-radius:5px;background:transparent;color:inherit;padding:8px 12px}.artifact-toolbar button{cursor:pointer}#artifact-stage{margin:auto;max-width:100%;container-type:inline-size}#artifact-stage.phone{width:390px}#composition-note{max-width:800px;margin:24px auto;padding:0 24px;color:#253f4b;line-height:1.5}#artifact-stage.phone .layer-study{min-height:844px}</style></head><body><header class="artifact-toolbar"><label>Composition <select id="variant"></select></label><label>Theme <select id="theme"><option value="light">Light</option><option value="dark">Dark</option></select></label><label>View <select id="mode"><option value="desktop">Desktop</option><option value="phone">Phone</option></select></label><button id="replay" type="button">Replay construction</button></header><div id="artifact-stage"><main id="study"></main></div><p id="composition-note"></p><script>${script.replaceAll('</script', '<\\/script')}</script></body></html>`;
await writeFile(new URL('docket-construction-artifact.html', root), html);
console.log(
  `${fileURLToPath(new URL('docket-construction-artifact.html', root))}: ${Buffer.byteLength(html)} bytes`,
);
