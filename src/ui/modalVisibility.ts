const changes = new EventTarget();
const notify = () => changes.dispatchEvent(new Event('change'));

// HTMLDialogElement's toggle event is unavailable in older supported WebViews.
export function showAppModal(element: HTMLDialogElement) {
  element.showModal();
  notify();
  element.addEventListener('close', notify);
  return () => {
    element.removeEventListener('close', notify);
    element.close();
    notify();
  };
}

export function watchAppModals(onChange: (open: boolean) => void) {
  const update = () => onChange(document.querySelector('dialog[open]') !== null);
  changes.addEventListener('change', update);
  update();
  return () => changes.removeEventListener('change', update);
}
