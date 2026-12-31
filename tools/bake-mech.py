#!/usr/bin/env python3
"""Bake a STEP assembly into a compact Psy-CAD mechanical edge file (MCH4).

Extracts exact B-rep topological edges (lines, circles, arcs, splines) with
OpenCascade, tessellates each curve adaptively (see below), and writes whole
edges (polylines) with a part id per assembly instance. Mesh triangle edges are
never used.

What v4 changes compared with the MCH3 baker:
  * Per-part ids. Every leaf instance in the assembly tree is its own part, with a
    baked centroid, so the viewer can explode and glint whole parts.
  * Whole edges, not loose segments. An edge's segments stay consecutive and the
    first one is flagged, so arcs and circles are never drawn as broken dashes.
    Short tessellation steps are merged into the next point instead of dropped,
    which used to leave gaps.
  * Importance order. Edges are sorted by length × role weight, so any prefix of
    the file is a clean level of detail (silhouette first). Small hole circles
    (radius < 3.2 mm) are capped to a share of the budget instead of filling it.
  * Seam edges (the construction line along a cylinder or sphere) are skipped.
  * The STEP assembly tree. Every part carries the assembly it belongs to and the tree is
    appended after the segments ('ASM1'), so the viewer can move whole subassemblies.
    Readers that do not know it ignore it, and the geometry is the same either way.
  * The PSYZ payload is zlib-wrapped, matching the shipped assets. The viewer
    accepts zlib and raw deflate either way.

Curve sampling is adaptive per edge:
  * Circles and arcs are stepped evenly by radius: a chord error of LINEAR_DEFL on large
    rings, and never more than ARC_MAX_STEP per step on small ones. Every arc gets a
    midpoint, however short, so its curvature is always in the file.
  * Splines and ellipses use tangential deflection (ANGULAR_DEFL, LINEAR_DEFL), so points
    gather where the curve bends and long gentle curves stay cheap.
  * There is no fixed cap per edge. MAX_PTS only guards against runaway helices.
The viewer rebuilds the arc between baked points (src/worlds/curves.js), so the file does
not need display-density points.

The viewer (src/worlds/mech-parse.js) still reads legacy MCH3 files.

Usage:
  python3 tools/bake-mech.py INPUT.step public/data/mech-name.bin [--axis x|y|z]
      [--linear MM] [--angular RAD] [--arc-step RAD] [--max-segs N]
(it prints the assembly tree with the number of parts below each node)
Requires OpenCascade via CadQuery's OCP package for reading STEP. The packing,
ranking and writing helpers below do not, so they can be tested without it.
"""
import argparse
import math
import struct
import sys
import time
import zlib
from pathlib import Path

LINEAR_DEFL = 0.05      # mm chord error
ANGULAR_DEFL = 0.20     # radians between tangents on splines and ellipses
ARC_MAX_STEP = 0.40     # radians per step on circles and arcs (16 sides on a full circle)
ARC_MIN_STEP = 0.03     # radians per step on the largest rings (about 210 sides)
MIN_STEP_MM = 0.05      # tessellation steps shorter than this are merged forward
MAX_PTS = 600           # safety limit per edge (threads, springs), not a quality setting
MAX_SEGS = 220000       # segment budget for the whole file
SMALL_CIRCLE_SHARE = 0.12
MAX_PARTS = 65535
ROLE_WEIGHT = {0: 1.0, 1: 1.1, 2: 0.9, 3: 0.3, 4: 0.75}

# Roles: 0 line, 1 large circle, 2 other curve, 3 small circle (<3.2 mm), 4 medium circle.


# ---------------------------------------------------------------------------------------
#  OpenCascade side (only imported when a STEP file is actually baked)
# ---------------------------------------------------------------------------------------
def _ocp():
    from OCP.BRep import BRep_Tool
    from OCP.BRepAdaptor import BRepAdaptor_Curve
    from OCP.GCPnts import GCPnts_TangentialDeflection
    from OCP.GeomAbs import GeomAbs_Circle, GeomAbs_Line
    from OCP.IFSelect import IFSelect_RetDone
    from OCP.STEPCAFControl import STEPCAFControl_Reader
    from OCP.TCollection import TCollection_ExtendedString
    from OCP.TDF import TDF_Label
    try:
        from OCP.TDataStd import TDataStd_Name
    except ImportError:
        TDataStd_Name = None   # names are only printed
    try:
        from OCP.TDF import TDF_LabelSequence
    except ImportError:
        from OCP.collections import Sequence_TDF_Label as TDF_LabelSequence
    from OCP.TDocStd import TDocStd_Document
    from OCP.TopAbs import TopAbs_EDGE, TopAbs_FACE
    from OCP.TopExp import TopExp_Explorer
    from OCP.TopLoc import TopLoc_Location
    from OCP.TopoDS import TopoDS
    from OCP.XCAFApp import XCAFApp_Application
    from OCP.XCAFDoc import XCAFDoc_DocumentTool
    from OCP.gp import gp_Pnt
    return locals()


