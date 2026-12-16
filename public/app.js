const $ = (id) => document.getElementById(id);
// STUN gratuit. Pour les réseaux qui bloquent la connexion directe, ajouter ici un serveur TURN.
const ICE = [{ urls: "stun:stun.cloudflare.com:3478" }];
const CHUNK = 64 * 1024;

const joined = location.hash.slice(1);
const scanned = /^[a-f0-9]{32}$/.test(joined);
// un téléphone ouvert sans code n'affiche pas de code QR : il en scanne un
const role = scanned || /iPhone|iPod|Android.+Mobile/.test(navigator.userAgent) ? "guest" : "host";
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");
let room = role === "guest" ? (scanned ? joined : "") : sessionStorage.room || (sessionStorage.room = hex(16));
let ended = false, helloSeenAt = 0, slow;

let pc, channel, peer, pending = [], offeredAt = 0;
const me = hex(8);
const open = () => channel?.readyState === "open";
const status = (t) => ($("status").textContent = t);
const other = role === "host" ? "guest" : "host";

// Barre de chargement : avance à chaque étape réelle de la connexion
function loading(pct, text) {
  clearTimeout(slow);
  $("loading").hidden = !pct;
  if (!pct) return;
  $("load-bar").style.width = pct + "%";
  $("load-text").textContent = text;
  slow = setTimeout(() => ($("load-text").textContent = "C'est plus long que prévu. Mettez les deux appareils sur le même Wi-Fi."), 15000);
}

// Mise en relation : on dépose et on relève de petits messages sur /api/signal
const signal = (msg) =>
  fetch("/api/signal", { method: "POST", body: JSON.stringify({ room, to: other, msg }) }).catch(console.error);

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function connect() {
  let helloAt = 0;
  while (!ended) {
    // une fois connecté, seul l'ordinateur vérifie de temps en temps qu'aucun téléphone n'est revenu
    if (open() && (role === "guest" || document.hidden)) {
      await wait(2000);
      continue;
    }
    try {
      if (role === "guest" && !open() && Date.now() - helloAt > 8000) {
        helloAt = Date.now();
        await signal({ type: "hello", id: me });
        if ($("loading").hidden) loading(30, "Recherche de l'ordinateur…");
      }
      const res = await fetch(`/api/signal?room=${room}&role=${role}`);
      if (!res.ok) throw new Error(res.status);
      for (const m of await res.json()) await onSignal(m).catch(console.error);
    } catch (e) {
      console.error(e);
      status("Service de connexion indisponible. Nouvel essai…");
      await wait(5000);
    }
    // rapide pendant qu'on se connecte, plus lent en attente pour économiser le quota gratuit
      const was = open(), until = Date.now() + (was ? 15000 : role === "guest" || Date.now() - helloSeenAt < 20000 ? 250 : document.hidden ? 2000 : 600);
      do await wait(250); while (Date.now() < until && open() === was && !ended);
  }
}

function newPeer() {
  pc?.close();
  pending = [];
  const p = (pc = new RTCPeerConnection({ iceServers: ICE, iceCandidatePoolSize: 2 }));
  p.onicecandidate = (e) => e.candidate && signal({ type: "ice", id: peer, candidate: e.candidate });
  p.onconnectionstatechange = () => {
    // réseau coupé ou navigateur tué : on attend 8 s avant de considérer l'autre appareil parti
    if (p === pc && p.connectionState === "disconnected")
      setTimeout(() => p === pc && p.connectionState !== "connected" && lost(), 8000);
    if (p !== pc || p.connectionState !== "failed") return;
    lost();
    status("Connexion impossible. Essayez avec les deux appareils sur le même Wi-Fi.");
    loading(0);
  };
}

async function onSignal(m) {
  if (ended) return;
  if (m.type === "hello") {
    // même téléphone : ne pas recommencer une connexion ouverte ou en cours
    if (m.id === peer && (open() || Date.now() - offeredAt < 20000)) return;
    peer = m.id;
    offeredAt = helloSeenAt = Date.now();
    loading(40, "Téléphone détecté, connexion…");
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
      loading(65, "Ordinateur trouvé, connexion…");
      // garder les adresses arrivées avant l'offre
      const early = pending;
      newPeer();
      pending = early;
      pc.ondatachannel = (e) => setup(e.channel);
    }
    await pc.setRemoteDescription(m.sdp);
    for (const c of pending.splice(0)) await pc.addIceCandidate(c);
    if (m.sdp.type === "offer") {
      await pc.setLocalDescription();
      await signal({ type: "sdp", id: me, sdp: pc.localDescription });
      if (!open()) loading(85, "Ouverture du canal direct…");
    } else if (!open()) loading(85, "Ouverture du canal direct…");
  } else if (m.type === "ice") {
    pc?.remoteDescription ? await pc.addIceCandidate(m.candidate) : pending.push(m.candidate);
  }
}

