// Camera selection: one camera at a time (a switch button lists every camera; the ones with AI on first), its live
// analysis with the counting line(s) drawn on it (which side is inside), and everyone who crossed a line, with a
// picture and the time. Each person can be named right on the card, as on the Staff page: pick a staff member or make
// a new one, and the face is added to their photos ("train"); a recognised name can be confirmed or corrected.
import { useEffect, useRef, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { api, go, media, send, usePoll } from "@/lib/data";
import PageHeader from "@/components/ui/PageHeader";
import Segmented from "@/components/ui/Segmented";
import Button from "@/components/ui/Button";
import Icon from "@/components/ui/Icon";
import LiveImg from "@/components/LiveImg";
import { Card, CardBody, CardHeader } from "@/components/ui/Card";
import { Alert, EmptyState } from "@/components/ui/Feedback";
import { useToast } from "@/components/ui/Toast";
import { cropJpeg } from "@/components/IdentifyPerson";
import { LineMark, type Line } from "@/pages/Counter";

const TX = {
  en: {
    title: "Camera selection", eyebrow: "One camera", desc: "Watch one camera's analysis with its counting line, and see who came in. Name people right here to teach the AI your staff.",
    switchCam: "Switch camera", aiOnGroup: "AI on", aiOffGroup: "AI off (picture only)", none: "No camera yet", noneDesc: "Add your cameras in Setup.", toSetup: "Setup",
    peopleNow: "People now", cameIn: "Came in", wentOut: "Went out", starting: "The camera AI is starting…",
    aiOffNote: "AI is off for this camera: no analysis or counting. Turn it on to see people and count them.", turnOn: "Turn AI on",
    slow: "Counting may miss people: this computer is too busy. The AI looks at {f} pictures a second on this camera, and counting someone walking through needs about 5. Free memory: {m} of {t} MB. Close programs you do not need, or turn AI off on cameras you do not use.",
    noLines: "No counting line on this camera, so nobody is counted. Draw one across the door or passage.", draw: "Draw a line", editLine: "Edit line",
    inside: "INSIDE", outside: "OUTSIDE",
    list: "People", listDesc: "Everyone the camera saw (Seen) and who crossed the line (Came in / Went out), with a picture and the time. Say who they are to teach the AI.",
    in: "Came in", out: "Went out", seen: "Seen", all: "All", today: "Today", yesterday: "Yesterday", nobody: "Nobody here on this day.",
    unknown: "Unknown", same: "Yes, same person: train", different: "No, a different person",
    who: "Who is this?", choose: "Choose a staff member…", newPerson: "+ New person (new staff)", name: "Name", role: "Role or team (optional)",
    consent: "This person agreed to their face being stored and used for recognition at this site.", saveTrain: "Save and train", cancel: "Cancel",
    looksLike: "The AI thinks this may be {n}", confirmed: "Confirmed", named: "Named by you", wrong: "Marked as a different person: say who it is",
    trained: "Saved: {n} will be recognised better.", noPhoto: "No picture", noTrain: "No picture of this person, so it cannot be used for training.",
    facesUsed: "Face photo used for training", del: "Delete", delQ: "Delete this entry? It is also removed from the counts.", deleted: "Deleted", view: "Whole picture", close: "Close", needName: "Enter a name", needConsent: "Tick the consent box first",
  },
  gu: {
    title: "કેમેરા પસંદગી", eyebrow: "એક કેમેરા", desc: "એક કેમેરાનું વિશ્લેષણ તેની ગણતરી રેખા સાથે જુઓ અને કોણ આવ્યું તે જુઓ. AI ને તમારો સ્ટાફ શીખવવા અહીં જ નામ આપો.",
    switchCam: "કેમેરા બદલો", aiOnGroup: "AI ચાલુ", aiOffGroup: "AI બંધ (ફક્ત ચિત્ર)", none: "હજી કોઈ કેમેરા નથી", noneDesc: "સેટઅપમાં તમારા કેમેરા ઉમેરો.", toSetup: "સેટઅપ",
    peopleNow: "હાલ લોકો", cameIn: "અંદર આવ્યા", wentOut: "બહાર ગયા", starting: "કેમેરા AI શરૂ થાય છે…",
    aiOffNote: "આ કેમેરા માટે AI બંધ છે: વિશ્લેષણ કે ગણતરી નથી. લોકો જોવા અને ગણવા માટે તેને ચાલુ કરો.", turnOn: "AI ચાલુ કરો",
    slow: "ગણતરીમાં લોકો છૂટી શકે છે: આ કમ્પ્યુટર ખૂબ વ્યસ્ત છે. આ કેમેરા પર AI સેકન્ડમાં {f} ચિત્રો જુએ છે, અને ચાલતા વ્યક્તિને ગણવા લગભગ 5 જોઈએ. ખાલી મેમરી: {t} MB માંથી {m} MB. જરૂર ન હોય તેવા પ્રોગ્રામ બંધ કરો, અથવા ન વપરાતા કેમેરા પર AI બંધ કરો.",
    noLines: "આ કેમેરા પર ગણતરી રેખા નથી, તેથી કોઈ ગણાતું નથી. દરવાજા કે રસ્તા પર રેખા દોરો.", draw: "રેખા દોરો", editLine: "રેખા બદલો",
    inside: "અંદર", outside: "બહાર",
    list: "લોકો", listDesc: "કેમેરાએ જોયેલા બધા (જોવા મળ્યા) અને રેખા પાર કરનારા (અંદર / બહાર), ચિત્ર અને સમય સાથે. AI ને શીખવવા તેઓ કોણ છે તે કહો.",
    in: "અંદર આવ્યા", out: "બહાર ગયા", seen: "જોવા મળ્યા", all: "બધા", today: "આજે", yesterday: "ગઈકાલે", nobody: "આ દિવસે અહીં કોઈ નથી.",
    unknown: "અજાણ્યા", same: "હા, એ જ વ્યક્તિ: શીખવો", different: "ના, બીજી વ્યક્તિ",
    who: "આ કોણ છે?", choose: "સ્ટાફ સભ્ય પસંદ કરો…", newPerson: "+ નવી વ્યક્તિ (નવો સ્ટાફ)", name: "નામ", role: "ભૂમિકા અથવા ટીમ (વૈકલ્પિક)",
    consent: "આ વ્યક્તિએ તેમનો ચહેરો સાચવવા અને આ સાઇટ પર ઓળખ માટે વાપરવા સંમતિ આપી છે.", saveTrain: "સાચવો અને શીખવો", cancel: "રદ કરો",
    looksLike: "AI ને લાગે છે કે આ {n} હોઈ શકે", confirmed: "પુષ્ટિ થઈ", named: "તમે નામ આપ્યું", wrong: "બીજી વ્યક્તિ તરીકે ચિહ્નિત: તે કોણ છે તે કહો",
    trained: "સાચવ્યું: {n} હવે વધુ સારી રીતે ઓળખાશે.", noPhoto: "ચિત્ર નથી", noTrain: "આ વ્યક્તિનું ચિત્ર નથી, તેથી શીખવવા માટે વાપરી શકાય નહીં.",
    facesUsed: "શીખવવા માટે વપરાતો ચહેરાનો ફોટો", del: "કાઢી નાખો", delQ: "આ એન્ટ્રી કાઢી નાખવી? તે ગણતરીમાંથી પણ દૂર થશે.", deleted: "કાઢી નાખ્યું", view: "આખું ચિત્ર", close: "બંધ કરો", needName: "નામ લખો", needConsent: "પહેલાં સંમતિ બોક્સ પર ટિક કરો",
  },
};
type TxKey = keyof typeof TX.en;
type Tx = (k: TxKey, v?: Record<string, string | number>) => string;
function useTx(): Tx {
  const { lang } = usePrefs();
  const d = TX[lang === "gu" ? "gu" : "en"];
  return (k, v = {}) => Object.entries(v).reduce((s, [a, b]) => s.replace(`{${a}}`, String(b)), d[k]);
}

type CamItem = { id: string; name: string; ai_on: boolean; ai: boolean; lines: number };
type Entry = { id: string; at: string; dir: "in" | "out" | "seen"; name: string | null; line_name: string | null; photo: string | null; frame: string | null;
  checked: "ok" | "wrong" | "named" | null; faces: string[]; face_name: string | null };
type View = { cameras: CamItem[]; cam: (CamItem & { count_lines: Line[]; speed?: { fps: number | null; free_mb: number; total_mb: number } }) | null; day: string; today: string; totals: { in: number; out: number }; entries: Entry[] };
type Live = { cameras: { id: string; live: { in_cabin: number } | null }[] };
type Staff = { id: string; name: string };

const KEY = "netraiq.camsel";
const ymd = (d: Date) => d.toLocaleDateString("en-CA");
const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
async function asDataUrl(url: string): Promise<string> {
  const b = await (await fetch(url)).blob();
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.readAsDataURL(b); });
}
/** The photo to train with: the AI's own face photo of this person if there is one, else the head of the crossing picture. */
async function trainingPhoto(e: Entry, face: number): Promise<string | null> {
  if (e.faces[face]) return asDataUrl(media(`/faces/${e.faces[face]}`));
  if (e.photo) return cropJpeg(await asDataUrl(media(`/crossings/${e.photo}`)), { x: 0.12, y: 0, w: 0.76, h: 0.45 });
  return null;
}