def shape_key(s):
    """Stable identity for a located shape across OCP versions."""
    for fn in (lambda: s.HashCode(2147483647), lambda: hash(s)):
        try:
            return fn()
        except Exception:
            pass
    return id(s)


def load_doc(path, O):
    app = O["XCAFApp_Application"].GetApplication_s()
    doc = O["TDocStd_Document"](O["TCollection_ExtendedString"]("MDTV-XCAF"))
    app.InitDocument(doc)
    reader = O["STEPCAFControl_Reader"]()
    reader.SetNameMode(True)
    status = reader.ReadFile(str(path))
    if status != O["IFSelect_RetDone"]:
        raise RuntimeError(f"STEP read failed ({status}) for {path}")
    if not reader.Transfer(doc):
        raise RuntimeError(f"STEP transfer failed for {path}")
    # Keep the document alive: the shape tool is only a view onto it.
    return doc, O["XCAFDoc_DocumentTool"].ShapeTool_s(doc.Main())


def edge_polyline(edge, O):
    """Tessellate one topological edge. Returns (points, role) or None."""
    BRep_Tool = O["BRep_Tool"]
    if BRep_Tool.Degenerated_s(edge):
        return None
    try:
        curve = O["BRepAdaptor_Curve"](edge)
        ctype = curve.GetType()
        u0, u1 = curve.FirstParameter(), curve.LastParameter()
        if ctype == O["GeomAbs_Line"]:
            role, params = 0, [u0, u1]
        elif ctype == O["GeomAbs_Circle"]:
            radius = curve.Circle().Radius()
            role = 3 if radius < 3.2 else 4 if radius < 14.0 else 1
            n = arc_steps(radius, abs(u1 - u0))     # a circle's parameter is its angle
            params = [u0 + (u1 - u0) * i / n for i in range(n + 1)]
        else:
            role = 2
            td = O["GCPnts_TangentialDeflection"](curve, ANGULAR_DEFL, LINEAR_DEFL)
            params = thin([td.Parameter(i) for i in range(1, td.NbPoints() + 1)], MAX_PTS)
            if len(params) == 2:
                params.insert(1, (u0 + u1) * 0.5)   # keep some curvature in short curves
        raw = []
        for u in params:
            p = curve.Value(u)
            raw.append((p.X(), p.Y(), p.Z()))
    except Exception:
        return None
    if len(raw) < 2:
        return None
    # Arcs are already evenly stepped; merging would only make them uneven.
    pts = raw if role in (1, 3, 4) else merge_short_steps(raw, MIN_STEP_MM)
    if len(pts) == 2 and math.dist(pts[0], pts[1]) < 1e-9:
        return None
    return (pts, role) if len(pts) >= 2 else None


def shape_edges(shape, O):
    """Edges of one shape as polylines, skipping seam edges."""
    seams = set()
    fexp = O["TopExp_Explorer"](shape, O["TopAbs_FACE"])
    while fexp.More():
        face = getattr(O["TopoDS"], "Face_s", O["TopoDS"].Face)(fexp.Current())
        eexp = O["TopExp_Explorer"](face, O["TopAbs_EDGE"])
        while eexp.More():
            e = getattr(O["TopoDS"], "Edge_s", O["TopoDS"].Edge)(eexp.Current())
            try:
                if O["BRep_Tool"].IsClosed_s(e, face):
                    seams.add(shape_key(e))
            except Exception:
                pass
            eexp.Next()
        fexp.Next()
    out, seen = [], set()
    exp = O["TopExp_Explorer"](shape, O["TopAbs_EDGE"])
    while exp.More():
        e = getattr(O["TopoDS"], "Edge_s", O["TopoDS"].Edge)(exp.Current())
        k = shape_key(e)
        exp.Next()
        if k in seen or k in seams:
            continue   # each edge is shared by two faces; draw it once
        seen.add(k)
        pl = edge_polyline(e, O)
        if pl:
            out.append(pl)
    return out


