// Deterministic software rasterizer. Demo scans and CI exercise the same
// pixel-to-mesh path as uploaded clips; no masks, depth or poses are leaked.
import { Vector3, Mesh, MeshStandardMaterial, TorusGeometry } from 'three'
import { blue, dots, ink } from './recon-card.js'

function collectTriangles(object) {
  if(!object) {
    object=new Mesh(new TorusGeometry(9,1.45,20,82),new MeshStandardMaterial({color:0xffc45e}))
    object.rotation.x=-Math.PI/2
    object.position.y=1.45
  }
  object.updateMatrixWorld(true)
  const triangles=[]
  object.traverseVisible(node=>{
    if(!node.isMesh) return
    const g=node.geometry, pos=g.attributes.position, idx=g.index
    const material=Array.isArray(node.material)?node.material[0]:node.material
    const color=(material?.color?.clone().convertLinearToSRGB().toArray() || [1,0.8,0.45]).map(x=>Math.max(38,Math.min(240,x*230)))
    const vs=[]
    for(let i=0;i<pos.count;i++) vs.push(new Vector3().fromBufferAttribute(pos,i).applyMatrix4(node.matrixWorld))
    const at=i=>vs[idx?idx.getX(i):i]
    for(let i=0;i<(idx?.count||pos.count);i+=3) {
      const a=at(i),b=at(i+1),c=at(i+2)
      const normal=new Vector3().subVectors(b,a).cross(new Vector3().subVectors(c,a)).normalize()
      triangles.push({a,b,c,normal,color})
    }
  })
  return triangles
}

function rasterTriangle(A,B,C,color,size,data,depth) {
  const minX=Math.max(0,Math.ceil(Math.min(A[0],B[0],C[0])))
  const maxX=Math.min(size-1,Math.floor(Math.max(A[0],B[0],C[0])))
  const minY=Math.max(0,Math.ceil(Math.min(A[1],B[1],C[1])))
  const maxY=Math.min(size-1,Math.floor(Math.max(A[1],B[1],C[1])))
  const det=(B[1]-C[1])*(A[0]-C[0])+(C[0]-B[0])*(A[1]-C[1])
  if(Math.abs(det)<1e-6) return
  for(let y=minY;y<=maxY;y++) for(let x=minX;x<=maxX;x++) {
    const a=((B[1]-C[1])*(x-C[0])+(C[0]-B[0])*(y-C[1]))/det
    const b=((C[1]-A[1])*(x-C[0])+(A[0]-C[0])*(y-C[1]))/det
    const c=1-a-b
    if(a< -1e-6 || b< -1e-6 || c< -1e-6) continue
    const z=a*A[2]+b*B[2]+c*C[2], p=y*size+x
    if(z>=depth[p]) continue
    depth[p]=z
    data[4*p]=color[0]; data[4*p+1]=color[1]; data[4*p+2]=color[2]
  }
}

export function makeDemoFrames({count=24,size=288,object,card=true}={}) {
  const triangles=collectTriangles(object)
  const frames=[]
  for(let i=0;i<count;i++) {
    const azimuth=Math.PI*4*i/count, elevation=i<count/2 ? 0.65 : 1.14
    const ca=Math.cos(azimuth), sa=Math.sin(azimuth), ce=Math.cos(elevation), se=Math.sin(elevation)
    const focal=size*1.8, dist=card?92:63, c=(size-1)*0.5
    const project=({x,y,z})=>{
      const along=x*sa+z*ca
      const d=dist-along*ce-(y-2)*se
      return [c+focal*(x*ca-z*sa)/d, c+focal*(along*se-(y-2)*ce)/d,d]
    }
    const data=new Uint8ClampedArray(size*size*4), depth=new Float32Array(size*size).fill(Infinity)
    const bg=card?blue:[225,224,215]
    for(let p=0;p<size*size;p++) {
      data[4*p]=bg[0];data[4*p+1]=bg[1];data[4*p+2]=bg[2];data[4*p+3]=255
    }
    if(card) for(let j=0;j<4;j++) {
      const [x,z]=dots[j], center=project({x,y:0,z})
      const point=a=>project({x:x+1.8*Math.cos(a),y:0,z:z+1.8*Math.sin(a)})
      for(let k=0;k<40;k++) rasterTriangle(center,point(k*Math.PI/20),point((k+1)*Math.PI/20),ink[j],size,data,depth)
    }
    for(const t of triangles) {
      const n=t.normal
      const facing=Math.abs(n.x*sa*ce+n.y*se+n.z*ca*ce)
      const highlight=Math.max(0,n.y*0.77+n.x*0.56+n.z*0.29)**12
      const light=0.37+0.43*facing+0.11*n.y
      const color=t.color.map(v=>v*light+highlight*80)
      rasterTriangle(project(t.a),project(t.b),project(t.c),color,size,data,depth)
    }
    const image=typeof ImageData==='undefined'?{width:size,height:size,data}:new ImageData(data,size,size)
    frames.push({image,azimuth,elevation})
  }
  return frames
}