export default function CamSelectPage() {
  const tx = useTx();
  const toast = useToast();
  const [camId, setCamId] = useState<string | null>(() => localStorage.getItem(KEY));
  const [dir, setDir] = useState<"in" | "out" | "seen" | "all">("all");
  const [day, setDay] = useState(ymd(new Date()));
  const [view, reload] = usePoll<View>(`/api/camview?cam=${camId ?? ""}&day=${day}&dir=${dir}`, 8000);
  const [live] = usePoll<Live>("/api/live", 3000);
  const [staff, setStaff] = useState<Staff[]>([]);
  const [big, setBig] = useState<string | null>(null);
  const [busyAi, setBusyAi] = useState(false);
  const loadStaff = () => api<{ staff: Staff[] }>("/api/staff").then((d) => d && setStaff(d.staff.sort((a, b) => a.name.localeCompare(b.name))));
  useEffect(() => { loadStaff(); }, []);

  const cam = view?.cam ?? null;
  const pick = (id: string) => { setCamId(id); localStorage.setItem(KEY, id); };
  const now = live?.cameras?.find((c) => c.id === cam?.id)?.live?.in_cabin;
  const today = view?.today ?? ymd(new Date());
  const turnOn = async () => {
    if (!cam || !view) return;
    setBusyAi(true);
    const on = [...view.cameras.filter((c) => c.ai_on).map((c) => c.id), cam.id];
    const r = await send("POST", "/api/ai-cameras", { cams: on });
    setBusyAi(false);
    if (!r.ok) toast("error", r.data.error ?? "Error");
    reload();
  };

  if (view && !view.cameras.length) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow={tx("eyebrow")} icon="camera" title={tx("title")} description={tx("desc")} />
        <Card><CardBody><EmptyState icon="camera" title={tx("none")} description={tx("noneDesc")}
          action={<Button icon="settings" onClick={() => go("/setup")}>{tx("toSetup")}</Button>} /></CardBody></Card>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={tx("title")} icon="camera" title={cam?.name ?? tx("title")} description={tx("desc")}
        actions={view && cam ? <CameraSwitch cams={view.cameras} current={cam.id} onPick={pick} tx={tx} /> : null} />

      {cam && (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_260px]">
          <div className="space-y-3">
            <LiveWithLines cam={cam} tx={tx} />
            <div className="flex flex-wrap items-center gap-2">
              {cam.count_lines.length
                ? <Button size="sm" variant="outline" icon="edit" onClick={() => go(`/counter/lines?cam=${cam.id}`)}>{tx("editLine")}</Button>
                : null}
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3 xl:grid-cols-1 xl:content-start">
            <Figure label={tx("peopleNow")} value={cam.ai ? now ?? "–" : "–"} icon="users" />
            <Figure label={tx("cameIn")} value={view?.totals.in ?? 0} icon="arrowRight" tone="#257de0" />
            <Figure label={tx("wentOut")} value={view?.totals.out ?? 0} icon="logout" tone="#f47230" />
          </div>
        </div>
      )}

      {cam && cam.ai && cam.count_lines.length > 0 && cam.speed?.fps != null && cam.speed.fps < 3 && (
        <Alert tone="warn" icon="alert">{tx("slow", { f: cam.speed.fps.toFixed(1), m: cam.speed.free_mb, t: cam.speed.total_mb })}</Alert>
      )}
      {cam && !cam.ai_on && (
        <Alert tone="warn" icon="alert">
          <div className="flex flex-wrap items-center justify-between gap-3"><span>{tx("aiOffNote")}</span>
            <Button size="sm" icon="spark" loading={busyAi} onClick={turnOn}>{tx("turnOn")}</Button></div>
        </Alert>
      )}
      {cam && !cam.count_lines.length && (
        <Alert tone="info" icon="info">
          <div className="flex flex-wrap items-center justify-between gap-3"><span>{tx("noLines")}</span>
            <Button size="sm" icon="edit" onClick={() => go(`/counter/lines?cam=${cam.id}`)}>{tx("draw")}</Button></div>
        </Alert>
      )}

      {cam && <hr className="border-t-2 border-line" aria-hidden="true" />}

      {cam && (
        <Card>
          <CardHeader icon="users" title={tx("list")} description={tx("listDesc")} count={view?.entries.length}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Segmented value={dir} onChange={setDir} options={[{ value: "all", label: tx("all") }, { value: "seen", label: tx("seen") }, { value: "in", label: tx("in") }, { value: "out", label: tx("out") }]} />
                <Segmented value={day === today ? "t" : day === addDays(today, -1) ? "y" : "x"} onChange={(v) => v !== "x" && setDay(v === "t" ? today : addDays(today, -1))}
                  options={[{ value: "t", label: tx("today") }, { value: "y", label: tx("yesterday") }]} />
                <input type="date" className="field h-8 w-auto text-sm" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value)} />
              </div>
            } />
          <CardBody>
            {!view?.entries.length ? <p className="text-sm text-muted">{tx("nobody")}</p> : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {view.entries.map((e) => (
                  <PersonCard key={e.id} e={e} camName={cam.name} staff={staff} tx={tx} onBig={setBig}
                    onChanged={(newStaff) => { reload(); if (newStaff) loadStaff(); }} />
                ))}
              </div>
            )}
          </CardBody>
        </Card>
      )}

      {big && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/80 p-6" onClick={() => setBig(null)} role="dialog" aria-label={tx("view")}>
          <img src={big} alt="" className="max-h-full max-w-full rounded-xl" />
          <Button className="absolute right-6 top-6" variant="outline" icon="x" onClick={() => setBig(null)}>{tx("close")}</Button>
        </div>
      )}
    </div>
  );
}

