"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import PageHeader from "@/components/ui/PageHeader";
import Icon, { type IconName } from "@/components/ui/Icon";
import { buttonClass } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/Feedback";
import { useMe } from "@/lib/me";
import { usePrefs } from "@/lib/prefs";
import { call } from "@/lib/admin";

/** Super-admin guide: setting up a new client from the company to live camera AI, plus later tasks and fixes.
 *  The text is in English and Gujarati (the language switch); the layout is shared. */
export default function GuidePage() {
  const { t, lang } = usePrefs();
  const me = useMe();
  const [site, setSite] = useState<string | null>(null);
  useEffect(() => {
    if (me?.role === "superadmin") call("/api/admin/edges").then((j) => setSite(j.site_url)).catch(() => undefined);
  }, [me?.role]);
  if (me && me.role !== "superadmin") return <div className="card"><EmptyState icon="shield" title={t("guide")} description={t("cNoAccess")} /></div>;

  const g = (lang === "gu" ? gu : en)(site ?? "https://<company site>");
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader title={g.title} icon="file" eyebrow={t("adminPortal")} description={g.desc} />

      <Section icon="checkCircle" title={g.before.title}>
        <ul className="grid gap-3 sm:grid-cols-3">
          {g.before.items.map((x) => (
            <li key={x.title} className="rounded-xl bg-subtle p-4">
              <p className="mb-1 flex items-center gap-2 font-semibold"><Icon name={x.icon} size={16} className="text-accent" />{x.title}</p>
              <p className="text-muted">{x.body}</p>
            </li>))}
        </ul>
      </Section>

      {g.steps.map((st, i) => (
        <section key={i} className="card flex gap-4 p-5 text-sm leading-relaxed">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-[15px] font-semibold text-accent-fg">{i + 1}</span>
          <div className="min-w-0 flex-1">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="text-[15px] font-semibold">{st.title}</h2>
              <span className="rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">{st.who}</span>
              <span className="rounded-full bg-subtle px-2 py-0.5 text-xs text-muted ring-1 ring-line">{st.where}</span>
            </div>
            {st.body}
            {st.note && <p className="mt-3 flex items-start gap-2 rounded-xl bg-subtle px-4 py-3 text-muted"><Icon name="info" size={16} className="mt-0.5 shrink-0" /><span>{st.note}</span></p>}
            {st.action && <div className="mt-4">{st.action}</div>}
          </div>
        </section>))}

      {[g.later, g.trouble].map((sec) => (
        <Section key={sec.title} icon={sec.icon} title={sec.title}>
          <dl className="space-y-3">
            {sec.items.map((x) => (
              <div key={x.q}><dt className="font-medium">{x.q}</dt><dd className="mt-0.5 text-muted">{x.a}</dd></div>))}
          </dl>
        </Section>))}
    </div>);
}

// ------------------------------------------------------------------ shared pieces
type Guide = {
  title: string; desc: string;
  before: { title: string; items: { icon: IconName; title: string; body: React.ReactNode }[] };
  steps: { title: string; who: string; where: string; body: React.ReactNode; note?: React.ReactNode; action?: React.ReactNode }[];
  later: { icon: IconName; title: string; items: { q: string; a: React.ReactNode }[] };
  trouble: { icon: IconName; title: string; items: { q: string; a: React.ReactNode }[] };
};

function Section({ icon, title, children }: { icon: IconName; title: string; children: React.ReactNode }) {
  return (
    <section className="card p-5 text-sm leading-relaxed">
      <h2 className="mb-3 flex items-center gap-2 text-[15px] font-semibold"><Icon name={icon} size={17} className="text-accent" />{title}</h2>
      {children}
    </section>);
}
const C = ({ children }: { children: React.ReactNode }) => <code className="font-mono">{children}</code>;
const Steps = ({ children }: { children: React.ReactNode }) => <ol className="list-decimal space-y-1.5 pl-5">{children}</ol>;
const ext = (href: string, label: string, icon: IconName = "arrowRight") => (
  <a href={href} target="_blank" rel="noreferrer" className={buttonClass("outline", "sm")}><Icon name={icon} size={15} />{label}</a>);
const go = (href: string, label: string, icon: IconName, variant: "primary" | "outline" = "outline") => (
  <Link href={href} className={buttonClass(variant, "sm")}><Icon name={icon} size={15} />{label}</Link>);

