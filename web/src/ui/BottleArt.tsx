/** Medicine bottle with an oral syringe: the app in one picture. Flat, in the app's greens. */
export function BottleArt() {
  return (
    <svg className="home-art" viewBox="0 0 132 112" aria-hidden>
      <circle cx="74" cy="58" r="48" fill="#fff" opacity="0.12" />
      <circle cx="112" cy="20" r="3" fill="#fff" opacity="0.5" />
      <circle cx="24" cy="86" r="2.2" fill="#fff" opacity="0.45" />
      <path d="M20 30h6M23 27v6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" opacity="0.55" />
      {/* bottle */}
      <rect x="52" y="14" width="34" height="13" rx="4" fill="#12301f" />
      <rect x="56" y="25" width="26" height="8" rx="2" fill="#e8efe9" />
      <rect x="44" y="31" width="50" height="66" rx="13" fill="#fff" />
      <path d="M44 64h50v20a13 13 0 0 1-13 13H57a13 13 0 0 1-13-13z" fill="#c9dccf" />
      <rect x="50" y="44" width="38" height="26" rx="5" fill="#2f6b52" />
      <path d="M69 50v14M62 57h14" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      {/* oral syringe */}
      <g transform="rotate(-38 98 84)">
        <rect x="70" y="78" width="54" height="13" rx="6.5" fill="#fff" />
        <rect x="70" y="78" width="26" height="13" rx="6.5" fill="#9fc2ad" />
        <path d="M100 80.5v4M106 80.5v4M112 80.5v4M118 80.5v3" stroke="#1f4d3b" strokeWidth="1.4" strokeLinecap="round" />
        <rect x="62" y="82" width="9" height="5" rx="2" fill="#fff" />
        <rect x="123" y="81" width="9" height="7" rx="2" fill="#12301f" />
        <rect x="131" y="78" width="4" height="13" rx="2" fill="#12301f" />
      </g>
    </svg>
  )
}
