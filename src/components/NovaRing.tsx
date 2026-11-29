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
        <g className="rx-persona">
          <path className="rx-persona-backhair" d="M80 116 C76 82 94 60 120 60 C146 60 164 82 160 116 L157 166 C150 157 146 144 145 130 C132 143 108 143 95 130 C94 145 89 157 83 166 Z" />
          <path className="rx-persona-face" d="M94 99 C96 80 106 70 120 70 C134 70 144 80 146 99 L143 125 C140 142 132 152 120 152 C108 152 100 142 97 125 Z" />
          <path className="rx-persona-neck" d="M108 145 L108 159 C98 161 89 166 83 176 M132 145 L132 159 C142 161 151 166 157 176" />
          <path className="rx-persona-shoulders" d="M83 177 C92 164 103 160 120 160 C137 160 148 164 157 177" />
          <path className="rx-persona-hairline" d="M92 105 C93 80 105 65 120 65 C135 65 147 80 148 105" />
          <path className="rx-persona-eye" d="M104 111 Q110 107 116 111 M124 111 Q130 107 136 111" />
          <path className="rx-persona-mouth" d="M114 132 Q120 135 126 132" />
        </g>
        <path d="M58 120 H72 M168 120 H182 M120 58 V72 M120 168 V182" className="rx-r-cross" />
        <text x="120" y="190" textAnchor="middle" className="rx-r-name">NOVA</text>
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
