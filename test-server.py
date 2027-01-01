#!/usr/bin/env python3
from http import server
import ssl
import os
import gzip
import io
import subprocess
import urllib.parse

PORT = 3001
DIRECTORY = "dist"

# Content types that benefit from gzip compression. Already-compressed
# formats (fonts, raster images, video) are left alone.
COMPRESSIBLE_TYPES = (
    "text/",
    "application/javascript",
    "application/json",
    "application/xml",
    "application/wasm",
    "image/svg+xml",
)

# Cache of compressed bytes keyed by (path, mtime, size) so repeat requests
# don't re-compress. Bounded to the handful of assets in dist/.
_gzip_cache: dict = {}


def _is_compressible(ctype):
    if not ctype:
        return False
    ct = ctype.lower()
    return ct.startswith(COMPRESSIBLE_TYPES)


class MyHTTPRequestHandler(server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=DIRECTORY, **kwargs)

    def end_headers(self):
        self.send_my_headers()
        server.SimpleHTTPRequestHandler.end_headers(self)

    def send_my_headers(self):
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp");
        self.send_header("Cross-Origin-Opener-Policy", "same-origin");

    def _wants_gzip(self):
        accept = self.headers.get("Accept-Encoding", "")
        return "gzip" in accept

    def send_head(self):
        # Serve gzipped content when the client accepts it and the file is
        # compressible. Only plain GETs of existing files are considered;
        # directories, missing files, and non-compressible types fall through
        # to the standard handler.
        path = self.translate_path(self.path)
        if (
            self.command == "GET"
            and os.path.isfile(path)
            and self._wants_gzip()
        ):
            ctype = self.guess_type(path)
            if _is_compressible(ctype):
                stat = os.stat(path)
                if stat.st_size >= 1024:
                    last_modified = self.date_time_string(stat.st_mtime)
                    if (self.headers.get("If-Modified-Since")
                            == last_modified):
                        self.send_response(server.HTTPStatus.NOT_MODIFIED)
                        self.send_header("Last-Modified", last_modified)
                        self.end_headers()
                        return None
                    key = (path, stat.st_mtime, stat.st_size)
                    data = _gzip_cache.get(key)
                    if data is None:
                        with open(path, "rb") as f:
                            data = gzip.compress(f.read())
                        _gzip_cache[key] = data
                    self.send_response(server.HTTPStatus.OK)
                    self.send_header("Content-type", ctype)
                    self.send_header("Content-Encoding", "gzip")
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Last-Modified", last_modified)
                    self.send_header("Vary", "Accept-Encoding")
                    self.end_headers()
                    return io.BytesIO(data)
        return super().send_head()


if __name__ == '__main__':
    this_script_dir = os.path.dirname(os.path.realpath(__file__))
    cert_dir = os.path.join(this_script_dir, "cert")
    cert_path = os.path.join(cert_dir, "server.pem")
    if not os.path.exists(cert_path):
        try:
            cmd = ["openssl", 
                        "req", 
                        "-new", 
                        "-x509", 
                        "-keyout", 
                        cert_path, 
                        "-out", 
                        cert_path, 
                        "-days", 
                        "365",
                        "-nodes",
                        "-subj",
                        "/C=US/ST=California/L=SF/O=Hanja Graph /OU=IT Department/CN=localhost:3001"]
            subprocess.run(
                    cmd, 
                    check=True)
        except:
            raise RuntimeError("Could not generate SSL certificate. Maybe you don't have openssl instaled.")
    else:
        print(f"Using existing certificate at {cert_path}, if you get certificate errors try deleting this certificate before running this server.")
    httpd = server.HTTPServer(('127.0.0.1', PORT), MyHTTPRequestHandler,)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(certfile=cert_path)
    httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
    httpd.serve_forever()
