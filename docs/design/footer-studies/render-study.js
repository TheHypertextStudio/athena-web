/* global document, location */
import { studies } from './studies.js?v=construction';
import { layerTemplate, setupLayerMotion } from './layer-motion.js?v=construction';
const params = new URLSearchParams(location.search);
const study = studies.find((s) => s.id === Number(params.get('id') || 1)) || studies[0];
const a = study.brand === 'athena';
const brand = study.brand;
document.documentElement.dataset.theme = params.get('theme') || 'light';
document.title = `${study.name} — ${a ? 'Athena' : 'Docket'} footer study`;
const room = (cls = '') =>
  `<div class="room ${cls}" aria-hidden="true"><img src="assets/room.webp" alt="" draggable="false"></div>`;
const word = (cls = '') =>
  `<a class="word ${cls}" href="http://127.0.0.1:${a ? '4173' : '4174'}/" aria-label="${a ? 'Athena' : 'Docket'} home">${brand}</a>`;
const credit = () =>
  '<div class="credit"><hypertext-studio-credit></hypertext-studio-credit></div>';
const purpose = () =>
  `<p class="purpose">${a ? 'Your digital chief of staff.' : 'A source of truth for work.<br>For humans and agents.'}</p>`;
const cta = (headline) =>
  `<div class="invitation"><h1>${headline || (a ? 'Start with<br>today’s briefing.' : 'Plan the work.<br>Execute at scale.')}</h1><p>${a ? 'What changed. What needs your attention. What to do next.' : 'Organize projects, assign tasks to people and agents, and coordinate delivery across teams.'}</p><a class="action" href="${a ? 'http://127.0.0.1:4173/#access' : 'https://clearthedocket.com/sign-up'}">${a ? 'Request access' : 'Start a project'}</a></div>`;
const groups = () => {
  const primary = a
    ? [
        ['How Athena works', 'http://127.0.0.1:4173/#how'],
        ['Briefings', 'http://127.0.0.1:4173/#briefing'],
        ['Recommendations', 'http://127.0.0.1:4173/#judgment'],
        ['Follow-through', 'http://127.0.0.1:4173/#follow-through'],
        ['Request access', 'http://127.0.0.1:4173/#access'],
      ]
    : [
        ['Workspace', 'http://127.0.0.1:4174/#workspace'],
        ['Project planning', 'http://127.0.0.1:4174/#workspace'],
        ['Decisions', 'http://127.0.0.1:4174/#context'],
        ['People and agents', 'http://127.0.0.1:4174/#platform'],
        ['Get started', 'https://clearthedocket.com/sign-up'],
      ];
  const resources = [
    ['Documentation', 'https://clearthedocket.com/docs/guides/what-docket-is'],
    ['Developer guide', 'https://clearthedocket.com/docs/developers/overview'],
    ['Connect an agent', 'https://clearthedocket.com/docs/developers/connect-an-agent-mcp'],
    ['API reference', 'https://clearthedocket.com/docs/developers/rest-api'],
  ];
  const sibling = a
    ? [
        ['Explore Docket', 'http://127.0.0.1:4174/'],
        ['Workspace', 'http://127.0.0.1:4174/#workspace'],
        ['People and agents', 'http://127.0.0.1:4174/#platform'],
      ]
    : [
        ['Meet Athena', 'http://127.0.0.1:4173/'],
        ['How Athena works', 'http://127.0.0.1:4173/#how'],
        ['Request access', 'http://127.0.0.1:4173/#access'],
      ];
  const company = [
    ['Hypertext Studio', 'https://hypertext.studio/'],
    ['Contact', 'mailto:support@clearthedocket.com'],
    ['Privacy', 'https://clearthedocket.com/privacy'],
    ['Terms', 'https://clearthedocket.com/terms'],
  ];
  return [
    [a ? 'Athena' : 'Docket', primary],
    ['Resources', resources],
    [a ? 'Docket' : 'Athena', sibling],
    ['Company', company],
  ];
};
const directory = (cls = '') =>
  `<div class="directory ${cls}" role="group" aria-label="Footer directory">${groups()
    .map(
      ([name, links]) =>
        `<nav class="nav-group" aria-label="${name}"><h2>${name}</h2>${links.map(([label, href]) => `<a href="${href}">${label}</a>`).join('')}</nav>`,
    )
    .join('')}</div>`;
const signature = (cls = '') =>
  `<div class="signature ${cls}">${word()}<div>${purpose()}${credit()}</div></div>`;
