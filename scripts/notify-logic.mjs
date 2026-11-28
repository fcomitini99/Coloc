// Logique pure des notifications (sans accès réseau) : testable.
// Toutes les heures sont en heure de Paris, au format "AAAA-MM-JJTHH:MM".
export const PEOPLE = ["Charles", "Emanuela", "Federico", "Julien", "Marie-Liesse", "Monica"];
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const pd = s => new Date(s + "T00:00:00Z");
export const addDays = (s, n) => { const d = pd(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = s => addDays(s, -((pd(s).getUTCDay() + 6) % 7));
const label = s => { const d = pd(s); return JOURS[d.getUTCDay()] + " " + d.getUTCDate() + " " + MOIS[d.getUTCMonth()]; };
const names = a => a.length ? a.join(", ") : "personne";

export function parisNow(date = new Date()) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const g = t => p.find(x => x.type === t).value;
  return g("year") + "-" + g("month") + "-" + g("day") + "T" + g("hour") + ":" + g("minute");
}

// Calendrier des notifications (pour une semaine commençant le lundi W) :
//  - samedi avant, 10 h : « Nouveau sondage » à tout le monde
//  - dimanche, 18 h : rappel à ceux qui n'ont pas répondu
//  - lundi, 8 h : dernier rappel à ceux qui n'ont pas répondu (date limite : lundi 9 h)
//  - dès qu'un jour est retenu (6 oui, ou lundi 9 h) : résultat à tout le monde
//  - jour du repas, 16 h : « Repas ce soir » aux présents, « tu viens ? » aux peut-être
export function plan({ now, votes, decisions, sent }) {
  const today = now.slice(0, 10), thisMon = mondayOf(today);
  const out = { decisionWrites: [], clearKeys: [], notifs: [] };
  for (const w of [thisMon, addDays(thisMon, 7)]) {
    const dec = decisions[w];
    const since = dec && dec.status === "open" ? dec.reopenedTs || 0 : 0;
    const vote = p => { const v = votes[w + "_" + p]; return v && (v.ts || 0) >= since ? { d: v.days || [], m: v.maybe || [] } : { d: [], m: [] }; };
    const yes = [...Array(7)].map((_, i) => PEOPLE.filter(p => vote(p).d.includes(i)));
    const maybe = [...Array(7)].map((_, i) => PEOPLE.filter(p => vote(p).m.includes(i) && !vote(p).d.includes(i)));
    const answered = PEOPLE.filter(p => vote(p).d.length || vote(p).m.length);
    let deadline = w + "T09:00";
    if (dec && dec.status === "open" && dec.reopenedParis) { const r = dec.reopenedParis, plus = addDays(r.slice(0, 10), 1) + r.slice(10); if (plus > deadline) deadline = plus; }
    let chosen = dec && dec.status === "chosen" ? dec : null;
    if (!chosen) {
      const full = yes.findIndex(v => v.length === PEOPLE.length);
      let c = null;
      if (full >= 0) c = { status: "chosen", day: full, reason: "all" };
      else if (now >= deadline) {
        const score = i => yes[i].length * 100 + maybe[i].length;
        const order = [...Array(7).keys()].filter(i => score(i) > 0).sort((a, b) => score(b) - score(a) || a - b);
        if (order.length) { const i = order[0], same = order.filter(j => yes[j].length === yes[i].length); c = { status: "chosen", day: i, reason: "most", byMaybe: same.length > 1 && maybe[i].length > maybe[same[1]].length, tie: same.filter(j => score(j) === score(i)).length > 1 }; }
      }
      if (c) {
        c.present = yes[c.day]; c.maybe = maybe[c.day];
        c.absent = PEOPLE.filter(p => !c.present.includes(p) && !c.maybe.includes(p));
        c.week = w; c.at = now;
        out.decisionWrites.push({ week: w, body: c }); chosen = c;
      }
    }
    const add = (key, to, title, body) => { if (!sent.has(key)) out.notifs.push({ key, to, title, body }); };
    if (chosen) {
      const day = addDays(w, chosen.day), present = chosen.present || [], maybeL = chosen.maybe || [], absent = chosen.absent || [];
      const why = chosen.reason === "all" ? "Tout le monde a dit oui." : `Le plus de oui (${present.length}/${PEOPLE.length})${chosen.byMaybe ? ", départagé par les peut-être" : ""}.`;
      add("chosen_" + w, PEOPLE, "Repas " + label(day),
        `${why} Présents : ${names(present)}.${maybeL.length ? " Peut-être : " + names(maybeL) + "." : ""} Absents : ${names(absent)}.`);
      if (now >= day + "T16:00" && now < day + "T21:00") {
        add("meal_" + w, present, "Repas ce soir", "À table ensemble ce soir !");
        add("mealq_" + w, maybeL, "Repas ce soir : tu viens ?", "Tu avais répondu peut-être. Préviens la coloc si tu viens.");
      }
    } else {
      if (sent.has("chosen_" + w)) { out.clearKeys.push("chosen_" + w, "meal_" + w, "mealq_" + w); }
      const missing = PEOPLE.filter(p => !answered.includes(p));
      const open = addDays(w, -2) + "T10:00";
      if (now >= open && now < deadline) add("open_" + w, PEOPLE, "Nouveau sondage du repas", `Indique tes jours pour la semaine du ${label(w)}. Réponse avant ${label(deadline.slice(0, 10))}, ${+deadline.slice(11, 13)} h.`);
      const r1 = addDays(w, -1) + "T18:00", r2 = w + "T08:00";
      if (now >= r1 && now < deadline) add("remind1_" + w, missing, "Tu n'as pas encore répondu", `Sondage du repas (semaine du ${label(w)}) : réponse avant lundi ${+deadline.slice(11, 13)} h.`);
      if (now >= r2 && now < deadline) add("remind2_" + w, missing, "Dernière chance pour le repas", "Le jour sera choisi à " + +deadline.slice(11, 13) + " h. Réponds maintenant.");
    }
  }
  return out;
}
