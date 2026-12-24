import json, struct, io
import numpy as np
CT={5120:np.int8,5121:np.uint8,5122:np.int16,5123:np.uint16,5125:np.uint32,5126:np.float32}
NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def load(p):
    b=open(p,'rb').read()
    off=12; js=None; bin_=None
    while off<len(b):
        clen,ctype=struct.unpack('<II',b[off:off+8]); data=b[off+8:off+8+clen]
        if ctype==0x4E4F534A: js=json.loads(data)
        elif ctype==0x004E4942: bin_=data
        off+=8+clen
    return js,bin_
def acc(g,bn,i):
    a=g['accessors'][i]; bv=g['bufferViews'][a['bufferView']]
    dt=np.dtype(CT[a['componentType']]); n=NC[a['type']]
    off=bv.get('byteOffset',0)+a.get('byteOffset',0)
    stride=bv.get('byteStride',0)
    if stride and stride!=dt.itemsize*n:
        raw=np.frombuffer(bn,dtype=np.uint8,count=stride*(a['count']-1)+dt.itemsize*n,offset=off)
        idx=(np.arange(a['count'])[:,None]*stride+np.arange(dt.itemsize*n)[None,:])
        arr=raw[idx].copy().view(dt).reshape(a['count'],n)
    else:
        arr=np.frombuffer(bn,dtype=dt,count=a['count']*n,offset=off).reshape(a['count'],n)
    if a.get('normalized'):
        m={np.uint8:255.0,np.uint16:65535.0,np.int8:127.0,np.int16:32767.0}[CT[a['componentType']]]
        arr=arr.astype(np.float32)/m
    return arr
def image_bytes(g,bn,i):
    bv=g['bufferViews'][g['images'][i]['bufferView']]
    o=bv.get('byteOffset',0); return bn[o:o+bv['byteLength']]
def mesh(g,bn,mi=0,pi=0):
    pr=g['meshes'][mi]['primitives'][pi]; at=pr['attributes']
    d={k:acc(g,bn,v) for k,v in at.items()}
    d['indices']=acc(g,bn,pr['indices']).reshape(-1,3).astype(np.int64)
    return d
