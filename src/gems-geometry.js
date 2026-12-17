import * as T from 'three'
import {cuts} from './gems.js'
const tau = 2*Math.PI
const p = (x,y,z) => new T.Vector3(x,y,z)

// Clip a solid by a lapidary plane n · p <= d. Sharing every edge between
// neighboring cuts preserves sharp junctions without smoothing the facets.
function clip(faces, n, d) {
  const result = [], edge = []
  for (const polygon of faces) {
    const kept = []
    for (let i=0;i<polygon.length;i++) {
      const a = polygon[i], b = polygon[(i+1)%polygon.length]
      const u = n.dot(a)-d, v = n.dot(b)-d
      if (u<=1e-9) kept.push(a)
      if (Math.abs(u)<=1e-9) edge.push(a)
      if ((u>1e-9 && v< -1e-9) || (u< -1e-9 && v>1e-9)) {
        const hit = a.clone().lerp(b,u/(u-v))
        kept.push(hit)
        edge.push(hit)
      }
    }
    if (kept.length>=3) result.push(kept)
  }
  const cap = edge.filter((a,i)=>edge.findIndex(b=>a.distanceToSquared(b)<1e-15)===i)
  if (cap.length>=3) {
    const mid=cap.reduce((a,b)=>a.add(b), p(0,0,0)).divideScalar(cap.length)
    const x=cap[0].clone().sub(mid).normalize(), y=n.clone().normalize().cross(x)
    const angle=a=>Math.atan2(y.dot(a.clone().sub(mid)),x.dot(a.clone().sub(mid)))
    cap.sort((a,b)=>angle(a)-angle(b))
    result.push(cap)
  }
  return result
}
function block(n, rot=0) {
  const sides = [], top = [], bottom = []
  for(let i=0; i<n; i++) {
    const a=i*tau/n+rot, x=.5*Math.cos(a), z=.5*Math.sin(a)
    top.push(p(x,1,z))
    bottom.push(p(x,-1,z))
  }
  for(let i=0; i<n; i++) {
    const j=(i+1)%n
    sides.push([top[i],top[j],bottom[j],bottom[i]])
  }
  return [...sides,top.reverse(),bottom]
}
function brilliant(kind) {
  let faces=block(64)
  const tier=(count, offset, slope, intercept, sign=1)=>{
    for(let i=0;i<count;i++){
      const t=(i+offset)*tau/count
      faces=clip(faces, p(slope*Math.cos(t),sign,slope*Math.sin(t)), intercept)
    }
  }
  if(kind==='rose'){
    tier(12,0,.42,.22)
    tier(24,.5,1.02,.53)
    return clip(faces,p(0,-1,0),.015)
  }
  // 1 table + 8 stars + 8 bezels + 16 upper girdles; 8 pavilion mains
  // and 16 lower girdles. The point terminates without a separate culet.
  faces=clip(faces,p(0,1,0),.163)
  tier(8,0,.687,.3585)
  tier(8,.5,.417,.163+.417*(.3585-.163)/.687*Math.cos(Math.PI/8))
  tier(16,.5,.816,.424)
  tier(8,0,.872,.452,-1)
  tier(16,.5,.933,.4825,-1)
  return faces
}
function shape(a,kind) {
  let {x,y,z}=a
  const angle=Math.atan2(z,x)
  if (kind==='pear') {
    x *= (1-.83*z)
    z += .11*(2*z)**4
  }
  if (kind==='marquise') x*=1-1.9*z*z
  if (kind==='heart') {
    const r=Math.hypot(x,z)
    const a=Math.atan2(x,-z)
    x=r*Math.sin(a)**3
    z=-r*(13*Math.cos(a)-5*Math.cos(2*a)-2*Math.cos(3*a)-Math.cos(4*a))/16
  }
  if(['princess','cushion','radiant'].includes(kind)) {
    const ux=Math.abs(Math.cos(angle)), uz=Math.abs(Math.sin(angle))
    const s=kind==='princess'?Math.max(ux,uz):kind==='cushion'?(ux**4+uz**4)**.25:Math.max(ux,uz,(ux+uz)/1.62)
    x/=s; z/=s
  }
  return p(x,y,z)
}
function steps(kind) {
  const bevel=kind==='asscher'?.22:.145
  const outline=[[-.5+bevel,-.5],[.5-bevel,-.5],[.5,-.5+bevel],[.5,.5-bevel],[.5-bevel,.5],[-.5+bevel,.5],[-.5,.5-bevel],[-.5,-.5+bevel]]
  const polygon=kind==='baguette'?[[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]]:
    kind==='hexagon'||kind==='trillion'? Array.from({length:kind==='trillion'?3:6},(_,i)=>{
      const a=tau*i/(kind==='trillion'?3:6)
      return [.5*Math.sin(a),-.5*Math.cos(a)]
    }):outline
  const levels=[[.55,.159],[.745,.125],[.895,.078],[1,.02],[1,-.02],[.81,-.165],[.555,-.302],[.255,-.405],[.018,-.445]]
  const rings=levels.map(([s,y])=>polygon.map(([x,z])=>p(x*s,y,z*(s+(1-s)*(kind==='baguette'?.52:kind==='emerald'?.225:0)))))
  const faces=[rings[0].slice().reverse(),rings.at(-1)]
  for(let i=1;i<rings.length;i++) for(let j=0;j<polygon.length;j++){
    const k=(j+1)%polygon.length
    faces.push([rings[i-1][j],rings[i-1][k],rings[i][k],rings[i][j]])
  }
  return faces
}
const templates=new Map()
export function gemGeometry(cut='round',width=6.5, ratio) {
  const spec=cuts.find(c=>c.id===cut)
  if(!spec) throw new RangeError('Unknown cut')
  if (!templates.has(cut)) {
    let g
    if (cut==='cabochon' || cut==='sphere') {
      g=new T.SphereGeometry(.5,48,32)
      if(cut==='cabochon'){
        const pos=g.attributes.position
        for(let i=0;i<pos.count;i++) pos.setY(i, pos.getY(i)*(pos.getY(i)<0?.19:.69))
        g.computeVertexNormals()
      }
    } else {
      const step=['emerald','asscher','hexagon','baguette','trillion'].includes(cut)
      const faces=step?steps(cut):brilliant(cut)
      const vertices=[]
      for (const face of faces) {
        const points=face.map(a=>shape(a,cut))
        for (let i=1; i+1<points.length; i++) vertices.push(...points[0].toArray(),...points[i].toArray(),...points[i+1].toArray())
      }
      g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
      g.computeVertexNormals()
      g.userData.facets=faces.length-(step?0:64)
    }
    g.computeBoundingBox()
    const {x,y,z}=g.boundingBox.getCenter(new T.Vector3())
    const size=g.boundingBox.getSize(new T.Vector3())
    g.translate(-x,0,-z)
    g.scale(1/size.x,1,1/size.z)
    templates.set(cut,g)
  }
  const out=templates.get(cut).clone()
  out.scale(width,width,width*(ratio||spec.ratio))
  out.computeBoundingBox()
  return out
}
