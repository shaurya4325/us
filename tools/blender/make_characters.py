# Sculpts, rigs and exports the two characters:  blender -b -P tools/blender/make_characters.py -- <outDir> [previewDir]
# Everything is generated, so proportions, hair and clothes can be tuned here and re-exported. Blender 5.2, Z up, facing -Y.
import bpy, bmesh, sys, math, random
import numpy as np
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

args = sys.argv[sys.argv.index('--') + 1:]
OUT = args[0]; PREVIEW = args[1] if len(args) > 1 else None
V = Vector
def srgb(h):
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
def mix(a, b, t): t = max(0.0, min(1.0, t)); return [a[i] + (b[i] - a[i]) * t for i in range(3)]
def sm(a, b, x): t = max(0.0, min(1.0, (x - a) / (b - a))); return t * t * (3 - 2 * t)
def gauss(d, s): return math.exp(-(d / s) ** 2)

# ---------- skeleton (metres) ----------
ARM = V((0.62, 0.0, -0.785)).normalized()
def skeleton(girl):
    sw = 0.128 if girl else 0.15
    B = {
        'hips': ((0, 0, 0.72), (0, 0, 0.84), None),
        'spine': ((0, 0, 0.84), (0, 0, 0.98), 'hips'),
        'chest': ((0, 0, 0.98), (0, 0, 1.15), 'spine'),
        'neck': ((0, 0.005, 1.15), (0, 0, 1.225), 'chest'),
        'head': ((0, 0, 1.225), (0, 0, 1.6), 'neck'),
        'hairA': ((0, 0.13, 1.36), (0, 0.15, 1.2), 'head'),
        'hairB': ((0, 0.15, 1.2), (0, 0.14, 1.02), 'hairA'),
        'scarfA': ((0.05, -0.12, 1.1), (0.055, -0.15, 0.98), 'chest'),
        'scarfB': ((0.055, -0.15, 0.98), (0.06, -0.16, 0.84), 'scarfA'),
    }
    for s, n in ((1, 'L'), (-1, 'R')):
        S = V((sw * s, 0.0, 1.062)); d = V((ARM.x * s, 0, ARM.z)); E = S + d * 0.2; W = E + d * 0.19
        B['arm' + n] = (S, E, 'chest'); B['fore' + n] = (E, W, 'arm' + n); B['hand' + n] = (W, W + d * 0.09, 'fore' + n)
        x = 0.072 * s
        B['thigh' + n] = ((x, 0, 0.7), (x, -0.004, 0.385), 'hips'); B['shin' + n] = ((x, -0.004, 0.385), (x, 0.01, 0.075), 'thigh' + n)
        B['foot' + n] = ((x, 0.01, 0.075), (x, -0.1, 0.03), 'shin' + n)
        B['eye' + n] = ((0.07 * s, -0.17, 1.375), (0.07 * s, -0.2, 1.375), 'head')
        B['lid' + n] = ((0.07 * s, -0.17, 1.362), (0.07 * s, -0.2, 1.362), 'head')
        B['brow' + n] = ((0.07 * s, -0.17, 1.435), (0.07 * s, -0.2, 1.435), 'head')
    B['mouth'] = ((0, -0.17, 1.288), (0, -0.2, 1.288), 'head')
    return {k: (V(a), V(b), p) for k, (a, b, p) in B.items()}

# ---------- mesh helpers ----------
def obj(name, verts, faces):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], faces); me.update()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o); return o
def frame(t, hint=V((0, 1, 0))):
    t = t.normalized(); x = hint.cross(t)
    if x.length < 1e-4: x = V((1, 0, 0)).cross(t)
    x.normalize(); return x, t.cross(x).normalized()
def loft(name, pts, radii, seg=20, hint=V((0, 1, 0)), cap=True):
    """sweep an ellipse (rx, ry) through pts"""
    pts = [V(p) for p in pts]; vs = []; fs = []
    for i, p in enumerate(pts):
        t = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]); x, y = frame(t, hint)
        r = radii[i]; rx, ry = r if isinstance(r, tuple) else (r, r)
        for k in range(seg):
            a = 2 * math.pi * k / seg; vs.append(p + x * math.cos(a) * rx + y * math.sin(a) * ry)
    n = len(pts)
    for i in range(n - 1):
        for k in range(seg):
            a = i * seg + k; b = i * seg + (k + 1) % seg; fs.append((a, b, b + seg, a + seg))
    if cap:
        vs.append(pts[0]); c0 = len(vs) - 1; vs.append(pts[-1]); c1 = len(vs) - 1
        for k in range(seg):
            fs.append((c0, (k + 1) % seg, k)); a = (n - 1) * seg; fs.append((c1, a + k, a + (k + 1) % seg))
    return obj(name, vs, fs)
def ball(name, c, r, seg=28):
    r = r if isinstance(r, tuple) else (r, r, r)
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg // 2 + 2, radius=1)
    for v in bm.verts: v.co = V((v.co.x * r[0], v.co.y * r[1], v.co.z * r[2])) + V(c)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(o); return o
