import { useEffect, useMemo, useRef, useState } from 'react';
import { activeLineIndex, lineProgress, parseLrc, wordProgress, type LrcLine } from '../lrc';
import type { QueueItem, Song } from '../types';
import { api } from '../api';
import { QrJoin } from './QrJoin';

interface Props {
  song: Song | null;
  item: QueueItem | null;
  upNext: { singer: string; title: string } | null;
  onEnded: () => void;
  onNext: () => void;
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function Line({ line, t, current }: { line: LrcLine; t: number; current: boolean }) {
  if (!current) return <div className="lyric">{line.text || ' '}</div>;
  if (line.words) {
    return (
      <div className="lyric is-current">
        {line.words.map((w, i) => (
          <span key={i} className="hl" style={{ ['--p' as string]: `${wordProgress(line, i, t) * 100}%` }}>
            {w.text}{' '}
          </span>
        ))}
      </div>
    );
  }
  return (
    <div className="lyric is-current">
      <span className="hl" style={{ ['--p' as string]: `${lineProgress(line, t) * 100}%` }}>
        {line.text}
      </span>
    </div>
  );
}

export function Stage({ song, item, upNext, onEnded, onNext }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [t, setT] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [volume, setVolume] = useState(0.9);

  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(song?.offset ?? 0), [song?.id]);

  // Verschuiving aanpassen en na korte pauze bewaren bij het nummer
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const nudge = (delta: number) => {
    setOffset((o) => {
      const next = Math.round((o + delta) * 10) / 10;
      clearTimeout(saveTimer.current);
      if (song) saveTimer.current = setTimeout(() => api.setOffset(song.id, next).catch(() => undefined), 600);
      return next;
    });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === '[') nudge(-0.1);
      if (e.key === ']') nudge(0.1);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  });

  const [lrc, setLrc] = useState('');
  useEffect(() => {
    setLrc('');
    if (!song) return;
    let cancelled = false;
    api.song(song.id).then((full) => !cancelled && setLrc(full.lrc)).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [song?.id, song?.lyricsStatus]);
  const lines = useMemo(() => parseLrc(lrc), [lrc]);

  // Nieuw nummer: start automatisch
  useEffect(() => {
    const a = audioRef.current;
    if (!a || !song) return;
    setT(0);
    setBlocked(false);
    a.load();
    a.play().catch(() => setBlocked(true));
  }, [song?.id, item?.id]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.volume = volume;
  }, [volume]);

  // Vloeiende lyric-tijd via requestAnimationFrame
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (audioRef.current) setT(audioRef.current.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const toggle = () => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) a.play().then(() => setBlocked(false)).catch(() => setBlocked(true));
    else a.pause();
  };

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else stageRef.current?.requestFullscreen?.();
  };

  const lt = t + offset; // tijd waarmee de tekst wordt bepaald
  const idx = activeLineIndex(lines, lt);
  const firstStart = lines[0]?.time ?? 0;
  const countdown = song && lines.length > 0 && idx === -1 ? Math.ceil(firstStart - lt) : 0;

  return (
    <div className="stage" ref={stageRef}>
      <audio
        ref={audioRef}
        src={song?.audioUrl}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={onEnded}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
      />

      {!song ? (
        <div className="stage-idle">
          <img src="/dj-jakob-logo.PNG" alt="" className="stage-logo" onError={(e) => (e.currentTarget.style.display = 'none')} />
          <h2>Wie zingt er als eerste?</h2>
          <p>Voeg een nummer toe aan de wachtrij en druk op “Volgende zanger”.</p>
          <button className="btn primary big" onClick={onNext}>
            ▶ Volgende zanger
          </button>
          <QrJoin large />
        </div>
      ) : (
        <>
          <header className="stage-head">
            <div>
              <div className="stage-singer">🎤 {item?.singer}</div>
              <div className="stage-title">
                {song.title} <span>— {song.artist}</span>
              </div>
            </div>
            <div className="stage-side">
              {upNext && (
                <div className="stage-next">
                  Hierna: <b>{upNext.singer}</b> — {upNext.title}
                </div>
              )}
              <QrJoin />
            </div>
          </header>

          <div className="lyrics">
            {lines.length === 0 ? (
              <div className="lyric is-current">
                <span className="muted">Geen meelopende songtekst voor dit nummer.</span>
              </div>
            ) : countdown > 0 ? (
              <div className="countdown">{countdown <= 5 ? countdown : '♪'}</div>
            ) : (
              [-1, 0, 1, 2].map((o) => {
                const line = lines[idx + o];
                return line ? (
                  <Line key={idx + o} line={line} t={lt} current={o === 0} />
                ) : (
                  <div key={'x' + o} className="lyric">
                    {' '}
                  </div>
                );
              })
            )}
          </div>

          {blocked && (
            <button className="btn primary big start-overlay" onClick={toggle}>
              ▶ Klik om te starten
            </button>
          )}

          <footer className="stage-controls">
            <button className="btn" onClick={toggle} aria-label={playing ? 'Pauze' : 'Afspelen'}>
              {playing ? '⏸' : '▶'}
            </button>
            <span className="time">{fmt(t)}</span>
            <input
              className="seek"
              type="range"
              min={0}
              max={duration || 0}
              step={0.1}
              value={Math.min(t, duration || 0)}
              onChange={(e) => {
                if (audioRef.current) audioRef.current.currentTime = Number(e.target.value);
              }}
            />
            <span className="time">{fmt(duration)}</span>
            <label className="vol">
              🔊
              <input type="range" min={0} max={1} step={0.05} value={volume} onChange={(e) => setVolume(Number(e.target.value))} />
            </label>
            <span className="sync" title="Sneltoetsen: [ en ]">
              Tekst
              <button className="btn" onClick={() => nudge(-0.1)} aria-label="Tekst later tonen">
                −
              </button>
              <b>{offset > 0 ? '+' : ''}{offset.toFixed(1)}s</b>
              <button className="btn" onClick={() => nudge(0.1)} aria-label="Tekst eerder tonen">
                +
              </button>
            </span>
            <button className="btn" onClick={onNext}>
              ⏭ Volgende
            </button>
            <button className="btn" onClick={fullscreen} aria-label="Volledig scherm">
              ⛶
            </button>
          </footer>
        </>
      )}
    </div>
  );
}
