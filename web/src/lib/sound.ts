import type { OrderStatus } from '../../../shared/types.ts';

/** Two or three soft notes per order stage, made in the browser. Off until the user turns sounds on. */
const NOTES: Partial<Record<OrderStatus, number[]>> = { ACCEPTED: [523, 659], PREPARING: [587, 698], OUT_FOR_DELIVERY: [659, 784, 988], DELIVERED: [523, 659, 784, 1047] };
let audio: AudioContext | null = null;
export function chime(status: OrderStatus): void {
  if (localStorage.getItem('sounds') !== 'on') return;
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    NOTES[status]?.forEach((hz, i) => {
      const at = ctx.currentTime + i * 0.13;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle'; osc.frequency.value = hz;
      gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(0.12, at + 0.02); gain.gain.exponentialRampToValueAtTime(0.001, at + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start(at); osc.stop(at + 0.55);
    });
  } catch { /* no audio device */ }
}
