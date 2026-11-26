export type RingState = 'idle' | 'listening' | 'thinking' | 'speaking'

type Props = {
  state: RingState
  caption: string
  small: boolean
  disabled: boolean
  onActivate: () => void
}

const TICKS = Array.from({ length: 60 }, (_, i) => i)

// The glowing NOVA ring. Tap it to talk. It moves to the corner when results are on screen.
export default function NovaRing({ state, caption, small, disabled, onActivate }: Props) {
  return (
    <button
      type="button"
      className={`rx-ring rx-ring-${state} ${small ? 'rx-ring-small' : ''}`}
      onClick={onActivate}
      disabled={disabled}
      aria-label="Talk to NOVA"
    >
      <svg viewBox="0 0 240 240" aria-hidden="true">
        <defs>
          <filter id="rx-rough" x="-10%" y="-20%" width="120%" height="140%">
            <feTurbulence type="fractalNoise" baseFrequency="0.07" numOctaves="2" seed="7" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.2" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
        <g className="rx-r-dots">
          <circle cx="120" cy="120" r="110" />
        </g>
        <g className="rx-r-ticks">
          {TICKS.map(i => (
            <line key={i} x1="120" y1="22" x2="120" y2={i % 5 === 0 ? 33 : 27} transform={`rotate(${i * 6} 120 120)`} />
          ))}
        </g>
        <g className="rx-r-main">
          <circle cx="120" cy="120" r="90" />
          <circle cx="120" cy="120" r="82" className="rx-r-thin" />
        </g>
        <circle cx="120" cy="120" r="70" className="rx-r-disc" />
        <circle cx="120" cy="120" r="62" className="rx-r-inner" />
        <path d="M58 120 H72 M168 120 H182 M120 58 V72 M120 168 V182" className="rx-r-cross" />
        <text x="120" y="133" textAnchor="middle" className="rx-r-name" filter="url(#rx-rough)">NOVA</text>
        <g className="rx-r-corners">
          <path d="M20 26 l6 -3 M28 30 l6 -3" />
          <path d="M220 26 l-6 -3 M212 30 l-6 -3" />
          <path d="M20 214 l6 3 M28 210 l6 3" />
          <path d="M220 214 l-6 3 M212 210 l-6 3" />
        </g>
      </svg>
      <span className="rx-ring-caption">{caption}</span>
    </button>
  )
}
