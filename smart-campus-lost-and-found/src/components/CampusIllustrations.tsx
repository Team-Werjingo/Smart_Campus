type IllustrationProps = { className?: string };

const ink = "#181412";
const crimson = "#8C152B";
const gold = "#F59E0B";
const parchment = "#F6F3EC";

export function LostBackpackIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" className={className}>
      <path d="M56 13 83 21v31L56 44V13Z" fill="#FDE68A" stroke={ink} strokeWidth="2" />
      <path
        d="M69 56c7 0 11 5 11 12v13H60V68c0-7 3-12 9-12Z"
        stroke={crimson}
        strokeWidth="2"
        strokeDasharray="4 4"
      />
      <path
        d="M20 39c0-9 7-16 16-16h18c9 0 16 7 16 16v34c0 8-6 14-14 14H34c-8 0-14-6-14-14V39Z"
        fill={crimson}
        stroke={ink}
        strokeWidth="2.5"
      />
      <path d="M32 25v-5c0-7 5-12 12-12s12 5 12 12v5" stroke={ink} strokeWidth="3" />
      <path
        d="M20 48c-7 1-11 7-11 15v7c0 5 4 9 9 9h2M69 48c7 1 11 7 11 15v7c0 5-4 9-9 9h-2"
        fill="#B94755"
        stroke={ink}
        strokeWidth="2.5"
      />
      <path d="M31 49h28v18H31z" fill="#B94755" stroke={ink} strokeWidth="2" />
      <path d="M38 52h14v11H38z" fill={parchment} stroke={ink} strokeWidth="1.5" />
      <path d="M58 67c4 0 7 3 7 7v4" stroke={gold} strokeWidth="3" />
      <circle cx="65" cy="82" r="4" fill={gold} stroke={ink} strokeWidth="1.5" />
      <path
        d="m73 19 3 5 5 1-5 3-1 5-3-5-5-1 5-3 1-5Z"
        fill="#FFF8E8"
        stroke={ink}
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function FoundHandIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" className={className}>
      <path d="M12 30V17h13M71 17h13v13M84 66v13H71M25 79H12V66" stroke={ink} strokeWidth="2.5" />
      <path
        d="M30 43c0-3 2-5 5-5s5 2 5 5v13-21c0-3 2-5 5-5s5 2 5 5v21-17c0-3 2-5 5-5s5 2 5 5v18-11c0-3 2-5 5-5s5 2 5 5v20c0 10-7 17-17 17H44c-6 0-11-3-15-8L20 65c-2-3-1-6 2-8 2-1 5 0 7 2l5 6V43Z"
        fill="#E8B78B"
        stroke={ink}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="m58 20 3 6 6 1-5 4-1 6-4-5-6-1 5-4 2-7Z"
        fill={crimson}
        stroke={ink}
        strokeWidth="1.5"
      />
      <rect
        x="34"
        y="52"
        width="30"
        height="19"
        rx="2"
        transform="rotate(-8 34 52)"
        fill={parchment}
        stroke={ink}
        strokeWidth="2"
      />
      <path
        d="m43 63 4 3 7-8"
        stroke="#2D6A4F"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="70" cy="61" r="5" fill={gold} stroke={ink} strokeWidth="2" />
      <path d="M70 66v9m0 0-4 4m4-4 4 4" stroke={ink} strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

export function SnapNoteIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" className={className}>
      <path d="m19 25 52 5-5 54-52-5 5-54Z" fill="#FFFDF8" stroke={ink} strokeWidth="2" />
      <path
        d="M28 42c8-5 14 6 22 1s13 6 20 1M27 56c7-4 14 6 21 2s12 5 18 2"
        stroke="#8D8276"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path d="m25 11 53 8-7 47-53-8 7-47Z" fill={parchment} stroke={ink} strokeWidth="2.5" />
      <path d="m31 17 42 7-5 32-42-7 5-32Z" fill="#C77B59" stroke={ink} strokeWidth="1.5" />
      <path d="M31 48c9-8 13-16 20-15 6 1 9 12 17 15" stroke="#FDE68A" strokeWidth="2" />
      <circle cx="56" cy="30" r="4" fill="#FDE68A" stroke={ink} strokeWidth="1.5" />
      <path d="m72 11 8 1 4 12-8-1-4-12Z" fill="#B8C0C3" stroke={ink} strokeWidth="1.5" />
      <path d="m73 13 8 1" stroke="#FFF" strokeWidth="1.5" />
    </svg>
  );
}

