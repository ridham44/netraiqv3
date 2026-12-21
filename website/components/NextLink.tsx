import Link from "next/link";
import { T } from "@/lib/content";
import Icon from "./Icon";

// "Next: <page>" strip at the bottom of an inner page.
export default function NextLink({ href, label }: { href: string; label: string }) {
  return (
    <section className="next">
      <div className="wrap">
        <Link className="next-link" href={href}><small>{T.nextLabel}</small><b>{label}</b><Icon name="arrow" /></Link>
      </div>
    </section>
  );
}
