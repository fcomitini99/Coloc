// Tests : node --test scripts/
import test from "node:test";
import assert from "node:assert/strict";
import { plan, decide, parisNow, PEOPLE } from "./notify-logic.mjs";

// Semaine du lundi 14 déc. 2026 : jeudi 10, samedi 12, dimanche 13.
const W = "2026-12-14";
const vote = (days, maybe = []) => ({ days, maybe, ts: 1 });
const run = (now, votes = {}, decisions = {}, sent = new Set()) => plan({ now, votes, decisions, sent });
const keys = r => r.notifs.map(n => n.key);

test("jeudi 19 h : invitation à tout le monde pour la semaine suivante", () => {
  assert.ok(!keys(run("2026-12-10T18:45")).includes("open_" + W));
  const r = run("2026-12-10T19:00");
  const n = r.notifs.find(n => n.key === "open_" + W);
  assert.deepEqual(n.to, PEOPLE);
  assert.match(n.body, /dimanche 13 déc\. à 12 h/);
});

test("samedi 19 h : relance seulement ceux qui n'ont rien saisi", () => {
  const votes = { [W + "_Charles"]: vote([1]), [W + "_Monica"]: vote([], [2]) };
  const sent = new Set(["open_" + W]);
  assert.ok(!keys(run("2026-12-12T18:59", votes, {}, sent)).includes("remind1_" + W));
  const n = run("2026-12-12T19:00", votes, {}, sent).notifs.find(n => n.key === "remind1_" + W);
  assert.deepEqual(n.to, ["Emanuela", "Federico", "Julien", "Marie-Liesse"]);
});

test("dimanche midi : rien avant, décision à 12 h", () => {
  const votes = Object.fromEntries(PEOPLE.slice(0, 4).map(p => [W + "_" + p, vote([2])]));
  assert.equal(run("2026-12-13T11:59", votes).decisionWrites.length, 0);
  const r = run("2026-12-13T12:00", votes);
  assert.equal(r.decisionWrites[0].body.day, 2);
  assert.equal(r.decisionWrites[0].body.reason, "most");
  assert.match(r.notifs.find(n => n.key === "chosen_" + W).body, /4\/6/);
});

test("6/6 : retenu tout de suite, même avant dimanche", () => {
  const votes = Object.fromEntries(PEOPLE.map(p => [W + "_" + p, vote([4])]));
  const r = run("2026-12-11T08:00", votes);
  assert.equal(r.decisionWrites[0].body.reason, "all");
  assert.match(r.notifs.find(n => n.key === "chosen_" + W).body, /6\/6/);
});

test("égalité parfaite : annonce des jours ex aequo", () => {
  const votes = { [W + "_Charles"]: vote([0, 3]), [W + "_Julien"]: vote([0, 3]), [W + "_Monica"]: vote([5]) };
  const r = run("2026-12-13T12:15", votes);
  const d = r.decisionWrites[0].body;
  assert.equal(d.status, "tie");
  assert.deepEqual(d.days, [0, 3]);
  const n = r.notifs.find(n => n.key === "tie_" + W);
  assert.match(n.body, /lundi 14 déc\., jeudi 17 déc\./);
  // une fois annoncée, plus de relance ni de nouvelle annonce
  const again = run("2026-12-13T12:30", votes, { [W]: d }, new Set(["tie_" + W]));
  assert.equal(again.notifs.length, 0);
});

test("égalité de oui départagée par les peut-être", () => {
  const c = decide([["a"], ["a"], [], [], [], [], []], [[], ["b"], [], [], [], [], []], 6, true);
  assert.deepEqual([c.status, c.day, c.byMaybe], ["chosen", 1, true]);
});

test("choix manuel parmi les ex aequo : annoncé comme résultat", () => {
  const dec = { status: "chosen", reason: "pick", day: 3, present: ["Charles", "Julien"], maybe: [], absent: [] };
  const n = run("2026-12-13T13:00", {}, { [W]: dec }).notifs.find(n => n.key === "chosen_" + W);
  assert.match(n.body, /ex aequo/);
});

test("heure de Paris : hiver UTC+1, été UTC+2", () => {
  assert.equal(parisNow(new Date("2026-12-13T11:00:00Z")), "2026-12-13T12:00");
  assert.equal(parisNow(new Date("2026-06-14T10:00:00Z")), "2026-06-14T12:00");
});