export function AiMatchThreadIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" className={className}>
      <path d="M24 28c10 27 38 14 48 39" stroke={crimson} strokeWidth="2.5" strokeDasharray="4 4" />
      <rect
        x="9"
        y="18"
        width="34"
        height="43"
        rx="3"
        fill="#FFFDF8"
        stroke={ink}
        strokeWidth="2"
      />
      <rect
        x="53"
        y="36"
        width="34"
        height="43"
        rx="3"
        fill="#FFFDF8"
        stroke={ink}
        strokeWidth="2"
      />
      <rect
        x="14"
        y="23"
        width="24"
        height="17"
        rx="1"
        fill="#D9B79A"
        stroke={ink}
        strokeWidth="1.5"
      />
      <path
        d="M16 49h19M16 54h14M60 67h19M60 72h14"
        stroke={ink}
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="48" cy="44" r="13" fill={gold} stroke={ink} strokeWidth="2" />
      <path
        d="m42 44 4 4 8-9"
        stroke={ink}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="22" cy="72" r="2" fill={crimson} />
      <circle cx="76" cy="18" r="2" fill={gold} />
      <path d="m68 15 2 4 4 1-4 2-1 4-2-4-4-1 4-2 1-4Z" fill={gold} stroke={ink} strokeWidth="1" />
    </svg>
  );
}

export function ClaimKeySealIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" className={className}>
      <path d="M18 29h60v48H18z" fill="#FFFDF8" stroke={ink} strokeWidth="2.5" />
      <path d="M18 37h60M25 22h46v10H25z" fill={parchment} stroke={ink} strokeWidth="2" />
      <path d="M35 48h26M35 55h18" stroke="#8D8276" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="62" cy="61" r="12" fill={crimson} stroke={ink} strokeWidth="2" />
      <path
        d="m56 61 4 4 8-9"
        stroke={gold}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M20 17c0 8 7 14 15 14M76 17c0 8-7 14-15 14" stroke={ink} strokeWidth="2" />
      <circle cx="28" cy="78" r="8" fill={gold} stroke={ink} strokeWidth="2" />
      <circle cx="28" cy="78" r="3" fill={parchment} stroke={ink} strokeWidth="1.5" />
      <path d="M36 78h34m-8 0v6m-8-6v4" stroke={ink} strokeWidth="3" strokeLinecap="round" />
      <path d="m28 65 2 4 4 1-4 2-1 4-2-4-4-1 4-2 1-4Z" fill={gold} stroke={ink} strokeWidth="1" />
    </svg>
  );
}

export function HandoverCareIllustration({ className }: IllustrationProps) {
  return (
    <svg viewBox="0 0 96 96" fill="none" aria-hidden="true" className={className}>
      <circle cx="48" cy="48" r="34" fill="#FDE68A" fillOpacity=".52" />
      <path
        d="M9 35h15l14 10-6 10-16-5-7 1M87 35H72L58 45l6 10 16-5 7 1"
        fill="#E8B78B"
        stroke={ink}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <path
        d="M25 43 40 55c3 2 6 2 9 0l8-6c2-2 5 0 4 3l-5 8c-3 5-10 8-16 5L25 57M71 43 57 55c-3 2-6 2-9 0l-2-1"
        fill="#E8B78B"
        stroke={ink}
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <rect
        x="37"
        y="34"
        width="23"
        height="19"
        rx="3"
        fill={crimson}
        stroke={ink}
        strokeWidth="2"
      />
      <path
        d="M42 34v-4h13v4M43 40h11m-11 4h7"
        stroke="#FFFDF8"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="m49 18 3 6 7 1-5 4-1 7-4-5-7-1 5-4 2-8Z"
        fill={crimson}
        stroke={ink}
        strokeWidth="1.5"
      />
      <path
        d="m49 62 2 4 5 1-4 3-1 5-3-4-5-1 4-3 2-5Z"
        fill={crimson}
        stroke={ink}
        strokeWidth="1.5"
      />
    </svg>
  );
}
