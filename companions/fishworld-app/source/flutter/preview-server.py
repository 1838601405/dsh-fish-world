from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import unquote, urlparse, parse_qs
import mimetypes

ROOT = Path(r'E:\dsh_fish_world\ui\fishworld').resolve()
PREFIX = '/dsh-fish-world/fishworld'
GALLERY = Path(r'D:\大肥鱼\鱼的世界\鱼之宝库\图库').resolve()

class PreviewHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        '.wasm': 'application/wasm',
        '.js': 'text/javascript',
        '.mjs': 'text/javascript',
        '.json': 'application/json',
        '.svg': 'image/svg+xml',
    }

    def translate_path(self, path):
        path = path.split('?', 1)[0].split('#', 1)[0]
        path = unquote(path)
        if path == '/' or not path.startswith(PREFIX):
            rel = 'index.html'
        else:
            rel = path[len(PREFIX):].lstrip('/') or 'index.html'
        target = (ROOT / rel).resolve()
        try:
            target.relative_to(ROOT)
        except ValueError:
            target = ROOT / 'index.html'
        if target.is_dir():
            target = target / 'index.html'
        return str(target)

    def do_GET(self):
        if self.path.startswith('/dsh-fish-world/gallery/file'):
            name = parse_qs(urlparse(self.path).query).get('name', [''])[0]
            target = (GALLERY / name).resolve()
            try:
                target.relative_to(GALLERY)
            except ValueError:
                self.send_error(404)
                return
            if not target.is_file():
                self.send_error(404)
                return
            data = target.read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', mimetypes.guess_type(str(target))[0] or 'application/octet-stream')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, fmt, *args):
        print(fmt % args)

if __name__ == '__main__':
    print('Fish world preview: http://127.0.0.1:8899' + PREFIX + '/')
    print('Close this window to stop the server.')
    ThreadingHTTPServer(('127.0.0.1', 8899), PreviewHandler).serve_forever()