def join(name, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join(); o = bpy.context.object; o.name = name; return o
def apply_mods(o):
    bpy.context.view_layer.objects.active = o
    for m in list(o.modifiers): bpy.ops.object.modifier_apply(modifier=m.name)
def fuse(name, objs, voxel=0.009, smooth=6, tris=5000):
    """melt overlapping parts into one organic surface"""
    o = join(name, objs)
    m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel
    if smooth: s = o.modifiers.new('s', 'SMOOTH'); s.factor = 0.5; s.iterations = smooth
    apply_mods(o); n = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if n > tris: d = o.modifiers.new('d', 'DECIMATE'); d.ratio = tris / n; apply_mods(o)
    return o
def paint(o, fn):
    me = o.data; a = me.color_attributes.get('Color') or me.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(me.vertices):
        c = fn(v.co, v.normal) if callable(fn) else fn; a.data[i].color = (c[0], c[1], c[2], 1)
    me.color_attributes.active_color = a; return o
def rigid(o, bone): g = o.vertex_groups.new(name=bone); g.add(range(len(o.data.vertices)), 1, 'REPLACE'); return o
def weights(o, fn):
    gs = {}
    for v in o.data.vertices:
        w = {k: x for k, x in fn(v.co).items() if x > 0.004}; s = sum(w.values()) or 1
        for k, x in w.items():
            if k not in gs: gs[k] = o.vertex_groups.new(name=k)
            gs[k].add([v.index], x / s, 'REPLACE')
    return o

# ---------- head ----------
HC = V((0, 0, 1.4))
def head_mesh(girl, skin, blushc):
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=56, v_segments=40, radius=1)
    for v in bm.verts:
        d = v.co.normalized(); x, y, z = d.x * 0.176, d.y * 0.182, d.z * (0.196 if d.z > 0 else 0.186)
        k = max(0.0, -d.z); jaw = 0.36 if girl else 0.30
        x *= 1 - jaw * k ** 3.4
        y *= (1 - 0.08 * k ** 3) if d.y < 0 else (1 - 0.42 * k ** 1.4)
        if d.y < 0:
            x += 0.012 * gauss(abs(z + 0.075) , 0.05) * (1 if d.x > 0 else -1) * min(1, abs(d.x) * 2)       # soft cheeks
            f = -d.y
            y += 0.007 * gauss(math.hypot(abs(x) - 0.07, z + 0.022), 0.042) * f                               # eye sockets
            y -= 0.021 * gauss(math.hypot(x * 1.15, (z + 0.07) * 0.95), 0.017) * f                              # nose tip
            y -= 0.007 * gauss(x, 0.012) * gauss(z + 0.045, 0.026) * f                                        # bridge
            y -= 0.007 * gauss(math.hypot(x, (z + 0.115) * 1.5), 0.034) * f                                   # lips area
            y -= 0.008 * gauss(math.hypot(x, z + 0.16), 0.04) * f                                            # chin
        v.co = V((x, y, z)) + HC
    me = bpy.data.meshes.new('head'); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new('head', me); bpy.context.collection.objects.link(o)
    def col(p, n):
        c = skin; q = p - HC
        if q.y < 0:
            c = mix(c, blushc, 0.5 * gauss(math.hypot(abs(q.x) - 0.1, (q.z + 0.082) * 1.25), 0.042))
            c = mix(c, blushc, 0.28 * gauss(math.hypot(q.x, q.z + 0.072), 0.022))
        return c
    return paint(o, col)
def surf_tree(o): me = o.data; return BVHTree.FromPolygons([v.co.copy() for v in me.vertices], [tuple(p.vertices) for p in me.polygons])
def on_face(tree, x, z, off):
    h, n, _, _ = tree.ray_cast(V((x, -1, z)), V((0, 1, 0)))
    if h is None: h = V((x, -0.1, z)); n = V((0, -1, 0))
    return h + V((0, -off, 0))
def decal(name, tree, shape, col, off, rings=5, seg=28, dome=0.0):
    """shape(a) -> outline point (x,z) around centre; painted disc that hugs the face"""
    cx, cz = shape(None); vs = [on_face(tree, cx, cz, off + dome)]; cs = [col(0.0, 0.0, cx, cz)]; fs = []
    for r in range(1, rings + 1):
        for k in range(seg):
            a = 2 * math.pi * k / seg; x, z = shape(a); t = r / rings
            px, pz = cx + (x - cx) * t, cz + (z - cz) * t
            vs.append(on_face(tree, px, pz, off + dome * (1 - t * t))); cs.append(col(t, a, px, pz))
    for k in range(seg): fs.append((0, 1 + k, 1 + (k + 1) % seg))
    for r in range(rings - 1):
        for k in range(seg):
            a = 1 + r * seg + k; b = 1 + r * seg + (k + 1) % seg; fs.append((a, a + seg, b + seg, b))
    o = obj(name, vs, fs); a = o.data.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for i, c in enumerate(cs): a.data[i].color = (*c, 1)
    # face outwards (-Y)
    bm = bmesh.new(); bm.from_mesh(o.data)
    if sum(f.normal.y * f.calc_area() for f in bm.faces) > 0 or True:
        bm.normal_update()
        if sum(f.normal.y * f.calc_area() for f in bm.faces) > 0: bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free(); return o
def stroke(name, tree, pts, w, col, off):
    """tapered painted line on the face: lashes, brows, mouth"""
    vs = []; fs = []; n = len(pts)
    for i, (x, z) in enumerate(pts):
        a = pts[max(0, i - 1)]; b = pts[min(n - 1, i + 1)]; t = V((b[0] - a[0], 0, b[1] - a[1])).normalized(); nn = V((-t.z, 0, t.x)); r = w(i / (n - 1))
        for k in (-1, 0, 1): vs.append(on_face(tree, x + nn.x * r * k, z + nn.z * r * k, off + (0.0016 if k == 0 else 0)))
    for i in range(n - 1):
        for k in (0, 1): a = i * 3 + k; fs.append((a, a + 1, a + 4, a + 3))
    o = obj(name, vs, fs); bm = bmesh.new(); bm.from_mesh(o.data); bm.normal_update()
    if sum(f.normal.y * f.calc_area() for f in bm.faces) > 0: bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(o.data); bm.free(); return paint(o, col)

