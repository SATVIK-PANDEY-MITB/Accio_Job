import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

interface Recognition extends EventTarget { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
type Ctor = new () => Recognition;
const Impl = (window as unknown as { SpeechRecognition?: Ctor; webkitSpeechRecognition?: Ctor }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: Ctor }).webkitSpeechRecognition;

export type VoiceLang = 'en-IN' | 'hi-IN';
const ERRORS: Record<string, string> = {
  'not-allowed': 'The microphone is blocked. Allow it in your browser settings, or type instead.', 'service-not-allowed': 'The microphone is blocked. Allow it in your browser settings, or type instead.',
  'audio-capture': 'No microphone was found. You can type instead.', network: 'Voice recognition needs an internet connection. You can type instead.', 'no-speech': 'I did not hear anything. Tap the mic and try again.',
};

/** Speech to text in the browser. `onFinal` gets the whole sentence once the speaker stops. */
export function useSpeechInput(opts: { lang: VoiceLang; onText: (text: string) => void; onFinal: (text: string) => void; onError: (message: string) => void }) {
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);
  const latest = useRef(opts);
  useEffect(() => { latest.current = opts; });
  useEffect(() => () => rec.current?.abort(), []);

  const start = useCallback(() => {
    if (!Impl) { latest.current.onError('This browser has no voice input. Chrome and Edge do, or you can type instead.'); return; }
    window.speechSynthesis?.cancel();
    const r = new Impl();
    let heard = '';
    r.lang = latest.current.lang; r.interimResults = true; r.continuous = false;
    r.onresult = (e) => { heard = Array.from(e.results, (x) => x[0]!.transcript).join(' ').trim(); latest.current.onText(heard); };
    r.onerror = (e) => { if (e.error !== 'aborted') latest.current.onError(ERRORS[e.error] ?? 'Voice input stopped working. You can type instead.'); };
    r.onend = () => { setListening(false); rec.current = null; if (heard) latest.current.onFinal(heard); };
    rec.current = r;
    r.start();
    setListening(true);
  }, []);
  const stop = useCallback(() => rec.current?.stop(), []);
  return { supported: Boolean(Impl), listening, start, stop };
}

export const canSpeak = 'speechSynthesis' in window;
/** Reads a reply aloud. Text only: cards stay on screen. */
export function speak(text: string): void {
  if (!canSpeak) return;
  const plain = text.replace(/\*\*/g, '').replace(/^- /gm, '').replace(/₹\s?([\d,.]*\d)/g, '$1 rupees').replace(/×/g, ' ');
  const lang: VoiceLang = /[\u0900-\u097F]/.test(plain) ? 'hi-IN' : 'en-IN';
  const u = new SpeechSynthesisUtterance(plain);
  const voices = speechSynthesis.getVoices();
  u.lang = lang;
  u.voice = voices.find((v) => v.lang.replace('_', '-') === lang) ?? voices.find((v) => v.lang.startsWith(lang.slice(0, 2))) ?? null;
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}
export const stopSpeaking = () => { if (canSpeak) speechSynthesis.cancel(); };

/**
 * Feeds the microphone's real loudness into the CSS variable --level (0 to 1) of an element while listening.
 * If the browser refuses a second microphone stream, the bars simply stay still.
 */
export function useMicLevel(on: boolean, target: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (!on || !navigator.mediaDevices?.getUserMedia) return;
    let stopped = false; let frame = 0; let stream: MediaStream | undefined; let ctx: AudioContext | undefined;
    navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => {
      stream = s;
      if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
      ctx = new AudioContext();
      const meter = ctx.createAnalyser(); meter.fftSize = 256;
      ctx.createMediaStreamSource(s).connect(meter);
      const data = new Uint8Array(meter.fftSize);
      const read = () => { meter.getByteTimeDomainData(data); const loud = Math.sqrt(data.reduce((a, v) => a + ((v - 128) / 128) ** 2, 0) / data.length); target.current?.style.setProperty('--level', String(Math.min(1, loud * 5))); frame = requestAnimationFrame(read); };
      read();
    }).catch(() => { /* the recogniser reports microphone problems itself */ });
    return () => { stopped = true; cancelAnimationFrame(frame); stream?.getTracks().forEach((t) => t.stop()); void ctx?.close(); };
  }, [on, target]);
}
