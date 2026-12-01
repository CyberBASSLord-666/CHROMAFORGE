import { lazy, memo, useState } from 'react';
import { ChevronDown, PencilLine } from 'lucide-react';
import type { Groove } from '../loop/groove';
import type { SynthEngine } from '../audio';
import type { Patch } from '../model/types';
import type { PhraseLooper } from '../loop/PhraseLooper';
import { OptionalPanelBoundary } from '../ui/OptionalPanelBoundary';
import './editor.css';

export type PhraseEditorProps = {
  looper: PhraseLooper;
  notify: (message: string) => void;
  grooves?: Groove[];
  onGroovesChange?: (values: Groove[]) => void;
  audio?: SynthEngine;
  patch?: Patch;
};

const EditorBody = lazy(() =>
  import('./PhraseEditorBody').then((module) => ({ default: module.PhraseEditorBody })),
);

export const PhraseEditor = memo(function PhraseEditor(props: PhraseEditorProps) {
  const [open, setOpen] = useState(false);
  return (
    <details className="phrase-editor" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <PencilLine size={17} />
        <strong>Phrase editor</strong>
        <span>Piano roll / automation</span>
        <ChevronDown size={15} />
      </summary>
      {open && (
        <OptionalPanelBoundary name="Phrase editor">
          <EditorBody {...props} />
        </OptionalPanelBoundary>
      )}
    </details>
  );
});