/** The "Switch camera" button: a list of every camera, those with AI on first. */
function CameraSwitch({ cams, current, onPick, tx }: { cams: CamItem[]; current: string; onPick: (id: string) => void; tx: Tx }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", f);
    return () => document.removeEventListener("mousedown", f);
  }, [open]);
  const group = (label: string, list: CamItem[]) => list.length ? (
    <div className="py-1">
      <p className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{label}</p>
      {list.map((c) => (
        <button key={c.id} type="button" role="menuitemradio" aria-checked={c.id === current} onClick={() => { onPick(c.id); setOpen(false); }}
          className={`flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm ${c.id === current ? "bg-tint text-accent" : "hover:bg-subtle"}`}>
          <span className={`h-2 w-2 shrink-0 rounded-full ${c.ai_on ? (c.ai ? "bg-good" : "bg-warn") : "bg-line-strong"}`} />
          <span className="flex-1 truncate">{c.name}</span>
          {c.lines > 0 && <Icon name="door" size={13} />}
          {c.id === current && <Icon name="check" size={14} />}
        </button>
      ))}
    </div>
  ) : null;
  const cur = cams.find((c) => c.id === current);
  return (
    <div ref={ref} className="relative">
      <Button variant="outline" icon="camera" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}>
        {tx("switchCam")}: <span className="text-accent">{cur?.name}</span> <span aria-hidden>▾</span>
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-2 max-h-[420px] w-64 overflow-auto rounded-xl border border-line bg-panel shadow-xl">
          {group(tx("aiOnGroup"), cams.filter((c) => c.ai_on))}
          {group(tx("aiOffGroup"), cams.filter((c) => !c.ai_on))}
        </div>
      )}
    </div>
  );
}