def label_name(label, O):
    """Name of an assembly, only for the printed tree."""
    try:
        attr = O["TDataStd_Name"]()
        return attr.Get().ToExtString() if label.FindAttribute(O["TDataStd_Name"].GetID_s(), attr) else "?"
    except Exception:
        return "?"


def collect_instances(shape_tool, O):
    """Walk the assembly tree. Each leaf instance becomes one part.

    Returns (edges, number of parts, assembly tree). edges: dicts {pts, role, part}. Geometry
    shared by several instances is tessellated once and transformed per instance. The tree is
    {"parent": [...], "name": [...], "of": {part: node}}, one node per assembly instance.
    """
    tree = {"parent": [], "name": [], "of": {}}
    cache = {}
    edges = []
    counter = [0]
    TDF_Label, TDF_LabelSequence = O["TDF_Label"], O["TDF_LabelSequence"]

    def emit(shape, loc, node):
        proto = shape.Located(O["TopLoc_Location"]())
        key = shape_key(proto)
        local = cache.get(key)
        if local is None:
            local = shape_edges(proto, O)
            cache[key] = local
        if not local:
            return
        part = min(counter[0], MAX_PARTS - 1)
        counter[0] += 1
        tree["of"][part] = node
        trsf = loc.Transformation()
        ident = loc.IsIdentity()
        for pts, role in local:
            if ident:
                tp = list(pts)
            else:
                tp = []
                for x, y, z in pts:
                    p = O["gp_Pnt"](x, y, z)
                    p.Transform(trsf)
                    tp.append((p.X(), p.Y(), p.Z()))
            edges.append({"pts": tp, "role": role, "part": part})
        if counter[0] % 200 == 0:
            print(f"  parts {counter[0]}  edges {len(edges)}", flush=True)

    def walk(label, loc, parent):
        if shape_tool.IsAssembly_s(label):
            node = len(tree["parent"])
            tree["parent"].append(parent)
            tree["name"].append(label_name(label, O))
            comps = TDF_LabelSequence()
            shape_tool.GetComponents_s(label, comps)
            for i in range(1, comps.Length() + 1):
                comp = comps.Value(i)
                next_loc = loc.Multiplied(shape_tool.GetLocation_s(comp))
                ref = TDF_Label()
                walk(ref if shape_tool.GetReferredShape_s(comp, ref) else comp, next_loc, node)
            return
        shape = shape_tool.GetShape_s(label)
        if shape is None or shape.IsNull():
            return
        emit(shape, loc.Multiplied(shape.Location()), parent)

    roots = TDF_LabelSequence()
    shape_tool.GetFreeShapes(roots)
    for i in range(1, roots.Length() + 1):
        walk(roots.Value(i), O["TopLoc_Location"](), -1)
    return edges, counter[0], tree


# ---------------------------------------------------------------------------------------
#  Pure helpers (no OpenCascade needed; covered by the local tests)
# ---------------------------------------------------------------------------------------
def arc_steps(radius, sweep):
    """Even steps for an arc: chord error LINEAR_DEFL, within the step limits, at least 2."""
    step = math.sqrt(8.0 * LINEAR_DEFL / max(radius, 1e-9))
    step = max(ARC_MIN_STEP, min(ARC_MAX_STEP, step))
    return min(MAX_PTS - 1, max(2, math.ceil(sweep / step - 1e-6)))


def thin(items, limit):
    """At most `limit` items, evenly picked, always with both ends."""
    if len(items) <= limit:
        return list(items)
    return [items[round(k * (len(items) - 1) / (limit - 1))] for k in range(limit)]


def merge_short_steps(pts, min_step):
    """Drop interior points closer than min_step to the last kept point.

    The last point is always kept, so the polyline still ends exactly on the
    edge's vertex and neighbouring edges stay joined.
    """
    if len(pts) < 2:
        return list(pts)
    out = [pts[0]]
    for p in pts[1:-1]:
        if math.dist(p, out[-1]) >= min_step:
            out.append(p)
    last = pts[-1]
    if math.dist(last, out[-1]) < 1e-9:
        return out if len(out) >= 2 else []
    if len(out) >= 2 and math.dist(last, out[-1]) < min_step * 0.5:
        out[-1] = last   # snap the final short step onto the vertex
    else:
        out.append(last)
    return out


def edge_length(pts):
    return sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))


