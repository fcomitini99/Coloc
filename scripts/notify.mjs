// Lancé toutes les 15 min par GitHub Actions : choisit le jour du repas si c'est le moment, puis envoie les notifications dues.
import admin from "firebase-admin";
import { plan, parisNow } from "./notify-logic.mjs";
import { planChores } from "./chores-logic.mjs";

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || "null");
if (!sa) { console.log("FIREBASE_SERVICE_ACCOUNT absent : rien à faire."); process.exit(0); }
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const SITE = process.env.SITE_URL || "https://" + (process.env.GITHUB_REPOSITORY || "/").replace("/", ".github.io/") + "/";

if (process.env.TEST_NOTIF) {
  const tk = Object.values((await db.collection("tokens").get()).docs.map(d => d.data()));
  if (!tk.length) { console.log("Test : aucun appareil enregistré."); process.exit(0); }
  const r = await admin.messaging().sendEach(tk.map(t => ({
    token: t.token,
    notification: { title: "Notification d'essai", body: "Si tu vois ceci, les notifications fonctionnent." },
    android: { priority: "high" },
    webpush: { headers: { Urgency: "high" }, fcmOptions: { link: SITE } },
  })));
  r.responses.forEach((x, i) => console.log(tk[i].person || "?", tk[i].platform || "?", x.success ? "ok" : "échec " + (x.error && x.error.code)));
  console.log("TEST →", r.successCount, "ok,", r.failureCount, "échecs");
  process.exit(0);
}

const all = async c => Object.fromEntries((await db.collection(c).get()).docs.map(d => [d.id, d.data()]));
const [votes, decisions, tokens, notifs, chores, logs, offers, broadcasts] = await Promise.all(["votes", "decisions", "tokens", "notifs", "chores", "chorelog", "offers", "broadcasts"].map(all));
const now = process.env.NOW_OVERRIDE || parisNow();
const sent = new Set(Object.keys(notifs));
const res = plan({ now, votes, decisions, sent });
const ch = planChores({ now, nowMs: Date.now(), chores, logs, offers, sent, broadcasts });
res.notifs.push(...ch.notifs);
for (const w of ch.offerWrites) await db.doc("offers/" + w.id).set(w.data, { merge: true });
console.log(now, JSON.stringify({ decisions: res.decisionWrites.length, clear: res.clearKeys, notifs: res.notifs.map(n => [n.key, n.to.length]), offers: ch.offerWrites.length }));

for (const d of res.decisionWrites) await db.doc("decisions/" + d.week).set(d.body);
for (const k of res.clearKeys) await db.doc("notifs/" + k).delete();
for (const n of res.notifs) {
  const targets = Object.values(tokens).filter(t => n.to.includes(t.person));
  if (targets.length) {
    const r = await admin.messaging().sendEach(targets.map(t => ({
      token: t.token,
      notification: { title: n.title, body: n.body },
      android: { priority: "high" },
      webpush: { headers: { Urgency: "high" }, fcmOptions: { link: SITE } },
    })));
    for (let i = 0; i < r.responses.length; i++) {
      const e = r.responses[i].error;
      if (e && /registration-token-not-registered|invalid-registration-token|invalid-argument/.test(e.code)) await db.doc("tokens/" + targets[i].token).delete();
    }
    console.log(n.key, "→", r.successCount, "ok,", r.failureCount, "échecs");
  }
  await db.doc("notifs/" + n.key).set({ at: now, to: n.to });
}