/** The live analysis video (or the camera's picture when AI is off) with the counting lines drawn on top. */
function LiveWithLines({ cam, tx }: { cam: View["cam"] & {}; tx: Tx }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {                                              // the picture size, so the lines sit exactly on the video
    setSize(null);
    let live = true, timer: ReturnType<typeof setTimeout>;
    const probe = () => {
      const i = new Image();
      i.onload = () => { if (live && i.naturalWidth) setSize({ w: i.naturalWidth, h: i.naturalHeight }); };
      i.onerror = () => { if (live) timer = setTimeout(probe, 3000); };
      i.src = media(cam.ai ? `/ai/${cam.id}/frame.jpg?t=${Date.now()}` : `/snap/${cam.id}.jpg?t=${Date.now()}`);
    };
    probe();
    return () => { live = false; clearTimeout(timer); };
  }, [cam.id, cam.ai]);
  const [tick, setTick] = useState(0);
  useEffect(() => { if (cam.ai) return; const t = setInterval(() => setTick((n) => n + 1), 5000); return () => clearInterval(t); }, [cam.ai]);
  const W = size?.w ?? 16, H = size?.h ?? 9;
  return (
    <div className="relative overflow-hidden rounded-2xl bg-black ring-1 ring-line" style={{ aspectRatio: `${W} / ${H}` }}>
      {cam.ai ? <LiveImg key={cam.id} src={media(`/ai/${cam.id}/video`)} alt={cam.name} className="absolute inset-0 h-full w-full object-fill" />
        : <img src={media(`/snap/${cam.id}.jpg?t=${tick}`)} alt={cam.name} className="absolute inset-0 h-full w-full object-fill" />}
      {!cam.ai && cam.ai_on && <div className="absolute inset-x-0 bottom-0 bg-black/60 py-2 text-center text-sm text-white">{tx("starting")}</div>}
      {size && cam.count_lines.length > 0 && (
        <svg viewBox={`0 0 ${W} ${H}`} className="pointer-events-none absolute inset-0 h-full w-full">
          {cam.count_lines.map((l, i) => <LineMark key={l.id} l={l} W={W} H={H} n={i + 1} tx={(k) => tx(k)} />)}
        </svg>
      )}
    </div>
  );
}

