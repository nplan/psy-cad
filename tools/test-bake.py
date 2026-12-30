#!/usr/bin/env python3
"""python3 tools/test-bake.py: checks the baker's curve sampling and packing without OpenCascade.

A small fake of the OpenCascade calls that edge_polyline() uses stands in for real curves,
and the shipped mech-fenrir.bin is unpacked, repacked and compared.
"""
import importlib.util
import math
import struct
import sys
import tempfile
import zlib
from pathlib import Path

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("bake_mech", HERE / "bake-mech.py")
B = importlib.util.module_from_spec(spec)
spec.loader.exec_module(B)

failed = 0


def check(name, cond, extra=""):
    global failed
    if cond:
        print("ok  ", name)
    else:
        failed += 1
        print("FAIL", name, extra)


class Pnt:
    def __init__(self, x, y, z):
        self.v = (x, y, z)

    def X(self): return self.v[0]
    def Y(self): return self.v[1]
    def Z(self): return self.v[2]


class Curve:
    """Stands in for BRepAdaptor_Curve. edge = (kind, radius, u0, u1)."""
    def __init__(self, edge): self.kind, self.r, self.u0, self.u1 = edge
    def GetType(self): return self.kind
    def FirstParameter(self): return self.u0
    def LastParameter(self): return self.u1
    def Circle(self): return self
    def Radius(self): return self.r

    def Value(self, u):
        if self.kind == "line":
            return Pnt(u, 0, 0)
        if self.kind == "helix":
            return Pnt(self.r * math.cos(u), self.r * math.sin(u), u)
        return Pnt(self.r * math.cos(u), self.r * math.sin(u), 0)


class Tangential:
    def __init__(self, c, ang, lin):
        n = max(1, math.ceil((c.u1 - c.u0) / ang))
        self.p = [c.u0 + (c.u1 - c.u0) * i / n for i in range(n + 1)]

    def NbPoints(self): return len(self.p)
    def Parameter(self, i): return self.p[i - 1]


class Tool:
    @staticmethod
    def Degenerated_s(e): return False


O = {"BRep_Tool": Tool, "BRepAdaptor_Curve": Curve, "GCPnts_TangentialDeflection": Tangential,
     "GeomAbs_Circle": "circle", "GeomAbs_Line": "line"}
TAU = 2 * math.pi


def chord_error(pts, r):
    return max(r - math.hypot((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(pts, pts[1:]))


for r, role in ((1.6, 3), (6, 4), (178, 1)):
    pts, got = B.edge_polyline(("circle", r, 0, TAU), O)
    turn = TAU / (len(pts) - 1)
    check(f"full circle r={r}: role {role}, {len(pts) - 1} sides", got == role and len(pts) - 1 >= 16 and turn <= B.ARC_MAX_STEP + 1e-9)
    check(f"full circle r={r}: closes on itself", math.dist(pts[0], pts[-1]) < 1e-9)
    if r > 3.2:
        check(f"full circle r={r}: chord error {chord_error(pts, r):.3f} mm", chord_error(pts, r) < 0.12)
check("large rings are no longer capped at 18 points", len(B.edge_polyline(("circle", 178, 0, TAU), O)[0]) > 100)
check("a very short arc keeps its midpoint", len(B.edge_polyline(("circle", 178, 0, 0.02), O)[0]) == 3)
check("a straight line stays one segment", B.edge_polyline(("line", 0, 0, 300), O) == ([(0, 0, 0), (300, 0, 0)], 0))
helix = B.edge_polyline(("helix", 4, 0, 20 * TAU), O)[0]
check(f"a 20-turn thread is followed, within the safety limit ({len(helix)} points)", 400 < len(helix) <= B.MAX_PTS)

# Repack the shipped file: the reader's layout must be unchanged.
data = (HERE.parent / "public/data/mech-fenrir.bin").read_bytes()
raw = zlib.decompress(data[12:])
n, n_parts, _ = struct.unpack_from("<III", raw, 4)
bounds = struct.unpack_from("<6f", raw, 16)
off = 40 + n_parts * 8
edges = []
for i in range(n):
    q = struct.unpack_from("<6HBBH", raw, off + i * 16)
    p = [tuple(bounds[k] + q[o + k] / 65535 * (bounds[k + 3] - bounds[k]) for k in range(3)) for o in (0, 3)]
    if q[7] & 1:
        edges.append({"pts": [p[0]], "role": q[6], "part": q[8]})
    edges[-1]["pts"].append(p[1])
with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp) / "x.bin"
    st = B.write_bin(edges, out)
    back = zlib.decompress(out.read_bytes()[12:])
check("repacking keeps every segment, edge and part", (st["segs"], st["edges"], st["parts"]) == (n, len(edges), n_parts))
same = sum(raw[off + i * 16:off + i * 16 + 12] == back[off + i * 16:off + i * 16 + 12] for i in range(n))
check("repacked coordinates match", same > 0.99 * n, f"{same}/{n}")

sys.exit(1 if failed else 0)
