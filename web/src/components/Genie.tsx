import { useId } from 'react';
import { cn } from '../lib/format.ts';

export type Mood = 'idle' | 'listening' | 'thinking' | 'searching' | 'recommending' | 'waiting' | 'celebrating' | 'tracking';
const SAYS: Record<Mood, string> = { idle: 'Genie', listening: 'Genie is listening', thinking: 'Genie is thinking', searching: 'Genie is searching menus', recommending: 'Genie has suggestions', waiting: 'Genie is waiting for your yes', celebrating: 'Genie is celebrating', tracking: 'Genie is following your order' };

/**
 * Genie is the steam rising from a bowl of hot food. The colours are fixed, so it reads the same in light and dark.
 * All motion is CSS (see `.genie` in styles.css); this only draws the parts.
 */
export function Genie({ mood = 'idle', className, decorative }: { mood?: Mood; className?: string; decorative?: boolean }) {
  const steam = useId();
  return (
    <svg viewBox="0 0 220 240" className={cn('genie w-40', className)} data-mood={mood} fill="none" stroke="#2b1710" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': SAYS[mood] })}>
      <defs><linearGradient id={steam} x1="0" y1="1" x2="0.3" y2="0"><stop offset="0" stopColor="#ff9a5c" /><stop offset="0.45" stopColor="#ffd3ae" /><stop offset="1" stopColor="#fff3e2" /></linearGradient></defs>
      <g className="mood m-tracking"><path d="M8 196h22M2 176h20M14 158h14" stroke="#e3a02a" /></g>
      <path className="wisp" d="M46 150c-10-16 12-24 2-44" stroke="#ff9a5c" strokeWidth="6" />
      <path className="wisp b" d="M176 152c-10-16 12-26 2-46" stroke="#ff9a5c" strokeWidth="6" />
      <g className="body">
        <path d="M84 184c-12-12 20-16 10-30-8-11-34-20-34-54 0-32 24-50 52-49 32 1 50 24 46 52-3 24-26 32-32 46-6 13 22 20 8 35z" fill={`url(#${steam})`} stroke="#cf5a1c" strokeWidth="4.500" />
        <path d="M104 174c-6-9 10-13 6-22M118 170c-4-6 6-10 4-17" stroke="#ff9a5c" strokeWidth="4" />
        <path d="M66 122c-13 9-28 5-29-8-1-9 9-13 13-7M156 116c13 9 29 5 30-8 1-9-9-13-13-7" stroke="#cf5a1c" strokeWidth="4.500" />
        <g className="head">
          <path d="M92 55c2-16-14-20-10-36 3-12 20-17 29-8 8 9 0 21-9 17M126 53c-6-10 4-16 2-25" stroke="#cf5a1c" strokeWidth="4.500" /><path d="M136 74c10 7 12 20 6 30" stroke="#ff9a5c" strokeWidth="4" />
          <g className="leaves"><path d="M128 30c0-13 8-21 22-21 0 14-8 22-22 21z" fill="#3f9a56" stroke="#1f6a3b" strokeWidth="3" /><path d="M127 32c-9-2-13-8-12-17 9 2 13 8 12 17z" fill="#3f9a56" stroke="#1f6a3b" strokeWidth="3" /></g>
          <g className="eyes"><g className="pupils" fill="#2b1710" stroke="none"><ellipse cx="94" cy="96" rx="6.500" ry="9" /><ellipse cx="130" cy="96" rx="6.500" ry="9" /><g fill="#fff"><circle cx="96.500" cy="92.500" r="2.200" /><circle cx="132.500" cy="92.500" r="2.200" /></g></g></g>
          <path className="happy" d="M86 98c3-8 13-8 16 0M122 98c3-8 13-8 16 0" />
          <g fill="#ffb08a" stroke="none"><ellipse cx="82" cy="112" rx="8" ry="5" /><ellipse cx="143" cy="112" rx="8" ry="5" /></g>
          <path d={mood === 'celebrating' || mood === 'recommending' ? 'M101 113c4 11 18 11 22 0z' : mood === 'thinking' || mood === 'searching' ? 'M106 117h13' : mood === 'listening' ? 'M108 116a5 5 0 1 0 9 0 5 5 0 0 0-9 0' : 'M102 113c5 8 16 8 21 0'} fill={mood === 'celebrating' || mood === 'recommending' ? '#a3271a' : 'none'} strokeWidth="4" />
        </g>
      </g>
      <g className="mood m-listening" stroke="#ff6d1f" strokeWidth="6"><path d="M44 84c-8 10-8 22 0 32" /><path d="M28 74c-13 16-13 36 0 52" /><path d="M182 78c8 10 8 22 0 32" /><path d="M198 68c13 16 13 36 0 52" /></g>
      <g className="mood m-thinking" fill="#ff6d1f" stroke="none"><circle cx="168" cy="50" r="6" /><circle cx="186" cy="38" r="8" /><circle cx="207" cy="28" r="10" /></g>
      <g className="mood m-searching"><circle cx="176" cy="92" r="19" fill="#ffffff" fillOpacity="0.55" /><path d="M190 106l15 16" strokeWidth="8" /></g>
      <g className="mood m-recommending"><path d="M158 96c0-19 12-29 28-29s28 10 28 29z" fill="#e3a02a" /><path d="M150 98h70" /><circle cx="186" cy="62" r="4" fill="#e3a02a" /></g>
      <g className="mood m-waiting"><circle cx="188" cy="82" r="22" fill="#fff" /><path d="M178 82l7 8 14-16" stroke="#1f6a3b" strokeWidth="7" /></g>
      <g className="mood m-celebrating" strokeWidth="3" fill="#e3a02a"><path d="M28 42l12 3-7 10z" /><path d="M60 18l10 6-9 7z" fill="#ff6d1f" /><path d="M180 22l11 3-7 9z" fill="#3f9a56" /><path d="M202 60l10 5-9 7z" /><path d="M14 92l11 3-7 9z" fill="#ff6d1f" /><path d="M150 8l10 4-8 8z" fill="#a3271a" /></g>
      {mood !== 'tracking' && <ellipse cx="111" cy="231" rx="44" ry="6" fill="#2b1710" fillOpacity="0.14" stroke="none" />}
      <path d="M42 180h138c-3 28-26 46-52 48H94c-26-2-49-20-52-48z" fill="#ff6d1f" />
      <path d="M57 200c8 11 20 17 33 18" stroke="#ffc59f" strokeWidth="6" />
      <rect x="34" y="172" width="154" height="15" rx="7.500" fill="#e3a02a" />
      <g className="mood m-tracking"><g className="wheel"><circle cx="72" cy="230" r="11" fill="#fff1df" /><path d="M72 222v16M64 230h16" strokeWidth="3" /></g><g className="wheel"><circle cx="150" cy="230" r="11" fill="#fff1df" /><path d="M150 222v16M142 230h16" strokeWidth="3" /></g></g>
    </svg>
  );
}