/** One person who crossed: picture, time, name, and naming / training right on the card (as on the Staff page). */
function PersonCard({ e, camName, staff, tx, onBig, onChanged }: {
  e: Entry; camName: string; staff: Staff[]; tx: Tx; onBig: (src: string) => void; onChanged: (newStaff: boolean) => void;
}) {
  const toast = useToast();
  const [picking, setPicking] = useState(false);              // named person: "different person" opens the picker
  const [pick, setPick] = useState("");
  const [name, setName] = useState(""), [role, setRole] = useState(""), [consent, setConsent] = useState(false);
  const [face, setFace] = useState(0);
  const [busy, setBusy] = useState(false);
  const canTrain = !!(e.photo || e.faces.length);
  const exclude = e.checked === "wrong" ? null : e.name;
  useEffect(() => {                                              // the AI's guess (face recognised later) as the starting choice
    if (!pick && !e.name && e.face_name) { const s = staff.find((x) => x.name === e.face_name); if (s) setPick(s.id); }
  }, [e.face_name, e.name, staff, pick]);

  const train = async (body: Record<string, unknown>, verdict: "ok" | "named", label: string, isNew: boolean) => {
    setBusy(true);
    try {
      const photo = await trainingPhoto(e, face);
      if (!photo) { toast("error", tx("noTrain")); return; }
      const r = await send("POST", "/api/identify", { photo, ...body });
      if (!r.ok) { toast("error", r.data.error ?? "Error"); return; }
      const who = r.data.identified?.name ?? label;
      await send("POST", "/api/counter/check", { id: e.id, verdict, name: who });
      toast("success", tx("trained", { n: who }));
      setPicking(false); setPick(""); setName(""); setRole(""); setConsent(false);
      onChanged(isNew);
    } catch { toast("error", tx("noTrain")); }
    finally { setBusy(false); }
  };
  const save = () => {
    if (pick === "__new") {
      if (!name.trim()) return toast("info", tx("needName"));
      if (!consent) return toast("info", tx("needConsent"));
      return train({ name: name.trim(), role: role.trim(), consent: true }, "named", name.trim(), true);
    }
    const s = staff.find((x) => x.id === pick);
    if (s) return train({ staff_id: s.id }, "named", s.name, false);
  };
  const same = () => { const s = staff.find((x) => x.name === e.name); if (s) train({ staff_id: s.id }, "ok", s.name, false); };
  const different = async () => {
    const r = await send("POST", "/api/counter/check", { id: e.id, verdict: "wrong" });
    if (r.ok) { setPicking(true); onChanged(false); } else toast("error", r.data.error ?? "Error");
  };

  const remove = async () => {
    if (!confirm(tx("delQ"))) return;
    const r = await send("POST", "/api/counter/delete", { id: e.id });
    if (r.ok) { toast("success", tx("deleted")); onChanged(false); } else toast("error", r.data.error ?? "Error");
  };
  // the sharp face photo (full-resolution snapshot) identifies best; else the person's photo from the counting camera
  const pic = e.faces[face] ? media(`/faces/${e.faces[face]}`) : e.photo ? media(`/crossings/${e.photo}`) : null;
  const showPicker = canTrain && (!e.name || picking) && e.checked !== "named";
  return (
    <div className="flex flex-col overflow-hidden rounded-xl bg-subtle/50 ring-1 ring-line">
      <button type="button" className="relative block h-80 w-full bg-black" onClick={() => e.frame ? onBig(media(`/crossings/${e.frame}`)) : pic && onBig(pic)} title={tx("view")}>
        {pic ? <img src={pic} alt="" className="h-full w-full object-contain" loading="lazy" />
          : <span className="grid h-full place-items-center text-xs text-white/60">{tx("noPhoto")}</span>}
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white">
          <span className="h-2 w-2 rounded-full" style={{ background: e.dir === "in" ? "#338ced" : e.dir === "out" ? "#e76624" : "#a1a1aa" }} />{tx(e.dir)}
        </span>
      </button>
      <div className="space-y-2.5 p-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className={`truncate font-semibold ${e.name ? "" : "text-muted"}`}>{e.name ?? tx("unknown")}</span>
          <span className="num shrink-0 text-xs text-muted">{e.at.slice(11, 19)}</span>
          <button type="button" onClick={remove} title={tx("del")} aria-label={tx("del")}
            className="-mr-1 grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-bad/10 hover:text-bad"><Icon name="trash" size={14} /></button>
        </div>
        <p className="truncate text-xs text-muted">{camName}{e.line_name ? ` · ${e.line_name}` : ""}</p>
        {e.checked && (
          <p className={`inline-flex items-center gap-1 text-xs ${e.checked === "wrong" ? "text-warn" : "text-good"}`}>
            <Icon name={e.checked === "wrong" ? "alert" : "checkCircle"} size={12} />
            {e.checked === "ok" ? tx("confirmed") : e.checked === "named" ? tx("named") : tx("wrong")}
          </p>
        )}

        {e.faces.length > 0 && (showPicker || (e.name && e.checked !== "ok" && e.checked !== "named")) && (
          <div>
            <p className="mb-1 text-[11px] text-muted">{tx("facesUsed")}</p>
            <div className="flex gap-1.5">
              {e.faces.map((f, i) => (
                <button key={f} type="button" onClick={() => setFace(i)} aria-pressed={face === i}
                  className={`h-12 w-12 overflow-hidden rounded-lg ring-2 ${face === i ? "ring-accent" : "ring-transparent opacity-70 hover:opacity-100"}`}>
                  <img src={media(`/faces/${f}`)} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        )}

        {!canTrain && <p className="text-xs text-muted">{tx("noTrain")}</p>}

        {canTrain && e.name && !picking && e.checked !== "ok" && e.checked !== "named" && e.checked !== "wrong" && (
          <div className="grid gap-2 pt-1 [&>button]:w-full">
            <Button size="sm" variant="secondary" icon="check" loading={busy} onClick={same}>{tx("same")}</Button>
            <Button size="sm" variant="outline" icon="x" onClick={different}>{tx("different")}</Button>
          </div>
        )}

        {showPicker && (
          <div className="space-y-2 rounded-lg border border-line bg-panel p-2.5">
            <p className="text-xs font-semibold">{tx("who")}</p>
            {e.face_name && !e.name && <p className="text-[11px] text-muted">{tx("looksLike", { n: e.face_name })}</p>}
            <select className="field h-9 w-full text-sm" value={pick} onChange={(x) => setPick(x.target.value)} aria-label={tx("who")}>
              <option value="">{tx("choose")}</option>
              {staff.filter((s) => s.name !== exclude).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              <option value="__new">{tx("newPerson")}</option>
            </select>
            {pick === "__new" && (
              <>
                <input className="field h-9 w-full text-sm" placeholder={tx("name")} value={name} maxLength={80} onChange={(x) => setName(x.target.value)} />
                <input className="field h-9 w-full text-sm" placeholder={tx("role")} value={role} maxLength={80} onChange={(x) => setRole(x.target.value)} />
                <label className="flex items-start gap-2 text-[11px] text-muted"><input type="checkbox" className="mt-0.5" checked={consent} onChange={(x) => setConsent(x.target.checked)} />{tx("consent")}</label>
              </>
            )}
            <div className="flex gap-2">
              <Button size="sm" icon="check" loading={busy} disabled={!pick} onClick={save}>{tx("saveTrain")}</Button>
              {picking && <Button size="sm" variant="ghost" onClick={() => setPicking(false)}>{tx("cancel")}</Button>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Figure({ label, value, icon, tone }: { label: string; value: React.ReactNode; icon: "users" | "arrowRight" | "logout"; tone?: string }) {
  return (
    <div className="card flex items-center gap-3 p-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: `color-mix(in srgb, ${tone ?? "var(--accent)"} 14%, var(--tint))`, color: tone ?? "var(--accent)" }}>
        <Icon name={icon} size={18} />
      </span>
      <div><p className="text-xs font-medium text-muted">{label}</p><p className="num text-2xl font-bold leading-tight">{value}</p></div>
    </div>
  );
}
