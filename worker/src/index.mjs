// Cloudflare Worker : remplace le workflow GitHub « Notifications ».
// Lancé toutes les 15 min par un Cron Trigger (voir wrangler.toml). Les horaires (jeudi 19 h, samedi 19 h,
// dimanche 12 h, jour du repas 16 h…) sont calculés en heure de Paris dans scripts/notify-logic.mjs,
// donc le passage heure d'été / heure d'hiver est géré sans toucher au cron.
import { plan, parisNow } from "../../scripts/notify-logic.mjs";
import { planChores } from "../../scripts/chores-logic.mjs";
import { accessToken, firestore, sendPush } from "./google.mjs";

async function run(env, { test = false } = {}) {
  if (!env.FIREBASE_SERVICE_ACCOUNT) return "FIREBASE_SERVICE_ACCOUNT absent : rien à faire.";
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT), pid = sa.project_id;
  const tok = await accessToken(sa), db = firestore(pid, tok);
  const link = env.SITE_URL || "https://fcomitini99.github.io/Coloc/";
  const send = (t, n) => sendPush(pid, tok, t.token, { ...n, link });

  if (test) {
    const tk = Object.values(await db.all("tokens"));
    const res = await Promise.all(tk.map(t => send(t, { title: "Notification d'essai", body: "Si tu vois ceci, les notifications fonctionnent." })));
    return tk.map((t, i) => `${t.person || "?"} ${t.platform || "?"} ${res[i]}`).join("\n") || "Aucun appareil enregistré.";
  }

  const names = ["votes", "decisions", "tokens", "notifs", "chores", "chorelog", "offers", "broadcasts"];
  const [votes, decisions, tokens, notifs, chores, logs, offers, broadcasts] = await Promise.all(names.map(c => db.all(c)));
  const now = parisNow(), sent = new Set(Object.keys(notifs));
  const res = plan({ now, votes, decisions, sent });
  const ch = planChores({ now, nowMs: Date.now(), chores, logs, offers, sent, broadcasts });
  res.notifs.push(...ch.notifs);

  // 1) état : propositions de ménage (fusionnées par document), décisions, nettoyage après relance
  const merged = {};
  for (const w of ch.offerWrites) merged[w.id] = { ...(merged[w.id] || {}), ...w.data };
  await db.commit([
    ...Object.entries(merged).map(([id, data]) => ({ set: "offers/" + id, data, merge: true })),
    ...res.decisionWrites.map(d => ({ set: "decisions/" + d.week, data: d.body })),
    ...res.clearKeys.map(k => ({ del: "notifs/" + k })),
  ]);

  // 2) envois, puis trace de ce qui a été envoyé (et suppression des jetons morts)
  const after = [], dead = new Set(), log = [];
  for (const n of res.notifs) {
    const targets = Object.values(tokens).filter(t => n.to.includes(t.person));
    const r = await Promise.all(targets.map(t => send(t, n)));
    r.forEach((x, i) => { if (x === "gone") dead.add(targets[i].token); });
    log.push(`${n.key} → ${r.filter(x => x === "ok").length}/${targets.length}`);
    after.push({ set: "notifs/" + n.key, data: { at: now, to: n.to } });
  }
  for (const t of dead) after.push({ del: "tokens/" + t });
  await db.commit(after);
  return `${now} décisions:${res.decisionWrites.length} ${log.join(" ; ") || "aucune notification"}`;
}

export default {
  async scheduled(event, env, ctx) { console.log(await run(env)); },
  // GET /           → simple vérification que le Worker répond
  // GET /test?key=… → notification d'essai à tous les appareils (TEST_KEY à définir en secret)
  // GET /run?key=…  → lance un passage tout de suite
  async fetch(req, env) {
    const u = new URL(req.url), ok = env.TEST_KEY && u.searchParams.get("key") === env.TEST_KEY;
    if (u.pathname === "/test" && ok) return new Response(await run(env, { test: true }));
    if (u.pathname === "/run" && ok) return new Response(await run(env));
    return new Response("Le Palais App : notifications actives.");
  },
};
