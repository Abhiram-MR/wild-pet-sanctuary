import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { RotateCcw } from 'lucide-react';
import { SanctuaryAudio } from './audio/SanctuaryAudio';
import { ControlDock } from './components/ControlDock';
import { DiscoveryToast } from './components/DiscoveryToast';
import { FieldJournal } from './components/FieldJournal';
import { FloatingHoverLabel } from './components/FloatingHoverLabel';
import { TopBar } from './components/TopBar';
import { prewarmCoatSwatches, useSanctuary } from './components/shared';
import { SanctuaryEngine } from './engine/SanctuaryEngine';

interface Live { engine: SanctuaryEngine; audio: SanctuaryAudio }

export default function App() {
  const host = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let engine: SanctuaryEngine;
    try {
      engine = new SanctuaryEngine(host.current!);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    // Audio lives and dies with the engine (StrictMode double-mounts create and dispose both together).
    const audio = new SanctuaryAudio(engine);
    setLive({ engine, audio });
    if (import.meta.env.DEV) (window as unknown as { sanctuary?: SanctuaryEngine }).sanctuary = engine;
    const cancelWarm = prewarmCoatSwatches(
      engine.getAnimalsSummary().map((a) => ({ speciesId: a.speciesId, coatIndex: a.coatIndex })),
    );
    return () => {
      cancelWarm();
      audio.dispose();
      engine.dispose();
      setLive(null);
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <main className="fixed inset-0 select-none">
        <div ref={host} className="absolute inset-0" />
        <AnimatePresence>
          {!live && !error && (
            <motion.div
              key="veil"
              aria-hidden
              initial={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              className="pointer-events-none absolute inset-0 z-30 bg-surface"
            />
          )}
        </AnimatePresence>
        {live && <Hud {...live} />}
        {error && (
          <div role="alert" className="chrome-panel absolute inset-x-4 top-1/3 z-30 mx-auto max-w-md rounded-3xl p-6 text-center">
            <h1 className="font-display text-xl font-semibold">Sanctuary unavailable</h1>
            <p className="mt-2 text-sm leading-relaxed text-ink/75">
              This 3D sanctuary needs WebGL 2 hardware acceleration to render. Enable WebGL in your browser settings or reload the page.
            </p>
            <p className="mt-2 font-mono text-xs text-ink/60">{error}</p>
            <button
              onClick={() => window.location.reload()}
              className="mt-4 inline-flex h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent"
            >
              <RotateCcw className="size-4" strokeWidth={2} aria-hidden /> Reload sanctuary
            </button>
          </div>
        )}
      </main>
    </MotionConfig>
  );
}

function Hud({ engine, audio }: Live) {
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalFocusSpecies, setJournalFocusSpecies] = useState<string | null>(null);
  const [soundOn, setSoundOn] = useState(audio.enabled);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const lighting = useSanctuary(engine, (s) => s.lightingMode);

  const toggleSound = useCallback(() => {
    const next = !audio.enabled;
    const ok = audio.setEnabled(next);
    setSoundOn(ok);
    if (next && !ok) {
      setAudioNotice('Comfort audio is unavailable in this browser.');
    } else {
      setAudioNotice(null);
    }
  }, [audio]);

  const openJournal = useCallback((speciesId?: string) => {
    setJournalFocusSpecies(speciesId ?? null);
    setJournalOpen(true);
  }, []);

  // Chrome follows the sky: moonlight swaps every token on the root.
  useEffect(() => {
    const night = lighting === 'moonlight';
    document.documentElement.dataset.theme = night ? 'moonlight' : 'day';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', night ? '#17202B' : '#F5EFE4');
  }, [lighting]);

  // Global J (Field Journal) and M (Comfort sounds) shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.code === 'KeyJ') {
        e.preventDefault();
        setJournalOpen((o) => {
          if (o) setJournalFocusSpecies(null);
          return !o;
        });
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        toggleSound();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleSound]);

  useEffect(() => {
    if (!audioNotice) return;
    const t = setTimeout(() => setAudioNotice(null), 3500);
    return () => clearTimeout(t);
  }, [audioNotice]);

  return (
    <>
      <TopBar
        engine={engine}
        soundOn={soundOn}
        onToggleSound={toggleSound}
        journalOpen={journalOpen}
        onOpenJournal={() => openJournal()}
      />
      <FloatingHoverLabel engine={engine} />
      <DiscoveryToast engine={engine} onOpenJournal={openJournal} />
      <ControlDock engine={engine} />
      <FieldJournal
        engine={engine}
        open={journalOpen}
        focusSpeciesId={journalFocusSpecies}
        onClose={() => {
          setJournalOpen(false);
          setJournalFocusSpecies(null);
        }}
      />
      <span role="status" aria-live="polite" className="sr-only">{audioNotice ?? ''}</span>
    </>
  );
}
