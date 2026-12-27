import styles from "./ui.module.css";

/** A cover, or a plain tile when a song has none. crossOrigin keeps the saved copy usable for the background's colours. */
export function Cover({ src, size, className = "" }: { src: string | null; size: "tile" | "large" | "row" | "small"; className?: string }) {
  const look = `${styles.cover} ${styles[size]} ${className}`;
  if (!src) return <span className={`${look} ${styles.blank}`} aria-hidden="true" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={look} src={src} alt="" crossOrigin="anonymous" />;
}

type Pill = React.ButtonHTMLAttributes<HTMLButtonElement> & { look?: "solid" | "quiet" };
/** solid: white, for the main action. quiet: see-through. */
export function Pill({ look = "quiet", className = "", ...rest }: Pill) {
  return <button type="button" className={`${styles.pill} ${styles[look]} ${className}`} {...rest} />;
}
export const pillClass = (look: "solid" | "quiet") => `${styles.pill} ${styles[look]}`;

/** Grey shapes shown while something loads. */
export function Bones({ className, count }: { className: string; count: number }) {
  return <>{Array.from({ length: count }, (_, i) => <span key={i} className={`${styles.bone} ${className}`} style={{ animationDelay: `${i * 90}ms` }} aria-hidden="true" />)}</>;
}
