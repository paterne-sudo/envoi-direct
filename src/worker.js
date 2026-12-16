// Mise en relation uniquement : les fichiers ne passent jamais par ici.
export default {
  fetch(request, env) {
    const url = new URL(request.url);
    const m = url.pathname.match(/^\/ws\/([a-f0-9]{32})$/);
    if (!m || request.headers.get("Upgrade") !== "websocket") return new Response("Introuvable", { status: 404 });
    return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(request);
  },
};

export class Room {
  constructor(ctx) {
    this.ctx = ctx;
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }
  fetch(request) {
    const role = new URL(request.url).searchParams.get("role") === "host" ? "host" : "guest";
    const other = role === "host" ? "guest" : "host";
    for (const old of this.ctx.getWebSockets(role)) old.close(4000, "remplacé");
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server, [role]);
    const host = role === "host" ? server : this.ctx.getWebSockets("host").find((s) => s.readyState === 1);
    const peers = this.ctx.getWebSockets(other).filter((s) => s.readyState === 1);
    if (host && peers.length) host.send(JSON.stringify({ type: "ready", by: role }));
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, message) {
    if (typeof message !== "string" || message.length > 20000) return;
    const [role] = this.ctx.getTags(ws);
    for (const s of this.ctx.getWebSockets(role === "host" ? "guest" : "host")) {
      try { s.send(message); } catch {}
    }
  }
  webSocketClose(ws) { try { ws.close(); } catch {} }
}
