"""Single-operator, single-render worker. Run behind a TLS proxy, see README.md."""
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import BoundedSemaphore, Lock
import time
from urllib.parse import urlsplit

from asset import MAX_UPLOAD, read_glb


FILES = {"polished.glb": "model/gltf-binary", "macro.png": "image/png",
         "studio.blend": "application/octet-stream", "report.json": "application/json"}
SCRIPT = Path(__file__).resolve().with_name("polish.py")
MAX_JOBS = 6
TTL = 1800
RENDER_TIMEOUT = 1200


def render(root, blender, size, samples):
    # Never inherit credentials, proxy settings, startup scripts, or the upload
    # name in the Blender process. The root is a fresh 0700 temp directory.
    env = {k: os.environ[k] for k in ("PATH", "SystemRoot", "LANG", "LC_ALL") if k in os.environ}
    env.update(HOME=str(root), TMPDIR=str(root), TMP=str(root), TEMP=str(root),
               BLENDER_USER_RESOURCES=str(root), PYTHONNOUSERSITE="1")
    command = [blender, "--background", "--factory-startup", "--disable-autoexec",
               "--offline-mode", "--python-exit-code", "1", "--python", str(SCRIPT),
               "--", str(root / "input.glb"), str(root), "--size", str(size),
               "--samples", str(samples)]
    with (root / "job.log").open("wb") as log:
        subprocess.run(command, cwd=root, check=True, env=env, timeout=RENDER_TIMEOUT,
                       stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT)
    if not all((root / f).is_file() for f in FILES):
        raise RuntimeError("Incomplete render")


class Jobs:
    def __init__(self, directory, blender, size, samples):
        self.jobs = {}
        self.lock = Lock()
        self.pool = ThreadPoolExecutor(max_workers=1)
        self.directory = Path(directory).resolve()
        self.options = (blender, size, samples)

    def add(self, body):
        with self.lock:
            if len(self.jobs) >= MAX_JOBS:
                return None
            ident = secrets.token_hex(24)
            root = self.directory / ident
            root.mkdir(mode=0o700)
            (root / "input.glb").write_bytes(body)
            self.jobs[ident] = {"id": ident, "status": "queued"}
            self.pool.submit(self.process, ident)
            return self.jobs[ident].copy()

    def process(self, ident):
        with self.lock:
            self.jobs[ident].update(status="running")
        try:
            render(self.directory / ident, *self.options)
            update = {"status": "done", "files": list(FILES)}
        except subprocess.TimeoutExpired:
            update = {"status": "failed", "error": "Rendering timed out. Use a smaller model."}
        except (subprocess.CalledProcessError, OSError, RuntimeError):
            update = {"status": "failed", "error": "Blender could not process this model."}
        with self.lock:
            update["expiry"] = time.monotonic() + TTL
            self.jobs[ident].update(update)
        if update["status"] == "failed":
            print("Render failed. Local log:", self.directory / ident / "job.log", flush=True)

    def get(self, ident):
        with self.lock:
            return {k: v for k, v in self.jobs.get(ident, {}).items() if k != "expiry"}

    def cleanup(self):
        with self.lock:
            expired = [k for k, j in self.jobs.items() if j.get("expiry", float("inf")) <= time.monotonic()]
            for ident in expired:
                del self.jobs[ident]
        for ident in expired:
            shutil.rmtree(self.directory / ident, ignore_errors=True)


class Server(ThreadingHTTPServer):
    daemon_threads = False
    slots = BoundedSemaphore(8)

    def get_request(self):
        sock, addr = super().get_request()
        sock.settimeout(25)
        return sock, addr

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        super().process_request(request, client_address)

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def service_actions(self):
        self.jobs.cleanup()


