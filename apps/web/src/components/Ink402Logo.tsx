import { useId } from "react";

export interface Ink402LogoProps {
  className?: string;
}

/**
 * ink402 brand mark (Variant 4D-2: smooth rounded i4 monogram + 2-bead liquid ink splash).
 */
export function Ink402Logo({ className = "h-8 w-8" }: Ink402LogoProps) {
  const gradientId = useId();

  return (
    <svg
      viewBox="0 0 200 200"
      className={className}
      fill="none"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "light-dark(#d97706, #fde047)" }} />
          <stop offset="40%" style={{ stopColor: "light-dark(#c2620a, #fbbf24)" }} />
          <stop offset="100%" style={{ stopColor: "light-dark(#b45309, #f59e0b)" }} />
        </linearGradient>
      </defs>
      <g
        fill={`url(#${gradientId})`}
        transform="translate(100 100) scale(1.16 1) translate(-112 -117.6)"
      >
        {/* Smooth liquid ink splash + 2 detached beads */}
        <path d="M 74 92 C 62 93 54 85 55 74 C 56 66 61 61 67 59 C 70 57 71 52 75 51 C 79 50 82 54 83 58 C 85 61 89 61 93 59 C 97 57 100 61 98 66 C 95 72 91 74 91 80 C 91 87 84 92 74 92 Z" />
        <circle cx="52" cy="54" r="6" />
        <circle cx="64" cy="41" r="3.8" />
        {/* Smooth rounded 'i' stem + fused '4' diagonal & crossbar */}
        <path d="M 64 114 Q 64 107 71 106.5 Q 80 105.5 88 102 L 88 149 L 131 82 Q 134 77 140 77 L 152 77 Q 157 77 154.5 82 L 113 151 L 130 151 Q 132 151 132 153 L 132 172 Q 132 174 130 174 L 88 174 L 88 192 Q 88 198 82 198 L 70 198 Q 64 198 64 192 Z" />
        {/* Separated right '4' vertical leg + rounded crossbar stub */}
        <path d="M 163 87 L 163 151 L 171 151 Q 176 151 176 156 L 176 169 Q 176 174 171 174 L 163 174 L 163 192 Q 163 198 157 198 L 145 198 Q 139 198 139 192 L 139 127 Z" />
      </g>
    </svg>
  );
}

/**
 * Full-wordmark ink402 header logo (Variant W3: burnished satin gold gradient + soft warm glow).
 */
export function Ink402Wordmark({ className = "h-8 w-auto" }: Ink402LogoProps) {
  const id = useId();
  const gradientId = `${id}-grad`;
  const filterId = `${id}-glow`;

  return (
    <svg
      viewBox="6 18 514 166"
      className={className}
      fill="none"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: "light-dark(#e08a0b, #fef08a)" }} />
          <stop offset="35%" style={{ stopColor: "light-dark(#c2620a, #fbbf24)" }} />
          <stop offset="78%" style={{ stopColor: "light-dark(#b45309, #f59e0b)" }} />
          <stop offset="100%" style={{ stopColor: "light-dark(#8a3c08, #b45309)" }} />
        </linearGradient>
        <filter id={filterId} x="-8%" y="-12%" width="116%" height="130%">
          <feDropShadow dx="0" dy="4" stdDeviation="5" floodColor="#f59e0b" floodOpacity="0.28" />
        </filter>
      </defs>
      <g fill={`url(#${gradientId})`} filter={`url(#${filterId})`}>
        {/* 2-bead liquid ink splash */}
        <g transform="translate(-39 -14)">
          <path d="M 74 92 C 62 93 54 85 55 74 C 56 66 61 61 67 59 C 70 57 71 52 75 51 C 79 50 82 54 83 58 C 85 61 89 61 93 59 C 97 57 100 61 98 66 C 95 72 91 74 91 80 C 91 87 84 92 74 92 Z" />
          <circle cx="52" cy="54" r="6" />
          <circle cx="64" cy="41" r="3.8" />
        </g>
        {/* i */}
        <path d="M 24 94 Q 24 88 30 87.5 Q 38 86.5 46 83 L 46 162 Q 46 168 40 168 L 30 168 Q 24 168 24 162 Z" />
        {/* n */}
        <path d="M 64 92 Q 64 86 70 86 L 79 86 Q 85 86 85 92 L 85 97 C 91 89 99 85 110 85 C 126 85 136 96 136 115 L 136 162 Q 136 168 130 168 L 120 168 Q 114 168 114 162 L 114 118 C 114 108 109 103 101 103 C 92 103 86 109 86 119 L 86 162 Q 86 168 80 168 L 70 168 Q 64 168 64 162 Z" />
        {/* k */}
        <path d="M 155 64 Q 155 58 161 58 L 171 58 Q 177 58 177 64 L 177 118 L 204 89 Q 207 86 212 86 L 223 86 Q 229 86 225 91 L 196 122 L 227 162 Q 231 168 224 168 L 211 168 Q 206 168 203 164 L 181 135 L 177 139 L 177 162 Q 177 168 171 168 L 161 168 Q 155 168 155 162 Z" />
        {/* 4 (chisel-cut) */}
        <path d="M 284 62 Q 287 58 292 58 L 304 58 Q 309 58 306.5 63 L 269 126 L 285 126 Q 287 126 287 128 L 287 145 Q 287 147 285 147 L 246 147 Q 240 147 242.5 141 Z" />
        <path d="M 315 67 L 315 126 L 323 126 Q 328 126 328 131 L 328 142 Q 328 147 323 147 L 315 147 L 315 162 Q 315 168 309 168 L 299 168 Q 293 168 293 162 L 293 103 Z" />
        {/* 0 */}
        <path
          fillRule="evenodd"
          d="M 378 57 C 402 57 416 74 416 113 C 416 152 402 169 378 169 C 354 169 340 152 340 113 C 340 74 354 57 378 57 Z M 378 77 C 367 77 362 87 362 113 C 362 139 367 149 378 149 C 389 149 394 139 394 113 C 394 87 389 77 378 77 Z"
        />
        {/* 2 */}
        <path d="M 432 89 C 433 68 448 57 469 57 C 491 57 505 70 505 89 C 505 103 498 113 484 125 L 462 147 L 501 147 Q 507 147 507 153 L 507 162 Q 507 168 501 168 L 436 168 Q 430 168 430 162 L 430 154 Q 430 149 434 145 L 470 111 C 479 103 483 96 483 89 C 483 81 477 76 468 76 C 459 76 454 81 453 90 Q 453 95 447 95 L 438 95 Q 432 95 432 89 Z" />
      </g>
    </svg>
  );
}
