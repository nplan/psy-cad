#!/usr/bin/env python3
"""Bake a STEP assembly into a compact Psy-CAD mechanical edge file.

Extracts exact B-rep topological edges (lines, circles, arcs, splines) with
OpenCascade, tessellates curves by tangential deflection, and writes a
deflated PSYZ/MCH3 polyline. Mesh triangle edges are never used.

Usage:
  python3 tools/bake-mech.py INPUT.step public/data/mech-name.bin
"""
import struct
import sys
import time
import zlib
from pathlib import Path

from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.GCPnts import GCPnts_TangentialDeflection
from OCP.GeomAbs import GeomAbs_Circle, GeomAbs_Line
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_EDGE
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFApp import XCAFApp_Application
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.gp import gp_Pnt

LINEAR_DEFL = 0.42   # mm chord error
ANGULAR_DEFL = 0.40  # radians
MIN_EDGE_MM = 0.22
MAX_PTS = 18
MAX_SEGS = 130000


def load_doc(path):
    app = XCAFApp_Application.GetApplication_s()
    doc = TDocStd_Document(TCollection_ExtendedString("MDTV-XCAF"))
    app.InitDocument(doc)
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    status = reader.ReadFile(str(path))
    if status != IFSelect_RetDone:
        raise RuntimeError(f"STEP read failed ({status}) for {path}")
    if not reader.Transfer(doc):
        raise RuntimeError(f"STEP transfer failed for {path}")
    # Keep the document alive: the shape tool is only a view onto it.
    return doc, XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())


def edge_segments(edge):
    if BRep_Tool.Degenerated_s(edge):
        return []
    try:
        curve = BRepAdaptor_Curve(edge)
    except Exception:
        return []
    try:
        td = GCPnts_TangentialDeflection(curve, ANGULAR_DEFL, LINEAR_DEFL, 2, 1.0e-6, MAX_PTS)
        n = td.NbPoints()
    except Exception:
        return []
    if n < 2:
        return []
    ctype = curve.GetType()
    radius = curve.Circle().Radius() if ctype == GeomAbs_Circle else 0.0
    if ctype == GeomAbs_Circle:
        role = 3 if radius < 3.2 else 4 if radius < 14.0 else 1
    elif ctype == GeomAbs_Line:
        role = 0
    else:
        role = 2
    pts = []
    for i in range(1, n + 1):
        p = td.Value(i)
        pts.append((p.X(), p.Y(), p.Z()))
    out = []
    for a, b in zip(pts, pts[1:]):
        dx = b[0] - a[0]
        dy = b[1] - a[1]
        dz = b[2] - a[2]
        if dx * dx + dy * dy + dz * dz < MIN_EDGE_MM * MIN_EDGE_MM:
            continue
        out.append((a[0], a[1], a[2], b[0], b[1], b[2], role))
    return out


def walk(shape_tool, label, loc, out_segs, seen_shapes, stats):
    if shape_tool.IsAssembly_s(label):
        comps = TDF_LabelSequence()
        shape_tool.GetComponents_s(label, comps)
        for i in range(1, comps.Length() + 1):
            comp = comps.Value(i)
            next_loc = loc.Multiplied(shape_tool.GetLocation_s(comp))
            ref = TDF_Label()
            if shape_tool.GetReferredShape_s(comp, ref):
                walk(shape_tool, ref, next_loc, out_segs, seen_shapes, stats)
            else:
                walk(shape_tool, comp, next_loc, out_segs, seen_shapes, stats)
        return

    shape = shape_tool.GetShape_s(label)
    if shape is None or shape.IsNull():
        return
    key = shape.TShape().this
    local = seen_shapes.get(key)
    if local is None:
        local = []
        exp = TopExp_Explorer(shape, TopAbs_EDGE)
        while exp.More():
            edge = TopoDS.Edge_s(exp.Current())
            local.extend(edge_segments(edge))
            exp.Next()
            stats["edges"] += 1
            if stats["edges"] % 4000 == 0:
                print(f"  edges {stats['edges']}  unique shapes {len(seen_shapes)}  segs {len(out_segs)}", flush=True)
        seen_shapes[key] = local
        stats["shapes"] += 1
    if not local:
        return
    stats["instances"] += 1
    trsf = loc.Transformation()
    ident = loc.IsIdentity()
    for x0, y0, z0, x1, y1, z1, role in local:
        if ident:
            out_segs.append((x0, y0, z0, x1, y1, z1, role))
        else:
            p0 = gp_Pnt(x0, y0, z0)
            p1 = gp_Pnt(x1, y1, z1)
            p0.Transform(trsf)
            p1.Transform(trsf)
            out_segs.append((p0.X(), p0.Y(), p0.Z(), p1.X(), p1.Y(), p1.Z(), role))


def dedup(segs):
    """Drop coincident mate edges. Quantize to 0.08 mm."""
    keep = []
    seen = set()
    q = 12.5  # 1/0.08

    def key_pt(x, y, z):
        return (int(round(x * q)), int(round(y * q)), int(round(z * q)))

    for s in segs:
        a = key_pt(s[0], s[1], s[2])
        b = key_pt(s[3], s[4], s[5])
        k = (a, b) if a <= b else (b, a)
        if k in seen:
            continue
        seen.add(k)
        keep.append(s)
    return keep