def face(tree, girl, hairc):
    eyes, skinparts = [], []
    for s, n in ((1, 'L'), (-1, 'R')):
        cx, cz = 0.07 * s, 1.375; w, h = (0.0365, 0.0305) if girl else (0.0345, 0.0245)
        def lens(a, cx=cx, cz=cz, w=w, h=h, s=s):
            if a is None: return cx, cz
            c, d = math.cos(a), math.sin(a); return cx + w * c * (1 + 0.04 * c * s), cz + h * (d if d > 0 else d * 0.86) * (1 - 0.18 * abs(c) ** 3) + 0.003 * c * s
        white = lambda t, a, x, z, cz=cz, h=h: mix([0.93, 0.92, 0.92], [0.60, 0.57, 0.62], sm(cz + h * 0.25, cz + h, z) * 0.85)
        eyes.append(rigid(decal('sc', tree, lens, white, 0.0012), 'eye' + n))
        ir = 0.0285 if girl else 0.0245; ix, iz = cx - 0.002 * s, cz + 0.002
        def tuck(a, r=ir, x0=ix, z0=iz, cx=cx, cz=cz, w=w, h=h):       # iris outline clipped by the eyelids
            if a is None: return x0, z0
            x, z = x0 + r * 0.94 * math.cos(a), z0 + r * math.sin(a); q = min(1, abs(x - cx) / w); e = h * 0.985 * math.sqrt(max(0, 1 - q * q))
            return x, max(cz - e * 0.88, min(cz + e, z))
        circ = lambda r, x0, z0, sx=1.0: (lambda a: (x0, z0) if a is None else (x0 + r * sx * math.cos(a), z0 + r * math.sin(a)))
        d1, d2, d3 = srgb(0x2a1410), srgb(0x5a3020), srgb(0xb06a3c)
        def iris(t, a, x, z, iz=iz, ir=ir):
            low = sm(iz + ir * 0.4, iz - ir * 0.9, z)
            c = mix(d2, d3, low * 0.9); c = mix(d1, c, sm(0.36, 0.5, t)); return mix(c, d1, sm(0.86, 1.0, t))
        eyes.append(rigid(decal('ir', tree, tuck, iris, 0.0022, rings=10), 'eye' + n))
        for r, ox, oz in ((0.0068, -0.0085, 0.0095), (0.0034, 0.009, -0.0085)):
            eyes.append(rigid(decal('hi', tree, circ(r, ix + ox, iz + oz), lambda *_: [1, 1, 1], 0.0032, rings=2, seg=14), 'eye' + n))
        # upper lash line + a soft lower one; both ride with the eye bone, so they come down in a blink
        up = [(cx + s * (w * 1.05) * math.cos(a), cz + h * 1.02 * math.sin(a) * (1 - 0.18 * abs(math.cos(a)) ** 3)) for a in np.linspace(math.pi * 0.98, math.pi * (0.0 if not girl else -0.03), 18)]
        if girl: up += [(cx + s * w * 1.24, cz + h * 0.13), (cx + s * w * 1.38, cz + h * 0.3)]
        eyes.append(rigid(stroke('lash', tree, up, lambda t: (0.0042 if girl else 0.0034) * (0.35 + 0.65 * math.sin(math.pi * min(1, t * 0.72 + 0.12))), srgb(0x1d100f), 0.0036), 'eye' + n))
        lidc = [(cx + s * w * 1.02 * x, 1.362 - 0.009 * (1 - x * x)) for x in np.linspace(-1, 1, 14)]
        eyes.append(rigid(stroke('closed', tree, lidc, lambda t: 0.003 * (0.4 + 0.6 * math.sin(math.pi * t)), srgb(0x2a1714), 0.004), 'lid' + n))
        bz = 1.434 if girl else 1.428
        br = [(cx + s * (-0.034 + 0.072 * t), bz + 0.0125 * math.sin(math.pi * (0.15 + 0.7 * t)) - 0.004 * t) for t in np.linspace(0, 1, 12)]
        eyes.append(rigid(stroke('brow', tree, br, lambda t: (0.0032 if girl else 0.0046) * (0.55 + 0.6 * math.sin(math.pi * (0.2 + 0.65 * t))) * (1 - 0.75 * t ** 3), mix(hairc, [0.12, 0.06, 0.05], 0.3), 0.0022), 'brow' + n))
    lip = srgb(0xc7636b) if girl else srgb(0xb0655c)
    mw = 0.026
    sm1 = [(mw * x, 1.2885 + 0.0065 * x * x) for x in np.linspace(-1, 1, 16)]
    eyes.append(rigid(stroke('mouth', tree, sm1, lambda t: 0.0021 * (0.35 + 0.65 * math.sin(math.pi * t)), mix(lip, [0.12, 0.03, 0.03], 0.45), 0.002), 'mouth'))
    lo = lambda a: (0, 1.2815) if a is None else (0.0135 * math.cos(a), 1.2815 + 0.0042 * math.sin(a))
    eyes.append(rigid(decal('lip', tree, lo, lambda t, *_: mix(lip, srgb(0xf0b49a), sm(0.4, 1, t)), 0.0012, rings=3, seg=16, dome=0.0015), 'mouth'))
    return eyes

