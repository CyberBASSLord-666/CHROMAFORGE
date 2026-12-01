import { createFocusTrap, type FocusTrap } from 'focus-trap';

const changes = new EventTarget();
const notify = () => changes.dispatchEvent(new Event('change'));
const traps: FocusTrap[] = [];

// HTMLDialogElement's toggle event is unavailable in older supported WebViews.
export function showAppModal(element: HTMLDialogElement) {
  // Native modality owns inert, autofocus and dismissal. A shared library stack
  // also keeps Tab in the document while an optional body is still loading.
  const trap = createFocusTrap(element, {
    trapStack: traps,
    fallbackFocus: element,
    escapeDeactivates: false,
    // Native modality blocks outside pointer interaction. Let programmatic
    // clicks reach body-mounted export links without releasing keyboard focus.
    allowOutsideClick: true,
    returnFocusOnDeactivate: false,
    delayInitialFocus: false,
    delayReturnFocus: false,
    preventScroll: true,
  });
  const previous = traps.at(-1);
  const resumePrevious = previous?.active && !previous.paused ? previous : undefined;
  // showModal moves focus synchronously. Pause the previous trap first so it
  // cannot intercept the new native target's focus event before activation.
  resumePrevious?.pause();
  try {
    element.showModal();
    // Default initialFocus preserves the target chosen by showModal(), including
    // the WAV receipt's autofocus download link and nested dialog controls.
    trap.activate();
  } catch (error) {
    trap.pause();
    element.close();
    trap.deactivate();
    throw error;
  } finally {
    // With the child now at the top, this clears our temporary manual pause;
    // the library keeps its parent paused until the child is deactivated.
    resumePrevious?.unpause();
  }
  const closed = () => {
    // Native close events are queued; an old event must not release a reopened trap.
    if (element.open) return;
    // Some native callers close directly before their React effect is cleaned up.
    trap.deactivate();
    notify();
  };
  notify();
  element.addEventListener('close', closed);
  return () => {
    element.removeEventListener('close', closed);
    // Stop capturing return focus before closing, then resume the parent trap
    // after the native dialog has removed its modality.
    trap.pause();
    element.close();
    trap.deactivate();
    notify();
  };
}

export function watchAppModals(onChange: (open: boolean) => void) {
  const update = () => onChange(document.querySelector('dialog[open]') !== null);
  changes.addEventListener('change', update);
  update();
  return () => changes.removeEventListener('change', update);
}
