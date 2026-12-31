interface OrbitLogoProps {
  size?: number;
  className?: string;
}

export function OrbitLogo({ size = 32, className = "" }: OrbitLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#0E1A2B" />
      <ellipse
        cx="32"
        cy="32"
        rx="22"
        ry="11"
        fill="none"
        stroke="#4C7BFF"
        strokeWidth="4"
        transform="rotate(-28 32 32)"
      />
      <circle cx="32" cy="32" r="9.5" fill="#FFFFFF" />
      <circle cx="32" cy="32" r="4" fill="#1B4FD8" />
      <circle cx="51" cy="21" r="4.5" fill="#10B981" />
    </svg>
  );
}
