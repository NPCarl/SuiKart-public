"""Copy an animation clip from one Pumplian GLB onto another with the same rig.
    python3 scripts/pumplian-retarget.py SRC.glb CLIP DST.glb OUT.glb
the beanie Pumplian (pumplian-2) took over the last hangar dancer, but its file only had
Running and Walking. Pumplian 1 has the same the generator skeleton (bone names match; pumplian-2 lacks three right-hand
fingers and adds two extra bones), but the rest poses differ a little (shoulders, upper spine, toes by up to
~40 degrees), so the clip's local rotations can't be copied as they are. Each frame is retargeted in world space:
a bone's world rotation change from its rest pose in the source is applied to the same bone's rest pose in the
target. The root bone ('spine') also carries its translation change, scaled by the hip-height ratio. Bones
without a source counterpart keep their rest pose. Sampled at 30 fps, linear.
"""
import sys, json, struct
import numpy as np
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from pumplian_glb import load, acc

FPS = 30


def qmul(a, b):
    x1, y1, z1, w1 = a[..., 0], a[..., 1], a[..., 2], a[..., 3]
    x2, y2, z2, w2 = b[..., 0], b[..., 1], b[..., 2], b[..., 3]
    return np.stack([w1*x2 + x1*w2 + y1*z2 - z1*y2,
                     w1*y2 - x1*z2 + y1*w2 + z1*x2,
                     w1*z2 + x1*y2 - y1*x2 + z1*w2,
                     w1*w2 - x1*x2 - y1*y2 - z1*z2], -1)


def qinv(a):
    return a * np.array([-1, -1, -1, 1.0])


def qrot(q, v):
    p = np.concatenate([v, np.zeros(v.shape[:-1] + (1,))], -1)
    return qmul(qmul(q, p), qinv(q))[..., :3]


def slerp_track(times, vals, ts):
    """Sample a quaternion track (LINEAR) at times ts."""
    out = np.empty((len(ts), 4))
    for k, t in enumerate(ts):
        if t <= times[0]: out[k] = vals[0]; continue
        if t >= times[-1]: out[k] = vals[-1]; continue
        i = np.searchsorted(times, t) - 1
        f = (t - times[i]) / (times[i+1] - times[i])
        a, b = vals[i], vals[i+1].copy()
        if np.dot(a, b) < 0: b = -b
        q = a*(1-f) + b*f
        out[k] = q / np.linalg.norm(q)
    return out


def lerp_track(times, vals, ts):
    return np.stack([np.interp(ts, times, vals[:, c]) for c in range(vals.shape[1])], -1)


def rig(g):
    par = {c: i for i, n in enumerate(g['nodes']) for c in n.get('children', [])}
    name = {i: n.get('name') for i, n in enumerate(g['nodes'])}
    rest_r = {i: np.array(n.get('rotation', [0, 0, 0, 1.0])) for i, n in enumerate(g['nodes'])}
    rest_t = {i: np.array(n.get('translation', [0, 0, 0.0])) for i, n in enumerate(g['nodes'])}
    return par, name, rest_r, rest_t


def order(par, nodes):
    """Nodes sorted parents-first."""
    depth = {}
    def d(i):
        if i not in depth: depth[i] = 0 if i not in par else d(par[i]) + 1
        return depth[i]
    return sorted(nodes, key=d)


