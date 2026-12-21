import Link from "next/link";
import { T } from "@/lib/content";
import Icon from "./Icon";
import Reveal from "./Reveal";
import SignInLink from "./SignInLink";

export default function ClosingCta() {
  return (
    <section className="sec closing">
      <div className="wrap">
        <Reveal className="closing-card">
          <h2>{T.ctaTitle}</h2>
          <p>{T.ctaSub}</p>
          <div className="cta center">
            <SignInLink className="btn btn-lg btn-white"><span>{T.signIn}</span><Icon name="arrow" /></SignInLink>
            <Link className="btn btn-lg btn-outline-white" href="/behaviour">{T.ctaMain}</Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
