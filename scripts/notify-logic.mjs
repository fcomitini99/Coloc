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

// Décision pure à partir des « oui » et « peut-être » de chaque jour (index 0 = lundi).
//  - un jour où tout le monde a dit oui → retenu (reason "all"), à tout moment ;
//  - sinon, une fois la date limite passée : le jour avec le plus de oui, départagé par les peut-être ;
//    s'il reste plusieurs jours exactement à égalité → status "tie" avec la liste des jours ex aequo ;
//  - personne n'a répondu → null (le premier vote décidera).
export function decide(yes, maybe, n, afterDeadline) {
  const full = yes.findIndex(v => v.length === n);
  if (full >= 0) return { status: "chosen", day: full, reason: "all" };
  if (!afterDeadline) return null;
  const score = i => yes[i].length * 100 + maybe[i].length;
  const order = [...Array(7).keys()].filter(i => score(i) > 0).sort((a, b) => score(b) - score(a) || a - b);
  if (!order.length) return null;
  const i = order[0], top = order.filter(j => score(j) === score(i));
  if (top.length > 1) return { status: "tie", days: top, yesCount: yes[i].length };
  return { status: "chosen", day: i, reason: "most", byMaybe: order.filter(j => yes[j].length === yes[i].length).length > 1 };
}
export function withPeople(c, yes, maybe, people = PEOPLE) {
  c.present = yes[c.day]; c.maybe = maybe[c.day];
  c.absent = people.filter(p => !c.present.includes(p) && !c.maybe.includes(p));
  return c;
}

// Calendrier (pour la semaine qui commence le lundi W), heure de Paris :
//  - jeudi avant, 19 h : « Ajoute tes disponibilités » à tout le monde
//  - samedi avant, 19 h : relance à ceux qui n'ont encore rien saisi
//  - dimanche avant, 12 h : décision et annonce à tout le monde
//      6/6 → ce jour ; sinon le jour avec le plus de disponibilités ; égalité parfaite → les jours ex aequo, à choisir dans l'app
//    (un jour à 6/6 est retenu et annoncé dès qu'il l'est, même avant dimanche)
//  - jour du repas, 16 h : « Repas ce soir » aux présents, « tu viens ? » aux peut-être
export const OPEN = { dayOffset: -4, time: "19:00" };    // jeudi
export const REMIND = { dayOffset: -2, time: "19:00" };  // samedi
export const DECIDE = { dayOffset: -1, time: "12:00" };  // dimanche
export function deadlineOf(w, dec) {
  let d = addDays(w, DECIDE.dayOffset) + "T" + DECIDE.time;
  if (dec && dec.status === "open" && dec.reopenedParis) { const r = dec.reopenedParis, plus = addDays(r.slice(0, 10), 1) + r.slice(10); if (plus > d) d = plus; }
  return d;
}
const hourLabel = t => +t.slice(11, 13) + " h" + (t.slice(14, 16) === "00" ? "" : t.slice(14, 16));

export function plan({ now, votes, decisions, sent }) {
  const today = now.slice(0, 10), thisMon = mondayOf(today);
  const out = { decisionWrites: [], clearKeys: [], notifs: [] };
  const N = PEOPLE.length;
  for (const w of [thisMon, addDays(thisMon, 7)]) {
    const dec = decisions[w];
    const since = dec && dec.status === "open" ? dec.reopenedTs || 0 : 0;
    const vote = p => { const v = votes[w + "_" + p]; return v && (v.ts || 0) >= since ? { d: v.days || [], m: v.maybe || [] } : { d: [], m: [] }; };
    const yes = [...Array(7)].map((_, i) => PEOPLE.filter(p => vote(p).d.includes(i)));
    const maybe = [...Array(7)].map((_, i) => PEOPLE.filter(p => vote(p).m.includes(i) && !vote(p).d.includes(i)));
    const answered = PEOPLE.filter(p => vote(p).d.length || vote(p).m.length);
    const deadline = deadlineOf(w, dec);
    let chosen = dec && dec.status === "chosen" ? dec : null;
    let tie = dec && dec.status === "tie" ? dec : null;
    if (!chosen && !tie) {
      const c = decide(yes, maybe, N, now >= deadline);
      if (c) {
        if (c.status === "chosen") withPeople(c, yes, maybe);
        else c.options = c.days.map(i => ({ day: i, present: yes[i], maybe: maybe[i] }));
        c.week = w; c.at = now;
        out.decisionWrites.push({ week: w, body: c });
        if (c.status === "chosen") chosen = c; else tie = c;
      }
    }
    const add = (key, to, title, body) => { if (!sent.has(key)) out.notifs.push({ key, to, title, body }); };
    if (chosen) {
      const day = addDays(w, chosen.day), present = chosen.present || [], maybeL = chosen.maybe || [], absent = chosen.absent || [];
      const why = chosen.reason === "all" ? `Tout le monde est disponible (${N}/${N}).`
        : chosen.reason === "pick" ? `Choisi parmi les jours ex aequo (${present.length}/${N}).`
        : `Le plus de disponibilités (${present.length}/${N})${chosen.byMaybe ? ", départagé par les peut-être" : ""}.`;
      add("chosen_" + w, PEOPLE, "Repas " + label(day),
        `${why} Présents : ${names(present)}.${maybeL.length ? " Peut-être : " + names(maybeL) + "." : ""} Absents : ${names(absent)}.`);
      if (now >= day + "T16:00" && now < day + "T21:00") {
        add("meal_" + w, present, "Repas ce soir", "À table ensemble ce soir !");
        add("mealq_" + w, maybeL, "Repas ce soir : tu viens ?", "Tu avais répondu peut-être. Préviens la coloc si tu viens.");
      }
    } else if (tie) {
      const days = (tie.days || []).map(i => label(addDays(w, i)));
      add("tie_" + w, PEOPLE, "Repas : jours ex aequo",
        `Aucun jour à ${N}/${N}. À égalité avec ${tie.yesCount}/${N} : ${days.join(", ")}. Choisissez le jour dans l'app.`);
    } else {
      for (const k of ["chosen_", "meal_", "mealq_", "tie_"]) if (sent.has(k + w)) out.clearKeys.push(k + w);
      const missing = PEOPLE.filter(p => !answered.includes(p));
      const dl = label(deadline.slice(0, 10)) + " à " + hourLabel(deadline);
      const open = addDays(w, OPEN.dayOffset) + "T" + OPEN.time, r1 = addDays(w, REMIND.dayOffset) + "T" + REMIND.time;
      if (now >= open && now < deadline) add("open_" + w, PEOPLE, "Tes disponibilités pour la semaine prochaine",
        `Indique tes jours pour le repas de la semaine du ${label(w)}. Décision ${dl}.`);
      if (now >= r1 && now < deadline) add("remind1_" + w, missing, "Tu n'as pas encore mis tes disponibilités",
        `Repas de la semaine du ${label(w)} : le jour sera choisi ${dl}. Réponds maintenant.`);
    }
  }
  return out;
}
