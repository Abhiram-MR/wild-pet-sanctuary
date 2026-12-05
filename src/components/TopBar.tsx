import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { BookOpen, Maximize2, Minimize2, Moon, Sun, Sunset, Volume2, VolumeX } from 'lucide-react';
import { BIOMES } from '../data/species';
import type { LightingMode, SanctuaryController } from '../engine/types';
import { COMPASS_SPRING, SOFT_SPRING, SPRING, TOTAL_SPECIES, useSanctuary } from './shared';

const LIGHTING: { mode: LightingMode; label: string; aria: string; Icon: typeof Sun }[] = [
  { mode: 'daylight', label: 'Sun', aria: 'Daylight', Icon: Sun },
  { mode: 'golden', label: 'Golden', aria: 'Golden hour', Icon: Sunset },
  { mode: 'moonlight', label: 'Moon', aria: 'Moonlight', Icon: Moon },
];
const NEEDLE_DEG: Record<string, number> = { N: 0, E: 90, S: 180, W: 270 };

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
  const isPetting = useSanctuary(engine, (s) => !!s.selectedAnimal?.isPetting);
  const bliss = useSanctuary(engine, (s) => s.selectedAnimal?.bliss ?? 0);
  const { bearing, name } = BIOMES[biome];

  // Shortest-path cumulative rotation so the magnetic compass needle never spins 270deg backward.
  const angleRef = useRef(NEEDLE_DEG[bearing] ?? 180);
  const [needleAngle, setNeedleAngle] = useState(angleRef.current);
  useEffect(() => {
    const target = NEEDLE_DEG[bearing] ?? 0;
    const curMod = ((angleRef.current % 360) + 360) % 360;
    const delta = ((target - curMod + 540) % 360) - 180;
    if (delta !== 0) {
      angleRef.current += delta;
      setNeedleAngle(angleRef.current);
    }
  }, [bearing]);

  // One-time subtle sound discovery nudge when bliss climbs while muted.
  const nudgedRef = useRef(false);
  const [soundNudge, setSoundNudge] = useState(false);
  useEffect(() => {
    if (soundOn) {
      setSoundNudge(false);
      nudgedRef.current = true;
      return;
    }
    if (!nudgedRef.current && bliss > 0.35) {
      nudgedRef.current = true;
      setSoundNudge(true);
    }
  }, [bliss, soundOn]);
  useEffect(() => {
    if (!soundNudge) return;
    const t = setTimeout(() => setSoundNudge(false), 4500);
    return () => clearTimeout(t);
  }, [soundNudge]);

  const lightBtns = useRef<(HTMLButtonElement | null)[]>([]);
  const onLightKey = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    const cur = LIGHTING.findIndex((l) => l.mode === lighting);
    const next = (cur + d + LIGHTING.length) % LIGHTING.length;
    engine.setLightingMode(LIGHTING[next].mode);
    lightBtns.current[next]?.focus();
  };

  return (
    <header className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-1.5 px-2.5 pt-[max(env(safe-area-inset-top),0.75rem)] sm:gap-2 sm:px-4 sm:pt-4">
      <div className="chrome-pill chrome-fade pointer-events-auto flex min-w-0 items-center gap-2 rounded-full py-1 pr-3 pl-1 sm:gap-2.5 sm:py-1.5 sm:pr-4 sm:pl-1.5">
        <Emblem />
        <div className="min-w-0 leading-tight">
          <h1 className="hidden font-display text-[15px] font-semibold tracking-tight sm:block">Wild Pet Sanctuary</h1>
          <p className="flex items-center gap-1.5 text-[13px] text-ink/75">
            <motion.span aria-hidden animate={{ rotate: needleAngle }} transition={COMPASS_SPRING} className="inline-flex">
              <CompassNeedle />
            </motion.span>
            <span className="font-mono tabular-nums">{bearing}</span>
            <span aria-hidden className="hidden sm:inline">·</span>
            <span className="sr-only sm:not-sr-only sm:truncate">{name}</span>
          </p>
        </div>
      </div>

      <div className="pointer-events-auto flex shrink-0 items-center gap-1 sm:gap-1.5">
        <div
          role="radiogroup"
          aria-label="Time of day"
          onKeyDown={onLightKey}
          className="chrome-pill chrome-fade flex rounded-full p-0.5 sm:p-1"
        >
          {LIGHTING.map(({ mode, label, aria, Icon }, idx) => {
            const on = lighting === mode;
            return (
              <button
                key={mode}
                ref={(el) => { lightBtns.current[idx] = el; }}
                role="radio"
                aria-checked={on}
                aria-label={aria}
                title={aria}
                tabIndex={on ? 0 : -1}
                onClick={() => engine.setLightingMode(mode)}
                className={`relative flex h-9 items-center gap-1.5 rounded-full px-2 text-sm font-semibold transition-colors sm:h-8 sm:px-2.5 ${on ? 'text-surface' : 'text-ink/75 hover:text-ink'}`}
              >
                {on && <motion.span layoutId="lighting-indicator" transition={SPRING} className="absolute inset-0 rounded-full bg-ink" />}
                <Icon className="relative size-4" strokeWidth={2} aria-hidden />
                <span className="relative hidden md:inline">{label}</span>
              </button>
            );
          })}
        </div>

        <div className="relative">
          <motion.button
            layout
            transition={SPRING}
            aria-pressed={soundOn}
            aria-label={soundOn ? 'Mute comfort sounds (M)' : 'Enable comfort sounds (M)'}
            title={soundOn ? 'Mute comfort sounds (M)' : 'Hear purrs & breeze (M)'}
            onClick={onToggleSound}
            className={`chrome-pill chrome-fade flex h-10 items-center gap-1.5 rounded-full px-2.5 sm:px-3 ${soundNudge ? 'ring-2 ring-accent' : ''}`}
          >
            <motion.span layout="position" className="inline-flex">
              {soundOn ? <Volume2 className="size-4" strokeWidth={2} /> : <VolumeX className="size-4 text-ink/75" strokeWidth={2} />}
            </motion.span>
            <AnimatePresence initial={false} mode="popLayout">
              {soundOn && (
                <motion.span
                  key="eq"
                  aria-hidden
                  initial={{ opacity: 0, scaleX: 0 }}
                  animate={{ opacity: 1, scaleX: 1 }}
                  exit={{ opacity: 0, scaleX: 0 }}
                  transition={SOFT_SPRING}
                  style={{ originX: 0 }}
                  className="flex h-3 items-end gap-[2px]"
                >
                  {[0, 1, 2].map((i) => (
                    <span key={i} className={`sound-bar block h-full w-[3px] rounded-full bg-accent ${isPetting ? 'sound-bar-live' : ''}`} />
                  ))}
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>

          <AnimatePresence>
            {soundNudge && (
              <motion.span
                key="nudge"
                role="status"
                initial={{ opacity: 0, y: -4, scale: 0.94 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -2, scale: 0.96 }}
                transition={SOFT_SPRING}
                className="pointer-events-none absolute top-full right-0 mt-1.5 rounded-full bg-ink px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-surface"
              >
                Hear purrs &amp; breeze
              </motion.span>
            )}
          </AnimatePresence>
        </div>

        <button
          aria-haspopup="dialog"
          aria-expanded={journalOpen}
          aria-label={`Field Journal, ${met} of ${TOTAL_SPECIES} met`}
          title="Field Journal (J)"
          onClick={onOpenJournal}
          className="chrome-pill chrome-fade flex h-10 items-center gap-1.5 rounded-full px-2.5 text-sm font-semibold sm:gap-2 sm:px-3"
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
      title={full ? 'Exit fullscreen' : 'Fullscreen'}
      onClick={toggle}
      className="chrome-pill chrome-fade hidden size-10 place-items-center rounded-full sm:grid"
    >
      {full ? <Minimize2 className="size-4" strokeWidth={2} /> : <Maximize2 className="size-4" strokeWidth={2} />}
    </button>
  );
}

/** True 12-o'clock Herbarium compass needle: North tip accented in terracotta/amber. */
function CompassNeedle() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity={0.55} />
      <polygon points="8,2.6 9.8,8 6.2,8" fill="var(--accent)" />
      <polygon points="8,13.4 9.8,8 6.2,8" fill="currentColor" fillOpacity={0.45} />
    </svg>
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
