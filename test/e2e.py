# Lancer `npm run dev` puis `python3 test/e2e.py`
import hashlib, os, tempfile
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
    b.close()
