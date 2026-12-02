export function BrandLogo({ className = '' }: { className?: string }) {
  return <img
    src={`${import.meta.env.BASE_URL}teamprono-logo-transparent.png`}
    alt="teamprono"
    width={384}
    height={384}
    className={`shrink-0 object-contain ${className}`}
  />;
}
