import type { Context } from "./context.ts";
import type { Services } from "./server.ts";
import { dayOf, timeOf } from "./util.ts";

const FACES_DAYS = 14, EVENTS_DAYS = 90, DAY = 86_400_000;

/** Once a day: old face photos and camera notes go, and entry photos when the user gave them an end. Counts always stay. */
export function tidy(c: Context, s: Services): { faces: number; entries: number } {
  const ago = (days: number) => new Date(c.now().getTime() - days * DAY), keep = s.settings.all.keep_photos_days;
  const faces = c.db.all("select id from faces where at < ?", timeOf(ago(FACES_DAYS))).map((x) => x.id as string);
  if (faces.length) s.faces.remove(faces);
  c.db.run("delete from camera_events where at < ?", timeOf(ago(EVENTS_DAYS)));
  let entries = 0;
  for (; keep > 0;) {                            // in small steps, so nothing else has to wait long
    const old = c.db.all("select id, photo, scene from passes where day < ? and (photo is not null or scene is not null) limit 500", dayOf(ago(keep)));
    if (!old.length) break;
    c.db.tx(() => old.forEach((p) => c.db.run("update passes set photo = null, scene = null where id = ?", p.id)));
    c.dropPhotos(...old.flatMap((p) => [p.photo, p.scene]));
    entries += old.length;
  }
  return { faces: faces.length, entries };
}
