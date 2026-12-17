// Written for this plugin: keeps an opened menu inside what is visible around it.
import { useLayoutEffect, useRef, type RefObject } from 'react';

const GAP = 8;

/** The part of the screen the element can be seen in: every scrolling or clipping box around it cuts some off. */
function visible(element: HTMLElement): { left: number; right: number; top: number; bottom: number } {
  let left = 0;
  let top = 0;
  let right = document.documentElement.clientWidth;
  let bottom = document.documentElement.clientHeight;
  for (let box = element.parentElement; box && box !== document.body; box = box.parentElement) {
    if (getComputedStyle(box).overflowX === 'visible') continue;
    const edge = box.getBoundingClientRect();
    left = Math.max(left, edge.left);
    right = Math.min(right, edge.left + box.clientLeft + box.clientWidth);
    top = Math.max(top, edge.top);
    bottom = Math.min(bottom, edge.top + box.clientTop + box.clientHeight);
  }
  return { left, right, top, bottom };
}

/** Moves the menu sideways, or above its button, when it opens and when the window changes, so that no side is cut off. */
export function useInView<T extends HTMLElement>(open: boolean): RefObject<T> {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!open || !menu) return;
    const place = (): void => {
      menu.style.translate = '';
      menu.style.maxInlineSize = '';
      menu.style.insetBlock = '';
      const { left, right, top, bottom } = visible(menu);
      menu.style.maxInlineSize = `${Math.max(0, right - left - 2 * GAP)}px`;
      const at = menu.getBoundingClientRect();
      const shift = at.left < left + GAP ? left + GAP - at.left : Math.min(0, right - GAP - at.right);
      if (shift) menu.style.translate = `${shift}px 0`;
      const button = menu.parentElement?.getBoundingClientRect();
      if (button && at.bottom > bottom && button.top - at.height - GAP >= top) menu.style.insetBlock = 'auto calc(100% + 6px)';
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);
  return ref;
}
