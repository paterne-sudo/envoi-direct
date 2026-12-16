// Mise en relation uniquement : les fichiers ne passent jamais par ici.
// Les messages de connexion sont gardés 10 minutes au maximum dans Redis (Upstash).
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

const memory = new Map(); // pour les essais en local seulement
async function redis(commands) {
  if (!URL_ || !TOKEN) {
    if (process.env.VERCEL) throw new Error("Base Redis non configurée");
    return commands.map(([cmd, key, value]) => {
      const list = memory.get(key) || [];
      if (cmd === "RPUSH") memory.set(key, [...list, value]);
      if (cmd === "LPOP") {
        memory.delete(key);
        return { result: list };
      }
      return { result: 1 };
    });
  }
  const res = await fetch(`${URL_}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(commands),
  });
  if (!res.ok) throw new Error(`Redis ${res.status}`);
  const out = await res.json();
  if (out.some((r) => r.error)) throw new Error("Redis : commande refusée");
  return out;
}

const valid = (room, role) => /^[a-f0-9]{32}$/.test(room || "") && ["host", "guest"].includes(role);
const reply = (body, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  if (!valid(q.get("room"), q.get("role"))) return reply({ error: "demande invalide" }, 400);
  try {
    const [{ result }] = await redis([["LPOP", `q:${q.get("room")}:${q.get("role")}`, "50"]]);
    return reply((result || []).map((m) => JSON.parse(m)));
  } catch (e) {
    console.error(e.message);
    return reply({ error: "service indisponible" }, 503);
  }
}

export async function POST(request) {
  const text = await request.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {}
  if (text.length > 20000 || !valid(body?.room, body?.to) || !body.msg) return reply({ error: "demande invalide" }, 400);
  const key = `q:${body.room}:${body.to}`;
  try {
    await redis([["RPUSH", key, JSON.stringify(body.msg)], ["EXPIRE", key, "600"]]);
    return reply({ ok: true });
  } catch (e) {
    console.error(e.message);
    return reply({ error: "service indisponible" }, 503);
  }
}
