export function LogoMark({ size = 42, radius = 8 }: { size?: number; radius?: number }) {
  return (
    <div
      role="img"
      aria-label="AccountAI"
      className="flex shrink-0 items-center justify-center bg-ink font-black leading-none text-brand shadow-sm"
      style={{ width: size, height: size, borderRadius: radius, fontSize: size * 0.55 }}
    >
      A
    </div>
  );
}

export function BrandTitle({ size = 18 }: { size?: number }) {
  return (
    <div className="font-bold text-ink" style={{ fontSize: size }}>
      Account<span className="text-brand">AI</span>
    </div>
  );
}

export function Logo({ subtitle = "GESTIÓN FISCAL Y CONTABLE" }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-4">
      <LogoMark />
      <div className="flex flex-col gap-0.5">
        <BrandTitle />
        <div className="text-[10px] text-muted">{subtitle}</div>
      </div>
    </div>
  );
}
