// Generated from brand/2026-09-context-identity/identity.json. Approved curves are unchanged.
export function BrandSymbol({ variant = "standard", className }: {
  variant?: "standard" | "compact" | "profile";
  className?: string;
}) {
  const transform = variant === "compact" ? "translate(16.25111 59.33442) scale(1.01121)" :
    variant === "profile" ? "translate(32.58621 70.77369) scale(0.8963)" : "translate(3.08381 0.50967)";
  return (
    <svg viewBox={variant === "standard" ? "0 0 290.47732 200.11792" : "0 0 320 320"} fill="none" className={className} aria-hidden="true" focusable="false">
      <g transform={transform}>
        <path fill="var(--brand-coral, #E75746)" d="M83 6C35 17 1 65 3 109C5 153 38 183 76 188C102 191 122 180 132 163C143 144 135 122 115 113C96 105 82 112 76 108C63 100 65 83 75 68C82 57 94 49 104 42C115 35 117 24 110 16C104 8 94 4 83 6Z" />
        <path fill="currentColor" d="M197 193C243 184 277 139 281 97C285 58 258 23 223 13C198 6 175 14 161 33C147 52 153 75 173 85C191 94 205 88 211 92C224 100 222 118 212 132C204 143 192 152 182 159C172 166 169 176 176 185C181 192 189 195 197 193Z" />
      </g>
    </svg>
  );
}
