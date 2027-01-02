'use client';

/**
 * The template picker for empty persisted descriptions.
 *
 * @remarks
 * ## Why a menu and not a chip row
 *
 * `docs/design/design-system.md` assigns template pickers to the MD3 suggestion-chip register.
 * That is right for a fixed set of two or three and wrong here. A workspace ships with three
 * templates per kind and may author any number beyond that, so the control has to hold an
 * unbounded list, group it by who can see each entry, and carry a route out to where templates
 * are managed. A row of chips does none of those things, and a wrapping row of nine chips is what
 * `packages/ui/src/primitives/chip.tsx` was written to stop.
 *
 * ## Why the editor owns template actions
 *
 * A template rewrites the document, so the action belongs with the empty document prompt. The
 * shared editor receives it through a generic contribution rather than importing template code.
 * Create composers are different: there the template is one of the new record's properties.
 */
import type { TemplateOut } from '@docket/work/template-contract';
import { OptionPicker } from '@docket/ui/components';
import { ChevronDown, LayoutTemplate } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { ManageTemplatesLink } from '@/components/templates/manage-templates-link';
import { sortTemplates } from '@/components/templates/queries';

/** How each scope is titled where templates are grouped. */
const SCOPE_LABEL: Record<TemplateOut['scope'], string> = {
  organization: 'Workspace',
  team: 'Team',
  personal: 'Yours',
};

/** The order groups appear in — shared before private, since shared is the common case. */
const SCOPE_ORDER: readonly TemplateOut['scope'][] = ['organization', 'team', 'personal'];

/** Props for {@link TemplateMenu}. */
export interface TemplateMenuProps {
  /** The templates that create this kind of record. */
  templates: readonly TemplateOut[];
  /** Apply a template to the document. */
  onApply: (template: TemplateOut) => void;
  /** Where "Manage templates…" leads (the workspace's Templates settings). */
  manageHref: string;
  /** Runs before the persistent shell navigates to settings. */
  onManage?: (() => void) | undefined;
  /** Whether the surface is busy, which disables the control with everything else. */
  disabled: boolean;
  /** Trigger copy for the surface using the menu. Defaults to “Template”. */
  triggerLabel?: string;
  /** Render a distinct inline action in an empty editor. */
  inline?: boolean;
  /** Show visibility-scope group headings. Defaults to true. */
  showScopeLabels?: boolean;
}

/**
 * The shared template dropdown.
 *
 * @param props - The {@link TemplateMenuProps}.
 * @returns the rendered control, or nothing at all when the workspace has no templates for this
 * kind and no way to reach the manage screen would help — an empty menu is worse than no menu.
 */
export function TemplateMenu({
  templates,
  onApply,
  manageHref,
  onManage,
  disabled,
  triggerLabel = 'Template',
  inline = false,
  showScopeLabels = true,
}: TemplateMenuProps): JSX.Element | null {
  if (templates.length === 0) return null;

  // The list prints a heading wherever the group changes, so scopes have to be contiguous.
  const ordered = SCOPE_ORDER.flatMap((scope) =>
    sortTemplates(templates).filter((template) => template.scope === scope),
  );
  return (
    <OptionPicker
      ariaLabel="Template"
      searchPlaceholder="Find a template…"
      placeholder={triggerLabel}
      value={null}
      disabled={disabled}
      options={ordered.map((template) => ({
        value: template.id,
        label: template.name,
        group: showScopeLabels ? SCOPE_LABEL[template.scope] : undefined,
        hint: template.publicationState === 'draft' ? 'Draft' : undefined,
        supporting: template.description ?? undefined,
      }))}
      onChange={(templateId) => {
        const template = ordered.find((candidate) => candidate.id === templateId);
        if (template) onApply(template);
      }}
      trigger={
        <Button
          type="button"
          variant={inline ? 'secondary' : 'ghost'}
          size="sm"
          disabled={disabled}
          className={
            inline
              ? 'border-outline-variant bg-surface-container-high text-on-surface-variant hover:bg-secondary-container hover:text-on-secondary-container h-8 rounded-full border px-3'
              : 'text-on-surface-variant max-w-56'
          }
        >
          <LayoutTemplate className="size-4 shrink-0" />
          <span className={inline ? 'whitespace-nowrap' : 'truncate'}>{triggerLabel}</span>
          <ChevronDown className="size-4 shrink-0" />
        </Button>
      }
      footer={<ManageTemplatesLink href={manageHref} onNavigate={onManage} />}
    />
  );
}
