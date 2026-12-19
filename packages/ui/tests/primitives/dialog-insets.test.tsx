/** The standard dialog regions keep phone dialogs tight and widen with the panel. */
import '@testing-library/jest-dom/vitest';

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../src/primitives/dialog';

describe('Dialog standard insets', () => {
  it('tightens the standard regions on phones and widens them with the panel', async () => {
    render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogHeader data-testid="standard-dialog-header">
            <DialogTitle>Standard regions</DialogTitle>
          </DialogHeader>
          <DialogBody data-testid="standard-dialog-body">Body</DialogBody>
          <DialogFooter data-testid="standard-dialog-footer">Footer</DialogFooter>
        </DialogContent>
      </Dialog>,
    );

    for (const id of ['standard-dialog-header', 'standard-dialog-body', 'standard-dialog-footer']) {
      expect(await screen.findByTestId(id)).toHaveClass('px-4', 'py-3', 'sm:px-6', 'sm:py-4');
    }
  });
});