const architecture = (cls = '') =>
  `<svg class="architecture ${cls}" viewBox="0 0 1000 450" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.2"><path d="M-40 420H1040M40 420V70H420V420M54 420V86H406V420M231 86V420M54 244H406M70 114H215V226H70ZM249 114H390V226H249ZM70 262H215V402H70ZM249 262H390V402H249Z"/><path d="M450 320H920V335H450ZM480 335V420M890 335V420M600 320V242H690V320M610 242V230H680V242M720 290L760 240H838V290ZM760 240V290H858M725 296H866M570 295V270Q570 250 550 250H520V320M550 250V290"/><path d="M105 405Q100 330 70 298Q120 300 111 361Q120 280 160 260Q166 325 123 370M126 405Q150 350 185 340Q190 385 136 398M94 405H148L142 420H100Z"/></g></svg>`;
const planes = () => '<div class="planes" aria-hidden="true"><i></i><i></i><i></i></div>';
const templates = {
  1: () =>
    `<div class="scene">${room()}${cta()}</div><div class="foreground">${directory()}${signature()}</div>`,
  2: () =>
    `${room()}<div class="corner-reading">${cta()}${directory('two')}${credit()}</div>${word('corner-word')}`,
  3: () =>
    `${word('vertical-word')}<div class="type-reading">${cta()}${room()}${directory()}${credit()}</div>`,
  4: () =>
    `<div class="window-pair">${room('left-window')}${cta()}${room('right-window')}</div><div class="shelf">${directory()}${signature()}</div>`,
  5: () =>
    `<div class="invitation-stack"><div class="backing" aria-hidden="true"></div>${room()}<div class="front-plane">${cta()}</div></div>${directory()}${signature()}`,
  6: () =>
    `${room()}<div class="scene-invitation">${cta()}</div><div class="scene-directory">${directory()}${signature()}</div>`,
  7: () =>
    `<div class="desk-top">${cta()}${room()}</div><div class="desk-base">${directory()}${architecture()}${signature()}</div>`,
  8: () =>
    `${word('ghost-word')}${cta()}${room()}<div class="evening-base">${directory()}${signature()}</div>`,
  9: () => `<div class="opening-top">${cta()}${room()}${directory('two')}</div>${signature()}`,
  10: () =>
    `<h1 class="greeting">Good<br>morning.</h1>${room()}<div class="greeting-base"><div class="small-invite">${cta('Your next step,<br>already considered.')}</div>${directory()}${signature()}</div>`,
  11: () => `${room()}<div class="overlook-plane">${cta()}${directory()}${signature()}</div>`,
  12: () =>
    `<div class="inhabited-top">${cta()}${directory('two')}</div><div class="inhabited-base">${architecture()}${word()}${purpose()}${credit()}</div>`,
  13: () =>
    `${cta()}<div class="ground-plane"><div class="back-plane" aria-hidden="true"></div>${directory()}${signature()}</div>`,
  14: () =>
    `<div class="sections-top">${word()}${cta()}</div>${directory('standing')}<div class="sections-bottom">${purpose()}${credit()}</div>`,
  15: () =>
    `${word('outline backing-word')}${cta()}<div class="cutaway-plane">${directory()}${signature()}</div>`,
  16: () =>
    `<div class="foundation-top">${cta()}${purpose()}</div>${word('outline foundation-word')}${directory()}${credit()}`,
  17: () =>
    `<div class="raised-top">${cta()}${word()}</div><div class="raised-plane">${directory()}<div class="raised-bottom">${purpose()}${credit()}</div></div>`,
  18: () =>
    `<div class="assembled-art">${cta()}${planes()}${word()}</div><div class="assembled-index">${directory('two')}${purpose()}${credit()}</div>`,
  19: () =>
    `<div class="relief-top">${cta()}${purpose()}</div><div class="relief-word" aria-hidden="true"><span>docket</span><span>docket</span><span>docket</span></div>${directory()}${credit()}`,
  20: () =>
    `<div class="index-intro">${cta()}${word()}${purpose()}${credit()}</div>${directory('registers')}`,
  21: () =>
    `<div class="audiences"><div><h1>For people.</h1><p>Plan the project.</p></div><div><h1>For agents.</h1><p>Provide the context.</p></div></div><div class="shared-plane"><div class="shared-action"><p>A source of truth for both.</p><a class="action" href="https://clearthedocket.com/sign-up">Start a project</a></div>${directory()}${signature()}</div>`,
  22: () =>
    `<div class="vertical-index">${cta()}${directory('two')}${purpose()}${credit()}</div>${word('vertical-word')}`,
  23: () =>
    `<div class="context-back">${word()}${purpose()}</div><div class="context-front">${cta()}${directory()}${credit()}</div>`,
  24: () =>
    `<div class="horizon-top">${cta()}${directory('two')}</div><div class="horizon-bottom">${architecture()}${signature()}</div>`,
};
document.querySelector('#study').innerHTML =
  `<footer class="composition ${brand} s${study.id}${study.id >= 25 ? ' layer-study' : ''}">${study.id >= 25 ? layerTemplate(study.id, { cta, directory, credit }) : templates[study.id]()}</footer>`;
if (study.id >= 25) setupLayerMotion(document.querySelector('footer'));