function setup(ch) {
  channel = ch;
  ch.binaryType = "arraybuffer";
  ch.bufferedAmountLowThreshold = 2 * 1024 * 1024;
  let file = null;
  const ready = (on) => {
    $("files").disabled = !on;
    $("pick").classList.toggle("off", !on);
  };
  ch.onopen = () => {
    status("● Connecté");
    loading(0);
    $("rescan").hidden = true;
    $("leave").hidden = false;
    if (role === "guest" && window.DeviceMotionEvent?.requestPermission && !asked) $("welcome").hidden = false;
    document.body.classList.add("on");
    $("host").hidden = true;
    $("share").hidden = false;
    ready(true);
    if (role === "host") ch.send(JSON.stringify({ type: "tab", tab: current }));
  };
  ch.onclose = () => {
    if (ch !== channel) return;
    status("Déconnecté. En attente de reconnexion…");
    document.body.classList.remove("on");
    acked?.(false);
    file?.row.fail();
    if (file) $("incoming").hidden = true;
    ready(false);
    peer = null;
    $("leave").hidden = true;
    $("welcome").hidden = true;
    if (role === "host") showHost();
    else $("rescan").hidden = false;
  };
  ch.onmessage = ({ data }) => {
    if (data === "ok") return acked?.(true); // l'autre appareil confirme la réception
    if (typeof data === "string") {
      const meta = JSON.parse(data);
      if (meta.type === "bye") return disconnect(false);
      if (meta.type === "gone") return lost();
      // l'autre appareil a changé d'onglet : on prend le rôle complémentaire
      if (meta.type === "tab") return show(meta.tab === "send" ? "recv" : "send");
      file = { ...meta, parts: [], got: 0, row: addRow("inbox", meta.name), ring: xfer("incoming", "Réception en cours…") };
    } else if (file) {
      file.parts.push(data);
      file.got += data.byteLength;
      file.row.progress(file.got / file.size);
      file.ring(file.got / file.size);
    }
    if (file && file.got >= file.size) {
      const url = URL.createObjectURL(new Blob(file.parts, { type: file.mime }));
      file.row.done(url, file.name);
      $("stage").replaceChildren(preview(url, file.mime, file.name));
      ch.send("ok");
      xferDone("incoming", "Reçu !");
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

// Anneau de progression, commun à l'envoi et à la réception
const timers = {};
function xfer(id, title) {
  const box = $(id);
  clearTimeout(timers[id]);
  box.hidden = false;
  box.classList.remove("done");
  box.querySelector("span").textContent = title;
  const set = (v) => {
    const pct = Math.min(100, Math.round(v * 100));
    box.querySelector(".water").style.height = pct + "%";
    box.querySelector("b").textContent = pct + " %";
  };
  set(0);
  void box.offsetHeight; // part bien de zéro, même pour un petit fichier
  return set;
}
function xferDone(id, title) {
  const box = $(id);
  box.classList.add("done");
  box.querySelector(".water").style.height = "100%";
  box.querySelector("b").textContent = "✓";
  box.querySelector("span").textContent = title;
  timers[id] = setTimeout(() => (box.hidden = true), 900);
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
let unread = 0, current;
function show(tab) {
  current = tab;
  for (const t of ["send", "recv"]) {
    $(`${t}-panel`).hidden = t !== tab;
    $(`tab-${t}`).setAttribute("aria-selected", t === tab);
  }
  if (tab === "recv") {
    unread = 0;
    $("badge").hidden = true;
  }
}
function choose(tab) {
  show(tab);
  if (open()) channel.send(JSON.stringify({ type: "tab", tab }));
}
$("tab-send").onclick = () => choose("send");
$("tab-recv").onclick = () => choose("recv");

// Déconnexion, demandée ici ou par l'autre appareil
function disconnect(notify) {
  const ch = channel, p = pc;
  if (!ch) return;
  if (notify && ch.readyState === "open") ch.send(JSON.stringify({ type: "bye" }));
  ch.onclose(); // interrompt les transferts en cours
  channel = null;
  ch.close();
  setTimeout(() => p.close(), 500); // laisse partir le message d'au revoir
  loading(0);
  if (role === "host") {
    // nouveau code : l'ancien téléphone ne peut pas revenir
    room = sessionStorage.room = hex(16);
    helloSeenAt = 0;
    drawQR();
    status("En attente du téléphone…");
  } else {
    ended = true;
    show("recv");
    status("Non connecté");
    $("rescan").hidden = false;
  }
}
$("leave").onclick = () => disconnect(true);

// L'autre appareil est parti sans bouton : même code, pour qu'il puisse revenir
function lost() {
  const ch = channel;
  if (!ch) return;
  ch.onclose();
  channel = null;
  ch.close();
}
// page fermée ou rechargée : prévenir l'autre appareil tout de suite
addEventListener("pagehide", () => open() && channel.send(JSON.stringify({ type: "gone" })));

// Écran du code ; les fichiers déjà reçus restent accessibles en dessous
function showHost() {
  show("recv");
  $("host").hidden = false;
  $("share").hidden = !$("inbox").children.length;
}

// Envoi : une pile de fichiers, envoyés un par un
let deck = [], busy = false, acked, shown;
let asked = false;

function render() {
  if (shown) URL.revokeObjectURL(shown);
  shown = null;
  const some = deck.length > 0;
  $("card").hidden = $("send").hidden = $("hint").hidden = !some;
  $("choose").hidden = some;
  $("drop").classList.toggle("loaded", some);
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
  const ring = xfer("flight", "Envoi en cours…");
  const progress = (v) => {
    row.progress(v);
    ring(v * 0.95);
  };
  $("drop").classList.add("sending");
  navigator.vibrate?.(40);
  let ok = false;
  try {
    const arrived = new Promise((r) => (acked = r));
    // l'animation reste visible un instant, même pour un petit fichier
    const seen = new Promise((r) => setTimeout(r, 500));
    await send(f, { ...row, progress });
    let timer, idle = 0;
    const silent = new Promise((r) => (timer = setInterval(() => {
      idle = channel?.bufferedAmount ? 0 : idle + 1;
      if (idle >= 20) r(false); // 20 s après le dernier octet parti, sans réponse
    }, 1000)));
    ok = await Promise.race([arrived, silent]);
    clearInterval(timer);
    await seen;
  } catch {}
  $("drop").classList.remove("sending");
  if (ok) {
    xferDone("flight", "Envoyé !");
    await wait(500);
    deck.shift();
  } else {
    $("flight").hidden = true;
    row.fail();
  }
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
// le rectangle est relié au champ fichier : toucher ouvre toujours le choix, sauf pendant un envoi
drop.onclick = (e) => { if (busy) e.preventDefault(); };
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
// seuil plus bas hors iPhone : le geste n'y déclenchait pas l'envoi
const FLICK = /iPhone|iPod/.test(navigator.userAgent) ? 18 : 12;
function onMotion({ acceleration: a, accelerationIncludingGravity: g }) {
  let force = 0;
  if (a && a.x !== null) force = Math.hypot(a.x, a.y, a.z);
  // certains Android ne remplissent que la mesure avec la pesanteur : on la retire
  if (g && g.x !== null) force = Math.max(force, Math.abs(Math.hypot(g.x, g.y, g.z) - 9.81));
  if (force > FLICK && Date.now() - lastFlick > 1500) {
    lastFlick = Date.now();
    launch();
  }
}
if (role === "host") {
  // pas de lancer sur un ordinateur
} else if (window.DeviceMotionEvent?.requestPermission) {
  // iPhone impose un toucher avant d'ouvrir le capteur. Il a son propre écran, pour que la
  // demande ne tombe jamais pendant le choix ou l'envoi d'un fichier.
  $("welcome").onclick = () => {
    asked = true;
    $("welcome").hidden = true;
    DeviceMotionEvent.requestPermission().then((answer) => {
      if (answer === "granted") addEventListener("devicemotion", onMotion);
    }).catch(console.error);
  };
} else addEventListener("devicemotion", onMotion);

$("hint").textContent = role === "guest" ? "Touchez Envoyer, glissez vers le haut ou lancez le téléphone" : "Cliquez sur Envoyer pour l'expédier au téléphone";
show(role === "host" ? "recv" : "send");

async function send(f, row) {
  const ch = channel;
  if (!open()) throw new Error("fermé");
  ch.send(JSON.stringify({ name: f.name, size: f.size, mime: f.type }));
  const size = Math.min(CHUNK, pc.sctp?.maxMessageSize || 16384);
  // lire le fichier par blocs de 1 Mo, bien moins coûteux qu'une lecture par morceau
  const BLOCK = 16 * size;
  for (let start = 0; start < f.size; start += BLOCK) {
    const block = await f.slice(start, start + BLOCK).arrayBuffer();
    for (let at = 0; at < block.byteLength; at += size) {
      if (ch.bufferedAmount > 8 * 1024 * 1024) {
        await new Promise((ok, ko) => {
          const end = (fn) => () => { ch.removeEventListener("bufferedamountlow", low); ch.removeEventListener("close", closed); fn(); };
          const low = end(ok), closed = end(ko);
          ch.addEventListener("bufferedamountlow", low);
          ch.addEventListener("close", closed);
        });
      }
      ch.send(new Uint8Array(block, at, Math.min(size, block.byteLength - at)));
    }
    row.progress(Math.min(1, (start + block.byteLength) / f.size));
  }
  row.done();
}

function drawQR() {
  const link = `${location.origin}/#${room}`;
  const qr = qrcode(0, "M");
  qr.addData(link);
  qr.make();
  $("qr").innerHTML = qr.createSvgTag({ scalable: true });
  $("copy").textContent = "Copier le lien";
  $("copy").onclick = () => navigator.clipboard.writeText(link).then(() => ($("copy").textContent = "Lien copié"));
}
if (role === "host") {
  drawQR();
  $("host").hidden = false;
  status("En attente du téléphone…");
} else if (scanned) {
  status("Connexion…");
  loading(10, "Connexion à l'ordinateur…");
} else {
  status("Non connecté");
  $("rescan").hidden = false;
}
addEventListener("hashchange", () => location.reload());
if (room) connect();

// Scanner le code QR depuis la page, sans quitter le site
let camera;
function stopScan() {
  camera?.getTracks().forEach((t) => t.stop());
  camera = null;
  $("scanner").hidden = true;
  $("scan").hidden = false;
}
const script = (src) => new Promise((ok, ko) => document.head.append(Object.assign(document.createElement("script"), { src, onload: ok, onerror: ko })));
async function scan() {
  $("scan").hidden = true;
  $("scan-text").textContent = "Visez le code QR affiché sur l'ordinateur";
  try {
    if (!window.jsQR) await script("jsqr.js");
    camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
    const video = $("video"), canvas = document.createElement("canvas");
    video.srcObject = camera;
    $("scanner").hidden = false;
    await video.play();
    const stream = camera;
    while (camera === stream) {
      await wait(200);
      if (!video.videoWidth) continue;
      const k = Math.min(1, 800 / video.videoWidth);
      canvas.width = video.videoWidth * k;
      canvas.height = video.videoHeight * k;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const found = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data;
      if (!found) continue;
      // on n'accepte que les codes de ce site
      const next = found.startsWith(location.origin + "/#") && found.slice(location.origin.length + 2);
      if (/^[a-f0-9]{32}$/.test(next)) return join(next);
      $("scan-text").textContent = "Ce code n'est pas un code Envoi direct";
    }
  } catch (e) {
    console.error(e);
    stopScan();
    $("scan-text").textContent = "Caméra indisponible. Autorisez-la, ou scannez avec l'appareil photo du téléphone.";
  }
}
// nouvelle connexion sans recharger : les fichiers reçus restent affichés
function join(next) {
  stopScan();
  history.replaceState(null, "", "#" + next);
  const idle = ended || !room;
  room = next;
  ended = false;
  peer = null;
  pending = [];
  $("rescan").hidden = true;
  status("Connexion…");
  loading(10, "Connexion à l'ordinateur…");
  if (idle) connect();
}
$("scan").onclick = scan;
$("scan-stop").onclick = stopScan;