class Handler(BaseHTTPRequestHandler):
    server_version = "Artefax"
    sys_version = ""

    def log_message(self, *args):
        # No request paths, capability IDs, headers or upload details in access logs.
        return

    def reply(self, code, payload=None, file=None):
        body = json.dumps(payload).encode() if payload else b""
        self.send_response(code)
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Vary", "Origin")
        origin = self.headers.get("Origin")
        if origin in self.server.origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Private-Network", "true")
        if file is not None:
            self.send_header("Content-Type", FILES[file.name])
            self.send_header("Content-Disposition", f'attachment; filename="{file.name}"')
            self.send_header("Content-Length", str(file.stat().st_size))
        else:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if file is not None:
            with file.open("rb") as source:
                shutil.copyfileobj(source, self.wfile)
        elif body:
            self.wfile.write(body)

    def allowed(self):
        origin = self.headers.get("Origin")
        if origin is not None and origin not in self.server.origins:
            self.reply(403, {"error": "Origin not allowed."})
            return False
        if self.command != "OPTIONS":
            value = self.headers.get("Authorization", "").encode()
            if not secrets.compare_digest(value, self.server.auth):
                self.reply(401, {"error": "Invalid worker token."})
                return False
        return True

    def do_OPTIONS(self):
        if self.allowed():
            self.reply(204)

    def do_POST(self):
        if not self.allowed():
            return
        if self.path != "/jobs":
            return self.reply(404, {"error": "Not found."})
        length = self.headers.get("Content-Length", "")
        if (len(self.headers.get_all("Content-Length", [])) != 1 or "Transfer-Encoding" in self.headers
                or not re.fullmatch(r"[0-9]{1,9}", length) or not 28 <= int(length) <= MAX_UPLOAD):
            return self.reply(413, {"error": "Expected a GLB up to 64 MiB."})
        if self.headers.get_content_type() not in ("model/gltf-binary", "application/octet-stream"):
            return self.reply(415, {"error": "Expected model/gltf-binary."})
        body = self.rfile.read(int(length))
        try:
            read_glb(body)
        except (ValueError, TypeError, KeyError, IndexError, AttributeError, RecursionError, OverflowError):
            return self.reply(422, {"error": "Expected a static Artefax jewelry GLB."})
        job = self.server.jobs.add(body)
        if not job:
            return self.reply(429, {"error": "Job limit reached. Retry after a completed job expires."})
        self.reply(202, job)

    def do_GET(self):
        if not self.allowed():
            return
        match = re.fullmatch(r"/jobs/([a-f0-9]{48})(?:/([a-z.]+))?", self.path)
        if match:
            ident, name = match.groups()
            job = self.server.jobs.get(ident)
            if job and name is None:
                return self.reply(200, job)
            if name in FILES and job.get("status") == "done":
                return self.reply(200, file=self.server.jobs.directory / ident / name)
        self.reply(404, {"error": "Job or file unavailable."})


def main():
    token = os.environ.get("ARTEFAX_WORKER_TOKEN", "")
    if not re.fullmatch(r"[!-~]{32,256}", token):
        raise SystemExit("Set ARTEFAX_WORKER_TOKEN to a random secret of at least 32 characters.")
    origins = {s.strip() for s in os.environ.get("ARTEFAX_ORIGINS", "").split(",") if s.strip()}
    for origin in origins:
        parsed = urlsplit(origin)
        local = parsed.hostname in ("localhost", "127.0.0.1", "::1")
        if (not parsed.hostname or parsed.username or parsed.query or parsed.fragment or parsed.path
                or "*" in origin or parsed.scheme != "https" and not (local and parsed.scheme == "http")):
            raise SystemExit("Use exact HTTPS or loopback origins, with no path or trailing slash.")
    blender = shutil.which(os.environ.get("BLENDER_EXE", "blender"))
    if not blender:
        raise SystemExit("Install Blender 5.2+ or set BLENDER_EXE.")
    size, samples = int(os.getenv("ARTEFAX_SIZE", "1440")), int(os.getenv("ARTEFAX_SAMPLES", "64"))
    if not (64 <= size <= 4096 and 1 <= samples <= 2048):
        raise SystemExit("Invalid ARTEFAX_SIZE or ARTEFAX_SAMPLES.")
    address = ("127.0.0.1", int(os.getenv("ARTEFAX_PORT", "8787")))
    with TemporaryDirectory(prefix="artefax-") as tmp, Server(address, Handler) as http:
        http.auth = ("Bearer " + token).encode()
        http.origins = origins
        http.jobs = Jobs(tmp, blender, size, samples)
        print("Studio ready at http://127.0.0.1:" + str(http.server_port), flush=True)
        try:
            http.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            http.jobs.pool.shutdown(wait=True, cancel_futures=True)


if __name__ == "__main__":
    main()
