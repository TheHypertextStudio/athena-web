/**
 * Match what a person calls some work with the name it was given.
 *
 * @remarks
 * People rarely repeat a title exactly. "Launching Curfew" should find "Launch Curfew", and so should
 * a whole phrase that has the title somewhere in it.
 */

/** Words too common to tell one title from another. */
const COMMON = new Set([
  'a',
  'an',
  'and',
  'for',
  'in',
  'my',
  'of',
  'on',
  'our',
  'the',
  'to',
  'with',
]);

/** Undo a doubled last letter, as in "shipping" and "planned". */
const single = (word: string): string => (/([bdgmnprt])\1$/.test(word) ? word.slice(0, -1) : word);

/** Cut a word down to the part that its forms share. It only has to be the same for each form. */
function stem(word: string): string {
  let root = word;
  if (/(?:ch|sh|ss|x)es$/.test(root)) root = root.slice(0, -2);
  else if (/[^s]s$/.test(root) && root.length > 3) root = root.slice(0, -1);
  if (root.endsWith('ing') && root.length > 5) root = single(root.slice(0, -3));
  else if (root.endsWith('ed') && root.length > 4) root = single(root.slice(0, -2));
  return root.length > 3 && root.endsWith('e') ? root.slice(0, -1) : root;
}

/** The words of a name in the form they are compared in. */
export function nameWords(text: string): readonly string[] {
  const all = text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
  const telling = all.filter((word) => !COMMON.has(word));
  return (telling.length > 0 ? telling : all).map(stem);
}

/**
 * Score how well a title answers to a name, from 0 for not at all to 2 for the same words.
 *
 * @param name - What a person called it. It may be a phrase with the title inside it.
 * @param title - The title.
 */
export function nameMatch(name: string, title: string): number {
  const wanted = new Set(nameWords(name));
  const given = new Set(nameWords(title));
  if (wanted.size === 0 || given.size === 0) return 0;
  const shared = [...wanted].filter((word) => given.has(word)).length;
  const ofName = shared / wanted.size;
  const ofTitle = shared / given.size;
  // Either everything asked for is in the title, or the whole title is in what was asked.
  const answers = ofName === 1 || (ofTitle === 1 && ofName >= 0.5);
  return answers ? ofName + ofTitle : 0;
}