# ---------- hair ----------
def scalp(az, el, r=1.0):
    """point over the skull: az 0 = front (-Y), pi = back; el from crown (pi/2) down"""
    d = V((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    return V((d.x * 0.176 * r, d.y * 0.182 * r, d.z * 0.196 * r)) + HC
def lock(pts, w, th, c0, c1, seg=6, tip=0.5):
    """one strand clump: flattened, tapered, lighter toward the tip"""
    P = [V(p) for p in pts]; fine = []
    for i in range(len(P) - 1):                       # catmull-rom
        a, b, c, d = P[max(0, i - 1)], P[i], P[i + 1], P[min(len(P) - 1, i + 2)]
        for k in range(3):
            t = k / 3; fine.append(0.5 * ((2 * b) + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    fine.append(P[-1]); n = len(fine); vs = []; fs = []
    for i, p in enumerate(fine):
        t = i / (n - 1); tan = fine[min(i + 1, n - 1)] - fine[max(i - 1, 0)]
        out = (p - V((0, 0, min(p.z, 1.4)))); out = out - tan.normalized() * out.dot(tan.normalized())
        if out.length < 1e-4: out = V((0, -1, 0))
        out.normalize(); side = tan.normalized().cross(out)
        prof = (0.5 + 0.5 * sm(0, 0.3, t)) * (1 - sm(tip, 1.0, t) * 0.97)
        for k in range(seg):
            a = 2 * math.pi * k / seg; vs.append(p + side * math.cos(a) * w * prof + out * math.sin(a) * th * prof)
    for i in range(n - 1):
        for k in range(seg): a = i * seg + k; b = i * seg + (k + 1) % seg; fs.append((a, b, b + seg, a + seg))
    fs.append(tuple(range(seg - 1, -1, -1))); fs.append(tuple(range((n - 1) * seg, n * seg)))
    o = obj('lock', vs, fs); a = o.data.color_attributes.new('Color', 'FLOAT_COLOR', 'POINT')
    for i in range(len(vs)): a.data[i].color = (*mix(c0, c1, (i // seg) / (n - 1)), 1)
    return o
def hair(girl, hc):
    rnd = random.Random(7 if girl else 4); L = []; hi = mix(hc, srgb(0x7a4a34), 0.55)
    # skull cap under the locks (cut to a hairline at the front)
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=30, radius=1); kill = []
    for v in bm.verts:
        d = v.co.normalized(); az = abs(math.atan2(d.x, -d.y)); el = math.asin(max(-1, min(1, d.z)))
        line = 0.62 - 0.55 * sm(0.5, 1.15, az) - (0.55 if girl else 0.42) * sm(1.3, 2.1, az)
        if el < line - 0.4: kill.append(v)
        k = max(0.0, -d.z)
        e = 0.93 + 0.13 * sm(line - 0.14, line + 0.2, el) + (0.03 if girl else 0.02) * sm(1.0, 1.4, el)      # the rim tucks into the skin
        v.co = V((d.x * 0.176 * e, d.y * 0.182 * e * (1 - 0.40 * k ** 1.4 if d.y > 0 else 1), d.z * 0.196 * e)) + HC
    bmesh.ops.delete(bm, geom=kill, context='VERTS'); me = bpy.data.meshes.new('cap'); bm.to_mesh(me); bm.free()
    cap = bpy.data.objects.new('cap', me); bpy.context.collection.objects.link(cap); L.append(paint(cap, mix(hc, [0, 0, 0], 0.25)))
    J = lambda s: (rnd.random() - 0.5) * 2 * s
    if girl:
        part = 0.18                                                                # side parting
        for i in range(58):                                                        # long soft waves down the back and sides
            az = math.pi * (0.40 + 0.60 * (i / 57)) * (1 if i % 2 else -1); aa = abs(az)
            start = scalp(az * 0.15 + (math.pi if aa > 2.4 else 0) * 0, 1.42, 1.055) + V((0.024, 0.10 * (aa / math.pi) ** 1.5 - 0.035, 0)); ph = rnd.random() * 6
            end = 0.98 + 0.035 * math.cos(az * 3) + J(0.03) + 0.035 * (1 - sm(1.2, 2.2, aa)); pts = [start, scalp(az * 0.8, 0.85, 1.12), scalp(az, 0.25, 1.15 + J(0.02)), scalp(az, -0.25, 1.12)]
            base = pts[-1]
            for k in range(1, 6):
                t = k / 5; z = base.z + (end - base.z) * t; wob = 0.012 * math.sin(ph + t * 7) * (0.4 + t)
                r = 1 - 0.10 * math.sin(t * math.pi) - 0.05 * t
                pts.append(V((base.x * r + wob, base.y * r + (0.014 if base.y > 0 else 0.028) * t + wob * 0.4, z)))
            L.append(lock(pts, 0.026 + rnd.random() * 0.008, 0.011, hc, hi))
        for i in range(26):                                                        # over the crown, front parting to the back
            a = -1 + 2 * (i / 25); b = math.pi - a * 1.15
            L.append(lock([scalp(0.2, 1.30, 1.06), scalp(0.4 * a, 1.52, 1.09), scalp(b, 1.12, 1.125), scalp(b, 0.62, 1.15), scalp(b, 0.12, 1.15), scalp(b, -0.3, 1.12)], 0.024, 0.009, hc, hi))
        for s, n in ((-1, 11), (1, 9)):                                            # swept fringe from the parting
            for i in range(n):
                t = i / (n - 1); az1 = s * (0.18 + 0.85 * t); st = scalp(part + s * 0.05, 1.12 - 0.12 * (1 - t), 1.07)
                drop = 0.36 - 0.42 * t ** 1.5
                L.append(lock([st, scalp(part + (az1 - part) * 0.5, 0.86 - 0.1 * t, 1.12), scalp(az1, drop + 0.14, 1.13), scalp(az1 + s * 0.13, drop - 0.10, 1.12), scalp(az1 + s * 0.17, drop - 0.26, 1.09)], 0.022, 0.009, hc, hi))
        for s in (-1, 1):                                                          # face-framing locks
            for i in range(4):
                a = s * (1.02 + 0.13 * i); L.append(lock([scalp(a * 0.7, 0.75, 1.09), scalp(a, 0.2, 1.13), scalp(a, -0.25, 1.11), scalp(a, -0.6, 1.10) + V((0, -0.01, 0)), scalp(a, -0.75, 1.12) + V((s * -0.008, -0.012, -0.07 - 0.015 * i)), scalp(a, -0.8, 1.05) + V((s * 0.004, -0.008, -0.13 - 0.02 * i))], 0.017, 0.009, hc, hi))
    else:
        for ring, (el, ln, n) in enumerate(((1.32, 0.75, 16), (1.12, 0.85, 26), (0.85, 0.8, 34), (0.52, 0.66, 36), (0.2, 0.52, 32))):
            for i in range(n):
                az = 2 * math.pi * (i + 0.5 * (ring % 2)) / n + J(0.09); a = math.atan2(math.sin(az), math.cos(az)); f = abs(a)
                if ring >= 3 and f < 1.22: continue                                  # keep the face clear
                sw = (0.30 if f < 1.4 else 0.14) + J(0.10); lift = 1.085 + J(0.02) + 0.045 * sm(0.4, 1.2, el); e1 = el - ln * (1 + J(0.15))
                if f < 1.25: e1 = max(e1, 0.30 - 0.30 * sm(0.75, 1.25, f) + J(0.07))
                e1 = max(e1, -0.42); fl = 0.035 + J(0.03)
                p = [scalp(a - sw * 0.2, min(1.52, el + 0.2), 1.05), scalp(a + sw * 0.2, el + (e1 - el) * 0.3, lift + 0.03), scalp(a + sw * 0.7, el + (e1 - el) * 0.68, lift + 0.03), scalp(a + sw * 1.15, e1, lift + (fl if ring < 3 else -0.02))]
                L.append(lock(p, 0.0175 + rnd.random() * 0.006, 0.0085, hc, hi, tip=0.35))
        for i in range(30):                                                         # soft tapered nape
            a = math.pi + (i / 29 - 0.5) * 2.7 + J(0.05); L.append(lock([scalp(a, 0.05, 1.07), scalp(a + 0.03, -0.2, 1.09), scalp(a + 0.05, -0.42 , 1.02), scalp(a + 0.06, -0.66 + J(0.09), 0.90)], 0.016, 0.008, hc, hi, tip=0.3))
        for i in range(9):                                                          # swept-up fringe
            a = -0.75 + i * 0.17; L.append(lock([scalp(a * 0.4 + 0.1, 1.25, 1.06), scalp(a, 1.02, 1.17), scalp(a + 0.18, 0.74, 1.20), scalp(a + 0.36, 0.40 + J(0.08), 1.14 + J(0.02))], 0.019, 0.009, hc, hi, tip=0.35))
    o = join('hair', L)
    def w(p):
        if not girl: return {'head': 1}
        t = sm(1.30, 1.08, p.z); b = sm(1.14, 1.0, p.z); return {'head': 1 - t, 'hairA': t * (1 - b), 'hairB': t * b}
    return weights(o, w)

# ---------- hands ----------
def hand(B, n, skin):
    s = 1 if n == 'L' else -1; W, T, _ = B['hand' + n]; d = (T - W).normalized(); fwd = V((0, -1, 0)); palm = d.cross(fwd) * s   # palm faces the body
    parts = [loft('p', [W - d * 0.02, W + d * 0.012, W + d * 0.034, W + d * 0.052], [(0.017, 0.015), (0.021, 0.0135), (0.0245, 0.013), (0.022, 0.0115)], 14, hint=palm)]
    side = d.cross(palm).normalized()
    if side.y > 0: side = -side
    inn = -palm if (palm.x * s) > 0 else palm
    for i, l in enumerate((0.036, 0.041, 0.038, 0.030)):
        o = side * (0.0165 - i * 0.011); b = W + d * 0.05 + o
        parts.append(loft('f', [b - d * 0.012, b + d * l * 0.4 + inn * 0.002, b + d * l * 0.75 + inn * 0.007, b + d * l + inn * 0.014], [0.0068, 0.0066, 0.006, 0.0042], 10))
    b = W + d * 0.018 + side * 0.017
    parts.append(loft('t', [b - side * 0.008, b + side * 0.012 + d * 0.013 + inn * 0.004, b + side * 0.017 + d * 0.03 + inn * 0.008, b + side * 0.016 + d * 0.04 + inn * 0.011], [0.0085, 0.0078, 0.0066, 0.0045], 10))
    o = fuse('hand' + n, parts, 0.0038, 3, 900); return rigid(paint(o, skin), 'hand' + n)

# ---------- people ----------
LOOK = {
    'shaurya': dict(girl=False, skin=0xeebf9d, blush=0xe58f7c, hair=0x241613, top=0x3d4f86, trim=0xe9e3ee, legs=0x3a3f52, shoe=0xf0ebe6, sole=0xd9a7bd, scarf=0xe9b38f),
    'arushi': dict(girl=True, skin=0xf2c9ab, blush=0xf08f90, hair=0x2a1712, top=0xf3a5bf, trim=0xfff3f2, legs=0xf6ead9, shoe=0xb65a78, sole=0xfff3f2, scarf=0xfff4f8),
}
def body(L, B):
    g = L['girl']; top, trim, legs = srgb(L['top']), srgb(L['trim']), srgb(L['legs']); out = {'skin': [], 'cloth': [], 'hair': [], 'face': [], 'scarf': []}; auto = []
    skin = srgb(L['skin'])
    hd = head_mesh(g, skin, srgb(L['blush'])); tree = surf_tree(hd)
    ears = [paint(fuse('ear', [ball('e', (0.172 * s, 0.012, 1.372), (0.016, 0.026, 0.036), 20)], 0.005, 2, 260), lambda p, n: mix(skin, srgb(L['blush']), 0.3)) for s in (1, -1)]
    out['skin'] += [rigid(hd, 'head')] + [rigid(e, 'head') for e in ears]
    nk = loft('neck', [(0, 0.012, 1.10), (0, 0.012, 1.17), (0, 0.004, 1.26)], [0.048, 0.044, 0.05], 20); paint(nk, mix(skin, srgb(L['blush']), 0.18))
    out['skin'].append(weights(nk, lambda p: {'head': sm(1.18, 1.25, p.z), 'neck': 1 - sm(1.18, 1.25, p.z)}))
    out['skin'] += [hand(B, n, skin) for n in 'LR']
    out['face'] += face(tree, g, srgb(L['hair'])); out['hair'].append(hair(g, srgb(L['hair'])))
    # knitted jumper: torso + sleeves melted together
    t = [(0.05, 1.168), (0.078, 1.142), (0.122 if g else 0.142, 1.108), (0.128 if g else 0.150, 1.05), (0.120 if g else 0.143, 0.96), (0.113 if g else 0.138, 0.88), (0.118 if g else 0.137, 0.80), (0.126 if g else 0.135, 0.72)]
    P = [loft('t', [(0, 0.004, z) for _, z in t], [(r, r * (0.74 if i > 1 else 0.85)) for i, (r, _) in enumerate(t)], 32)]
    for n in 'LR':
        S, E, _ = B['arm' + n]; W = B['hand' + n][0]; d = (W - S).normalized(); o = V((0, 0.004, 0))
        P.append(loft('s', [S - d * 0.045, S, S + d * 0.07, E - d * 0.03, E + d * 0.03, W - d * 0.06, W - d * 0.018], [0.040, 0.050, 0.050, 0.046, 0.044, 0.045, 0.038], 20))
    jumper = fuse('jumper', P, 0.0085, 9, 5200)
    rng = random.Random(1)
    def jc(p, n):
        c = top
        return c
    auto.append(paint(jumper, jc))
    # ribbed cuffs + hem
    for n in 'LR':
        S, E, _ = B['arm' + n]; W = B['hand' + n][0]; d = (W - E).normalized(); c = loft('cuff', [W - d * 0.034, W - d * 0.03, W - d * 0.008, W - d * 0.002], [0.030, 0.036, 0.032, 0.024], 22)
        out['cloth'].append(rigid(paint(c, mix(top, trim, 0.55)), 'fore' + n))
    hem = loft('hem', [(0, 0.004, 0.70), (0, 0.004, 0.708), (0, 0.004, 0.742), (0, 0.004, 0.75)], [(0.118, 0.088), (0.131 if g else 0.138, 0.102), (0.131 if g else 0.140, 0.102), (0.118, 0.088)], 40)
    out['cloth'].append(rigid(paint(hem, mix(top, trim, 0.35)), 'hips'))
    # legs: trousers / soft leggings
    P = [loft('pel', [(0, 0.004, 0.655), (0, 0.004, 0.70), (0, 0.004, 0.76)], [(0.10, 0.07), (0.124, 0.090), (0.115, 0.082)], 28)]
    for n in 'LR':
        a, k, _ = B['thigh' + n]; f = B['shin' + n][1]
        r = [0.066, 0.062, 0.052, 0.045, 0.045, 0.043, 0.040] if g else [0.070, 0.068, 0.061, 0.056, 0.055, 0.053, 0.052]
        P.append(loft('leg', [a + V((0, 0, 0.02)), a.lerp(k, 0.3), a.lerp(k, 0.8), k, k.lerp(f, 0.35), k.lerp(f, 0.75), f + V((0, 0, 0.012))], r, 20))
    auto.append(paint(fuse('legs', P, 0.0085, 5, 3000), legs))
    if g:                                                                           # knee-length pleated skirt
        seg, rows = 72, 15; vs, fs = [], []
        for i in range(rows):
            t = i / (rows - 1); z = 0.755 - 0.33 * t; rad = 0.128 + 0.105 * t ** 0.85
            for k in range(seg):
                a = 2 * math.pi * k / seg; pl = 1 + 0.055 * t * math.cos(a * 18); vs.append((math.cos(a) * rad * pl, math.sin(a) * rad * 0.88 * pl + 0.004, z))
        for i in range(rows - 1):
            for k in range(seg): a = i * seg + k; b = i * seg + (k + 1) % seg; fs.append((a, a + seg, b + seg, b))
        sk = obj('skirt', vs, fs); m = sk.modifiers.new('s', 'SOLIDIFY'); m.thickness = 0.005; apply_mods(sk)
        sc = srgb(0xa9527c); paint(sk, lambda p, n: trim if p.z < 0.452 else sc)
        def sw(p):
            t = sm(0.72, 0.42, p.z) * 0.62; l = 0.5 + max(-0.5, min(0.5, p.x / 0.16)); return {'hips': 1 - t, 'thighL': t * l, 'thighR': t * (1 - l)}
        out['cloth'].append(weights(sk, sw))
    # shoes
    shoe, sole = srgb(L['shoe']), srgb(L['sole'])
    for n in 'LR':
        x = B['foot' + n][0].x
        o = fuse('shoe', [loft('a', [(x, 0.012, 0.115), (x, 0.01, 0.07), (x, 0.006, 0.045)], [0.046, 0.047, 0.045], 18), ball('b', (x, 0.018, 0.045), (0.043, 0.05, 0.043)), ball('c', (x, -0.065, 0.038), (0.047, 0.066, 0.036)), ball('d', (x, -0.02, 0.045), (0.044, 0.06, 0.041))], 0.006, 4, 1000)
        for v in o.data.vertices: v.co.z = max(v.co.z, 0.012)
        out['cloth'].append(rigid(paint(o, lambda p, m, x=x: sole if (p.z > 0.075 and p.y < -0.018 and p.y > -0.05) else shoe), 'foot' + n))
        s = loft('sole', [(x, -0.022, 0.0), (x, -0.022, 0.004), (x, -0.022, 0.018), (x, -0.022, 0.022)], [(0.044, 0.105), (0.049, 0.112), (0.050, 0.113), (0.044, 0.105)], 28, hint=V((0, 1, 0)))
        out['cloth'].append(rigid(paint(s, sole if g else srgb(0xffffff)), 'foot' + n))
        if not g:
            c = loft('turnup', [(x, 0.01, 0.082), (x, 0.01, 0.086), (x, 0.01, 0.112), (x, 0.01, 0.116)], [0.05, 0.058, 0.057, 0.05], 22); out['cloth'].append(rigid(paint(c, mix(legs, [1, 1, 1], 0.12)), 'shin' + n))
    # scarf: two soft wraps, and tails that hang on physics bones (recoloured in game by the wardrobe mirror)
    ring = lambda z, r, tilt: [V((math.cos(a) * r, math.sin(a) * r * 0.86 - 0.004, z + tilt * math.sin(a))) for a in np.linspace(0, 2 * math.pi, 40)]
    w1 = loft('w1', ring(1.166, 0.084, 0.012), [(0.021, 0.024)] * 40, 14, hint=V((0, 0, 1)), cap=False); w2 = loft('w2', ring(1.196, 0.074, 0.016), [(0.017, 0.019)] * 40, 14, hint=V((0, 0, 1)), cap=False)
    out['scarf'] += [rigid(w1, 'chest'), rigid(w2, 'neck')]
    fr = -0.108 if g else -0.122
    tails = []
    for x, z1, y in ((0.045, 0.86, fr - 0.012), (0.082, 0.93, fr + 0.004)):
        tails.append(loft('tail', [(x * 0.8, fr + 0.02, 1.16), (x, y - 0.012, 1.115), (x + 0.004, y - 0.006, 1.04), (x + 0.008, y + 0.004, (1.04 + z1) / 2), (x + 0.012, y + 0.01, z1), (x + 0.012, y + 0.01, z1 - 0.004)], [(0.018, 0.012), (0.028, 0.012), (0.031, 0.0095), (0.032, 0.009), (0.034, 0.009), (0.02, 0.004)], 14, hint=V((0, 1, 0))))
    tl = join('tails', tails)
    out['scarf'].append(weights(tl, lambda p: {'chest': sm(1.08, 1.13, p.z), 'scarfA': (1 - sm(1.08, 1.13, p.z)) * sm(0.92, 1.02, p.z), 'scarfB': (1 - sm(0.92, 1.02, p.z))}))
    for o in out['scarf']: paint(o, [1, 1, 1])
    if g:                                                                           # hair ribbon
        c = scalp(1.25, 0.62, 1.2); bow = [ball('b1', c + V((0.0, -0.034, 0.014)), (0.013, 0.04, 0.026), 16), ball('b2', c + V((0.0, 0.034, 0.010)), (0.013, 0.04, 0.026), 16), ball('b3', c, (0.013, 0.011, 0.012), 12)]
        out['cloth'].append(rigid(paint(fuse('bow', bow, 0.005, 2, 500), srgb(0xe0567f)), 'head'))
    return out, auto

def armature(B):
    ad = bpy.data.armatures.new('rig'); ao = bpy.data.objects.new('rig', ad); bpy.context.collection.objects.link(ao)
    bpy.context.view_layer.objects.active = ao; bpy.ops.object.mode_set(mode='EDIT')
    for k, (a, b, p) in B.items(): e = ad.edit_bones.new(k); e.head = a; e.tail = b
    for k, (a, b, p) in B.items():
        if p: ad.edit_bones[k].parent = ad.edit_bones[p]
    bpy.ops.object.mode_set(mode='OBJECT'); return ao

def bake_ao(objs):
    """per-vertex ambient occlusion from the finished figure, multiplied into the vertex colours"""
    vs, fs, off = [], [], 0
    for o in objs:
        vs += [v.co.copy() for v in o.data.vertices]; fs += [tuple(i + off for i in p.vertices) for p in o.data.polygons]; off += len(o.data.vertices)
    tree = BVHTree.FromPolygons(vs, fs); rng = np.random.default_rng(3); dirs = rng.normal(size=(28, 3)); dirs /= np.linalg.norm(dirs, axis=1)[:, None]; dirs = [V(d) for d in dirs]
    for o in objs:
        if o.name.startswith('face'): continue
        a = o.data.color_attributes['Color']; k = 0.5 if o.name.startswith('skin') else 0.75
        for i, v in enumerate(o.data.vertices):
            n = v.normal; hit = tot = 0.0
            for d in dirs:
                q = d if d.dot(n) > 0 else -d; c = q.dot(n)
                if c < 0.12: continue
                tot += c; h = tree.ray_cast(v.co + n * 0.004, q, 0.16)
                if h[0] is not None: hit += c * (1 - h[3] / 0.16)
            ao = 1 - k * (hit / tot if tot else 0); x = a.data[i].color
            tintc = (ao, ao ** 1.18, ao ** 1.15); a.data[i].color = (x[0] * tintc[0], x[1] * tintc[1], x[2] * tintc[2], 1)

def build(who):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    L = LOOK[who]; B = skeleton(L['girl']); parts, auto = body(L, B); arm = armature(B)
    # jumper + legs: bone-heat weights restricted to the bones that should move them
    for o, names in zip(auto, (['hips', 'spine', 'chest', 'armL', 'armR', 'foreL', 'foreR'], ['hips', 'thighL', 'thighR', 'shinL', 'shinR'])):
        for b in arm.data.bones: b.use_deform = b.name in names
        bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); arm.select_set(True); bpy.context.view_layer.objects.active = arm
        bpy.ops.object.parent_set(type='ARMATURE_AUTO'); mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
        for m in list(o.modifiers): o.modifiers.remove(m)
        bad = sum(1 for v in o.data.vertices if not v.groups); print(who, o.name, 'unweighted', bad, 'of', len(o.data.vertices))
        parts['cloth'].append(o)
    for b in arm.data.bones: b.use_deform = True
    final = []
    ROUGH = {'skin': 0.55, 'cloth': 0.92, 'hair': 0.42, 'face': 0.3, 'scarf': 0.95}
    for k, objs in parts.items():
        o = join(k, objs) if len(objs) > 1 else objs[0]; o.name = k; final.append(o)
        for p in o.data.polygons: p.use_smooth = True
        bpy.context.view_layer.objects.active = o
        # UVs: box projection in rest pose, 1 unit = 1 tile of the knit / skin detail map
        uv = o.data.uv_layers.new(name='UVMap') if not o.data.uv_layers else o.data.uv_layers[0]
        for p in o.data.polygons:
            n = p.normal; ax = max(range(3), key=lambda i: abs(n[i]))
            for li in p.loop_indices:
                c = o.data.vertices[o.data.loops[li].vertex_index].co; uv.data[li].uv = ((c.y if ax == 0 else c.x) * 7, (c.y if ax == 2 else c.z) * 7)
        m = bpy.data.materials.new(k); m.use_nodes = True; bs = m.node_tree.nodes['Principled BSDF']; bs.inputs['Roughness'].default_value = ROUGH[k]
        at = m.node_tree.nodes.new('ShaderNodeVertexColor'); at.layer_name = 'Color'; m.node_tree.links.new(at.outputs[0], bs.inputs['Base Color'])
        o.data.materials.clear(); o.data.materials.append(m)
    bpy.context.view_layer.update(); bake_ao(final)
    for o in final:
        o.parent = arm; mod = o.modifiers.new('arm', 'ARMATURE'); mod.object = arm
    print(who, 'tris', {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in final})
    bpy.ops.export_scene.gltf(filepath=f'{OUT}/{who}.glb', export_format='GLB', export_animations=False, export_vertex_color='ACTIVE', export_skins=True, export_yup=True, export_def_bones=False)
    if PREVIEW:
        for n in 'LR': arm.pose.bones['lid' + n].scale = (0.001,) * 3
        arm.pose.bones['head'].scale = (1.13,) * 3; arm.pose.bones['head'].location = (0, -0.03, 0)
        sc = bpy.context.scene; sc.render.engine = 'CYCLES'; sc.cycles.samples = 24; sc.cycles.use_denoising = True
        sc.render.resolution_x, sc.render.resolution_y = 520, 720; w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.75, 0.68, 0.74, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.7
        ld = bpy.data.lights.new('s', 'SUN'); ld.energy = 2.6; ld.angle = 0.2; lo = bpy.data.objects.new('s', ld); lo.rotation_euler = (0.9, 0.2, 0.7); sc.collection.objects.link(lo)
        cd = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cd); sc.collection.objects.link(co); sc.camera = co
        for nm, pos, tgt, lens in (('full', (1.3, -3.4, 1.25), (0, 0, 0.82), 62), ('face', (0.35, -1.5, 1.45), (0, 0, 1.38), 80), ('back', (-1.4, 3.3, 1.4), (0, 0, 0.82), 62)):
            co.location = pos; co.rotation_euler = (V(tgt) - V(pos)).to_track_quat('-Z', 'Y').to_euler(); cd.lens = lens; sc.render.filepath = f'{PREVIEW}/{who}-{nm}.png'; bpy.ops.render.render(write_still=True)
for who in (args[2:] or LOOK): build(who)
