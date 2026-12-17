"""Blender 5.2+ background script. See README.md for input and units."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import sys

import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from asset import read_glb, require, finite


def transform(chain):
    result = Matrix.Identity(4)
    for node in chain:
        if "matrix" in node:
            m = node["matrix"]
            matrix = Matrix([m[i::4] for i in range(4)])
        else:
            x, y, z, w = node.get("rotation", [0, 0, 0, 1])
            rotation = Quaternion((w, x, y, z))
            require(abs(rotation.magnitude - 1) < .001, "Invalid orientation")
            matrix = Matrix.LocRotScale(Vector(node.get("translation", [0] * 3)),
                                        rotation.normalized(), Vector(node.get("scale", [1] * 3)))
        result = result @ matrix
    return np.asarray(result, dtype=np.float64)


def label(value, fallback):
    return re.sub(r"[^A-Za-z0-9 |.+#_-]", "", str(value))[:58].strip() or fallback


def clamp(v, low, high):
    require(type(v) in (float, int) and math.isfinite(v))
    return min(high, max(low, v))


def studio_material(src, props, detail):
    name = label(src.get("name", ""), "Polished metal")
    stone = props.get("type") == "gem" or name.lower().startswith("gem |")
    pbr = src.get("pbrMetallicRoughness", {})
    color = finite(pbr.get("baseColorFactor", [0.92, 0.92, 0.92, 1]), 4)
    color = tuple(clamp(v, 0, 1) for v in color[:3]) + (1.0,)
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    material.diffuse_color = color
    shader = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    sockets = shader.inputs
    sockets["Base Color"].default_value = color
    if stone:
        finish = props.get("finish", "transparent")
        ext = src.get("extensions", {})
        ior = props.get("ior", ext.get("KHR_materials_ior", {}).get("ior", 1.55))
        sockets["IOR"].default_value = clamp(ior, 1.0, 3.5)
        sockets["Transmission Weight"].default_value = {
            "transparent": 1.0, "translucent": .36
        }.get(finish, 0.)
        sockets["Roughness"].default_value = .013 if finish == "transparent" else .18
        if finish == "pearl":
            sockets["Coat Weight"].default_value = .75
            sockets["Thin Film Thickness"].default_value = 340
        if "Transmission Dispersion Scale" in sockets and finish == "transparent":
            sockets["Transmission Dispersion Scale"].default_value = .8
            sockets["Transmission Dispersion Abbe Number"].default_value = 55 if ior > 2 else 65
    else:
        if detail:
            material["surface_tone"] = True
        sockets["Metallic"].default_value = 1.
        sockets["Roughness"].default_value = clamp(pbr.get("roughnessFactor", .19), .08, .38)
    return material, stone


def wire_captured_tone():
    # glTF natively multiplies COLOR_0 by the base color. Add the analogous
    # Cycles graph AFTER glTF export so material export stays portable.
    for material in bpy.data.materials:
        if not material.get("surface_tone"):
            continue
        nodes, links = material.node_tree.nodes, material.node_tree.links
        shader = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
        tint = nodes.new("ShaderNodeVertexColor")
        tint.layer_name = "Surface tone"
        multiply = nodes.new("ShaderNodeMixRGB")
        multiply.blend_type = "MULTIPLY"
        multiply.inputs[0].default_value = 1.
        multiply.inputs[1].default_value = shader.inputs["Base Color"].default_value
        links.new(tint.outputs["Color"], multiply.inputs[2])
        links.new(multiply.outputs["Color"], shader.inputs["Base Color"])
        tint.location, multiply.location = (-830, 110), (-560, 150)


def read_scene(raw):
    blob, parts = read_glb(raw)
    stats = []
    all_points = []
    # Keep round-trip editing frames in the app's millimeters and use a
    # common scale node for standards-compliant glTF meter coordinates.
    root = bpy.data.objects.new("Artefax", None)
    bpy.context.scene.collection.objects.link(root)
    root.scale = (.001,) * 3
    root["artefax"] = 1
    root["units"] = "mm"
    model = bpy.data.objects.new("Studio model", None)
    bpy.context.scene.collection.objects.link(model)
    model.parent = root
    materials = {}
    conversion = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
    for node in parts[0][0][:-1]:
        props = node.get("extras", {})
        for key in ("sample", "innerDiameterMM", "scan", "diameterMM"):
            if type(props.get(key)) in (int, float, bool) and abs(props[key]) < 1e4:
                model[key] = props[key]
    for chain, pos, indices, src, extras in parts:
        count, dtype, offset, stride = pos
        points = np.ndarray((count, 3), dtype, blob, offset, (stride, 4))
        require(np.isfinite(points).all(), "Non-finite position")
        if indices:
            count, dtype, offset, stride = indices
            triangles = np.ndarray((count,), dtype, blob, offset, (stride,)).reshape(-1, 3)
            require(triangles.max() < len(points), "Out-of-range index")
        else:
            triangles = np.arange(count).reshape(-1, 3)
        matrix = transform(chain)
        require(np.isfinite(matrix).all() and abs(np.linalg.det(matrix[:3, :3])) > 1e-26)
        if np.linalg.det(matrix[:3, :3]) < 0:
            triangles = triangles[:, ::-1]
        # glTF meters, Y up -> Blender meters, Z up.
        world = points @ matrix[:3, :3].T + matrix[:3, 3]
        world = world[:, [0, 2, 1]] * [1, -1, 1]
        require(np.isfinite(world).all() and np.max(np.abs(world)) < 5,
                "Expected a centered jewelry model in meters")
        # Merge numerical seams, e.g. sin(2*pi) on a torus. Use an original
        # point for each coincident group. There is no smoothing of positions,
        # hole filling or decimation. All differences are reported in mm.
        origin = conversion @ matrix[:3, 3] * 1000
        require(np.max(np.abs(origin)) < 5000)
        pose = Matrix(conversion @ matrix[:3, :3] @ conversion.T).to_quaternion()
        rotation = np.asarray(pose.to_matrix())
        local = (world * 1000 - origin) @ rotation
        _, first, inverse = np.unique(np.rint(local * 1e6), axis=0, return_inverse=True, return_index=True)
        vertices = local[first].astype(np.float32)
        faces = inverse.ravel()[triangles]
        valid = np.all(faces != np.roll(faces, 1, axis=1), axis=1)
        removed = int(np.count_nonzero(~valid))
        faces = faces[valid].astype(np.int32)
        require(len(faces) > 0, "Degenerate surface")
        node = chain[-1]
        props = node.get("extras", {})
        name = label(node.get("name", ""), "Jewelry")
        mesh = bpy.data.meshes.new(name)
        mesh.vertices.add(len(vertices))
        mesh.vertices.foreach_set("co", vertices.ravel())
        mesh.loops.add(faces.size)
        mesh.loops.foreach_set("vertex_index", faces.ravel())
        mesh.polygons.add(len(faces))
        mesh.polygons.foreach_set("loop_start", np.arange(0, faces.size, 3, dtype=np.int32))
        mesh.update(calc_edges=True)
        require(not mesh.validate(), "Invalid mesh topology")
        for attribute, (n, fmt, off, step) in extras.items():
            if attribute == "NORMAL":
                continue
            item = np.dtype(fmt).itemsize
            values = np.ndarray((n, 3), fmt, blob, off, (step, item))[first].astype(np.float32)
            require(np.isfinite(values).all())
            if item < 4:
                values /= (1 << (8 * item)) - 1
            if attribute == "COLOR_0":
                rgba = np.ones((len(vertices), 4), dtype=np.float32)
                rgba[:, :3] = np.clip(values, 0, 1)
                attr = mesh.color_attributes.new(name="Surface tone", type="FLOAT_COLOR", domain="POINT")
                attr.data.foreach_set("color", rgba.ravel())
            else:
                if attribute == "_UNSEATED":
                    # Private attributes have no glTF basis conversion on export.
                    values = values @ matrix[:3, :3].T @ conversion.T @ rotation @ conversion * 1000
                    require(np.max(np.abs(values)) < 1e5)
                attr = mesh.attributes.new(name=attribute, type="FLOAT_VECTOR", domain="POINT")
                attr.data.foreach_set("vector", values.astype(np.float32).ravel())
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = model
        obj.location = Vector(origin)
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = pose
        for k in ("type", "stone", "cut", "ior", "color", "finish", "widthMM", "metal", "ratio", "center",
                  "setting", "moved", "detail", "turnDegrees", "socket"):
            val = props.get(k)
            if isinstance(val, str):
                obj[k] = label(val, "")
            elif type(val) in (int, float, bool) and math.isfinite(val) and abs(val) < 1e5:
                obj[k] = val
        detail = "COLOR_0" in extras
        key = (id(src), detail, *(str(props.get(k))[:64] for k in ("type", "finish", "ior")))
        if key not in materials:
            materials[key] = studio_material(src, props, detail)
        material, stone = materials[key]
        mesh.materials.append(material)
        if stone and props.get("finish") != "pearl" and props.get("cut") != "cabochon":
            mesh.shade_flat()
        else:
            mesh.shade_smooth()
            mesh.set_sharp_from_angle(angle=math.radians(40.))
        # Preserve the app's detail-aware shading in the original corner
        # order. Inverse-transpose handles non-uniform scales on the input.
        custom = not stone and "NORMAL" in extras
        if custom:
            n, fmt, off, step = extras["NORMAL"]
            normals = np.ndarray((n, 3), fmt, blob, off, (step, 4))
            require(np.isfinite(normals).all())
            normals = normals @ (np.linalg.inv(matrix[:3, :3]) @ conversion.T @ rotation)
            norm = np.linalg.norm(normals, axis=1, keepdims=True)
            require(np.isfinite(norm).all())
            # A zero vector asks Blender to supply its geometric normal.
            normals = (normals / np.maximum(norm, 1e-20)).astype(np.float32)
            if len(vertices) == len(normals):
                mesh.normals_split_custom_set_from_vertices(normals[first])
            else:
                mesh.normals_split_custom_set(normals[triangles[valid].ravel()])
        loops = np.empty(len(mesh.loops), dtype=np.int32)
        mesh.loops.foreach_get("edge_index", loops)
        usage = np.bincount(loops, minlength=len(mesh.edges))
        measured = (vertices @ rotation.T + np.asarray(obj.location)) * .001
        stats.append(dict(name=obj.name, material=material.name, gem=stone, faces=len(faces),
                          degenerateFacesDropped=removed, vertices=len(vertices), vertexTone=detail, inputNormals=custom,
                          boundaryEdges=int(sum(usage == 1)), nonManifoldEdges=int(sum(usage > 2)),
                          maxTransformRoundingMM=float(np.abs(measured[inverse.ravel()] - world).max() * 1e3)))
        all_points.append(measured)
    return np.concatenate(all_points), stats


def studio(scene, points, size, samples):
    low, high = points.min(axis=0), points.max(axis=0)
    span = float((high - low).max())
    require(.0001 < span < 1, "Model must measure between 0.1 and 1000 mm")
    center = Vector((low + high) * .5)
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.adaptive_threshold = .015
    scene.cycles.max_bounces = 22
    scene.cycles.transmission_bounces = 16
    scene.cycles.glossy_bounces = 12
    scene.cycles.diffuse_bounces = 2
    scene.cycles.sample_clamp_indirect = 12.
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.render.resolution_x = scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = True
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    world = bpy.data.worlds.new("Charcoal infinity")
    world.use_nodes = True
    world.node_tree.nodes.get("Background").inputs["Color"].default_value = (.21, .22, .24, 1)
    scene.world = world

    def place(data, offset):
        ob = bpy.data.objects.new(data.name, data)
        scene.collection.objects.link(ob)
        ob.location = center + Vector(offset) * span
        ob.rotation_euler = (center - ob.location).to_track_quat("-Z", "Y").to_euler()
        return ob

    def softbox(name, xyz, width, height, radiance, tint=(1., 1., 1.)):
        data = bpy.data.lights.new(name, "AREA")
        data.shape = "RECTANGLE"
        data.size, data.size_y = span * width, span * height
        data.energy = radiance * span ** 2
        data.color = tint
        place(data, xyz)

    softbox("Silk left", (-1.5, -.6, 1.6), 1.5, 2.5, 45, (1, .95, .88))
    softbox("Silver rim", (1, .9, 1.2), .45, 2.7, 23, (.82, .9, 1))
    softbox("Soft horizon", (-.3, 1.8, -.6), 2.4, .7, 19)
    softbox("Lower ribbon", (-1, -1, -.9), 2.2, .35, 8)
    softbox("Diamond pin", (1.2, -1.5, .35), .23, 2.2, 15, (1., .975, .93))
    softbox("Canopy", (.3, .2, 2), 1.8, .43, 14)
    camera = bpy.data.cameras.new("Macro")
    camera.type = "ORTHO"
    camera.clip_start, camera.clip_end = span * .01, span * 50
    angle = 3.4 if (high - low)[2] < span * .48 else 2.65
    scene.camera = place(camera, (2.25, -3.25, angle))
    # Use every projected vertex, rather than box corners, for tight crop.
    rotated = (points - np.asarray(center)) @ np.asarray(scene.camera.rotation_euler.to_matrix())
    min_xy, max_xy = rotated[:, :2].min(axis=0), rotated[:, :2].max(axis=0)
    camera.ortho_scale = float(max(max_xy - min_xy) * 1.18)
    cx, cy = (max_xy + min_xy) * .5
    scene.camera.location += scene.camera.rotation_euler.to_matrix() @ Vector((cx, cy, 0))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--size", type=int, default=1440)
    parser.add_argument("--samples", type=int, default=64)
    a = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    out = a.directory.resolve()
    out.mkdir(parents=True, exist_ok=True)
    require(64 <= a.size <= 4096 and 1 <= a.samples <= 2048)
    require(not any((out / f).exists() for f in ("polished.glb", "studio.blend", "report.json", "macro.png")),
            "Choose a fresh output directory")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.file_preview_type = "NONE"
    raw = a.source.read_bytes()
    points, stats = read_scene(raw)
    scene = bpy.context.scene
    bpy.context.view_layer.update()
    result = bpy.ops.export_scene.gltf(filepath=str(out / "polished.glb"), export_format="GLB",
                                       export_extras=True, export_animations=False, export_yup=True,
                                       export_attributes=True, export_vertex_color="ACTIVE")
    require("FINISHED" in result, "Export failed")
    wire_captured_tone()
    studio(scene, points, a.size, a.samples)
    scene.render.filepath = "//macro.png"
    require("FINISHED" in bpy.ops.wm.save_as_mainfile(filepath=str(out / "studio.blend"), compress=True))
    require("FINISHED" in bpy.ops.render.render(write_still=True))
    require((out / "macro.png").stat().st_size > 256)
    report = dict(blender=bpy.app.version_string, sha256=hashlib.sha256(raw).hexdigest(), objects=stats,
                  units="millimeters", boundsXYZmm=(np.ptp(points, axis=0)[[0, 2, 1]] * 1e3).tolist(),
                  triangles=sum(x["faces"] for x in stats), resolution=a.size, samples=a.samples,
                  treatment="Material finish, optical facets and split shading normals. No surface displacement.",
                  scope="Dimensions describe the supplied model, not the physical accuracy of the scan.")
    (out / "report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
