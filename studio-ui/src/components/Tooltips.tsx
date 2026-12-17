// Written for this plugin: one tooltip for the whole page. Anything with `data-tip` gets it on hover and on keyboard focus.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const DELAY = 300;
const GAP = 6;
const ID = 'gs-tooltip';

export function Tooltips() {
  const [shown, setShown] = useState<{ text: string; target: Element } | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Element | null = null;
    const hide = (): void => {
      clearTimeout(timer);
      current?.removeAttribute('aria-describedby');
      current = null;
      setShown(null);
    };
    const aim = (from: EventTarget | null, delay: number): void => {
      const target = from instanceof Element ? from.closest('[data-tip], .react-flow__controls-button') : null;
      if (target === current) return;
      hide();
      if (!target) return;
      current = target;
      // The graph library only knows `title`, which would bring up the browser's own tooltip as well.
      const title = target.getAttribute('title');
      if (title) {
        target.setAttribute('data-tip', title);
        target.removeAttribute('title');
      }
      timer = setTimeout(() => {
        const text = target.getAttribute('data-tip');
        if (!text || !target.isConnected) return;
        target.setAttribute('aria-describedby', ID);
        setShown({ text, target });
      }, delay);
    };
    const onOver = (ev: PointerEvent): void => {
      if (ev.pointerType !== 'touch') aim(ev.target, DELAY);
    };
    const onFocus = (ev: FocusEvent): void => {
      if (ev.target instanceof Element && ev.target.matches(':focus-visible')) aim(ev.target, DELAY);
    };
    const onBlur = (ev: FocusEvent): void => {
      if (ev.target === current) hide();
    };
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape' || ev.key === 'Enter' || ev.key === ' ') hide();
    };
    // A click answers the question the tooltip was for; it returns only when the pointer comes back.
    const onDown = (): void => {
      const stay = current;
      hide();
      current = stay;
    };
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerdown', onDown, true);
    document.documentElement.addEventListener('pointerleave', hide);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', onBlur);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      hide();
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerdown', onDown, true);
      document.documentElement.removeEventListener('pointerleave', hide);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', onBlur);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // Below the button, or above it where there is no room, and never past the edge.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!shown || !box) return;
    const at = shown.target.getBoundingClientRect();
    const { width, height } = box.getBoundingClientRect();
    const below = at.bottom + GAP + height <= window.innerHeight;
    box.style.top = `${Math.max(GAP, below ? at.bottom + GAP : at.top - GAP - height)}px`;
    box.style.left = `${Math.max(GAP, Math.min(at.left + at.width / 2 - width / 2, window.innerWidth - width - GAP))}px`;
    box.style.visibility = 'visible';
  }, [shown]);

  return shown ? (
    <div key={shown.text} ref={boxRef} id={ID} role="tooltip" className="gs-tooltip">
      {shown.text}
    </div>
  ) : null;
}