/** Step 3: the two systems side by side. */
function Install({ site, win, nix }: { site: string; win: { title: string; steps: React.ReactNode[]; download: string };
  nix: { title: string; steps: React.ReactNode[] } }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="rounded-xl bg-subtle p-4">
        <p className="mb-2 flex items-center gap-2 font-semibold"><Icon name="grid" size={16} />{win.title}</p>
        <Steps>{win.steps.map((s, i) => <li key={i}>{s}</li>)}</Steps>
        <div className="mt-3">{ext(`${site}/downloads/NetraIQ-Edge-Setup.exe`, win.download, "download")}</div>
      </div>
      <div className="rounded-xl bg-subtle p-4">
        <p className="mb-2 flex items-center gap-2 font-semibold"><Icon name="server" size={16} />{nix.title}</p>
        <Steps>{nix.steps.map((s, i) => <li key={i}>{s}</li>)}</Steps>
      </div>
    </div>);
}
const piLine = (site: string) => (
  <code className="mt-1 block break-all rounded-lg bg-panel p-2 font-mono text-xs ring-1 ring-line">
    curl -fsSL {site}/downloads/install-pi.sh | sudo bash -s -- --setup-code XXXX-XXXX</code>);

// ------------------------------------------------------------------ English
const en = (s: string): Guide => ({
  title: "Setup guide",
  desc: "How to add a new client: from creating the company to live camera AI on their computer. About an hour of work, most of it waiting for the installer.",
  before: {
    title: "Before you start: ask the client for",
    items: [
      { icon: "layers", title: "Company details", body: "Name, e-mail, mobile number and location, and who will be the owner (their login)." },
      { icon: "cpu", title: "A computer at the cameras", body: <>Always on, with internet: a <b>Windows 10 / 11 PC</b>, or a <b>Raspberry Pi 5</b> (64-bit
        Raspberry Pi OS), or an Ubuntu / Debian PC. An office PC runs AI on 2–4 cameras, a Pi on 1.</> },
      { icon: "camera", title: "Camera details", body: <>An <b>NVR / DVR</b> (IP address, login, number of channels), or each <b>Wi-Fi / IP camera</b>&apos;s
        RTSP address and login, or a USB webcam.</> },
    ],
  },
  steps: [
    {
      title: "Create the company", who: "You", where: "Super-admin panel",
      body: <Steps>
        <li>Open <b>Companies → New company</b>.</li>
        <li>Fill in the company details, the owner&apos;s username and a temporary password (<b>Generate</b>).</li>
        <li>Click <b>Create company</b>. The login details are e-mailed when e-mail is set up; otherwise a box shows them to pass on.
          The owner chooses their own password at the first sign-in.</li>
      </Steps>,
      action: go("/admin/companies?new=1", "New company", "plus", "primary"),
    },
    {
      title: "Create the device and send the installer", who: "You", where: "Super-admin panel",
      body: <>
        <p>The <b>Edge devices</b> section opens right after creating the company (later: <b>Companies → Devices</b>).</p>
        <div className="mt-2"><Steps>
          <li>Pick the client&apos;s <b>system</b> (Windows PC, Raspberry Pi 5 or Linux PC) and a name, e.g. &ldquo;Office PC&rdquo;.</li>
          <li>Click <b>Create device and setup code</b>.</li>
          <li>Click <b>Copy instructions for the client</b> and send them by WhatsApp or e-mail.</li>
        </Steps></div></>,
      note: <>The setup code (like <C>K7Q2-M9XF</C>) works <b>once</b> and for <b>7 days</b>. Lost or expired: <b>New setup code</b> in the same place.
        You never see the device&apos;s password (token), and you never see camera data.</>,
    },
    {
      title: "Install on the client's computer", who: "The client (or you on site)", where: "Client's computer",
      body: <Install site={s}
        win={{ title: "Windows PC", download: "Download the installer", steps: [
          <>Download and run <b>NetraIQ-Edge-Setup.exe</b>.</>,
          <>Enter the setup code.</>,
          <>If Windows shows &ldquo;Windows protected your PC&rdquo;: <b>More info → Run anyway</b>.</>,
          <>Wait 15–30 minutes (progress in a black window). It installs to <C>C:\NetraIQ</C> and starts with Windows.</>] }}
        nix={{ title: "Raspberry Pi / Linux", steps: [
          <>Open a terminal on the device.</>,
          <>Paste the line from the instructions:{piLine(s)}</>,
          <>Enter the computer&apos;s password when <C>sudo</C> asks.</>,
          <>Wait 20–40 minutes on a Pi. It installs to <C>/opt/netraiq</C> and starts with the computer.</>] }} />,
      note: <>When it is done, the device turns <b className="text-good">Online</b> on the Overview (All edge devices).</>,
    },
    {
      title: "Add the cameras and switch AI on", who: "The client's owner", where: "Company site",
      body: <>
        <p>The super-admin login never opens camera data, so the company&apos;s owner does this, signed in on the company site.</p>
        <div className="mt-2"><Steps>
          <li><b>Setup → NVR / DVR hubs → Add NVR / DVR</b>: brand, IP address, login, number of channels, and the new device as the one that
            reaches it. Every channel becomes a camera: rename them (room names) and switch off the ones not needed.</li>
          <li>Single cameras: <b>Wi-Fi / IP camera</b> (RTSP address) or <b>Webcam</b>.</li>
          <li>Pictures show on <b>All cameras</b> within about 15 seconds. Switch <b>AI</b> on for the cameras to analyse
            (limit per device: Setup → Edge devices → AI cameras at once).</li>
          <li>Optional: <b>Staff</b> (photos, with consent) for face alerts.</li>
        </Steps></div></>,
      action: ext(`${s}/login`, "Open the company site"),
    },
    {
      title: "AI reports (optional)", who: "You or the client", where: "Client's computer",
      body: <>
        <p>Written reports and &ldquo;Ask the AI&rdquo; need an OpenRouter key on that computer; live analysis works without it.</p>
        <div className="mt-2"><Steps>
          <li>Add the line <C>OPENROUTER_API_KEY=sk-or-...</C> to <C>C:\NetraIQ\edge\.env</C> (Windows) or <C>/opt/netraiq/edge/.env</C> (Pi / Linux).</li>
          <li>Restart: Windows (PowerShell as Administrator) <C>Stop-ScheduledTask &apos;NetraIQ Edge&apos;; Start-ScheduledTask &apos;NetraIQ Edge&apos;</C>,
            Pi / Linux <C>sudo systemctl restart netraiq-edge</C>.</li>
        </Steps></div></>,
    },
    {
      title: "Check", who: "You", where: "Super-admin panel",
      body: <p>On the <b>Overview</b>, the client&apos;s device shows <b className="text-good">Online</b>, with its cameras and how many run AI.
        <b className="text-bad"> Offline</b> means the computer is off or has no internet.</p>,
      action: go("/admin", "Open the Overview", "chart"),
    },
  ],
  later: {
    icon: "refresh", title: "Later",
    items: [
      { q: "Update a client's computer", a: <>Run the same installer again and leave the code empty, or the same Pi line without <C>--setup-code</C>.
        The device stays connected.</> },
      { q: "Another computer for the same client", a: "Companies → Devices → create one more device (e.g. a second building), then steps 3–4." },
      { q: "Client stops paying", a: <>Companies → <b>Suspend</b>: its logins stop working within a minute. <b>Activate</b> to turn it back on.</> },
      { q: "A new installer version (after code changes)", a: <>On the build PC run <C>deploy\edge\windows\build.ps1</C>, then copy
        <C> deploy\edge\windows\Output\*</C> to <C>/var/www/netraiq-v2/downloads/</C> on the server.</> },
    ],
  },
  trouble: {
    icon: "alert", title: "If something does not work",
    items: [
      { q: "“Setup code not accepted”", a: <>It was used already, expired or mistyped: make a <b>New setup code</b> and run the installer again.</> },
      { q: "The installer stops with an error", a: <>The reason is at the end of <C>C:\NetraIQ\install.log</C> (Windows) or <C>/opt/netraiq/install.log</C>.
        Usually the internet connection; fix it and run the installer again.</> },
      { q: "Device Offline", a: <>The computer is off, asleep or without internet. On a Pi, the installer option <C>--stay-online</C> stops it from
        sleeping and restarts Wi-Fi when it drops.</> },
      { q: "Cameras show no picture", a: <>The camera / NVR address, port or login is wrong, or the device cannot reach the camera network. The camera must
        be reachable from the client&apos;s computer (same network), not from the internet.</> },
      { q: "“At most N cameras can be analysed at once”", a: <>Raise <b>AI cameras at once</b> for that device (Setup → Edge devices → Edit) if its
        computer is strong enough.</> },
    ],
  },
});