def main():
    src_p, clip_name, dst_p, out_p = sys.argv[1:5]
    gs, bs = load(src_p)
    gd, bd = load(dst_p)
    anim = next(a for a in gs['animations'] if a['name'] == clip_name)
    if any(a['name'] == clip_name for a in gd['animations']):
        sys.exit(f'{dst_p} already has {clip_name}')
    ps, ns, rrs, rts = rig(gs)
    pd, nd, rrd, rtd = rig(gd)
    by_name_s = {v: k for k, v in ns.items() if v}

    # source local rotations / root translation per frame
    dur = max(float(acc(gs, bs, s['input']).max()) for s in anim['samplers'])
    ts = np.arange(0, int(round(dur*FPS)) + 1) / FPS
    ts[-1] = min(ts[-1], dur)
    F = len(ts)
    loc_s = {i: np.tile(rrs[i], (F, 1)) for i in ns}
    tr_s = {}
    for ch in anim['channels']:
        tgt, path = ch['target']['node'], ch['target']['path']
        smp = anim['samplers'][ch['sampler']]
        t_in = acc(gs, bs, smp['input']).ravel().astype(np.float64)
        v = acc(gs, bs, smp['output']).astype(np.float64)
        if path == 'rotation': loc_s[tgt] = slerp_track(t_in, v, ts)
        elif path == 'translation': tr_s[tgt] = lerp_track(t_in, v, ts)

    def globals_of(par, nodes, loc):
        G = {}
        for i in order(par, nodes):
            G[i] = loc[i] if i not in par else qmul(G[par[i]], loc[i])
        return G

    all_s = list(ns)
    Gs = globals_of(ps, all_s, loc_s)
    Gs_rest = globals_of(ps, all_s, {i: rrs[i][None] for i in all_s})

    joints_d = gd['skins'][0]['joints']
    all_d = list(nd)
    Gd_rest = globals_of(pd, all_d, {i: rrd[i][None] for i in all_d})
    Gd = {}
    loc_d = {}
    for i in order(pd, all_d):
        pG = Gd[pd[i]] if i in pd else np.tile([0, 0, 0, 1.0], (F, 1))
        j = by_name_s.get(nd[i])
        if i in joints_d and j is not None and j in Gs:
            delta = qmul(Gs[j], qinv(Gs_rest[j]))
            G = qmul(delta, np.broadcast_to(Gd_rest[i], (F, 4)))
            L = qmul(qinv(pG), G)
            # keep the sign continuous so linear interpolation doesn't take the long way round
            for k in range(1, F):
                if np.dot(L[k], L[k-1]) < 0: L[k] = -L[k]
            loc_d[i] = L / np.linalg.norm(L, axis=-1, keepdims=True)
            Gd[i] = qmul(pG, loc_d[i])
        else:
            Gd[i] = qmul(pG, np.broadcast_to(rrd[i], (F, 4)))

    root_s, root_d = by_name_s['spine'], next(i for i in nd if nd[i] == 'spine')
    hip = rtd[root_d][1] / rts[root_s][1]
    root_tr = rtd[root_d] + (tr_s.get(root_s, np.tile(rts[root_s], (F, 1))) - rts[root_s]) * hip

    # write: append the new clip's data to the destination buffer
    blob = bytearray(bd)
    def add(arr):
        while len(blob) % 4: blob.append(0)
        off = len(blob); blob.extend(arr.tobytes())
        gd['bufferViews'].append({'buffer': 0, 'byteOffset': off, 'byteLength': arr.nbytes})
        return len(gd['bufferViews']) - 1
    def accessor(arr, typ, minmax=False):
        arr = np.ascontiguousarray(arr, dtype=np.float32)
        d = {'bufferView': add(arr), 'componentType': 5126, 'count': len(arr), 'type': typ}
        if minmax: d['min'] = arr.min(0).tolist(); d['max'] = arr.max(0).tolist()
        gd['accessors'].append(d); return len(gd['accessors']) - 1
    t_acc = accessor(ts[:, None], 'SCALAR', True)
    samplers, channels = [], []
    for i, L in sorted(loc_d.items()):
        samplers.append({'input': t_acc, 'output': accessor(L, 'VEC4'), 'interpolation': 'LINEAR'})
        channels.append({'sampler': len(samplers)-1, 'target': {'node': i, 'path': 'rotation'}})
    samplers.append({'input': t_acc, 'output': accessor(root_tr, 'VEC3'), 'interpolation': 'LINEAR'})
    channels.append({'sampler': len(samplers)-1, 'target': {'node': root_d, 'path': 'translation'}})
    gd['animations'].append({'name': clip_name, 'samplers': samplers, 'channels': channels})
    while len(blob) % 4: blob.append(0)
    gd['buffers'][0]['byteLength'] = len(blob)
    js = json.dumps(gd, separators=(',', ':')).encode()
    while len(js) % 4: js += b' '
    with open(out_p, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, 12+8+len(js)+8+len(blob)))
        fh.write(struct.pack('<II', len(js), 0x4E4F534A)); fh.write(js)
        fh.write(struct.pack('<II', len(blob), 0x004E4942)); fh.write(bytes(blob))
    print(f'{clip_name}: {F} frames, {len(channels)} channels, hip scale {hip:.3f} -> {out_p}')


if __name__ == '__main__':
    main()
