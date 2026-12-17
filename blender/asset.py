"""Read the static, embedded triangle subset of GLB emitted by Artefax.

Neither the worker nor Blender's importers ever resolve uploaded URIs, load
textures, run submitted scripts, or evaluate extensions. All lengths are bounded.
"""
import json
import math
import struct

MAX_UPLOAD = 64 * 1024 * 1024
MAX_MESHES = 1024
MAX_VERTICES = 2_000_000
MAX_FACES = 2_000_000


def require(condition, message="Unsupported model"):
    if not condition:
        raise ValueError(message)


def at(seq, index):
    require(type(index) is int and 0 <= index < len(seq), "Invalid index")
    return seq[index]


def finite(numbers, size, limit=10000):
    require(isinstance(numbers, list) and len(numbers) == size)
    require(all(type(n) in (int, float) and math.isfinite(n) and abs(n) <= limit for n in numbers))
    return numbers


def read_glb(raw):
    require(28 <= len(raw) <= MAX_UPLOAD, "Invalid file size")
    magic, version, total, size, chunk = struct.unpack_from("<4sIII4s", raw)
    require(magic == b"glTF" and version == 2 and total == len(raw), "Invalid GLB header")
    require(chunk == b"JSON" and size <= min(4_194_304, total - 28), "Invalid JSON chunk")
    doc = json.loads(raw[20:20 + size])
    count, kind = struct.unpack_from("<I4s", raw, 20 + size)
    require(kind == b"BIN\0" and count + size + 28 == total, "Invalid binary chunk")
    blob = memoryview(raw)[size + 28:]
    require(doc["asset"]["version"] == "2.0" and len(doc["buffers"]) == 1)
    buf = doc["buffers"][0]
    require("uri" not in buf and 0 <= count - buf["byteLength"] <= 3)
    require(not any(doc.get(k) for k in ("images", "textures", "skins", "animations")),
            "Use an untextured, static Artefax GLB")
    require(len(doc["nodes"]) <= MAX_MESHES * 3)

    def accessor(index, attribute):
        a = at(doc["accessors"], index)
        v = at(doc["bufferViews"], a["bufferView"])
        require(v.get("buffer", 0) == 0 and not a.get("sparse"))
        if attribute in ("COLOR_0", "_TONE"):
            channels = {"VEC3": 3, "VEC4": 4}[a["type"]]
            item, dtype = {5121: (1, "u1"), 5123: (2, "<u2"), 5126: (4, "<f4")}[a["componentType"]]
            width = channels * item
            require((item < 4) == bool(a.get("normalized")))
        elif attribute != "indices":
            require(not a.get("normalized"))
            require(a["componentType"] == 5126 and a["type"] == "VEC3")
            width, dtype = 12, "<f4"
        else:
            require(a["type"] == "SCALAR" and not a.get("normalized"))
            width, dtype = {5121: (1, "u1"), 5123: (2, "<u2"), 5125: (4, "<u4")}[a["componentType"]]
        start, offset, size, length, step = (v.get("byteOffset", 0), a.get("byteOffset", 0),
                                             v["byteLength"], a["count"], v.get("byteStride", width))
        require(all(type(n) is int and n >= 0 for n in (start, offset, size, length, step)))
        require(width <= step <= 252 and start + size <= buf["byteLength"] and length > 0)
        require(offset + (length - 1) * step + width <= size, "Out-of-bounds geometry")
        return length, dtype, start + offset, step

    seen = set()
    parts = []
    vertices = faces = 0

    def visit(index, path):
        nonlocal vertices, faces
        require(len(path) < 48 and index not in seen, "Invalid node graph")
        seen.add(index)
        n = at(doc["nodes"], index)
        if "matrix" in n:
            m = finite(n["matrix"], 16)
            require(m[3::4] == [0, 0, 0, 1])
        else:
            for k, length in (("translation", 3), ("rotation", 4), ("scale", 3)):
                if k in n:
                    finite(n[k], length)
        chain = path + [n]
        if "mesh" in n:
            mesh = at(doc["meshes"], n["mesh"])
            for p in mesh["primitives"]:
                require(p.get("mode", 4) == 4 and not p.get("targets") and not p.get("extensions"))
                attr = p["attributes"]
                positions = accessor(attr["POSITION"], "POSITION")
                indices = accessor(p["indices"], "indices") if "indices" in p else None
                extras = {k: accessor(attr[k], k) for k in ("NORMAL", "COLOR_0", "_TONE", "_UNSEATED") if k in attr}
                require(all(a[0] == positions[0] for a in extras.values()))
                n_indices = indices[0] if indices else positions[0]
                require(n_indices % 3 == 0)
                vertices += positions[0]
                faces += n_indices // 3
                require(len(parts) < MAX_MESHES and vertices <= MAX_VERTICES and faces <= MAX_FACES,
                        "This scene exceeds worker geometry limits")
                mat = at(doc["materials"], p["material"]) if "material" in p else {}
                parts.append((chain, positions, indices, mat, extras))
        for child in n.get("children", []):
            visit(child, chain)

    for root in at(doc["scenes"], doc.get("scene", 0))["nodes"]:
        visit(root, [])
    require(bool(parts), "This GLB has no triangles")
    return blob, parts
