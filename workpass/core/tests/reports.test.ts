import assert from "node:assert/strict";
import { test } from "node:test";
import { department, overview, visits, type Entry } from "../src/reports.ts";

const D = { a: "Sales", b: "HR" }, NOW = new Date("2027-01-01T12:00:00");
const e = (time: string, dir: "in" | "out", dept_id = "a", who: string | null = "p1", day = "2027-01-01"): Entry => ({ at: `${day} ${time}:00`, day, dir, dept_id, who, name: who });
const how = (l: Entry[]) => visits(l, D, NOW).map((v) => [v.dept, v.in?.slice(11, 16) ?? null, v.out?.slice(11, 16) ?? null, v.how, v.minutes]);

test("came in and left", () => assert.deepEqual(how([e("09:00", "in"), e("10:30", "out")]), [["Sales", "09:00", "10:30", "left", 90]]));
test("still inside today", () => assert.deepEqual(how([e("11:00", "in")]), [["Sales", "11:00", null, "inside now", 60]]));
test("no exit on an earlier day", () => assert.equal(how([e("11:00", "in", "a", "p1", "2026-12-31")])[0][3], "still inside at day end"));
test("counted twice at the door is one visit", () => assert.equal(how([e("09:00", "in"), e("09:01", "in"), e("10:00", "out")]).length, 1));
test("exit not seen", () => assert.deepEqual(how([e("09:00", "in"), e("10:00", "in")]).map((v) => v[3]), ["exit not seen", "inside now"]));
test("entering another department ends the visit", () => assert.deepEqual(how([e("09:00", "in"), e("10:00", "in", "b")])[0], ["Sales", "09:00", "10:00", "auto-exit: seen entering HR", 60]));
test("only an exit", () => assert.deepEqual(how([e("09:00", "out")]), [["Sales", null, "09:00", "entry not seen", null]]));
test("unknown people count as visits, not as people", () => {
  const r = overview([e("09:00", "in", "a", null), e("09:05", "in", "a", null), e("09:10", "in")], D, NOW);
  assert.deepEqual(r.totals, { visits: 3, people: 1, unknown: 2 });
});
test("several days: averages and every date in the list", () => {
  const l = [e("09:00", "in", "a", "p1", "2026-12-29"), e("17:00", "out", "a", "p1", "2026-12-29"), e("10:00", "in", "a", "p1", "2026-12-31"), e("18:00", "out", "a", "p1", "2026-12-31")];
  const r = department(l, D, "a", "2026-12-29", "2026-12-31", NOW);
  assert.deepEqual(r.by_day!.map((d) => d.in), [1, 0, 1]);
  assert.deepEqual(r.people[0].avg, { days: 2, in: "09:30", in_days: 2, out: "17:30", out_days: 2, min: 480, min_days: 2 });
});
