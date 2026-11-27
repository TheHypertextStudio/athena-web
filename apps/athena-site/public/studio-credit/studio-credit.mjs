// Canonical web attribution, extracted from LogDate. No configurable markup or motion.
const stylesheet = new URL('./studio-credit.css', import.meta.url).href;

export function registerStudioCredit() {
  if (typeof window === 'undefined' || customElements.get('hypertext-studio-credit')) return;
  // Font-face definitions must belong to the document, not just a shadow tree.
  if (
    ![...document.querySelectorAll('link[rel="stylesheet"]')].some(
      (link) => link.href === stylesheet,
    )
  ) {
    const fonts = document.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href = stylesheet;
    document.head.append(fonts);
  }
  customElements.define(
    'hypertext-studio-credit',
    class extends HTMLElement {
      constructor() {
        super();
        const root = this.attachShadow({ mode: 'open' });
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = stylesheet;
        const credit = document.createElement('span');
        credit.className = 'credit';
        const prefix = document.createElement('span');
        prefix.textContent = 'Made by';
        const wordmark = document.createElement('a');
        wordmark.className = 'wordmark';
        wordmark.href = 'https://hypertext.studio';
        wordmark.setAttribute('aria-label', 'Hypertext Studio');
        wordmark.textContent = '<hypertext-studio>';
        credit.append(prefix, wordmark);
        root.append(css, credit);
      }
    },
  );
}
registerStudioCredit();
