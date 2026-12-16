const $ = (id) => document.getElementById(id);
// STUN gratuit. Pour les réseaux qui bloquent la connexion directe, ajouter ici un serveur TURN.
const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }];
const CHUNK = 64 * 1024;

const joined = location.hash.slice(1);
const role = /^[a-f0-9]{32}$/.test(joined) ? "guest" : "host";
const room = role === "guest" ? joined
  : sessionStorage.room || (sessionStorage.room = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""));

let pc, channel, peer, pending = [], offeredAt = 0;
const me = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
const open = () => channel?.readyState === "open";
const status = (t) => ($("status").textContent = t);
const other = role === "host" ? "guest" : "host";

// Mise en relation : on dépose et on relève de petits messages sur /api/signal
const signal = (msg) =>
  fetch("/api/signal", { method: "POST", body: JSON.stringify({ room, to: other, msg }) }).catch(console.error);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function connect() {
  let helloAt = 0;
  for (;;) {
    // une fois connecté, seul l'ordinateur vérifie de temps en temps qu'aucun téléphone n'est revenu
    if (open() && (role === "guest" || document.hidden)) {
      await wait(2000);
      continue;
    }
    try {
      if (role === "guest" && !open() && Date.now() - helloAt > 8000) {
        helloAt = Date.now();
        await signal({ type: "hello", id: me });
      }
      const res = await fetch(`/api/signal?room=${room}&role=${role}`);
      if (!res.ok) throw new Error(res.status);
      for (const m of await res.json()) await onSignal(m).catch(console.error);
    } catch (e) {
      console.error(e);
      status("Service de connexion indisponible. Nouvel essai…");
      await wait(5000);
    }
    await wait(open() ? 15000 : 1500);
  }
}

function newPeer() {
  pc?.close();
  pending = [];
  const p = (pc = new RTCPeerConnection({ iceServers: ICE }));
  p.onicecandidate = (e) => e.candidate && signal({ type: "ice", id: peer, candidate: e.candidate });
  p.onconnectionstatechange = () => {
    if (p !== pc || p.connectionState !== "failed") return;
    status("Connexion impossible. Essayez avec les deux appareils sur le même Wi-Fi.");
  };
}

async function onSignal(m) {
  if (m.type === "hello") {
    // même téléphone : ne pas recommencer une connexion ouverte ou en cours
    if (m.id === peer && (open() || Date.now() - offeredAt < 20000)) return;
    peer = m.id;
    offeredAt = Date.now();
    newPeer();
    setup(pc.createDataChannel("files"));
    await pc.setLocalDescription();
    await signal({ type: "sdp", id: peer, sdp: pc.localDescription });
    return;
  }
  if (m.id !== (role === "host" ? peer : me)) return;
  if (role === "guest") peer = me;
  if (m.type === "sdp") {
    if (m.sdp.type === "offer") {
      if (open()) return;
      newPeer();
      pc.ondatachannel = (e) => setup(e.channel);
    }
    await pc.setRemoteDescription(m.sdp);
    for (const c of pending.splice(0)) await pc.addIceCandidate(c);
    if (m.sdp.type === "offer") {
      await pc.setLocalDescription();
      await signal({ type: "sdp", id: me, sdp: pc.localDescription });
    }
  } else if (m.type === "ice") {
    pc?.remoteDescription ? await pc.addIceCandidate(m.candidate) : pending.push(m.candidate);
  }
}

function setup(ch) {
  channel = ch;
  ch.binaryType = "arraybuffer";
  ch.bufferedAmountLowThreshold = 1024 * 1024;
  let file = null;
  const ready = (on) => {
    $("files").disabled = !on;
    $("pick").classList.toggle("off", !on);
  };
  ch.onopen = () => {
    status("● Connecté");
    document.body.classList.add("on");
    $("host").hidden = true;
    $("share").hidden = false;
    ready(true);
  };
  ch.onclose = () => {
    if (ch !== channel) return;
    status("Déconnecté. En attente de reconnexion…");
    document.body.classList.remove("on");
    acked?.(false);
    file?.row.fail();
    ready(false);
    peer = null;
    if (role === "host") {
      $("host").hidden = false;
      $("share").hidden = true;
    }
  };
  ch.onmessage = ({ data }) => {
    if (data === "ok") return acked?.(true); // l'autre appareil confirme la réception
    if (typeof data === "string") {
      const meta = JSON.parse(data);
      file = { ...meta, parts: [], got: 0, row: addRow("inbox", meta.name) };
    } else if (file) {
      file.parts.push(data);
      file.got += data.byteLength;
      file.row.progress(file.got / file.size);
    }
    if (file && file.got >= file.size) {
      const url = URL.createObjectURL(new Blob(file.parts, { type: file.mime }));
      file.row.done(url, file.name);
      $("stage").replaceChildren(preview(url, file.mime, file.name));
      ch.send("ok");
      if ($("recv-panel").hidden) {
        $("badge").textContent = ++unread;
        $("badge").hidden = false;
      }
      file = null;
    }
  };
}

function addRow(list, name) {
  const li = document.createElement("li");
  const label = document.createElement("div");
  const bar = document.createElement("progress");
  label.textContent = name;
  bar.max = 1;
  bar.value = 0;
  li.append(label, bar);
  $(list).prepend(li);
  return {
    progress: (v) => (bar.value = v),
    fail: () => (bar.replaceWith("❌ Interrompu, à renvoyer")),
    done(url, filename) {
      if (!url) return bar.replaceWith("✔ Envoyé");
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.textContent = "⬇ Télécharger";
      bar.replaceWith(a);
    },
  };
}

