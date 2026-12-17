"""Run with python3 -m unittest discover -s blender -v."""
import http.client
import json
import os
from pathlib import Path
import secrets
import shutil
import struct
import tempfile
import threading
import time
import unittest

from asset import read_glb
from worker import Handler, Server, Jobs, FILES


def fixture(edit=None):
    """Tetrahedron in millimeters with a glTF root applying the conversion."""
    data = struct.pack("<12f12H", 0, 0, 0, 8, 0, 0, 0, 10, 0, 0, 0, 12,
                       0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2)
    gltf = {"asset": {"version": "2.0"}, "scenes": [{"nodes": [0]}],
            "nodes": [{"scale": [.001] * 3, "children": [1]}, {"mesh": 0}],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
            "accessors": [{"bufferView": 0, "type": "VEC3", "componentType": 5126, "count": 4},
                          {"bufferView": 1, "type": "SCALAR", "componentType": 5123, "count": 12}],
            "bufferViews": [{"byteLength": 48}, {"byteOffset": 48, "byteLength": 24}],
            "buffers": [{"byteLength": len(data)}]}
    if edit:
        edit(gltf)
    meta = json.dumps(gltf).encode()
    meta += b" " * (-len(meta) % 4)
    return (struct.pack("<4sIII4s", b"glTF", 2, 28 + len(meta) + len(data), len(meta), b"JSON")
            + meta + struct.pack("<I4s", len(data), b"BIN\0") + data)


class TestAsset(unittest.TestCase):
    def test_triangle_reader(self):
        blob, parts = read_glb(fixture())
        self.assertEqual((len(blob), len(parts)), (72, 1))

    def test_reject_invalid(self):
        bad_inputs = [
            fixture()[:-1], b" " * 80,
            fixture(lambda g: g["buffers"][0].update(uri="secret.txt")),
            fixture(lambda g: g.update(images=[{"uri": "https://example.com"}])),
            fixture(lambda g: g["nodes"][1].update(children=[0])),
            fixture(lambda g: g["nodes"][1].update(scale=[0, 1, float("nan")])),
            fixture(lambda g: g["accessors"][0].update(count=9_999_999)),
            fixture(lambda g: g["accessors"][0].update(bufferView=-1)),
        ]
        for raw in bad_inputs:
            with self.subTest(length=len(raw)), self.assertRaises(ValueError):
                read_glb(raw)


class TestAPI(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.api = Server(("127.0.0.1", 0), Handler)
        self.token = "Bearer " + secrets.token_hex(32)
        self.api.auth = self.token.encode()
        self.api.origins = {"https://studio.example"}
        self.api.jobs = Jobs(self.tmp.name, shutil.which(os.getenv("BLENDER_EXE", "blender")), 192, 4)
        self.thread = threading.Thread(target=self.api.serve_forever)
        self.thread.start()

    def tearDown(self):
        self.api.shutdown()
        self.api.server_close()
        self.thread.join()
        self.api.jobs.pool.shutdown()
        self.tmp.cleanup()

    def api_call(self, method="GET", path="/jobs", data=None, **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.api.server_port, timeout=15)
        full = {"Origin": "https://studio.example", "Authorization": self.token,
                "Content-Type": "model/gltf-binary"}
        full.update(headers)
        conn.request(method, path, data, full)
        reply = conn.getresponse()
        status, body, cors = reply.status, reply.read(), reply.getheader("Access-Control-Allow-Origin")
        self.assertEqual(cors, "https://studio.example" if status != 403 else None)
        conn.close()
        return status, body

    def test_auth_and_validation(self):
        self.assertEqual(self.api_call(Authorization="bad")[0], 401)
        self.assertEqual(self.api_call(Origin="https://studio.example.evil")[0], 403)
        self.assertEqual(self.api_call("OPTIONS", Authorization="")[0], 204)
        self.assertEqual(self.api_call("POST", data=b"broken" * 20)[0], 422)
        self.assertEqual(self.api_call("POST", data=b"broken")[0], 413)
        self.assertEqual(self.api_call(path="/jobs/" + "a" * 48 + "/../secret")[0], 404)

    @unittest.skipUnless(os.getenv("ARTEFAX_TEST_BLENDER"), "Set ARTEFAX_TEST_BLENDER=1 for real Cycles")
    def test_real_render(self):
        source = os.getenv("ARTEFAX_TEST_MODEL")
        data = Path(source).read_bytes() if source else fixture()
        status, body = self.api_call("POST", data=data)
        self.assertEqual(status, 202, body)
        path = "/jobs/" + json.loads(body)["id"]
        deadline = time.monotonic() + 180
        while True:
            state = json.loads(self.api_call(path=path)[1])
            if state["status"] in ("done", "failed"):
                break
            self.assertLess(time.monotonic(), deadline)
            time.sleep(.25)
        directory = self.api.jobs.directory / state["id"]
        self.assertEqual(state["status"], "done", (directory / "job.log").read_text(errors="replace")[-1800:])
        self.assertEqual(set(state["files"]), set(FILES))
        output = {}
        for name in state["files"]:
            status, output[name] = self.api_call(path=path + "/" + name)
            self.assertEqual(status, 200)
            self.assertGreater(len(output[name]), 100)
        self.assertEqual(output["macro.png"][:8], b"\x89PNG\r\n\x1a\n")
        self.assertTrue(read_glb(output["polished.glb"])[1])
        report = json.loads(output["report.json"])
        self.assertTrue(all(o["maxTransformRoundingMM"] < .001 for o in report["objects"]))
        if not source:
            self.assertEqual(report["triangles"], 4)
            for measured, expected in zip(report["boundsXYZmm"], [8, 10, 12]):
                self.assertAlmostEqual(measured, expected, places=4)
        self.assertEqual(self.api_call(path=path + "/input.glb")[0], 404)
        self.assertEqual(self.api_call(path=path + "/job.log")[0], 404)
        self.api.jobs.jobs[state["id"]]["expiry"] = 0
        self.api.jobs.cleanup()
        self.assertEqual(self.api_call(path=path)[0], 404)
        self.assertFalse(directory.exists())


if __name__ == "__main__":
    unittest.main()
