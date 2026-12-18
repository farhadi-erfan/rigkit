"""Serve the ad pages locally: only this example's scene/ and build/, and
rigkit's runtime; never dotfiles.
python3 scene/serve.py [port]   ->  http://127.0.0.1:<port>/ (the full ad)"""
import http.server, os, sys
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', '..'))  # the rigkit folder
EX = '/examples/boredgames-ad'
ALLOWED = (EX + '/scene/', EX + '/build/', '/js/runtime/')

class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)
    def do_GET(self):
        p = self.path.split('?')[0]
        if p in ('/', ''):
            self.send_response(302); self.send_header('Location', EX + '/scene/full.html'); self.end_headers(); return
        if not p.startswith(ALLOWED) or '/.' in p or '..' in p or p.endswith('.py'):
            self.send_error(404); return
        super().do_GET()
    def list_directory(self, path):
        self.send_error(404)

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8812
http.server.ThreadingHTTPServer(('127.0.0.1', port), H).serve_forever()
