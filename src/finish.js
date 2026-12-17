// Reversible studio shading. Only change NORMAL. Indexing, dimensions, source
// contrast and every position stay intact, including on the exported mesh.
import {Float32BufferAttribute} from 'three'

const cache=new WeakMap()
const tau=Math.PI*2
const quantile=(list,t)=>list[Math.floor((list.length-1)*t)]
const median=list=>quantile(list.slice().sort((x,y)=>x-y),.5)
const smooth=(x,lo,hi)=>{
  const t=Math.max(0,Math.min(1,(x-lo)/(hi-lo)))
  return t*t*(3-2*t)
}
function unit(out,i,x,y,z) {
  const length=Math.sqrt(x*x+y*y+z*z)
  if(length>1e-10) {
    out[i]=x/length;out[i+1]=y/length;out[i+2]=z/length
  }
}

// Propagate on mesh edges, never through free space across the gap between
// claws. A normal discontinuity at a crease blocks diffusion across it.
function fairNormals(tri,raw) {
  let a=raw.slice(),b=raw.slice()
  const accum=new Float32Array(raw.length)
  for(let pass=0;pass<13;pass++) {
    accum.fill(0)
    for(let i=0;i<tri.length;i++){
      const j=tri[i]*3,k=tri[(i%3===2)?i-2:i+1]*3
      const dot=a[j]*a[k]+a[j+1]*a[k+1]+a[j+2]*a[k+2]
      const w=smooth(dot,pass<2?.05:.24,.94)
      accum[j]+=a[k]*w;accum[j+1]+=a[k+1]*w;accum[j+2]+=a[k+2]*w
      accum[k]+=a[j]*w;accum[k+1]+=a[j+1]*w;accum[k+2]+=a[j+2]*w
    }
    for(let i=0;i<a.length;i+=3){
      unit(b,i,5*a[i]+accum[i],5*a[i+1]+accum[i+1],5*a[i+2]+accum[i+2])
    }
    const temp=a;a=b;b=temp
  }
  return a
}

// Fit the inner boundary of a band lying flat on the capture card. Solving
// the first harmonic of the radial residual estimates the center offset.
// The head and stone are excluded by sampling the inner envelope per angle.
export function bandProfile(pos) {
  const bins=96
  let cx=0,cz=0,radius=0
  let groups
  for(let iteration=0;iteration<5;iteration++) {
    groups=Array.from({length:bins},()=>({radial:[],height:[]}))
    for(let i=0;i<pos.length;i+=3) {
      const x=pos[i]-cx,z=pos[i+2]-cz
      const k=(Math.round(Math.atan2(z,x)*bins/tau)+bins)%bins
      groups[k].radial.push(Math.hypot(x,z))
      groups[k].height.push(pos[i+1])
    }
    if(groups.some(g=>g.radial.length<4))return null
    for(const g of groups) {
      g.radial.sort((a,b)=>a-b)
      g.inner=quantile(g.radial,.04)
      g.outer=quantile(g.radial,.96)
    }
    radius=median(groups.map(g=>g.inner))
    if(radius<1e-6) return null
    if(iteration===4) break
    for(let i=0;i<bins;i++) {
      const d=(groups[i].inner-radius)*2/bins
      cx+=Math.cos(i*tau/bins)*d
      cz+=Math.sin(i*tau/bins)*d
    }
  }
  const thickness=median(groups.map(g=>g.outer-g.inner))
  if(thickness<.035*radius || thickness>.78*radius) return null
  if(groups.filter(g=>Math.abs(g.inner-radius)<radius*.035).length<bins*.85) return null
  for(const g of groups){
    g.height.sort((a,b)=>a-b)
    const bottom=quantile(g.height,.04),top=quantile(g.height,.96)
    g.rx=(g.outer-g.inner)/2;g.ry=(top-bottom)/2
    g.r=(g.inner+g.outer)/2;g.y=(top+bottom)/2
  }
  const height=median(groups.map(g=>g.ry)),cy=median(groups.map(g=>g.y))
  if(height<.08*thickness||height>1.8*thickness)return null
  for(const g of groups) {
    const consistency=Math.max(Math.abs(2*g.rx/thickness-1),Math.abs(g.ry/height-1)*.74,Math.abs(g.y-cy)/height)
    g.weight=1-smooth(consistency,.18,.48)
  }
  if(groups.filter(g=>g.weight>.65).length<bins*.55)return null
  // Angular smoothing is performed on the cross-section parameters. No
  // vertex is projected onto the resulting ellipse.
  const profile=groups.map((_,i)=>{
    const values=[0,0,0,0,0]
    let total=0,support=0
    for(let offset=-7;offset<=7;offset++) {
      const g=groups[(i+offset+bins)%bins]
      const gaussian=Math.exp(-offset*offset/13)
      const w=g.weight*gaussian
      total+=w
      support+=gaussian
      values[0]+=w*g.r;values[1]+=w*g.y;values[2]+=w*g.rx;values[3]+=w*g.ry
    }
    if(total>0)for(let j=0;j<4;j++)values[j]/=total
    values[4]=smooth(total/support,.18,.72)
    return values
  })
  return {cx,cz,profile}
}

