import { useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { SanctuaryAudio } from './audio/SanctuaryAudio';
import { ControlDock } from './components/ControlDock';
import { DiscoveryToast } from './components/DiscoveryToast';
import { FieldJournal } from './components/FieldJournal';
import { FloatingHoverLabel } from './components/FloatingHoverLabel';
import { TopBar } from './components/TopBar';
import { useSanctuary } from './components/shared';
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
    return () => {
      audio.dispose();
      engine.dispose();
      setLive(null);
    };
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <main className="fixed inset-0 select-none">
        <div ref={host} className="absolute inset-0" />
        {live && <Hud {...live} />}
        {error && (
          <p role="alert" className="chrome-panel absolute inset-x-4 top-1/3 mx-auto max-w-md rounded-2xl p-6 text-center">
            This sanctuary needs WebGL 2 to bloom. ({error})
          </p>
        )}
      </main>
    </MotionConfig>
  );
}

function Hud({ engine, audio }: Live) {
  const [journalOpen, setJournalOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(audio.enabled);
  const lighting = useSanctuary(engine, (s) => s.lightingMode);

  // Chrome follows the sky: moonlight swaps every token on the root.
  useEffect(() => {
    const night = lighting === 'moonlight';
    document.documentElement.dataset.theme = night ? 'moonlight' : 'day';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', night ? '#17202B' : '#F5EFE4');
  }, [lighting]);

  return (
    <>
      <TopBar
        engine={engine}
        soundOn={soundOn}
        onToggleSound={() => setSoundOn(audio.setEnabled(!audio.enabled))}
        journalOpen={journalOpen}
        onOpenJournal={() => setJournalOpen(true)}
      />
      <FloatingHoverLabel engine={engine} />
      <DiscoveryToast engine={engine} />
      <ControlDock engine={engine} />
      <FieldJournal engine={engine} open={journalOpen} onClose={() => setJournalOpen(false)} />
    </>
  );
}
