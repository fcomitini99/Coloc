// Accès Google sans SDK (compatible Cloudflare Workers) : jeton OAuth du compte de service,
// Firestore REST et Firebase Cloud Messaging HTTP v1.

const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64urlStr = s => b64url(new TextEncoder().encode(s));

export async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64urlStr(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64urlStr(JSON.stringify({
    iss: sa.client_email, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600,
    scope: "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging",
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(head + "." + claim));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + head + "." + claim + "." + b64url(sig),
  });
  const j = await r.json();
  if (!j.access_token) throw new Error("OAuth : " + JSON.stringify(j));
  return j.access_token;
}

// --- Conversion des valeurs Firestore <-> JS ---
export function fromValue(v) {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(fromValue);
  if ("mapValue" in v) return fromFields(v.mapValue.fields || {});
  return null;
}
export const fromFields = f => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, fromValue(v)]));
export function toValue(x) {
  if (x === null || x === undefined) return { nullValue: null };
  if (typeof x === "boolean") return { booleanValue: x };
  if (typeof x === "number") return Number.isInteger(x) ? { integerValue: String(x) } : { doubleValue: x };
  if (typeof x === "string") return { stringValue: x };
  if (Array.isArray(x)) return { arrayValue: { values: x.map(toValue) } };
  return { mapValue: { fields: toFields(x) } };
}
export const toFields = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toValue(v)]));

export function firestore(projectId, token) {
  const root = `projects/${projectId}/databases/(default)/documents`;
  const base = "https://firestore.googleapis.com/v1/" + root;
  const auth = { authorization: "Bearer " + token };
  return {
    // Toute une collection : { id: données }
    async all(coll) {
      const out = {};
      let page = "";
      do {
        const r = await fetch(`${base}/${coll}?pageSize=1000${page ? "&pageToken=" + encodeURIComponent(page) : ""}`, { headers: auth });
        if (!r.ok) throw new Error(`Firestore ${coll} : ${r.status} ${await r.text()}`);
        const j = await r.json();
        for (const d of j.documents || []) out[decodeURIComponent(d.name.split("/").pop())] = fromFields(d.fields || {});
        page = j.nextPageToken || "";
      } while (page);
      return out;
    },
    // Écritures groupées en une requête. ops : {set: "coll/id", data, merge?} | {del: "coll/id"}
    async commit(ops) {
      if (!ops.length) return;
      const writes = ops.map(o => o.del ? { delete: root + "/" + o.del } : {
        update: { name: root + "/" + o.set, fields: toFields(o.data) },
        ...(o.merge ? { updateMask: { fieldPaths: Object.keys(o.data).map(k => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) ? k : "`" + k.replace(/[`\\]/g, "\\$&") + "`") } } : {}),
      });
      const r = await fetch(base + ":commit", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ writes }) });
      if (!r.ok) throw new Error(`Firestore commit : ${r.status} ${await r.text()}`);
    },
  };
}

// Envoie une notification à un appareil. Renvoie "ok", "gone" (jeton à supprimer) ou "error".
export async function sendPush(projectId, token, deviceToken, { title, body, link }) {
  const r = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    body: JSON.stringify({ message: {
      token: deviceToken,
      notification: { title, body },
      android: { priority: "HIGH" },
      webpush: { headers: { Urgency: "high" }, fcm_options: { link } },
    } }),
  });
  if (r.ok) return "ok";
  const t = await r.text();
  return r.status === 404 || /UNREGISTERED|INVALID_ARGUMENT|registration token/i.test(t) ? "gone" : "error";
}
