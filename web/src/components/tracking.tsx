import type { OrderStatus } from '../../../shared/types.ts';
import { cn } from '../lib/format.ts';

/**
 * The delivery as a drawn street. What moves depends only on the order's real status in the simulator:
 * the pan tosses while PREPARING, the scooter rides while OUT_FOR_DELIVERY. There is no map and no rider, because there are none.
 */
export function TrackingScene({ status, className }: { status: OrderStatus; className?: string }) {
  const cooking = status === 'PREPARING';
  const riding = status === 'OUT_FOR_DELIVERY';
  const home = status === 'DELIVERED';
  const lit = cooking || status === 'ACCEPTED';
  const x = riding ? 430 : home ? 688 : 262;
  return (
    <div className={cn('scene relative overflow-hidden rounded-3xl bg-night', className)} aria-hidden>
      <svg viewBox="0 0 1000 380" preserveAspectRatio="xMidYMax slice" className="block h-60 w-full sm:h-80">
        <circle cx="560" cy="84" r="34" fill="#ffd9a0" /><circle cx="575" cy="76" r="30" fill="#22120c" />
        <g fill="#fff4e2" opacity="0.7"><circle cx="420" cy="60" r="2.500" /><circle cx="480" cy="130" r="2" /><circle cx="650" cy="50" r="2.500" /><circle cx="700" cy="130" r="2" /><circle cx="380" cy="150" r="2" /></g>
        <path d="M300 306V210h56v-34h44v52h52v-70h60v58h46v-30h62v62h40v58z" fill="#3b2217" />
        <g fill="#e3a02a" opacity="0.55"><path d="M316 226h12v14h-12zM340 226h12v14h-12zM374 192h12v14h-12zM470 176h12v14h-12zM492 176h12v14h-12zM470 206h12v14h-12zM574 204h12v14h-12zM598 204h12v14h-12z" /></g>
        {/* Kitchen */}
        <path d="M24 306V120h236v186z" fill="#a53800" /><path d="M12 124h260l-18-42H30z" fill="#ff6d1f" />
        <path d="M30 82h32l-6 42H12zM94 82h32l-2 42H80zM158 82h32l2 42h-44zM222 82h32l18 42h-46z" fill="#ffe1c8" />
        <rect x="46" y="142" width="146" height="100" rx="8" fill={lit ? '#ffd27a' : '#54301f'} className="transition-[fill] duration-1000" />
        {cooking && <><g stroke="#fff4e2" strokeWidth="5" strokeLinecap="round" fill="none" opacity="0.8"><path className="steam-line" d="M96 176c-8-12 8-16 0-28" /><path className="steam-line" d="M116 172c-8-12 8-16 0-28" /><path className="steam-line" d="M136 176c-8-12 8-16 0-28" /></g><g className="food" fill="#3f9a56"><circle cx="102" cy="196" r="6" /><circle cx="118" cy="192" r="6" fill="#d3341f" /><circle cx="132" cy="197" r="5" fill="#e3a02a" /></g><g className="pan"><path d="M80 200h74c0 16-14 24-37 24s-37-8-37-24z" fill="#2b1710" /><path d="M152 204l36-12" stroke="#2b1710" strokeWidth="8" strokeLinecap="round" /></g><path d="M88 234c6-12 12-4 14-14 8 6 6 10 12 12 4-10 10-8 12-14 8 6 8 10 12 16z" fill="#ff6d1f" /></>}
        <rect x="42" y="238" width="154" height="10" rx="5" fill="#e3a02a" /><rect x="208" y="190" width="40" height="116" rx="4" fill="#2b1710" /><circle cx="240" cy="250" r="3" fill="#e3a02a" />
        {/* Home */}
        <path d="M770 306V174h200v132z" fill="#ffe1c8" /><path d="M752 180L870 92l118 88z" fill="#1f6a3b" />
        <rect x="796" y="204" width="56" height="50" rx="5" fill={home ? '#ffd27a' : '#54301f'} className="transition-[fill] duration-1000" /><path d="M824 204v50M796 229h56" stroke="#ffe1c8" strokeWidth="4" /><rect x="884" y="212" width="54" height="94" rx="4" fill="#a53800" /><circle cx="928" cy="262" r="3.500" fill="#e3a02a" />
        {/* Street */}
        <path d="M0 306h1000v74H0z" fill="#120906" /><path className={riding ? 'road' : undefined} d="M0 346h1000" stroke="#fff4e2" strokeOpacity="0.8" strokeWidth="4" strokeDasharray="28 20" />
        <g className="transition-transform duration-[2800ms] ease-in-out" style={{ transform: `translate(${x}px, 238px)` }}>
          <g className={riding ? 'bob' : undefined}>
            <path d="M-8 34h36V4H-8z" fill="#ff6d1f" /><path d="M-1 19h22M10 10v18" stroke="#ffe1c8" strokeWidth="3" strokeLinecap="round" /><path d="M-6 40h50l14-4-10-30h12l14 44c8 0 12 5 13 11H18c0-10-8-14-19-14z" fill="#3f9a56" /><path d="M56 6h18" stroke="#fff4e2" strokeWidth="5" strokeLinecap="round" />
            {riding && <path d="M78 22l64-12v34z" fill="#ffd27a" opacity="0.35" />}
          </g>
          {[6, 78].map((cx) => <g key={cx} className={riding ? 'wheel' : undefined}><circle cx={cx} cy="62" r="13" fill="#fff4e2" stroke="#2b1710" strokeWidth="6" /><path d={`M${cx} 54v16M${cx - 8} 62h16`} stroke="#2b1710" strokeWidth="2.500" /></g>)}
        </g>
      </svg>
      <span className="absolute top-3 left-3 rounded-full bg-cream px-3 py-1 text-sm font-semibold text-char">Simulated delivery</span>
    </div>
  );
}
