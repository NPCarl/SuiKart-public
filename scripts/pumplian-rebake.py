# re-bake the colour map from the original, so neighbouring islands stop bleeding into each other (alien 3's
# neon green lines). Keeps the rig, skin weights and animation clips; only UVs and the texture change.
# Needs: python3 with numpy, scipy, pillow, xatlas (pip install numpy scipy pillow xatlas).
# usage: python3 scripts/pumplian-rebake.py raw.glb out.glb --keep-charts --pad 6 --drop-tiny 1
# then: gltf-transform resample, prune, dedup, webp --quality 92
import sys, io, json, struct, argparse, numpy as np
sys.path.insert(0,__import__("os").path.dirname(__file__))
import pumplian_glb as glb, xatlas
from PIL import Image
from scipy import ndimage

def comps(n,edges):
    p=np.arange(n)
    def find(a):
        while p[a]!=a:
            p[a]=p[p[a]]; a=p[a]
        return a
    for a,b in edges:
        ra,rb=find(a),find(b)
        if ra!=rb: p[ra]=rb
    return np.array([find(i) for i in range(n)])

def raster(tri_px, R):
    """yield (ys, xs, bary) for texel centres inside triangle (pixel coords)."""
    x=tri_px[:,0]; y=tri_px[:,1]
    x0=max(int(np.floor(x.min()-0.5)),0); x1=min(int(np.ceil(x.max()+0.5)),R-1)
    y0=max(int(np.floor(y.min()-0.5)),0); y1=min(int(np.ceil(y.max()+0.5)),R-1)
    if x1<x0 or y1<y0: return None
    den=(y[1]-y[2])*(x[0]-x[2])+(x[2]-x[1])*(y[0]-y[2])
    if abs(den)<1e-14: return None
    gx,gy=np.meshgrid(np.arange(x0,x1+1)+0.5,np.arange(y0,y1+1)+0.5)
    w0=((y[1]-y[2])*(gx-x[2])+(x[2]-x[1])*(gy-y[2]))/den
    w1=((y[2]-y[0])*(gx-x[2])+(x[0]-x[2])*(gy-y[2]))/den
    w2=1-w0-w1
    e=-1e-4
    m=(w0>=e)&(w1>=e)&(w2>=e)
    if not m.any(): return None
    ys,xs=np.nonzero(m)
    return ys+y0, xs+x0, np.stack([w0[m],w1[m],w2[m]],1)

def nearest_fill(img,mask):
    idx=ndimage.distance_transform_edt(~mask,return_distances=False,return_indices=True)
    return img[idx[0],idx[1]]

def bilinear(tex,uv):
    h,w,_=tex.shape
    x=np.clip(uv[:,0]*w-0.5,0,w-1); y=np.clip(uv[:,1]*h-0.5,0,h-1)
    x0=np.floor(x).astype(int); y0=np.floor(y).astype(int); x1=np.minimum(x0+1,w-1); y1=np.minimum(y0+1,h-1)
    fx=(x-x0)[:,None]; fy=(y-y0)[:,None]
    return tex[y0,x0]*(1-fx)*(1-fy)+tex[y0,x1]*fx*(1-fy)+tex[y1,x0]*(1-fx)*fy+tex[y1,x1]*fx*fy

ap=argparse.ArgumentParser(); ap.add_argument('inp'); ap.add_argument('out')
ap.add_argument('--res',type=int,default=1024); ap.add_argument('--pad',type=int,default=8)
ap.add_argument('--keep-charts',action='store_true'); ap.add_argument('--drop-tiny',type=int,default=0)
ap.add_argument('--tex-out',default=None)
a=ap.parse_args()
g,bn=glb.load(a.inp); m=glb.mesh(g,bn)
P=m['POSITION'].astype(np.float32); N=m['NORMAL'].astype(np.float32); UV=m['TEXCOORD_0'].astype(np.float64)
J=m['JOINTS_0']; W=m['WEIGHTS_0']; F=m['indices']
# weld by position
key=np.round(P.astype(np.float64)/1e-5).astype(np.int64)
_,first,inv=np.unique(key,axis=0,return_index=True,return_inverse=True); inv=inv.ravel()
Fw=inv[F]; nW=len(first)
if a.drop_tiny:
    c=comps(nW,[(f[0],f[1]) for f in Fw]+[(f[1],f[2]) for f in Fw]); lab=c[Fw[:,0]]
    u,cnt=np.unique(lab,return_counts=True); bad=u[cnt<=a.drop_tiny]
    keep=~np.isin(lab,bad); print('dropping',int((~keep).sum()),'stray triangles'); F=F[keep]; Fw=Fw[keep]
Pw=P[first]; Nw=np.zeros((nW,3),np.float64); np.add.at(Nw,inv,N); Nw/=np.linalg.norm(Nw,axis=1,keepdims=True)+1e-12
# source texture, dilated so sampling near island edges never picks up background
src=np.asarray(Image.open(io.BytesIO(glb.image_bytes(g,bn,0))).convert('RGB')).astype(np.float32)
SR=src.shape[0]; mask=np.zeros((SR,SR),bool)
for f in F:
    r=raster(UV[f]*SR,SR)
    if r is not None: mask[r[0],r[1]]=True
