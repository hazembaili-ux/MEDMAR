"""Sert medmar.html en lecture seule. Ne calcule rien et n'écrit rien : un démarrage ne peut pas écraser un résultat."""
import argparse, functools, http.server, sys, webbrowser
from pathlib import Path
RACINE = Path(__file__).resolve().parent.parent

class Page(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] not in ("/", "/medmar.html"):
            return self.send_error(404)
        b = (RACINE / "medmar.html").read_bytes()
        self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store"); self.end_headers(); self.wfile.write(b)
    def log_message(self, *a): pass

if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("--port", type=int, default=8080); a.add_argument("--open-browser", action="store_true"); a = a.parse_args()
    if not (RACINE / "medmar.html").exists(): sys.exit("medmar.html absent : lancer d'abord python medmar/build.py")
    s = http.server.ThreadingHTTPServer(("127.0.0.1", a.port), Page); print(f"http://127.0.0.1:{a.port}  (Ctrl+C pour arrêter)")
    if a.open_browser: webbrowser.open(f"http://127.0.0.1:{a.port}")
    try: s.serve_forever()
    except KeyboardInterrupt: pass