function preview(url, mime, name) {
  const kind = mime.split("/")[0];
  if (kind === "image" || kind === "video" || kind === "audio") {
    const el = document.createElement(kind === "image" ? "img" : kind);
    el.src = url;
    if (kind === "image") el.alt = name;
    else el.controls = true;
    el.playsInline = true;
    return el;
  }
  const el = document.createElement("div");
  const small = document.createElement("small");
  el.className = "doc";
  el.textContent = "📄";
  small.textContent = name;
  el.append(small);
  return el;
}

// Onglets Envoyer / Recevoir
let unread = 0;
function show(tab) {
  for (const t of ["send", "recv"]) {
    $(`${t}-panel`).hidden = t !== tab;
    $(`tab-${t}`).setAttribute("aria-selected", t === tab);
  }
  if (tab === "recv") {
    unread = 0;
    $("badge").hidden = true;
  }
}
$("tab-send").onclick = () => show("send");
$("tab-recv").onclick = () => show("recv");

// Envoi : une pile de fichiers, envoyés un par un
let deck = [], busy = false, acked, shown;

function render() {
  if (shown) URL.revokeObjectURL(shown);
  shown = null;
  const some = deck.length > 0;
  $("card").hidden = $("send").hidden = $("hint").hidden = !some;
  $("choose").hidden = some;
  $("flight").hidden = true;
  $("card").replaceChildren();
  if (some) $("card").append(preview((shown = URL.createObjectURL(deck[0])), deck[0].type, deck[0].name));
  $("all").textContent = `Tout envoyer (${deck.length})`;
  $("all").hidden = deck.length < 2;
}

async function launch() {
  if (busy || !deck.length || !open()) return false;
  busy = true;
  const f = deck[0];
  const row = addRow("sent", f.name);
  const progress = (v) => {
    row.progress(v);
    $("bar").value = v;
    $("percent").textContent = `Envoi en cours… ${Math.min(100, Math.round(v * 100))} %`;
  };
  $("drop").classList.add("sending");
  $("flight").hidden = false;
  progress(0);
  navigator.vibrate?.(40);
  let ok = false;
  try {
    const arrived = new Promise((r) => (acked = r));
    // l'animation reste visible un instant, même pour un petit fichier
    const seen = new Promise((r) => setTimeout(r, 1100));
    await send(f, { ...row, progress });
    ok = await arrived;
    await seen;
  } catch {}
  $("drop").classList.remove("sending");
  if (ok) deck.shift();
  else row.fail();
  busy = false;
  render();
  return ok;
}

function add(files) {
  deck.push(...files);
  if (!busy) render();
}
$("files").onchange = (e) => {
  add(e.target.files);
  e.target.value = "";
};
$("send").onclick = launch;
$("all").onclick = async () => { while (await launch()); };

const drop = $("drop");
drop.onclick = () => !deck.length && $("files").click();
drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
drop.ondragleave = () => drop.classList.remove("over");
drop.ondrop = (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  if (open()) add(e.dataTransfer.files);
};

let startY = null;
drop.onpointerdown = (e) => (startY = e.clientY);
addEventListener("pointerup", (e) => {
  if (role === "guest" && startY !== null && startY - e.clientY > 80) launch();
  startY = null;
});

let lastFlick = 0;
function onMotion({ acceleration: m }) {
  if (m && Math.hypot(m.x || 0, m.y || 0, m.z || 0) > 18 && Date.now() - lastFlick > 1500) {
    lastFlick = Date.now();
    launch();
  }
}
if (role === "host") {
  // pas de lancer sur un ordinateur
} else if (window.DeviceMotionEvent?.requestPermission) {
  // iPhone : le capteur demande une autorisation
  $("motion").hidden = false;
  $("motion").onclick = async () => {
    if ((await DeviceMotionEvent.requestPermission()) === "granted") {
      addEventListener("devicemotion", onMotion);
      $("motion").hidden = true;
    }
  };
} else addEventListener("devicemotion", onMotion);

$("hint").textContent = role === "guest" ? "Touchez Envoyer, glissez vers le haut ou lancez le téléphone" : "Cliquez sur Envoyer pour l'expédier au téléphone";
show(role === "host" ? "recv" : "send");

async function send(f, row) {
  const ch = channel;
  if (!open()) throw new Error("fermé");
  ch.send(JSON.stringify({ name: f.name, size: f.size, mime: f.type }));
  const size = Math.min(CHUNK, pc.sctp?.maxMessageSize || 16384);
  for (let at = 0; at < f.size; at += size) {
    if (ch.bufferedAmount > 4 * 1024 * 1024) {
      await new Promise((ok, ko) => {
        const end = (fn) => () => { ch.removeEventListener("bufferedamountlow", low); ch.removeEventListener("close", closed); fn(); };
        const low = end(ok), closed = end(ko);
        ch.addEventListener("bufferedamountlow", low);
        ch.addEventListener("close", closed);
      });
    }
    ch.send(await f.slice(at, at + size).arrayBuffer());
    row.progress((at + size) / f.size);
  }
  row.done();
}

if (role === "host") {
  const link = `${location.origin}/#${room}`;
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  $("qr").innerHTML = qr.createSvgTag({ scalable: true });
  $("copy").onclick = () => navigator.clipboard.writeText(link).then(() => ($("copy").textContent = "Lien copié"));
  $("host").hidden = false;
  status("En attente du téléphone…");
} else {
  status("Connexion à l'ordinateur…");
}
addEventListener("hashchange", () => location.reload());
connect();