print('source coverage %.1f%%'%(100*mask.mean()))
S=nearest_fill(src,mask)
# new atlas
atlas=xatlas.Atlas()
if a.keep_charts:
    # per-corner mesh so the existing UV islands are kept as charts
    atlas.add_mesh(P,F.astype(np.uint32),N,UV.astype(np.float32))
else:
    atlas.add_mesh(Pw.astype(np.float32),Fw.astype(np.uint32),Nw.astype(np.float32))
co=xatlas.ChartOptions(); po=xatlas.PackOptions()
if a.keep_charts: co.use_input_mesh_uvs=True
co.max_iterations=4
po.resolution=a.res; po.padding=a.pad; po.bilinear=True; po.bruteForce=True; po.blockAlign=False; po.rotate_charts=True
atlas.generate(co,po)
vmap,nidx,nuv=atlas[0]
print('charts',atlas.chart_count,'atlases',atlas.atlas_count,'size',atlas.width,atlas.height,'utilization %.2f'%atlas.utilization)
assert atlas.atlas_count==1 and len(nidx)==len(F)
base=F if a.keep_charts else Fw
assert (vmap[nidx]==base).all(), 'face order changed'
nuv=nuv.astype(np.float64)
# bake at 2x then box down
BR=a.res*2
bake=np.zeros((BR,BR,3),np.float32); cov=np.zeros((BR,BR),bool)
for fi in range(len(F)):
    r=raster(nuv[nidx[fi]]*BR,BR)
    if r is None: continue
    ys,xs,w=r
    bake[ys,xs]=bilinear(S,w@UV[F[fi]]); cov[ys,xs]=True
print('bake coverage %.1f%%'%(100*cov.mean()))
full=nearest_fill(bake,cov)
out=full.reshape(a.res,2,a.res,2,3).mean((1,3))
img=Image.fromarray(np.clip(out+0.5,0,255).astype(np.uint8))
buf=io.BytesIO(); img.save(buf,'PNG',optimize=True); png=buf.getvalue()
if a.tex_out: img.save(a.tex_out)
# rebuild vertices: unique (original vertex, new uv vertex)
pair=np.stack([F.ravel(),nidx.ravel().astype(np.int64)],1)
upair,pinv=np.unique(pair,axis=0,return_inverse=True); pinv=pinv.ravel()
nP=P[upair[:,0]]; nN=N[upair[:,0]]; nJ=J[upair[:,0]]; nW_=W[upair[:,0]]; nUV=nuv[upair[:,1]].astype(np.float32)
nF=pinv.reshape(-1,3).astype(np.uint16 if len(upair)<65535 else np.uint32)
print('verts',len(P),'->',len(upair),'tris',len(nF))
# write glb: append new data, repoint primitive + image
blob=bytearray(bn)
def add(arr,target=None):
    while len(blob)%4: blob.append(0)
    off=len(blob); blob.extend(arr.tobytes())
    bv={'buffer':0,'byteOffset':off,'byteLength':arr.nbytes}
    if target: bv['target']=target
    g['bufferViews'].append(bv); return len(g['bufferViews'])-1
def accessor(arr,typ,ct,target,minmax=False):
    d={'bufferView':add(arr,target),'componentType':ct,'count':len(arr),'type':typ}
    if minmax: d['min']=arr.min(0).tolist(); d['max']=arr.max(0).tolist()
    g['accessors'].append(d); return len(g['accessors'])-1
pr=g['meshes'][0]['primitives'][0]
pr['attributes']={'POSITION':accessor(nP.astype(np.float32),'VEC3',5126,34962,True),
 'NORMAL':accessor(nN.astype(np.float32),'VEC3',5126,34962),
 'TEXCOORD_0':accessor(nUV,'VEC2',5126,34962),
 'JOINTS_0':accessor(nJ.astype(J.dtype),'VEC4',{1:5121,2:5123}[J.dtype.itemsize],34962),
 'WEIGHTS_0':accessor(nW_.astype(np.float32),'VEC4',5126,34962)}
pr['indices']=accessor(nF.reshape(-1),'SCALAR',5123 if nF.dtype==np.uint16 else 5125,34963)
while len(blob)%4: blob.append(0)
off=len(blob); blob.extend(png)
g['bufferViews'].append({'buffer':0,'byteOffset':off,'byteLength':len(png)})
g['images'][0]={'bufferView':len(g['bufferViews'])-1,'mimeType':'image/png','name':'basecolor'}
while len(blob)%4: blob.append(0)
g['buffers'][0]['byteLength']=len(blob)
js=json.dumps(g,separators=(',',':')).encode()
while len(js)%4: js+=b' '
with open(a.out,'wb') as fh:
    fh.write(struct.pack('<III',0x46546C67,2,12+8+len(js)+8+len(blob)))
    fh.write(struct.pack('<II',len(js),0x4E4F534A)); fh.write(js)
    fh.write(struct.pack('<II',len(blob),0x004E4942)); fh.write(bytes(blob))
print('wrote',a.out,'png',len(png))