function fitBand(pos,out,{cx,cz,profile}) {
  const n=profile.length
  for(let i=0;i<pos.length;i+=3){
    const x=pos[i]-cx,z=pos[i+2]-cz,r=Math.hypot(x,z)
    const t=(Math.atan2(z,x)*n/tau+n)%n,k=Math.floor(t)
    const a=profile[k],b=profile[(k+1)%n],f=t-k
    const confidence=a[4]+f*(b[4]-a[4])
    if(confidence<.001||r<1e-8)continue
    const rx=a[2]+f*(b[2]-a[2]),ry=a[3]+f*(b[3]-a[3])
    if(rx<1e-8||ry<1e-8)continue
    const u=(r-a[0]-f*(b[0]-a[0]))/rx,v=(pos[i+1]-a[1]-f*(b[1]-a[1]))/ry
    // Reject local departures from the measured shank profile. These can
    // represent a genuine shoulder, a prong or a manually recessed stone.
    const error=Math.abs(Math.hypot(u,v)-1)
    if(error>.4)continue
    const nr=u/rx,ny=v/ry
    const length=Math.hypot(nr,ny)
    const wx=nr*x/(length*r),wy=ny/length,wz=nr*z/(length*r)
    const alignment=wx*out[i]+wy*out[i+1]+wz*out[i+2]
    const blend=.974*confidence*(1-smooth(error,.11,.4))*smooth(alignment,.58,.93)
    unit(out,i,out[i]*(1-blend)+wx*blend,out[i+1]*(1-blend)+wy*blend,out[i+2]*(1-blend)+wz*blend)
  }
}

export function finishGeometry(geometry,strength=1) {
  const position=geometry.attributes.position, index=geometry.index
  if(!position || position.count===0)return geometry
  let state=cache.get(geometry)
  if(!state || state.position!==position || state.version!==position.version ||
    state.index!==index || state.epoch!==index?.version) {
    // Recompute the source field, so an app can also restore raw shading
    // after reading back a polished glTF containing only the new normals.
    const source=!state && geometry.attributes.normal?.array?.slice()
    geometry.computeVertexNormals()
    const measured=geometry.attributes.normal.array
    // Re-centering a scan in Float32 can change re-derived normals by a
    // few ULPs. Retain the exact source when the fields are equivalent.
    const raw=source && source.length===measured.length &&
      source.every((v,i)=>Math.abs(v-measured[i])<.00001) ? source : measured.slice()
    const out=index?fairNormals(index.array,raw):raw.slice()
    const fit=index && position.count>=1000 && !position.isInterleavedBufferAttribute &&
      bandProfile(position.array)
    if(fit)fitBand(position.array,out,fit)
    state={raw,out,position,version:position.version,index,epoch:index?.version}
    cache.set(geometry,state)
  }
  const s=Number.isFinite(strength)?Math.max(0,Math.min(1,strength)):1
  const {raw,out}=state
  const values=raw.slice()
  if(s===1)values.set(out)
  else if(s>0)for(let i=0;i<raw.length;i+=3) {
    unit(values,i,raw[i]+s*(out[i]-raw[i]),raw[i+1]+s*(out[i+1]-raw[i+1]),raw[i+2]+s*(out[i+2]-raw[i+2]))
  }
  if(geometry.attributes.normal?.array?.length===values.length) {
    geometry.attributes.normal.array.set(values)
    geometry.attributes.normal.needsUpdate=true
  } else geometry.setAttribute('normal',new Float32BufferAttribute(values,3))
  return geometry
}
