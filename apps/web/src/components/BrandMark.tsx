import Link from "next/link";

type BrandMarkProps = {
  tone?: "dark" | "light";
  size?: number;
  href?: string | null;
  withWordmark?: boolean;
};

export function BrandMark({
  tone = "dark",
  size = 26,
  href = "/",
  withWordmark = true,
}: BrandMarkProps) {
  const imgSize = Math.round(size * 1.65);

  const inner = (
    <span className={`brand-lockup brand-lockup--${tone}`}>
      <img
        src="/logo.webp"
        alt="SealedRun logo"
        width={imgSize}
        height={imgSize}
        style={{
          width: imgSize,
          height: imgSize,
          objectFit: "contain",
          display: "block",
          filter: tone === "light" ? "invert(1)" : undefined,
        }}
      />
      {withWordmark ? <span className="brand-wordmark">SealedRun</span> : null}
    </span>
  );

  if (href === null) return inner;
  return (
    <Link href={href} className="brand-link" aria-label="SealedRun">
      {inner}
    </Link>
  );
}
