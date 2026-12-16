# Lancer `npm run dev` puis `python3 test/e2e.py`
import hashlib, os, tempfile, time
from playwright.sync_api import sync_playwright
d = tempfile.mkdtemp()
files = []
for name, n in [("photo.jpg", 3_000_000), ("vidéo longue.mp4", 25_000_000), ("vide.txt", 0)]:
    p = os.path.join(d, name); open(p, "wb").write(os.urandom(n)); files.append(p)
h = lambda p: hashlib.sha256(open(p, "rb").read()).hexdigest()
with sync_playwright() as s:
    b = s.chromium.launch(args=["--disable-features=WebRtcHideLocalIpsWithMdns"])
    pc = b.new_context(accept_downloads=True).new_page()
    pc.goto("http://localhost:8787"); pc.wait_for_selector("#qr svg")
    room = pc.evaluate("sessionStorage.room")
    tel = b.new_context(accept_downloads=True, viewport={"width": 390, "height": 800}).new_page()
    tel.goto("http://localhost:8787/#" + room)
    tel.wait_for_selector("#files:enabled", state="attached", timeout=20000)
    for attempt in range(2):
        tel.set_input_files("#files", files)
        tel.wait_for_selector("#all", state="visible")
        tel.click("#all")
        pc.wait_for_function(f"document.querySelectorAll('#inbox a').length === {3*(attempt+1)}", timeout=60000)
        for p in files:
            pc.click("#tab-recv")
            with pc.expect_download() as dl:
                pc.locator("#inbox li", has_text=os.path.basename(p)).first.locator("a").click()
            assert h(dl.value.path()) == h(p), p
        print("transfert OK", attempt)
        if attempt == 0:
            tel.reload(); tel.wait_for_selector("#files:enabled", state="attached", timeout=20000)
            print("reconnexion OK")
    pc.click("#tab-send")
    pc.set_input_files("#files", files)
    pc.click("#all")
    tel.wait_for_function("document.querySelectorAll('#inbox a').length === 3", timeout=60000)
    tel.click("#tab-recv")
    for p in files:
        with tel.expect_download() as dl:
            tel.locator("#inbox li", has_text=os.path.basename(p)).locator("a").click()
        assert h(dl.value.path()) == h(p), p
    print("ordinateur -> téléphone OK")
    big = os.path.join(d, "gros.bin"); open(big, "wb").write(os.urandom(60_000_000))
    pc.wait_for_selector("#flight", state="hidden"); pc.wait_for_selector("#choose", state="visible")
    pc.set_input_files("#files", [big]); pc.click("#send")
    tel.wait_for_function("!!document.querySelector('#incoming:not([hidden]):not(.done)')")
    pc.wait_for_timeout(350)
    pc.locator("#drop").screenshot(path="/tmp/send.png")
    tel.locator(".stagewrap").screenshot(path="/tmp/recv.png")
    pc.wait_for_function("!document.querySelector('#drop').classList.contains('sending')", timeout=60000)
    tel.wait_for_function("document.querySelectorAll('#inbox a').length === 4", timeout=60000)
    for page, tab, other, want in [(pc, "send", tel, "recv"), (pc, "recv", tel, "send"), (tel, "send", pc, "recv"), (tel, "recv", pc, "send")]:
        page.click(f"#tab-{tab}")
        other.wait_for_selector(f"#tab-{want}[aria-selected=true]", timeout=5000)
    print("onglets synchronisés OK")
    tel.click("#leave")
    pc.wait_for_selector("#host", state="visible", timeout=5000)
    new = pc.evaluate("sessionStorage.room")
    assert new != room and pc.locator("#inbox a").count() == 6
    tel.wait_for_selector("#files:disabled", state="attached")
    assert pc.locator("#tabs").is_hidden()
    print("déconnexion OK")
    tel2 = b.new_context(viewport={"width": 390, "height": 800}).new_page()
    start = time.time()
    tel2.goto("http://localhost:8787/#" + new)
    tel2.wait_for_selector("#files:enabled", state="attached", timeout=20000)
    print(f"connexion en {time.time() - start:.1f} s (local)")
    tel2.wait_for_timeout(300); tel2.screenshot(path="/tmp/tel.png")
    pc.click("#leave")
    tel2.wait_for_selector("#files:disabled", state="attached", timeout=5000)
    print("déconnexion depuis l'ordinateur OK")
    ctx = b.new_context(); tel4 = ctx.new_page()
    tel4.goto("http://localhost:8787/#" + pc.evaluate("sessionStorage.room"))
    pc.wait_for_selector("#leave", state="visible", timeout=20000)
    start = time.time(); tel4.close(run_before_unload=True)
    try:
        pc.wait_for_selector("#host", state="visible", timeout=40000); print(f"page fermée : PC déconnecté en {time.time()-start:.1f} s")
    except Exception:
        print("page fermée : PC toujours connecté après 40 s")
    tel3 = b.new_context(viewport={"width": 390, "height": 800}).new_page()
    tel3.goto("http://localhost:8787/#" + "0" * 32)
    tel3.wait_for_timeout(1200)
    tel3.screenshot(path="/tmp/load.png")
    b.close()
