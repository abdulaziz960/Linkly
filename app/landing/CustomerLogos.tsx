import type { CSSProperties } from "react";
import type { CustomerLogo } from "../../lib/customer-logos";
import l from "./customerLogos.module.css";

/** From this many logos on, they no longer fit side by side, so the row moves. */
const MOVING_FROM = 6;
/** Logos in one half of the moving row: enough to be wider than a large screen. */
const HALF_ROW = 14;

function Logos({ logos }: { logos: CustomerLogo[] }) {
  return logos.map((logo) => (
    <li key={logo.id}>
      {/* Already a small WebP with a year of caching (app/media/[name]). */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className={l.logo} data-light={logo.dark || undefined} src={logo.image} alt={logo.name} loading="lazy" decoding="async" />
    </li>
  ));
}

/** Customers' logos, with nothing around them: a centred row while they are few, a slowly moving one when they are many. */
export default function CustomerLogos({ logos }: { logos: CustomerLogo[] }) {
  if (logos.length < MOVING_FROM) return <ul className={l.row} role="list"><Logos logos={logos} /></ul>;
  const copies = Math.ceil(HALF_ROW / logos.length);
  return (
    <div className={l.window} dir="ltr" style={{ "--loop": `${logos.length * copies * 4}s` } as CSSProperties}>
      <div className={l.track}>
        {/* The first list is the real one; the others only fill the loop. */}
        {Array.from({ length: copies * 2 }, (_, index) => <ul key={index} className={l.set} role="list" aria-hidden={index > 0 || undefined}><Logos logos={logos} /></ul>)}
      </div>
    </div>
  );
}
