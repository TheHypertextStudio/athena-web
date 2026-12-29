/** Structured `.pptx` slide deck parser for preview rendering. */
import { strFromU8, unzipSync } from 'fflate';

import {
  compareNumberedPartNames,
  DEFAULT_MAX_OFFICE_PART_BYTES,
  matchXmlElements,
  matchXmlElementsOrSelfClosing,
  readXmlAttribute,
  stripXmlTags,
  type XmlElementMatch,
} from './xml';

/** One text block inside a slide. */
export interface SlideBlock {
  readonly kind: 'heading' | 'bullet' | 'paragraph';
  readonly text: string;
  readonly level: number;
}

/** One parsed slide with its optional speaker notes. */
export interface ParsedSlide {
  readonly index: number;
  readonly title: string;
  readonly blocks: readonly SlideBlock[];
  readonly notes: string | null;
}

/** Parsed PowerPoint slide deck. */
export interface ParsedSlideDeck {
  readonly slides: readonly ParsedSlide[];
}

/** Parse a `.pptx` archive into numerically ordered slides with speaker notes. */
export function parseSlideDeck(
  bytes: Uint8Array,
  maxPartBytes: number = DEFAULT_MAX_OFFICE_PART_BYTES,
): ParsedSlideDeck {
  const files = unzipSync(bytes, {
    filter: (file) =>
      /^ppt\/(?:slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/.test(file.name) &&
      file.originalSize <= maxPartBytes,
  });
  const slidePaths = Object.keys(files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort(compareNumberedPartNames);
  const slides = slidePaths.map((path, position) => {
    const number = /slide(\d+)\.xml$/.exec(path)?.[1] ?? String(position + 1);
    const notesBytes = files[`ppt/notesSlides/notesSlide${number}.xml`];
    const raw = files[path];
    return parseSlideXml(
      position + 1,
      raw ? strFromU8(raw) : '',
      notesBytes ? strFromU8(notesBytes) : null,
    );
  });
  return { slides };
}

function parseSlideXml(index: number, xml: string, notesXml: string | null): ParsedSlide {
  const shapes = matchXmlElements(xml, 'p:sp');
  const extracted =
    shapes.length === 0
      ? { title: '', blocks: extractParagraphBlocks(xml, false) }
      : extractShapes(shapes);
  const title = extracted.title || promoteFirstBlockTitle(extracted.blocks) || `Slide ${index}`;
  return {
    index,
    title,
    blocks: extracted.blocks,
    notes: notesXml ? extractNotes(notesXml) : null,
  };
}

function extractShapes(shapes: readonly XmlElementMatch[]): SlideContentParts {
  let title = '';
  const blocks: SlideBlock[] = [];
  for (const shape of shapes) {
    const placeholder = matchXmlElementsOrSelfClosing(shape.inner, 'p:ph')[0];
    const placeholderType = placeholder ? readXmlAttribute(placeholder.openTag, 'type') : null;
    const isTitle = placeholderType === 'title' || placeholderType === 'ctrTitle';
    const paragraphs = extractParagraphBlocks(shape.inner, isTitle);
    if (isTitle && paragraphs.length > 0 && title === '') {
      title = paragraphs
        .map((p) => p.text)
        .join(' ')
        .trim();
      continue;
    }
    blocks.push(...paragraphs);
  }
  return { title, blocks };
}

interface SlideContentParts {
  readonly title: string;
  readonly blocks: SlideBlock[];
}

function promoteFirstBlockTitle(blocks: SlideBlock[]): string {
  const first = blocks.shift();
  return first?.text ?? '';
}

function extractParagraphBlocks(xml: string, asHeading: boolean): SlideBlock[] {
  const result: SlideBlock[] = [];
  for (const paragraph of matchXmlElements(xml, 'a:p')) {
    const text = stripXmlTags(
      matchXmlElements(paragraph.inner, 'a:t')
        .map((t) => t.inner)
        .join(''),
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (text === '') continue;
    const props = matchXmlElementsOrSelfClosing(paragraph.inner, 'a:pPr')[0];
    const levelAttr = props ? readXmlAttribute(props.openTag, 'lvl') : null;
    const level = levelAttr === null ? 0 : Math.min(3, Math.max(0, Number(levelAttr)));
    const hasBullet =
      props !== undefined &&
      !/<a:buNone\b/.test(props.inner) &&
      (/<a:buChar\b/.test(props.inner) || /<a:buAutoNum\b/.test(props.inner) || level > 0);
    if (asHeading) {
      result.push({ kind: 'heading', text, level: 0 });
    } else if (hasBullet) {
      result.push({ kind: 'bullet', text, level });
    } else {
      result.push({ kind: 'paragraph', text, level });
    }
  }
  return result;
}

function extractNotes(notesXml: string): string | null {
  const lines: string[] = [];
  for (const paragraph of matchXmlElements(notesXml, 'a:p')) {
    const text = stripXmlTags(
      matchXmlElements(paragraph.inner, 'a:t')
        .map((t) => t.inner)
        .join(''),
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (text !== '' && !/^\d+$/.test(text)) lines.push(text);
  }
  return lines.length > 0 ? lines.join('\n') : null;
}
