export interface HelpEntry {
  title: string;
  text: string;
  terms?: string;
}
const stop = new Set(
  'a an and are as at by can do does for from how i in is it my of on or the to use using what where with'.split(
    ' ',
  ),
);
const fold = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
function words(s: string) {
  return fold(s)
    .split(' ')
    .filter((w) => w && !stop.has(w));
}
const groups = [
  ['phone', 'mobile', 'touchscreen', 'touch', 'tablet', 'iphone', 'ipad', 'android'],
  ['controller', 'hardware', 'korg', 'usb'],
  ['knob', 'fader', 'cc', 'binding', 'assignment'],
  ['download', 'export', 'deliver', 'render', 'bounce'],
  ['stem', 'stems', 'multitrack'],
  ['wave', 'wav', 'waveform'],
  ['silent', 'silence', 'mute', 'muted'],
  ['backup', 'backups', 'bundle', 'portable'],
  ['sequencer', 'arrangement', 'arrange'],
  ['preset', 'patch', 'presets', 'sounds'],
  ['gesture', 'automation', 'envelope'],
  ['rhythm', 'drums', 'beat'],
  ['timing', 'warp', 'align'],
  ['meter', 'signature'],
  ['receipt', 'reopen', 'retrieve', 'recover'],
  ['frequency', 'fm', 'modulator'],
  ['aftertouch', 'pressure'],
  ['polyphony', 'polyphonic', 'voices'],
  ['keyboard', 'keys', 'piano'],
];
const aliases = new Map<string, string[]>();
for (const group of groups) for (const term of group) aliases.set(term, group);
const singular = (term: string) =>
  term.length > 4 && term.endsWith('s') ? term.slice(0, -1) : term;

export function helpResults<T>(
  values: readonly T[],
  query: string,
  entry: (value: T) => HelpEntry,
): T[] {
  const tokens = [...new Set(words(query))].slice(0, 16);
  if (!tokens.length) return [...values];
  const phrase = ' ' + fold(query) + ' ';
  const result: { item: T; score: number }[] = [];
  for (const item of values) {
    const { title, text, terms = '' } = entry(item);
    const fields = [title, terms, text].map((value) => {
      const folded = ' ' + fold(value) + ' ';
      return { phrase: folded, vocabulary: new Set(words(value).map(singular)) };
    });
    let score = 0;
    for (const word of tokens) {
      const variants = aliases.get(word) ?? [];
      let match = 0;
      for (const [index, field] of fields.entries()) {
        const weight = [12, 8, 3][index];
        if (field.vocabulary.has(singular(word))) match = Math.max(match, weight);
        else if (variants.some((v) => field.vocabulary.has(singular(v))))
          match = Math.max(match, weight / 3);
        else if (word.length >= 3 && [...field.vocabulary].some((w) => w.startsWith(word)))
          match = Math.max(match, weight / 2);
      }
      if (!match) {
        score = 0;
        break;
      }
      score += match;
    }
    if (score) {
      for (const [index, field] of fields.entries())
        if (field.phrase.includes(phrase)) score += [64, 36, 9][index];
      result.push({ item, score });
    }
  }
  return result.sort((a, b) => b.score - a.score).map((x) => x.item);
}

