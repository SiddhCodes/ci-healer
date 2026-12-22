import { Terminal } from "lucide-react";

type BrandLogoSize = "sm" | "md" | "lg" | "custom";

const MARK_SIZE_CLASSES: Record<
  Exclude<BrandLogoSize, "custom">,
  { box: string; icon: string }
> = {
  sm: { box: "h-6 w-6 rounded-md", icon: "h-3.5 w-3.5" },
  md: { box: "h-8 w-8 rounded-lg", icon: "h-4 w-4" },
  lg: { box: "h-10 w-10 rounded-[10px]", icon: "h-5 w-5" },
};

interface BrandMarkProps {
  size?: BrandLogoSize;
  className?: string;
  iconClassName?: string;
  title?: string;
}

/** Canonical CI-Healer icon mark shared across landing, auth, dashboard, and circuit surfaces. */
export function BrandMark({
  size = "sm",
  className = "",
  iconClassName = "",
  title,
}: BrandMarkProps) {
  const sizeClasses = size === "custom" ? null : MARK_SIZE_CLASSES[size];

  return (
    <span
      title={title}
      className={`flex shrink-0 items-center justify-center bg-gradient-to-br from-[#6B7BFF] to-[#4F5BF0] text-white ${sizeClasses?.box ?? ""} ${className}`.trim()}
    >
      <Terminal
        className={`${sizeClasses?.icon ?? ""} ${iconClassName}`.trim()}
        aria-hidden="true"
      />
    </span>
  );
}

interface BrandLogoProps {
  size?: Exclude<BrandLogoSize, "custom">;
  className?: string;
  textClassName?: string;
}

/** Canonical CI-Healer brand lockup combining the icon mark and wordmark. */
export function BrandLogo({
  size = "sm",
  className = "",
  textClassName = "",
}: BrandLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`.trim()}>
      <BrandMark size={size} />
      <span
        className={`text-[15px] font-semibold tracking-[-0.01em] text-[#111111] ${textClassName}`.trim()}
      >
        CI-Healer
      </span>
    </span>
  );
}
