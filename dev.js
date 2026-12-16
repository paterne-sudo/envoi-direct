// Serveur d'essai local : `npm run dev` puis http://localhost:8787
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { GET, POST } from "./api/signal.js";

const files = { "/": ["index.html", "text/html; charset=utf-8"], "/app.js": ["app.js", "text/javascript"], "/qrcode.js": ["qrcode.js", "text/javascript"], "/jsqr.js": ["jsqr.js", "text/javascript"] };

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/signal") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = new Request(url, { method: req.method, ...(req.method === "POST" && { body }) });
    const out = await (req.method === "POST" ? POST : GET)(request);
    res.writeHead(out.status, Object.fromEntries(out.headers));
    return res.end(await out.text());
  }
  const file = files[url.pathname];
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, { "Content-Type": file[1] });
  res.end(await readFile(new URL(`./public/${file[0]}`, import.meta.url)));
}).listen(8787, () => console.log("http://localhost:8787"));
