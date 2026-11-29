// Tâches ménagères : propositions en cascade selon la « dette » (pure, testable).
//
// chores/<id>   {name, kind: "weekly"|"reset", every, anchor, needed, cycle, active}
// chorelog/<id> {chore, person, type: "done"|"skip", week, ts}
// offers/<id>   {chore, name, cycle, order[], idx, state, notifiedIdx, offeredAt}
//   id = <chore>_<cycle> ; cycle = lundi de la semaine (weekly) ou instant de réactivation (reset)
//   state : offering (en cours) | accepted | closed | exhausted (tous ont refusé)
// La personne la plus en dette pour une tâche est celle qui l'a faite le moins de fois (égalité : hasard).
import { PEOPLE, addDays, mondayOf } from "./notify-logic.mjs";

const DAY = 24 * 3600 * 1000;
export const weeksBetween = (a, b) => Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / (7 * DAY));

export function dueInfo(c, thisMon, now) {
  if (c.kind === "weekly") {
    // cycle = dernier lundi « prévu » ; il reste à faire (donc éventuellement en retard) tant qu'aucun relevé ne date de ce lundi ou d'après
    const wk = weeksBetween(c.anchor, thisMon), every = Math.max(1, c.every || 1);
    if (wk < 0) return { due: false, cycle: thisMon };
    const ls = addDays(thisMon, -7 * (wk % every));
    return { due: now >= ls + "T09:00", cycle: ls };
  }
  return { due: c.needed === true, cycle: String(c.cycle || 0) };
}

const norm = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
// tâches de la même catégorie : leurs compteurs s'additionnent
export function sameIds(choreId, chores = {}) {
  const k = norm((chores[choreId] || {}).group);
  return k ? Object.keys(chores).filter(i => norm(chores[i].group) === k) : [choreId];
}
export function debtOrder(choreId, logs, rand = Math.random, chores = {}) {
  const count = Object.fromEntries(PEOPLE.map(p => [p, 0]));
  const ids = sameIds(choreId, chores);
  for (const l of Object.values(logs)) if (ids.includes(l.chore) && l.type === "done" && l.person in count) count[l.person]++;
  const shuffled = [...PEOPLE];                                    // tirage au hasard entre égaux (Fisher-Yates)
  for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
  const ex = (chores[choreId] || {}).exempt || [];                // personnes exemptées de cette tâche
  return shuffled.filter(p => !ex.includes(p)).sort((a, b) => count[a] - count[b]);            // tri stable : le moins actif d'abord
}

export function planChores({ now, nowMs, chores, logs, offers, sent, broadcasts = {}, rand = Math.random }) {
  const thisMon = mondayOf(now.slice(0, 10));
  const out = { offerWrites: [], notifs: [] };
  const all = { ...offers };
  for (const [id, c] of Object.entries(chores)) {
    if (c.active === false) continue;
    const { due, cycle } = dueInfo(c, thisMon, now);
    const oid = id + "_" + cycle;
    const done = c.kind === "weekly" && Object.values(logs).some(l => l.chore === id && l.week && l.week >= cycle);
    if (due && !done && !all[oid]) {
      const o = { chore: id, name: c.name, cycle, order: debtOrder(id, logs, rand, chores), idx: 0, state: "offering", notifiedIdx: -1, createdAt: nowMs };
      all[oid] = o; out.offerWrites.push({ id: oid, data: o });
    }
  }
  const upd = (oid, patch) => { all[oid] = { ...all[oid], ...patch }; out.offerWrites.push({ id: oid, data: patch }); };
  for (const [oid, o] of Object.entries({ ...all })) {
    if (o.state !== "offering") continue;
    const c = chores[o.chore];
    if (!c || c.active === false) { upd(oid, { state: "closed" }); continue; }
    if (c.kind === "weekly" && (o.cycle !== dueInfo(c, thisMon, now).cycle || Object.values(logs).some(l => l.chore === o.chore && l.week && l.week >= o.cycle))) { upd(oid, { state: "closed" }); continue; }
    if (c.kind === "reset" && c.needed !== true) { upd(oid, { state: "closed" }); continue; }
    const ex = c.exempt || [];
    while (o.idx < o.order.length && ex.includes(o.order[o.idx])) { o.idx++; upd(oid, { idx: o.idx }); }   // exemption posée après coup : on saute
    if (o.idx >= o.order.length) {
      upd(oid, { state: "exhausted" });
      if (!sent.has("exh_" + oid)) out.notifs.push({ key: "exh_" + oid, to: PEOPLE, title: "Tous ont refusé", body: `Personne n'a pris « ${o.name} ». Un volontaire peut encore la faire dans l'app.` });
    } else if (o.notifiedIdx !== o.idx) {
      upd(oid, { notifiedIdx: o.idx, offeredAt: nowMs });
      const key = `offer_${oid}_${o.idx}`;
      if (!sent.has(key)) out.notifs.push({ key, to: [o.order[o.idx]], title: "Peux-tu t'en occuper ?", body: `« ${o.name} » : ouvre l'app pour accepter ou refuser.` });
    } else if (o.offeredAt && nowMs - o.offeredAt >= DAY) {
      upd(oid, { idx: o.idx + 1 });                               // sans réponse en 24 h : au suivant
    }
  }
  // « Prévenir tout le monde » : un bouton de l'app écrit broadcasts/<id>
  for (const [bid, b] of Object.entries(broadcasts)) {
    if (sent.has("bc_" + bid)) continue;
    const recent = nowMs - (b.ts || 0) < 2 * DAY;
    out.notifs.push({ key: "bc_" + bid, to: recent ? PEOPLE : [], title: `${b.by} demande un coup de main`, body: `« ${b.name} » : ouvre l'app, onglet Ménage.` });
  }
  return out;
}
