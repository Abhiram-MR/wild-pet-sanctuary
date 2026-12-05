import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BookOpen, Compass, Maximize2, Minimize2, Moon, Sun, Sunset, Volume2, VolumeX } from 'lucide-react';
import { BIOMES } from '../data/species';
import type { LightingMode, SanctuaryController } from '../engine/types';
import { SPRING, TOTAL_SPECIES, useSanctuary } from './shared';

const LIGHTING: { mode: LightingMode; label: string; Icon: typeof Sun }[] = [
  { mode: 'daylight', label: 'Sun', Icon: Sun },
  { mode: 'golden', label: 'Golden', Icon: Sunset },
  { mode: 'moonlight', label: 'Moon', Icon: Moon },
];
const NEEDLE: Record<string, number> = { N: 0, E: 90, S: 180, W: 270 };

interface Props {
  engine: SanctuaryController;
  soundOn: boolean;
  onToggleSound: () => void;
  journalOpen: boolean;
  onOpenJournal: () => void;
}

export function TopBar({ engine, soundOn, onToggleSound, journalOpen, onOpenJournal }: Props) {
  const biome = useSanctuary(engine, (s) => s.activeBiome);
  const lighting = useSanctuary(engine, (s) => s.lightingMode);
  const met = useSanctuary(engine, (s) => Object.keys(s.discovered).length);
  const { bearing, name } = BIOMES[biome];

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 px-3 pt-[max(env(safe-area-inset-top),0.75rem)] sm:px-4 sm:pt-4">
      <div className="chrome-pill chrome-fade pointer-events-auto flex min-w-0 items-center gap-2.5 rounded-full py-1.5 pr-4 pl-1.5">
        <Emblem />
        <div className="min-w-0 leading-tight">
          <h1 className="hidden font-display text-[15px] font-semibold tracking-tight sm:block">Wild Pet Sanctuary</h1>
          <p className="flex items-center gap-1.5 text-[13px] text-ink/75">
            <motion.span aria-hidden animate={{ rotate: NEEDLE[bearing] ?? 0 }} transition={SPRING} className="inline-flex">
              <Compass className="size-3.5" strokeWidth={2} />
            </motion.span>
            <span className="font-mono tabular-nums">{bearing}</span>
            <span aria-hidden className="hidden sm:inline">·</span>
            <span className="sr-only sm:not-sr-only sm:truncate">{name}</span>
          </p>
        </div>
      </div>

      <div className="pointer-events-auto flex shrink-0 items-center gap-1.5">
        <div role="radiogroup" aria-label="Time of day" className="chrome-pill chrome-fade flex rounded-full p-1">
          {LIGHTING.map(({ mode, label, Icon }) => {
            const on = lighting === mode;
            return (
              <button
                key={mode}
                role="radio"
                aria-checked={on}
                aria-label={label}
                onClick={() => engine.setLightingMode(mode)}
                className={`relative flex h-8 items-center gap-1.5 rounded-full px-2.5 text-sm font-semibold transition-colors ${on ? 'text-surface' : 'text-ink/75 hover:text-ink'}`}
              >
                {on && <motion.span layoutId="lighting-indicator" transition={SPRING} className="absolute inset-0 rounded-full bg-ink" />}
                <Icon className="relative size-4" strokeWidth={2} aria-hidden />
                <span className="relative hidden md:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <motion.button
          layout
          transition={SPRING}
          aria-pressed={soundOn}
          aria-label="Comfort sounds"
          onClick={onToggleSound}
          className="chrome-pill chrome-fade flex h-10 items-center gap-1.5 rounded-full px-3"
        >
          <motion.span layout="position" className="inline-flex">
            {soundOn ? <Volume2 className="size-4" strokeWidth={2} /> : <VolumeX className="size-4 text-ink/75" strokeWidth={2} />}
          </motion.span>
          <AnimatePresence initial={false}>
            {soundOn && (
              <motion.span
                aria-hidden
                initial={{ opacity: 0, width: 0 }}
                animate={{ opacity: 1, width: 'auto' }}
                exit={{ opacity: 0, width: 0 }}
                transition={SPRING}
                className="flex h-3 items-end gap-[2px] overflow-hidden"
              >
                {[0, 1, 2].map((i) => <span key={i} className="sound-bar block h-full w-[3px] rounded-full bg-accent" />)}
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>

        <button
          aria-haspopup="dialog"
          aria-expanded={journalOpen}
          aria-label={`Field Journal, ${met} of ${TOTAL_SPECIES} met`}
          onClick={onOpenJournal}
          className="chrome-pill chrome-fade flex h-10 items-center gap-2 rounded-full px-3 text-sm font-semibold"
        >
          <BookOpen className="size-4" strokeWidth={2} aria-hidden />
          <span className="font-mono text-[13px] tabular-nums">{met}/{TOTAL_SPECIES}</span>
        </button>

        <FullscreenButton />
      </div>
    </header>
  );
}

function FullscreenButton() {
  const [full, setFull] = useState(() => typeof document !== 'undefined' && !!document.fullscreenElement);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);
  if (typeof document === 'undefined' || !document.fullscreenEnabled) return null;
  const toggle = () => {
    const p = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    p.catch(() => {});
  };
  return (
    <button
      aria-label={full ? 'Exit fullscreen' : 'Enter fullscreen'}
      aria-pressed={full}
      onClick={toggle}
      className="chrome-pill chrome-fade hidden size-10 place-items-center rounded-full sm:grid"
    >
      {full ? <Minimize2 className="size-4" strokeWidth={2} /> : <Maximize2 className="size-4" strokeWidth={2} />}
    </button>
  );
}

/** Herbarium emblem: a pressed sprig inside a specimen ring. */
function Emblem() {
  return (
    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-ink text-surface chrome-fade">
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 20V6" />
        <path d="M12 10c-3.2 0-5-1.8-5.5-4.5C9.6 5.6 11.5 7 12 10Z" fill="currentColor" fillOpacity={0.25} />
        <path d="M12 14c3.2 0 5-1.8 5.5-4.5-3.1-.1-5 1.4-5.5 4.5Z" fill="currentColor" fillOpacity={0.25} />
        <path d="M12 6c0-1.5.8-2.6 2-3" />
      </svg>
    </span>
  );
}
