'use client';

/**
 * Show an approved video, design, or document under a link that stands alone on its line.
 *
 * @remarks
 * Posted text already does this in `render-markdown-tokens.tsx`; descriptions are drawn by the
 * editor, so it needs the same rule. The preview is a decoration: the stored Markdown stays a plain
 * link, and {@link LinkEmbed} requests nothing from the provider until the reader asks.
 */
import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReactRenderer } from '@tiptap/react';

import { resolveApprovedEmbed } from '@/components/library/viewers/embed-registry';
import { MENTION_NODE } from '@/components/mentions/mention-extension';
import { LinkEmbed } from '@/components/media/link-embed';

/** The one link that is a paragraph's whole content. */
export interface SoleLink {
  readonly href: string;
  readonly label: string;
}

/** Return a paragraph's link when it holds nothing else but whitespace. */
export function soleLinkOf(paragraph: ProseMirrorNode): SoleLink | null {
  const parts: ProseMirrorNode[] = [];
  paragraph.forEach((child) => {
    if (!child.isText || child.text?.trim() !== '') parts.push(child);
  });
  const [first] = parts;
  if (!first) return null;
  if (first.type.name === MENTION_NODE) {
    const { kind, href, label } = first.attrs;
    return parts.length === 1 && kind === 'external' && typeof href === 'string'
      ? { href, label: typeof label === 'string' ? label : '' }
      : null;
  }
  const hrefOf = (node: ProseMirrorNode): unknown =>
    node.marks.find((mark) => mark.type.name === 'link')?.attrs['href'];
  const href = hrefOf(first);
  if (typeof href !== 'string' || !parts.every((part) => part.isText && hrefOf(part) === href)) {
    return null;
  }
  return { href, label: parts.map((part) => part.text ?? '').join('') };
}

/** Create the extension that draws previews under standalone links. */
export function createLinkEmbedExtension() {
  return Extension.create({
    name: 'linkEmbed',

    addProseMirrorPlugins() {
      const { editor } = this;
      const renderers = new WeakMap<Node, ReactRenderer>();

      const decorations = (doc: ProseMirrorNode): DecorationSet => {
        const found: Decoration[] = [];
        const seen = new Map<string, number>();
        doc.descendants((node, position) => {
          if (node.type.name !== 'paragraph') return true;
          const link = soleLinkOf(node);
          const embed = link ? resolveApprovedEmbed(link.href) : null;
          if (!link || !embed) return false;
          // Keyed by address, so typing elsewhere keeps a loaded preview loaded.
          const occurrence = seen.get(link.href) ?? 0;
          seen.set(link.href, occurrence + 1);
          // The card says where the link goes, so the bare address shows only while writing.
          found.push(
            Decoration.node(position, position + node.nodeSize, {
              class: '[.ProseMirror:not(.ProseMirror-focused)_&]:hidden',
            }),
            Decoration.widget(
              position + node.nodeSize,
              () => {
                const renderer = new ReactRenderer(LinkEmbed, {
                  editor,
                  props: { embed, label: link.label },
                  className: 'my-4 block',
                });
                renderer.element.contentEditable = 'false';
                renderers.set(renderer.element, renderer);
                return renderer.element;
              },
              {
                key: `embed:${link.href}:${occurrence}:${link.label}`,
                ignoreSelection: true,
                stopEvent: () => true,
                destroy: (element) => {
                  renderers.get(element)?.destroy();
                },
              },
            ),
          );
          return false;
        });
        return DecorationSet.create(doc, found);
      };

      return [
        new Plugin<DecorationSet>({
          key: new PluginKey('linkEmbed'),
          state: {
            init: (_config, state) => decorations(state.doc),
            apply: (transaction, previous) =>
              transaction.docChanged ? decorations(transaction.doc) : previous,
          },
          props: {
            decorations(state) {
              return this.getState(state);
            },
          },
        }),
      ];
    },
  });
}
