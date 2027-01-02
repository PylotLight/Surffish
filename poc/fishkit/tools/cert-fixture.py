#!/usr/bin/env python3
"""Loopback HTTPS fixture with the throwaway self-signed FishKit test certificate."""

import ssl
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import TCPServer


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        body = b"<!doctype html><title>CertOK</title>ok"
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format, *args):
        return


class LoopbackHTTPSServer(HTTPServer):
    # HTTPServer.server_bind calls socket.getfqdn(), which can stall on a
    # broken resolver. The probe only needs the bound loopback port.
    def server_bind(self):
        TCPServer.server_bind(self)
        host, port = self.server_address[:2]
        self.server_name = host
        self.server_port = port


def main() -> None:
    if len(sys.argv) != 3:
        print("Usage: cert-fixture.py CERT KEY", file=sys.stderr)
        sys.exit(2)
    httpd = LoopbackHTTPSServer(("127.0.0.1", 0), Handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(sys.argv[1], sys.argv[2])
    httpd.socket = ctx.wrap_socket(httpd.socket, server_side=True)
    print(f"https://127.0.0.1:{httpd.server_address[1]}", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    main()