def orient_and_scale(segs):
    xs = [s[0] for s in segs] + [s[3] for s in segs]
    ys = [s[1] for s in segs] + [s[4] for s in segs]
    zs = [s[2] for s in segs] + [s[5] for s in segs]
    mins = [min(xs), min(ys), min(zs)]
    maxs = [max(xs), max(ys), max(zs)]
    spans = [maxs[i] - mins[i] for i in range(3)]
    # Longest dimension becomes the flight axis (Z). The other two fill the view.
    order = sorted(range(3), key=lambda i: spans[i])
    ix, iy, iz = order[0], order[1], order[2]
    if spans[iy] < spans[ix]:
        ix, iy = iy, ix
    cx = [(mins[i] + maxs[i]) * 0.5 for i in range(3)]
    cross = max(spans[ix], spans[iy], 1.0)
    scale = 2.15 / cross

    def conv(pt):
        d = [pt[i] - cx[i] for i in range(3)]
        return (d[ix] * scale, d[iy] * scale, d[iz] * scale)

    out = []
    for s in segs:
        a = conv(s[0:3])
        b = conv(s[3:6])
        out.append((a[0], a[1], a[2], b[0], b[1], b[2], s[6]))
    return out


def cap_segments(segs):
    if len(segs) <= MAX_SEGS:
        return segs
    # Keep circles/arcs (fasteners, fillets) and the longest remaining edges.
    def score(s):
        dx = s[3] - s[0]
        dy = s[4] - s[1]
        dz = s[5] - s[2]
        length = (dx * dx + dy * dy + dz * dz) ** 0.5
        bonus = 0.35 if s[6] in (2, 3, 4) else 0.0
        return length + bonus
    ranked = sorted(segs, key=score, reverse=True)
    return ranked[:MAX_SEGS]


def write_bin(segs, path):
    xs = [s[0] for s in segs] + [s[3] for s in segs]
    ys = [s[1] for s in segs] + [s[4] for s in segs]
    zs = [s[2] for s in segs] + [s[5] for s in segs]
    bounds = (min(xs), min(ys), min(zs), max(xs), max(ys), max(zs))
    spans = [max(bounds[i + 3] - bounds[i], 1e-6) for i in range(3)]

    def q(v, i):
        t = (v - bounds[i]) / spans[i]
        return max(0, min(65535, int(round(t * 65535))))

    raw = bytearray()
    raw += b"MCH3"
    raw += struct.pack("<I", len(segs))
    raw += struct.pack("<6f", *bounds)
    for s in segs:
        raw += struct.pack(
            "<6HB",
            q(s[0], 0), q(s[1], 1), q(s[2], 2),
            q(s[3], 0), q(s[4], 1), q(s[5], 2),
            int(s[6]) & 255,
        )
    co = zlib.compressobj(9, zlib.DEFLATED, -15)
    comp = co.compress(raw) + co.flush()
    out = bytearray()
    out += b"PSYZ"
    out += struct.pack("<I", len(raw))
    out += struct.pack("<I", 0)
    out += comp
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(out)
    print(f"Wrote {path}: {len(out)/1024:.1f} KB deflated (raw {len(raw)/1024:.1f} KB, {len(segs)} segs)")
    print(f"  world bounds X[{bounds[0]:.2f},{bounds[3]:.2f}] Y[{bounds[1]:.2f},{bounds[4]:.2f}] Z[{bounds[2]:.2f},{bounds[5]:.2f}]")


def main():
    if len(sys.argv) < 3:
        print("usage: bake-mech.py INPUT.step OUTPUT.bin", file=sys.stderr)
        sys.exit(2)
    src = Path(sys.argv[1])
    dst = Path(sys.argv[2])
    t0 = time.time()
    print(f"Reading {src} ({src.stat().st_size/1e6:.1f} MB)")
    doc, shape_tool = load_doc(src)
    _keep_doc = doc
    roots = TDF_LabelSequence()
    shape_tool.GetFreeShapes(roots)
    print(f"Free shapes: {roots.Length()} in {time.time()-t0:.1f}s")
    segs = []
    edges = 0
    for i in range(1, roots.Length() + 1):
        shape = shape_tool.GetShape_s(roots.Value(i))
        exp = TopExp_Explorer(shape, TopAbs_EDGE)
        while exp.More():
            segs.extend(edge_segments(TopoDS.Edge_s(exp.Current())))
            exp.Next()
            edges += 1
            if edges % 8000 == 0:
                print(f"  edges {edges}  segs {len(segs)}", flush=True)
    print(f"Collected {len(segs)} segs from {edges} topological edges")
    segs = dedup(segs)
    print(f"After mate dedup: {len(segs)}")
    segs = orient_and_scale(segs)
    segs = cap_segments(segs)
    print(f"After cap: {len(segs)}")
    write_bin(segs, dst)
    print(f"Done in {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
