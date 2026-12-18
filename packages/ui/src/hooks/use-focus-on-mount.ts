import * as React from 'react';

/**
 * Focus an element when it enters the DOM: the `autoFocus` prop, as a ref.
 *
 * @remarks
 * The standard lint forbids the `autoFocus` prop because focus that jumps on page load
 * disorients keyboard and screen-reader users. Some surfaces still need it: the field of an
 * inline editor, a popover search, or the next step of a flow the person just opened by
 * pressing a control. Without it their focus stays on a trigger that has just unmounted and
 * falls back to the page body. Attach the returned ref only to that element.
 *
 * Do not use it for the first field of a `DialogContent`. Radix already focuses the first
 * focusable descendant when a dialog opens, and focus taken earlier suppresses the open-focus
 * event that lets the dialog return focus to its opener on close.
 *
 * The callback is stable, so React calls it only when the element attaches or detaches, never
 * on a rerender. `enabled` is read when the element attaches, which matches how React applies
 * `autoFocus`: changing it later does not move focus.
 *
 * @param enabled - Whether to focus the element when it attaches. Defaults to `true`.
 * @param forwardedRef - Another ref the element also needs, such as one a parent passed down.
 * @returns A ref callback for the element to focus.
 */
export function useFocusOnMount<T extends HTMLElement>(
  enabled = true,
  forwardedRef?: React.Ref<T>,
): React.RefCallback<T> {
  const latest = React.useRef({ enabled, forwardedRef });
  // Insertion effects run in the commit's mutation phase, before React attaches refs, so the
  // ref callback below reads the values from the render that inserted the element.
  React.useInsertionEffect(() => {
    latest.current = { enabled, forwardedRef };
  });
  return React.useCallback((node: T | null) => {
    const { enabled: focus, forwardedRef: other } = latest.current;
    if (typeof other === 'function') other(node);
    else if (other) other.current = node;
    if (node && focus) node.focus();
  }, []);
}
