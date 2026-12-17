import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';

function isKeyboardField(target: EventTarget | null): target is HTMLElement {
  return (
    (target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        /^(text|number|email|tel|search|url|password)$/.test(target.type))) &&
    !target.disabled &&
    !target.readOnly
  );
}

function canScroll(node: Element, vertical: boolean, delta?: number) {
  const { overflowX, overflowY } = getComputedStyle(node);
  if (!/auto|scroll/.test(vertical ? overflowY : overflowX)) return false;
  const limit = vertical
    ? node.scrollHeight - node.clientHeight
    : node.scrollWidth - node.clientWidth;
  if (limit <= 0) return false;
  if (delta === undefined) return true;
  const position = vertical ? node.scrollTop : node.scrollLeft;
  return delta > 0 ? position < limit : position > 0;
}

function overflows(node: Element) {
  return canScroll(node, true) || canScroll(node, false);
}

/**
 * While a field has focus, iOS scrolls the page behind a dialog even with its
 * overflow hidden, and the keyboard covers the dialog. Hold the page still and
 * let the backdrop scroll the whole dialog above the keyboard.
 */
export function useIosDialog(
  backdropRef: RefObject<HTMLElement | null> | null
) {
  useLayoutEffect(() => {
    const backdrop = backdropRef?.current;
    const viewport = window.visualViewport;
    if (
      !backdrop ||
      !viewport ||
      !window.CSS?.supports?.('-webkit-touch-callout', 'none')
    )
      return;

    const pageTop = window.scrollY;
    const pageLeft = window.scrollX;
    let covered = false;
    let startX = 0;
    let startY = 0;

    const touchStart = ({ touches }: TouchEvent) => {
      startX = touches[0].clientX;
      startY = touches[0].clientY;
    };
    const touchMove = (event: TouchEvent) => {
      const { touches, target } = event;
      // Keep pinch zoom.
      if (touches.length !== 1 || !event.cancelable || viewport.scale !== 1)
        return;
      // A scrolling backdrop already contains overscroll at both edges.
      if (overflows(backdrop)) return;
      // iOS drops the entire swipe if we cancel even the first slight wobble.
      const dx = startX - touches[0].clientX;
      const dy = startY - touches[0].clientY;
      const wobble = Math.hypot(dx, dy) < 8;
      const vertical = Math.abs(dy) >= Math.abs(dx);
      let node = target instanceof Element ? target : null;
      while (node && node !== backdrop && backdrop.contains(node)) {
        if (
          wobble
            ? overflows(node)
            : canScroll(node, vertical, vertical ? dy : dx)
        )
          return;
        node = node.parentElement;
      }
      event.preventDefault();
    };
    const mouseDown = ({ target }: MouseEvent) => {
      // The default focus would move the whole page to center the field.
      if (isKeyboardField(target) && target !== document.activeElement)
        target.focus({ preventScroll: true });
    };
    const hiddenHeight = () => {
      const hidden = backdrop.clientHeight - viewport.height;
      // Zooming shrinks the visual viewport too; follow only the keyboard.
      return viewport.scale === 1 && hidden > 100 ? hidden : 0;
    };
    const center = (field: EventTarget | null) => {
      // Buttons must stay under the finger until the tap completes.
      if (!isKeyboardField(field) || !backdrop.contains(field)) return;
      const { top, height } = field.getBoundingClientRect();
      backdrop.scrollTop +=
        top + height / 2 - (viewport.offsetTop + viewport.height / 2);
    };
    const fit = () => {
      const hidden = hiddenHeight();
      const top = Math.min(Math.max(0, viewport.offsetTop), hidden);
      covered ||= hidden > 0;
      backdrop.style.setProperty('--ja-covered-top', `${top}px`);
      backdrop.style.setProperty('--ja-covered-bottom', `${hidden - top}px`);
      if (hidden) center(document.activeElement);
    };
    // The keyboard's field arrows skip fields that are scrolled out of sight.
    const focusOut = ({ relatedTarget }: FocusEvent) => {
      if (hiddenHeight()) center(relatedTarget);
    };
    // Those arrows can also move the page.
    const stay = () => {
      if (viewport.scale !== 1) return;
      // Moving back fires another scroll, which then fits the dialog.
      if (Math.abs(window.scrollY - pageTop) > 1)
        window.scrollTo(pageLeft, pageTop);
      else fit();
    };

    backdrop.addEventListener('touchstart', touchStart, { passive: true });
    backdrop.addEventListener('touchmove', touchMove, { passive: false });
    backdrop.addEventListener('mousedown', mouseDown);
    backdrop.addEventListener('focusout', focusOut);
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', stay);
    window.addEventListener('scroll', stay);
    if (hiddenHeight()) fit();
    return () => {
      backdrop.removeEventListener('touchstart', touchStart);
      backdrop.removeEventListener('touchmove', touchMove);
      backdrop.removeEventListener('mousedown', mouseDown);
      backdrop.removeEventListener('focusout', focusOut);
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', stay);
      window.removeEventListener('scroll', stay);
      if (covered) window.scrollTo(pageLeft, pageTop);
    };
  }, [backdropRef]);
}
