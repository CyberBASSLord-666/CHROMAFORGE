import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';

const panels = new Set<HTMLDivElement>();
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
function currentPanel() {
  return [...panels].at(-1) ?? null;
}
function update() {
  for (const listener of listeners) listener();
}

export function useLessonPanelHost() {
  return useSyncExternalStore(subscribe, currentPanel, () => null);
}

/** Keep the active task inside the native dialog's focus and accessibility boundary. */
export function LessonPanelHost() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = ref.current!;
    panels.add(panel);
    update();
    return () => {
      panels.delete(panel);
      update();
    };
  }, []);
  return <div ref={ref} className="cf-learn-host" />;
}
