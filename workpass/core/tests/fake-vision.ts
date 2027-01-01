// Speaks like vision/service.py, without cameras: answers what the test asks for through the name of a camera.
import { createInterface } from "node:readline";
const say = (m: object) => console.log(JSON.stringify(m));
let photos = "";
createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.start) { photos = m.start.photos; say({ ready: { people: "GPU", faces: "CPU", chip: "test" } }); }
  if (m.set) { console.error(`set ${JSON.stringify({ ...m.set, photos })}`); console.log("not json"); }
  if (m.set?.cameras.some((c: any) => c.url === "9")) process.exit(3);
  const cam = m.set?.cameras.find((c: any) => c.ai);
  if (cam) {
    const now = Date.now() / 1000;
    say({ entry: { id: `${cam.id}-1`, camera_id: cam.id, at: "2027-01-01 09:00:00", dir: "in", line: "l1", track: 7, staff_id: null } });
    say({ health: [{ id: cam.id, stream: "sub", graphics_card: true, last_picture: now - 500, error: null, events: [{ at: now - 60, what: "lost", stream: "main", reason: "the stream ended" }, { at: now - 20, what: "sub", seconds: 40.2 }] }] });
  }
  if (m.still) say({ still: m.still, jpeg: m.camera.startsWith("cam") ? Buffer.alloc(10, 1).toString("base64") : null });
  for (const id of m.view ?? []) say({ live: id, jpeg: Buffer.from("picture").toString("base64") });
  if (m.stop) { console.error("stopping"); process.exit(0); }
});
