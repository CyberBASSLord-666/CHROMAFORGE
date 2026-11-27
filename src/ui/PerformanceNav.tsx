import { useEffect, useState } from 'react';
import { AudioWaveform, Piano, Repeat2, SlidersHorizontal } from 'lucide-react';

const sections = [
  { id: 'learn-performance', label: 'Transport', icon: SlidersHorizontal },
  { id: 'performance-field', label: 'Field', icon: AudioWaveform },
  { id: 'performance-keys', label: 'Keys', icon: Piano },
  { id: 'learn-loop', label: 'Looper', icon: Repeat2 },
];

/** Section shortcuts for compact screens, including phones rotated while playing. */
export function PerformanceNav() {
  const [current, setCurrent] = useState(sections[0].id);
  useEffect(() => {
    const query = matchMedia('(max-width: 720px), (max-height: 500px) and (max-width: 1100px)');
    let observer: IntersectionObserver | undefined;
    function observe() {
      observer?.disconnect();
      if (!query.matches || typeof IntersectionObserver === 'undefined') return;
      observer = new IntersectionObserver(
        () => {
          const point = Math.min(window.innerHeight * 0.33, 180);
          let id = sections[0].id;
          for (const section of sections) {
            const element = document.getElementById(section.id);
            if (element && element.getBoundingClientRect().top <= point) id = section.id;
          }
          setCurrent(id);
        },
        { rootMargin: '0px 0px -65% 0px', threshold: [0, 1] },
      );
      sections.forEach(({ id }) => {
        const element = document.getElementById(id);
        if (element) observer?.observe(element);
      });
    }
    observe();
    query.addEventListener('change', observe);
    return () => {
      observer?.disconnect();
      query.removeEventListener('change', observe);
    };
  }, []);
  return (
    <nav className="performance-nav" aria-label="Performance sections">
      {sections.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-label={'Jump to ' + label.toLowerCase()}
          aria-current={current === id ? 'location' : undefined}
          onClick={() => {
            const section = document.getElementById(id);
            section?.focus({ preventScroll: true });
            section?.scrollIntoView({ block: 'start', behavior: 'instant' });
            setCurrent(id);
          }}
        >
          <Icon aria-hidden="true" size={16} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