export const CHAPTER_TERMS: Readonly<Record<string, string>> = {
  'Play, capture and export an idea': 'focused instrument getting started play capture phrase sketch WAV MIDI export first note',
  'Save and reopen a sketch': 'sketch save reopen portable JSON backup recovery instrument idea',
  'Take an idea into another music app': 'handoff export phrase WAV MIDI sketch JSON other DAW editable notes audio',
  'Continue an existing Studio or Timeline project': 'legacy workspace existing song project compatibility Studio Timeline bundle reopen',
  'Transpose several melodic clips together': 'batch edit MIDI notes across multiple clips transpose semitones octave velocity dynamics note range multi-clip lead harmony',
  'Copy, cut and paste a passage': 'song time clipboard reuse move copy cut paste insert range tracks selection chorus rearrange cursor export import portable passage between projects WAV recording download',
  'Insert, duplicate and delete song time': 'ripple arrangement time range selection chorus cut shorten move silence audio MIDI undo across all tracks',
  'Audition an individual Timeline take': 'scrub take lanes preview listen clip source cursor beat muted comp alternate audio file time offset',
  'Shape a track with the parametric EQ': 'parametric equalizer eight band stereo EQ bell notch high pass low pass shelves resonance Q frequency response cut boost spectrum filter bandwidth',
  'Move a recording between speakers': 'clip pan envelope stereo panning left right center balance automation source seconds spatial sweep breakpoints pan law',
  'Shape the volume of a recording': 'gain envelope breakpoint volume fade ramp hold linear clip automation take comp batch volume multi-clip fades edit multiple clips cross-track selection',
  'Transfer a WAV and its collection tags': 'recording backup restore move devices chromatake named collection original wav download audio',
  'Collect sounds and demos for a set': 'tag label categorize favourites favorites organize set list collection library backup',
  'Hear desktop effects on several Studio tracks':
    'VST3 AU Audio Unit live native track effects monitoring rack parallel mixer insert plugin plug-in per-track independent channels CHOW Tape wet dry bypass latency delay compensation PDC round trip missed blocks local companion buffer underrun Record WAV real time realtime print render stems restore recall',
  'Print a desktop plug-in to a WAV': 'VST3 VST AU Audio Unit native plugin insert chain companion local offline print freeze render Dexed',
  'Convert a drum recording to an editable clip': 'audio to drums drum transcription convert WAV recording MIDI kick snare hi hat acoustic breakbeat transient detection correct hits velocity editable groove loop stems',
  'Borrow the timing of a drum recording': 'groove extract swing timing humanize velocity attacks audio WAV breakbeat pocket drums accents',
  'Score a reference video': 'movie film sync picture score soundtrack frame timecode video MP4 WebM MKV FFmpeg',

  'Find, rename and download recordings': 'recordings library older takes archive history locate saved files preview WAV download search rename recording recording levels loudness mastering meter integrated LUFS true peak dBTP sample peak',
  'Open and download an instrument sample pack': 'factory library acoustic sampled upright piano pizzicato double bass drum kit GM kick snare hi hat SFZ zip downloadable packs offline sampler instrument instrumentals license credits WAV',
  'Play and remix a complete demo song': 'Last Train Through Lehi The Long Way Back real song instrumental arrangement remix demo track song tutorial acoustic performances guitar bass sample pack walkthrough play song WAV export',
  'Turn a sample into a granular texture': 'grain granular sampler instrument freeze texture sound design position spray density overlap length pitch independent transposition MIDI pads playback render WAV',
  'Build a sample instrument': 'multisample multisampler user instrument author sampling WAV key zones map root velocity layers alternate takes round robin portable stack simultaneous layers sustain continuous loop release tail',
  'Play recorded instruments': 'sampled multisample multilayer guitar steel string acoustic velocity dynamics round robin alternate take multisampling soft hard recordings Session Steel',
  'Arrange MIDI clips and audio on one ruler': 'mixed arrangement shared ruler timeline region place audio MIDI clip move drag trim duplicate split source notes transport song locator cue marker jump',
  'Make a first song': 'getting started beginner compose first song desktop',
  'Play and save a take on a phone':
    'phone mobile iphone ipad android touch one finger download audio share wav',
  'Find a missing recording or silent output':
    'troubleshooting no sound silent cannot hear output headphones mute blank waveform zero missing download lost download download missing failed download missing WAV lost WAV where is my wav recording blocked denied disconnected stuck frozen',
  'Read the tuner and spectrum': 'tuner chromatic cents intonation flat sharp reference A4 frequency hertz harmonics spectral analyzer analyser FFT frequency spectrum tune pitch detection',
  'Choose a field view while playing':
    'ribbons pitch map oscilloscope waveform energy pitch color velocity visual stage',
  'Connect a keyboard or Korg controller':
    'midi learn usb din Korg hardware assign bind knob cc pickup inversion permission denied no device',
  'Record a phrase or recover the last take':
    'forgot to record retrospective recover last take overdub loop',
  'Import aligned WAV stems or separate one recording': 'source separation split demix isolate vocals karaoke instrumental bass drums multitrack remix desktop offline',
  'Import a multitrack MIDI song': 'SMF .mid .als .alc Ableton Live Set Arrangement View saved Live Clip audio stems source tempo locators import example demo song DAW General MIDI',
  'Build a Studio arrangement':
    'session clip launcher levels channel strip compressor eq mixer soundcheck',
  'Choose an export and back up the session':
    'file backup bundle separate tracks stems mixdown bounce render wav mp3 download recover project',
  'Assemble a comp and align its timing':
    'comping take lanes punch timing time stretch warp markers',
  'Tune the keyboard with Scala': 'microtonal scl kbm key map keyboard mapping temperament tuning reference cents unmapped silent degree',
  'Mix a drum track against a melody': 'gain pan mono stereo width equalizer eq stem mixdown level',
};
export const LESSON_TERMS: Readonly<Record<string, string>> = {
  'focused-handoff': 'sketch save backup portable phrase WAV MIDI export handoff editable notes audio JSON',
  'stereo-sample-instrument': 'stereo WAV multisample sampler left right zone round robin velocity layer root loop',
  'insert-alignment': 'latency compensation PDC timing alignment delay group native frozen range export',
  'process-a-drum-pad': 'per pad drum sample effect chain rack compressor delay reverb processing choke tails',
  'four-operator-fm': 'FM4 four operator carriers modulators algorithm ratio feedback envelopes bell electric piano synthesis',
  'parallel-effects': 'parallel rack dry wet branch chain nested effects processing',
  'map-rack-macros': 'macro map parameters inverse range performance controller rack automation',
  'rack-macro-variations': 'snapshot rack macro variation recall preset sound switch',
  'persistent-clip-grooves': 'live groove pool swing timing velocity quantization shared assignment non destructive commit',
  'native-independent-chains': 'native VST3 AU plugin plug-in independent chain per track companion monitor',
  'native-portable-programs': 'native vendor program state snapshot save reopen plugin project portable print',
  'native-parameter-movement': 'native VST parameter automation hold linear sample timing companion',
  'monitor-a-recording': 'input monitoring microphone line headphones dry capture processed listening',
  'timeline-channel-devices': 'recorded audio effects channel processing insert timeline WAV',
  'perform-clip-launches': 'session gate trigger retrigger toggle quantization launch grid legato follow actions probability random seed',
  'record-live-mix': 'record automation live fader gesture write latch touch mixer level pan send return undo capture',
  'shape-track-effects': 'audio insert serial chain filter cutoff resonance saturation drive auto pan tremolo motion tempo bypass reorder',
  'transfer-recording-collection': 'chromatake backup move transfer restore recording collections labels tag download audio',
  'shape-a-drum-pad': 'drum rack pad pan stereo left right cutoff resonance low pass snare sample tone',
  'punch-a-take': 'punch in out replace middle microphone redo passage overdub recording automatic stop',
  'song-time-clipboard': 'copy cut paste song clipboard time section beat cursor move independent destination',
  'edit-whole-song-time': 'ripple whole arrangement insert silence duplicate delete time all tracks MIDI audio range chorus',
  'mpe-fingerboard': 'mpe per note multidimensional polyphonic expression independent slide bend pressure',
  'build-midi-device': 'programmable custom MIDI workshop device graph generator editor chord harmonizer voicing scale chromatic remap root map mute random pitch seed chance',
  'phone-first-wav':
    'phone mobile touch iphone ipad android one finger share download audio clip save wav',
  'build-user-instrument': 'sampler sample instrument build author create recordings import WAV files keymap root keyboard zone mapping velocity layer round robin',
  'multisample-dynamics': 'recorded acoustic guitar steel string velocity layers multisample dynamics attacks round robin Session Steel',
  'controller-expression': 'midi learn korg usb knob cc pickup physical binding assignment fader',
  'hardware-midi': 'Korg USB connect keyboard permission no device',
  'pattern-to-song': 'blank song songwriting make beats drums arpeggio arrangement from scratch',
  'mix-and-deliver': 'stem mixdown equalizer EQ compression pan gain print isolated track',
  'automate-phrase': 'draw controller lane control changes mod wheel automation',
  'fm-articulation': 'FM frequency modulation ratio timbre bell mallet release decay sound design',
  'recall-take': 'forgot to record lost melody retrospective capture',
  'timeline-comp': 'comping takes lanes punch edit vocal performance crop sample raw source selection export WAV',
  'timeline-warp': 'stretch audio tempo warp markers',
  'studio-midi-song': 'SMF file .mid demo songs multitrack import',
  'save-project': 'backup portable project recovery bundle JSON',
  'record-wav': 'audio export recording recorder WAV',
};