def dedup_edges(edges, quant=0.08):
    """Drop coincident mate edges (same endpoints and midpoint within quant mm)."""
    q = 1.0 / quant
    kp = lambda p: (round(p[0] * q), round(p[1] * q), round(p[2] * q))
    seen, keep = set(), []
    for e in edges:
        pts = e["pts"]
        a, b, m = kp(pts[0]), kp(pts[-1]), kp(pts[len(pts) // 2])
        k = (min(a, b), max(a, b), m)
        if k in seen:
            continue
        seen.add(k)
        keep.append(e)
    return keep


def orient_and_scale(edges, force_z_axis=None):
    """Longest dimension becomes the flight axis (Z); the cross-section spans 2.15 units."""
    mins = [math.inf] * 3
    maxs = [-math.inf] * 3
    for e in edges:
        for p in e["pts"]:
            for i in range(3):
                mins[i] = min(mins[i], p[i])
                maxs[i] = max(maxs[i], p[i])
    spans = [maxs[i] - mins[i] for i in range(3)]
    if force_z_axis is not None:
        iz = force_z_axis
        rem = [i for i in range(3) if i != iz]
        ix, iy = rem[0], rem[1]
    else:
        order = sorted(range(3), key=lambda i: spans[i])
        ix, iy, iz = order
    if spans[iy] < spans[ix]:
        ix, iy = iy, ix
    cx = [(mins[i] + maxs[i]) * 0.5 for i in range(3)]
    scale = 2.15 / max(spans[ix], spans[iy], 1.0)
    for e in edges:
        e["pts"] = [((p[ix] - cx[ix]) * scale, (p[iy] - cx[iy]) * scale, (p[iz] - cx[iz]) * scale) for p in e["pts"]]
    return edges


def rank_and_cap(edges, max_segs=None, small_share=SMALL_CIRCLE_SHARE):
    """Sort whole edges by importance and keep as many as fit the segment budget."""
    max_segs = max_segs or MAX_SEGS
    for e in edges:
        e["len"] = edge_length(e["pts"])
        e["score"] = e["len"] * ROLE_WEIGHT.get(e["role"], 0.8)
    ranked = sorted(edges, key=lambda e: e["score"], reverse=True)
    small_cap = int(max_segs * small_share)
    used = small = 0
    out = []
    for e in ranked:
        n = len(e["pts"]) - 1
        if n <= 0 or used + n > max_segs:
            continue
        if e["role"] == 3:
            if small + n > small_cap:
                continue
            small += n
        out.append(e)
        used += n
    return out


def pack_tree(tree, parts):
    """Per-part node numbers and the 'ASM1' block for the parts that are in the file.

    Assemblies without any part left are dropped. Returns ({part: node + 1}, bytes).
    """
    if not tree or not tree["parent"]:
        return {}, b""
    keep = set()
    for p in parts:
        a = tree["of"].get(p, -1)
        while a >= 0 and a not in keep:
            keep.add(a)
            a = tree["parent"][a]
    order = {a: i for i, a in enumerate(sorted(keep))}
    if len(order) >= 65535:
        raise ValueError("too many assemblies for the file format")
    block = b"ASM1" + struct.pack("<I", len(order))
    for a in sorted(keep):
        up = tree["parent"][a]
        block += struct.pack("<H", order[up] if up >= 0 else 65535)
    return {p: order[tree["of"][p]] + 1 for p in parts if tree["of"].get(p, -1) >= 0}, block


def print_tree(tree, max_depth=4):
    below = [0] * len(tree["parent"])
    for a in tree["of"].values():
        while a >= 0:
            below[a] += 1
            a = tree["parent"][a]
    depth = []
    print(f"Assembly tree: {len(below)} assemblies")
    for i, up in enumerate(tree["parent"]):
        depth.append(depth[up] + 1 if up >= 0 else 0)
        if depth[i] < max_depth:
            print(f"  {'  ' * depth[i]}{tree['name'][i]}  ({below[i]} parts)")


def write_bin(edges, path, tree=None):
    """Write PSYZ(zlib(MCH4)), with the assembly tree when there is one."""
    xs, ys, zs = [], [], []
    for e in edges:
        for p in e["pts"]:
            xs.append(p[0]); ys.append(p[1]); zs.append(p[2])
    bounds = (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs))
    spans = [max(bounds[i + 3] - bounds[i], 1e-6) for i in range(3)]

    def q(v, i):
        return max(0, min(65535, int(round((v - bounds[i]) / spans[i] * 65535))))

    # Compact part ids in order of first appearance; length-weighted centroids.
    remap, acc = {}, []
    for e in edges:
        pid = remap.setdefault(e["part"], len(remap))
        if pid == len(acc):
            acc.append([0.0, 0.0, 0.0, 0.0])
        for a, b in zip(e["pts"], e["pts"][1:]):
            w = math.dist(a, b) + 1e-9
            c = acc[pid]
            c[0] += (a[0] + b[0]) * 0.5 * w
            c[1] += (a[1] + b[1]) * 0.5 * w
            c[2] += (a[2] + b[2]) * 0.5 * w
            c[3] += w
    n_parts = min(len(acc), MAX_PARTS)
    n_segs = sum(len(e["pts"]) - 1 for e in edges)

    nodes, block = pack_tree(tree, list(remap))
    node_of = [nodes.get(p, 0) for p in remap]   # in file order
    raw = bytearray(b"MCH4")
    raw += struct.pack("<III", n_segs, n_parts, 0)
    raw += struct.pack("<6f", *bounds)
    for i, c in enumerate(acc[:n_parts]):
        w = c[3] or 1.0
        raw += struct.pack("<4H", q(c[0] / w, 0), q(c[1] / w, 1), q(c[2] / w, 2), node_of[i])
    for e in edges:
        pid = min(remap[e["part"]], n_parts - 1)
        role = int(e["role"]) & 7
        pts = e["pts"]
        for i, (a, b) in enumerate(zip(pts, pts[1:])):
            flags = 1 if i == 0 else 0
            raw += struct.pack("<6HBBH", q(a[0], 0), q(a[1], 1), q(a[2], 2), q(b[0], 0), q(b[1], 1), q(b[2], 2), role, flags, pid)
    raw += block
    comp = zlib.compress(bytes(raw), 9)   # zlib header (0x78), same as the shipped assets
    out = bytearray(b"PSYZ") + struct.pack("<II", len(raw), 0) + comp
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(out)
    print(f"Wrote {path}: {len(out)/1024:.1f} KB (raw {len(raw)/1024:.1f} KB, {n_segs} segs, {len(edges)} edges, {n_parts} parts)")
    return {"segs": n_segs, "edges": len(edges), "parts": n_parts, "bytes": len(out)}


def bake_edges(edges, dst, force_z_axis=None, tree=None):
    """Shared tail of the pipeline: dedup, orient, rank, write."""
    print(f"Collected {len(edges)} edges")
    edges = dedup_edges(edges)
    print(f"After mate dedup: {len(edges)}")
    edges = orient_and_scale(edges, force_z_axis=force_z_axis)
    edges = rank_and_cap(edges)
    print(f"After budget: {len(edges)} edges")
    return write_bin(edges, dst, tree)


def main():
    global LINEAR_DEFL, ANGULAR_DEFL, ARC_MAX_STEP, MAX_SEGS
    ap = argparse.ArgumentParser(description="Bake a STEP assembly into a Psy-CAD edge file (MCH4).")
    ap.add_argument("src", type=Path)
    ap.add_argument("dst", type=Path)
    ap.add_argument("--axis", choices=["x", "y", "z"], help="assembly axis that becomes the flight axis")
    ap.add_argument("--linear", type=float, default=LINEAR_DEFL, help="chord error in mm (default %(default)s)")
    ap.add_argument("--angular", type=float, default=ANGULAR_DEFL, help="spline tangent step in rad (default %(default)s)")
    ap.add_argument("--arc-step", type=float, default=ARC_MAX_STEP, help="largest circle step in rad (default %(default)s)")
    ap.add_argument("--max-segs", type=int, default=MAX_SEGS, help="segment budget (default %(default)s)")
    a = ap.parse_args()
    LINEAR_DEFL, ANGULAR_DEFL, ARC_MAX_STEP, MAX_SEGS = a.linear, a.angular, a.arc_step, a.max_segs
    force_z = "xyz".index(a.axis) if a.axis else None
    src, dst = a.src, a.dst
    t0 = time.time()
    O = _ocp()
    print(f"Reading {src} ({src.stat().st_size/1e6:.1f} MB)")
    doc, shape_tool = load_doc(src, O)
    _keep_doc = doc  # noqa: F841  (the shape tool is a view onto the document)
    edges, n_parts, tree = collect_instances(shape_tool, O)
    print(f"Walked {n_parts} part instances in {time.time()-t0:.1f}s")
    print_tree(tree)
    bake_edges(edges, dst, force_z_axis=force_z, tree=tree)
    print(f"Done in {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
