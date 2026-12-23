"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/** One block of a script. The label (e.g. "Hook" or "0:00 — Opening") shows as a
 * small cue above the text so you know where you are, and hides with "Cues". */
export interface PromptSection {
  label?: string;
  text: string;
}

// Lines in [brackets] (including [NEEDS ...] placeholders) or starting with
// "On screen:" are directions, not words to say, so they render as small cues.
const CUE_LINE = /^\s*(\[.*\]|on screen:.*)\s*$/i;

const store = {
  get(key: string) {
    try {
      return localStorage.getItem(`tp_${key}`);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(`tp_${key}`, value);
    } catch {
      // Private mode or storage full: settings just won't be remembered.
    }
  },
};

function storedNumber(key: string, fallback: number, min: number, max: number) {
  const n = Number(store.get(key));
  return Number.isFinite(n) && n >= min && n <= max && store.get(key) !== null ? n : fallback;
}

const SPEED = { min: 10, max: 200, step: 5, fallback: 60 };
const SIZE = { min: 24, max: 120, step: 4, fallback: 56 };

/** A small button that opens the given script in a full-screen teleprompter. */
export function TeleprompterButton({
  title,
  sections,
  className,
}: {
  title: string;
  sections: PromptSection[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const empty = sections.every((s) => !s.text.trim());
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          // Cards that collapse on click shouldn't also toggle.
          e.stopPropagation();
          setOpen(true);
        }}
        disabled={empty}
        title={empty ? "This script is empty" : "Read this script on a full-screen teleprompter"}
        className={
          className ??
          "inline-flex items-center gap-1 rounded-lg border border-orange-400 px-3 py-1 text-xs font-semibold text-orange-700 hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-40 dark:text-orange-300"
        }
      >
        <span aria-hidden>▶</span> Teleprompter
      </button>
      {open && <Teleprompter title={title} sections={sections} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Full-screen scrolling reader: 3-second countdown, adjustable speed and text
 * size, mirror mode for teleprompter glass, hideable cues and keyboard controls. */
export function Teleprompter({
  title,
  sections,
  onClose,
}: {
  title: string;
  sections: PromptSection[];
  onClose: () => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const posRef = useRef(0);
  const [mounted, setMounted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [speed, setSpeed] = useState(SPEED.fallback);
  const [size, setSize] = useState(SIZE.fallback);
  const [mirror, setMirror] = useState(false);
  const [showCues, setShowCues] = useState(true);
  const [canFullscreen, setCanFullscreen] = useState(false);
  const speedRef = useRef(speed);
  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  // Load saved settings and lock the page behind the overlay while it's open.
  useEffect(() => {
    Promise.resolve().then(() => {
      setSpeed(storedNumber("speed", SPEED.fallback, SPEED.min, SPEED.max));
      setSize(storedNumber("size", SIZE.fallback, SIZE.min, SIZE.max));
      setMirror(store.get("mirror") === "1");
      setCanFullscreen(Boolean(document.fullscreenEnabled));
      setMounted(true);
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  const pause = useCallback(() => {
    setPlaying(false);
    setCount(null);
  }, []);

  // Countdown: 3, 2, 1, then scroll.
  useEffect(() => {
    if (count === null) return;
    const t = setTimeout(() => {
      if (count > 1) setCount(count - 1);
      else {
        setCount(null);
        posRef.current = viewRef.current?.scrollTop ?? 0;
        setPlaying(true);
      }
    }, 1000);
    return () => clearTimeout(t);
  }, [count]);

  // Scroll loop while playing.
  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let last = performance.now();
    // Where the loop last left the scroll. If it's somewhere else now, you
    // scrolled by hand, so carry on from there instead of jumping back.
    let lastSet = viewRef.current?.scrollTop ?? 0;
    const tick = (now: number) => {
      const view = viewRef.current;
      if (!view) return;
      if (Math.abs(view.scrollTop - lastSet) > 1) posRef.current = view.scrollTop;
      posRef.current += speedRef.current * (Math.min(now - last, 100) / 1000);
      last = now;
      view.scrollTop = posRef.current;
      lastSet = view.scrollTop;
      if (view.scrollTop + view.clientHeight >= view.scrollHeight - 2) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const toggle = useCallback(() => {
    if (playing || count !== null) pause();
    else setCount(3);
  }, [playing, count, pause]);

  const restart = useCallback(() => {
    pause();
    posRef.current = 0;
    if (viewRef.current) viewRef.current.scrollTop = 0;
  }, [pause]);

  const changeSpeed = useCallback((value: number) => {
    const v = Math.min(SPEED.max, Math.max(SPEED.min, value));
    setSpeed(v);
    store.set("speed", String(v));
  }, []);

  const changeSize = useCallback((value: number) => {
    const v = Math.min(SIZE.max, Math.max(SIZE.min, value));
    setSize(v);
    store.set("size", String(v));
  }, []);

  const toggleMirror = useCallback(() => {
    setMirror((m) => {
      store.set("mirror", m ? "0" : "1");
      return !m;
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    const action = document.fullscreenElement ? document.exitFullscreen() : rootRef.current?.requestFullscreen();
    action?.catch(() => {});
  }, []);

  const close = useCallback(() => {
    pause();
    onClose();
  }, [pause, onClose]);

  // Keyboard: Space play/pause, Up/Down speed, Left/Right size, R restart,
  // M mirror, C cues, F full screen, Esc close.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const actions: Record<string, () => void> = {
        " ": toggle,
        arrowup: () => changeSpeed(speed + SPEED.step),
        arrowdown: () => changeSpeed(speed - SPEED.step),
        arrowright: () => changeSize(size + SIZE.step),
        arrowleft: () => changeSize(size - SIZE.step),
        r: restart,
        m: toggleMirror,
        c: () => setShowCues((v) => !v),
        f: toggleFullscreen,
        escape: close,
      };
      const act = actions[e.key.toLowerCase()];
      if (act) {
        e.preventDefault();
        act();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, changeSpeed, changeSize, speed, size, restart, toggleMirror, toggleFullscreen, close]);

  if (!mounted) return null;

  const btn = "rounded-lg border border-neutral-600 bg-neutral-800 px-3 py-2 text-sm text-neutral-100 hover:border-orange-400";

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Teleprompter: ${title}`}
      className="fixed inset-0 z-[100] flex flex-col bg-black text-neutral-50"
    >
      <div className="flex items-center justify-between gap-3 border-b border-neutral-800 px-4 py-2 text-sm">
        <span className="truncate font-semibold text-orange-400">{title}</span>
        <button type="button" onClick={close} className="rounded px-2 py-1 text-neutral-300 hover:bg-neutral-800" aria-label="Close teleprompter">
          ✕ Close
        </button>
      </div>

      <div className="relative flex-1 overflow-hidden">
        <div
          ref={viewRef}
          onClick={toggle}
          className="h-full cursor-pointer overflow-y-auto"
        >
          <div
            className="mx-auto max-w-[1100px] px-[6vw] pb-[70vh] pt-[40vh] font-semibold leading-normal"
            style={{ fontSize: size, transform: mirror ? "scaleX(-1)" : undefined, overflowWrap: "break-word" }}
          >
            {sections.map((section, si) => (
              <div key={si} className="mb-[1em]">
                {section.label && showCues && (
                  <div className="text-[0.4em] font-bold uppercase tracking-wide text-orange-400">{section.label}</div>
                )}
                {section.text.split("\n").map((line, li) => {
                  const cue = CUE_LINE.test(line);
                  if (cue && !showCues) return null;
                  return (
                    <div key={li} className={cue ? "text-[0.55em] font-normal text-sky-300" : undefined}>
                      {line || "\u00a0"}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        {/* Reading line: keep your eyes here. */}
        <div className="pointer-events-none absolute inset-x-0 top-[35%] border-t-2 border-orange-400/40" />
        {count !== null && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/60 text-[30vh] font-extrabold text-orange-400">
            {count}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-center gap-2 border-t border-neutral-800 bg-neutral-900 px-3 py-2 sm:gap-3">
        <button type="button" onClick={toggle} className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-bold text-black hover:bg-orange-400">
          {playing || count !== null ? "Pause" : "Play"}
        </button>
        <button type="button" onClick={restart} className={btn}>
          Restart
        </button>
        <label className="flex items-center gap-2 text-sm">
          Speed
          <input type="range" min={SPEED.min} max={SPEED.max} value={speed} onChange={(e) => changeSpeed(Number(e.target.value))} className="w-24 accent-orange-500 sm:w-32" />
        </label>
        <label className="flex items-center gap-2 text-sm">
          Size
          <input type="range" min={SIZE.min} max={SIZE.max} value={size} onChange={(e) => changeSize(Number(e.target.value))} className="w-24 accent-orange-500 sm:w-32" />
        </label>
        <button type="button" onClick={toggleMirror} aria-pressed={mirror} className={`${btn} ${mirror ? "border-orange-400 text-orange-300" : ""}`}>
          Mirror
        </button>
        <button type="button" onClick={() => setShowCues((v) => !v)} aria-pressed={showCues} className={`${btn} ${showCues ? "border-orange-400 text-orange-300" : ""}`}>
          Cues
        </button>
        {canFullscreen && (
          <button type="button" onClick={toggleFullscreen} className={btn}>
            Full screen
          </button>
        )}
      </div>
      <p className="hidden bg-neutral-900 pb-2 text-center text-xs text-neutral-500 md:block">
        Tap the text or press Space to play or pause · Up/Down speed · Left/Right size · R restart · M mirror · C cues · F full screen · Esc close
      </p>
    </div>,
    document.body,
  );
}