// ------------------------------------------------------------------ ગુજરાતી (button and menu names as the panel shows them in Gujarati)
const gu = (s: string): Guide => ({
  title: "સેટઅપ માર્ગદર્શિકા",
  desc: "નવો ક્લાયન્ટ કેવી રીતે ઉમેરવો: કંપની બનાવવાથી લઈને તેમના કમ્પ્યુટર પર લાઇવ કેમેરા AI સુધી. લગભગ એક કલાકનું કામ, જેમાંનો મોટો ભાગ ઇન્સ્ટોલરની રાહ જોવામાં જાય છે.",
  before: {
    title: "શરૂ કરતાં પહેલાં: ક્લાયન્ટ પાસેથી આ માંગો",
    items: [
      { icon: "layers", title: "કંપનીની વિગતો", body: "નામ, ઇ-મેઇલ, મોબાઇલ નંબર અને સ્થળ, અને માલિક કોણ હશે (તેમનું લોગિન)." },
      { icon: "cpu", title: "કેમેરા પાસે એક કમ્પ્યુટર", body: <>હંમેશા ચાલુ, ઇન્ટરનેટ સાથે: <b>Windows 10 / 11 PC</b>, અથવા <b>Raspberry Pi 5</b>
        (64-bit Raspberry Pi OS), અથવા Ubuntu / Debian PC. ઓફિસ PC 2–4 કેમેરા પર AI ચલાવે છે, Pi 1 પર.</> },
      { icon: "camera", title: "કેમેરાની વિગતો", body: <><b>NVR / DVR</b> (IP સરનામું, લોગિન, ચેનલની સંખ્યા), અથવા દરેક <b>Wi-Fi / IP કેમેરા</b>નું RTSP
        સરનામું અને લોગિન, અથવા USB વેબકેમ.</> },
    ],
  },
  steps: [
    {
      title: "કંપની બનાવો", who: "તમે", where: "સુપર-એડમિન પેનલ",
      body: <Steps>
        <li><b>કંપનીઓ → નવી કંપની</b> ખોલો.</li>
        <li>કંપનીની વિગતો, માલિકનું યુઝરનેમ અને કામચલાઉ પાસવર્ડ ભરો (<b>બનાવો</b>).</li>
        <li><b>કંપની બનાવો</b> ક્લિક કરો. ઇ-મેઇલ સેટ હોય તો લોગિન વિગતો ઇ-મેઇલથી જાય છે; નહીં તો એક બોક્સમાં દેખાય છે, જે તમે આપી દો.
          પહેલી વાર સાઇન-ઇન કરતી વખતે માલિક પોતાનો પાસવર્ડ પસંદ કરે છે.</li>
      </Steps>,
      action: go("/admin/companies?new=1", "નવી કંપની", "plus", "primary"),
    },
    {
      title: "ડિવાઇસ બનાવો અને ઇન્સ્ટોલર મોકલો", who: "તમે", where: "સુપર-એડમિન પેનલ",
      body: <>
        <p>કંપની બનાવ્યા પછી તરત <b>એજ ડિવાઇસ</b> વિભાગ ખુલે છે (પછીથી: <b>કંપનીઓ → ડિવાઇસ</b>).</p>
        <div className="mt-2"><Steps>
          <li>ક્લાયન્ટની <b>સિસ્ટમ</b> (Windows PC, Raspberry Pi 5 અથવા Linux PC) અને નામ પસંદ કરો, દા.ત. &ldquo;Office PC&rdquo;.</li>
          <li><b>ડિવાઇસ અને સેટઅપ કોડ બનાવો</b> ક્લિક કરો.</li>
          <li><b>ક્લાયન્ટ માટે સૂચનાઓ કૉપિ કરો</b> ક્લિક કરો અને WhatsApp અથવા ઇ-મેઇલથી મોકલો.</li>
        </Steps></div></>,
      note: <>સેટઅપ કોડ (જેમ કે <C>K7Q2-M9XF</C>) <b>એક જ વાર</b> અને <b>7 દિવસ</b> ચાલે છે. ખોવાઈ જાય કે સમય પૂરો થાય: એ જ જગ્યાએ <b>નવો સેટઅપ કોડ</b>.
        ડિવાઇસનો પાસવર્ડ (ટોકન) કે કેમેરાનો ડેટા તમને ક્યારેય દેખાતો નથી.</>,
    },
    {
      title: "ક્લાયન્ટના કમ્પ્યુટર પર ઇન્સ્ટોલ કરો", who: "ક્લાયન્ટ (અથવા તમે સ્થળ પર)", where: "ક્લાયન્ટનું કમ્પ્યુટર",
      body: <Install site={s}
        win={{ title: "Windows PC", download: "ઇન્સ્ટોલર ડાઉનલોડ કરો", steps: [
          <><b>NetraIQ-Edge-Setup.exe</b> ડાઉનલોડ કરીને ચલાવો.</>,
          <>સેટઅપ કોડ લખો.</>,
          <>જો Windows &ldquo;Windows protected your PC&rdquo; બતાવે: <b>More info → Run anyway</b>.</>,
          <>15–30 મિનિટ રાહ જુઓ (કાળી વિન્ડોમાં પ્રગતિ દેખાય છે). તે <C>C:\NetraIQ</C> માં ઇન્સ્ટોલ થાય છે અને Windows સાથે શરૂ થાય છે.</>] }}
        nix={{ title: "Raspberry Pi / Linux", steps: [
          <>ડિવાઇસ પર ટર્મિનલ ખોલો.</>,
          <>સૂચનાઓમાંની લાઇન પેસ્ટ કરો:{piLine(s)}</>,
          <><C>sudo</C> પૂછે ત્યારે કમ્પ્યુટરનો પાસવર્ડ લખો.</>,
          <>Pi પર 20–40 મિનિટ રાહ જુઓ. તે <C>/opt/netraiq</C> માં ઇન્સ્ટોલ થાય છે અને કમ્પ્યુટર સાથે શરૂ થાય છે.</>] }} />,
      note: <>પૂરું થયા પછી ઝાંખી (બધા એજ ડિવાઇસ) માં ડિવાઇસ <b className="text-good">ઓનલાઇન</b> થઈ જાય છે.</>,
    },
    {
      title: "કેમેરા ઉમેરો અને AI ચાલુ કરો", who: "ક્લાયન્ટનો માલિક", where: "કંપનીની સાઇટ",
      body: <>
        <p>સુપર-એડમિન લોગિન ક્યારેય કેમેરાનો ડેટા ખોલતું નથી, એટલે આ કામ કંપનીનો માલિક કંપનીની સાઇટ પર સાઇન-ઇન કરીને કરે છે.</p>
        <div className="mt-2"><Steps>
          <li><b>સેટઅપ → NVR / DVR હબ → NVR / DVR ઉમેરો</b>: બ્રાન્ડ, IP સરનામું, લોગિન, ચેનલની સંખ્યા, અને જે ડિવાઇસ તેના સુધી પહોંચે છે તે નવું
            ડિવાઇસ. દરેક ચેનલ એક કેમેરા બને છે: તેમનાં નામ બદલો (રૂમનાં નામ) અને જરૂર ન હોય તે બંધ કરો.</li>
          <li>એકલ કેમેરા: <b>Wi-Fi / IP કેમેરા</b> (RTSP સરનામું) અથવા <b>વેબકેમ</b>.</li>
          <li>લગભગ 15 સેકન્ડમાં <b>બધા કેમેરા</b> માં ચિત્રો દેખાય છે. જે કેમેરાનું વિશ્લેષણ કરવું હોય તેના માટે <b>AI</b> ચાલુ કરો
            (ડિવાઇસ દીઠ મર્યાદા: સેટઅપ → એજ ડિવાઇસ → એકસાથે AI કેમેરા).</li>
          <li>વૈકલ્પિક: ચહેરા એલર્ટ માટે <b>સ્ટાફ</b> (ફોટા, સંમતિ સાથે).</li>
        </Steps></div></>,
      action: ext(`${s}/login`, "કંપનીની સાઇટ ખોલો"),
    },
    {
      title: "AI રિપોર્ટ (વૈકલ્પિક)", who: "તમે અથવા ક્લાયન્ટ", where: "ક્લાયન્ટનું કમ્પ્યુટર",
      body: <>
        <p>લેખિત રિપોર્ટ અને &ldquo;AI ને પૂછો&rdquo; માટે તે કમ્પ્યુટર પર OpenRouter key જોઈએ; લાઇવ વિશ્લેષણ તેના વગર પણ ચાલે છે.</p>
        <div className="mt-2"><Steps>
          <li><C>OPENROUTER_API_KEY=sk-or-...</C> લાઇન <C>C:\NetraIQ\edge\.env</C> (Windows) અથવા <C>/opt/netraiq/edge/.env</C> (Pi / Linux) માં ઉમેરો.</li>
          <li>ફરી શરૂ કરો: Windows (Administrator તરીકે PowerShell) <C>Stop-ScheduledTask &apos;NetraIQ Edge&apos;; Start-ScheduledTask &apos;NetraIQ Edge&apos;</C>,
            Pi / Linux <C>sudo systemctl restart netraiq-edge</C>.</li>
        </Steps></div></>,
    },
    {
      title: "તપાસો", who: "તમે", where: "સુપર-એડમિન પેનલ",
      body: <p><b>ઝાંખી</b> માં ક્લાયન્ટનું ડિવાઇસ <b className="text-good">ઓનલાઇન</b> દેખાય છે, તેના કેમેરા અને કેટલા પર AI ચાલે છે તે સાથે.
        <b className="text-bad"> ઓફલાઇન</b> એટલે કમ્પ્યુટર બંધ છે અથવા ઇન્ટરનેટ નથી.</p>,
      action: go("/admin", "ઝાંખી ખોલો", "chart"),
    },
  ],
  later: {
    icon: "refresh", title: "પછીથી",
    items: [
      { q: "ક્લાયન્ટનું કમ્પ્યુટર અપડેટ કરવું", a: <>એ જ ઇન્સ્ટોલર ફરી ચલાવો અને કોડ ખાલી રાખો, અથવા એ જ Pi લાઇન <C>--setup-code</C> વગર. ડિવાઇસ જોડાયેલું રહે છે.</> },
      { q: "એ જ ક્લાયન્ટ માટે બીજું કમ્પ્યુટર", a: "કંપનીઓ → ડિવાઇસ → એક વધુ ડિવાઇસ બનાવો (દા.ત. બીજી બિલ્ડિંગ), પછી પગલાં 3–4." },
      { q: "ક્લાયન્ટ પૈસા ભરવાનું બંધ કરે", a: <>કંપનીઓ → <b>સ્થગિત કરો</b>: એક મિનિટમાં તેમનાં લોગિન બંધ થાય છે. ફરી શરૂ કરવા <b>ચાલુ કરો</b>.</> },
      { q: "નવું ઇન્સ્ટોલર વર્ઝન (કોડ બદલાય પછી)", a: <>બિલ્ડ PC પર <C>deploy\edge\windows\build.ps1</C> ચલાવો, પછી <C>deploy\edge\windows\Output\*</C> ને
        સર્વર પર <C>/var/www/netraiq-v2/downloads/</C> માં કૉપિ કરો.</> },
    ],
  },
  trouble: {
    icon: "alert", title: "કંઈ કામ ન કરે તો",
    items: [
      { q: "“Setup code not accepted”", a: <>કોડ પહેલેથી વપરાઈ ગયો છે, સમય પૂરો થયો છે અથવા ખોટો લખાયો છે: <b>નવો સેટઅપ કોડ</b> બનાવો અને ઇન્સ્ટોલર ફરી ચલાવો.</> },
      { q: "ઇન્સ્ટોલર ભૂલ સાથે અટકી જાય", a: <>કારણ <C>C:\NetraIQ\install.log</C> (Windows) અથવા <C>/opt/netraiq/install.log</C> ના છેડે છે. મોટે ભાગે ઇન્ટરનેટ
        કનેક્શન; તે ઠીક કરીને ઇન્સ્ટોલર ફરી ચલાવો.</> },
      { q: "ડિવાઇસ ઓફલાઇન", a: <>કમ્પ્યુટર બંધ છે, સ્લીપમાં છે અથવા ઇન્ટરનેટ નથી. Pi પર ઇન્સ્ટોલરનો વિકલ્પ <C>--stay-online</C> તેને સ્લીપમાં જતું અટકાવે છે
        અને Wi-Fi તૂટે ત્યારે ફરી જોડે છે.</> },
      { q: "કેમેરામાં ચિત્ર નથી દેખાતું", a: <>કેમેરા / NVR નું સરનામું, પોર્ટ અથવા લોગિન ખોટું છે, અથવા ડિવાઇસ કેમેરાના નેટવર્ક સુધી પહોંચી શકતું નથી. કેમેરા
        ક્લાયન્ટના કમ્પ્યુટરથી (એ જ નેટવર્ક પર) પહોંચી શકાય તેવો હોવો જોઈએ, ઇન્ટરનેટથી નહીં.</> },
      { q: "“At most N cameras can be analysed at once”", a: <>જો કમ્પ્યુટર પૂરતું શક્તિશાળી હોય તો તે ડિવાઇસ માટે <b>એકસાથે AI કેમેરા</b> વધારો
        (સેટઅપ → એજ ડિવાઇસ → બદલો).</> },
    ],
  },
});
