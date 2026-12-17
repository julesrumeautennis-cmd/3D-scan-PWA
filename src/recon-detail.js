import { Float32BufferAttribute } from 'three'

// Visibility-aware detail projection. We keep only dark, local contrast
// confirmed by multiple angles. Broad lighting, sparkles and paper color
// cannot be treated as intrinsic metal color or as measured surface depth.
function visibility(geometry,v,pixels,depth) {
  const p=geometry.attributes.position.array, tri=geometry.index.array
  const {matrix:m,w,h}=v
  const sx=Math.sin(v.azimuth)*Math.cos(v.elevation)
  const sy=Math.sin(v.elevation)
  const sz=Math.cos(v.azimuth)*Math.cos(v.elevation)
  depth.fill(Infinity)
  for(let i=0;i<p.length;i+=3) {
    const x=p[i],y=p[i+1],z=p[i+2],inv=1/(m[8]*x+m[9]*y+m[10]*z+m[11])
    pixels[i]=(m[0]*x+m[1]*y+m[2]*z+m[3])*inv
    pixels[i+1]=(m[4]*x+m[5]*y+m[6]*z+m[7])*inv
    pixels[i+2]=-(x*sx+y*sy+z*sz)
  }
  for(let i=0;i<tri.length;i+=3) {
    const a=tri[i]*3,b=tri[i+1]*3,c=tri[i+2]*3
    const ax=pixels[a],ay=pixels[a+1],bx=pixels[b],by=pixels[b+1],cx=pixels[c],cy=pixels[c+1]
    const minX=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),maxX=Math.min(w-1,Math.floor(Math.max(ax,bx,cx)))
    const minY=Math.max(0,Math.ceil(Math.min(ay,by,cy))),maxY=Math.min(h-1,Math.floor(Math.max(ay,by,cy)))
    const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy)
    if(Math.abs(det)<1e-7) continue
    const za=pixels[a+2],zb=pixels[b+2],zc=pixels[c+2]
    for(let y=minY;y<=maxY;y++) for(let x=minX;x<=maxX;x++) {
      const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det
      const t=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det
      if(u<0||t<0||u+t>1) continue
      const d=zc+u*(za-zc)+t*(zb-zc)
      if(d<depth[y*w+x]) depth[y*w+x]=d
    }
  }
  return [sx,sy,sz]
}

function localContrast(view,data,luma) {
  const {w,h,distance}=view, count=w*h
  const radius=Math.max(2,Math.min(10,Math.round(view.pxPerMM*.47)))
  const diagonal=Math.max(1,Math.round(radius*.707))
  const offsets=[radius,-radius,radius*w,-radius*w,diagonal*(w+1),-diagonal*(w+1),diagonal*(w-1),-diagonal*(w-1)]
  for(let i=0;i<count;i++) luma[i]=.2126*data[i*4]+.7152*data[i*4+1]+.0722*data[i*4+2]
  const out=new Float32Array(count)
  for(let i=w*radius+radius;i<count-w*radius-radius;i++) {
    if(distance[i]<1.2) continue
    let sum=0,n=0
    for(let j=0;j<8;j++) {
      const k=i+offsets[j]
      if(distance[k]>.8) {sum+=luma[k];n++}
    }
    if(n<5) continue
    out[i]=Math.max(0,Math.min(1,(sum/n-luma[i])/Math.max(55,sum/n)))
  }
  return out
}

export async function projectDetail(geometry,frames,views,step,tick) {
  const n=geometry.attributes.position.count, normal=geometry.attributes.normal.array
  const observations=new Uint16Array(n), peak=new Float32Array(n), sum=new Float32Array(n)
  const pixels=new Float32Array(n*3)
  const maxSize=Math.max(...views.map(v=>v.w*v.h))
  const depth=new Float32Array(maxSize),luma=new Float32Array(maxSize)
  const overlaps=[]
  for(let k=0;k<views.length;k++) {
    const v=views[k]
    const [sx,sy,sz]=visibility(geometry,v,pixels,depth)
    // A diagnostic for the observed silhouettes, not an accuracy estimate.
    // A physically incorrect volume can still agree with its input images.
    let union=0,intersection=0
    for(let i=0;i<v.w*v.h;i++) {
      const visible=depth[i]!==Infinity,observed=v.distance[i]>0
      if(visible||observed) union++
      if(visible&&observed) intersection++
    }
    overlaps.push(union?intersection/union:0)
    const contrast=localContrast(v,frames[v.frameIndex].image.data,luma)
    const limit=Math.max(step*1.35,1.4/v.pxPerMM)
    for(let j=0;j<n;j++) {
      const i=3*j
      if(normal[i]*sx+normal[i+1]*sy+normal[i+2]*sz<.43) continue
      const u=pixels[i],z=pixels[i+1]
      if(u<1||z<1||u>=v.w-2||z>=v.h-2) continue
      const p=Math.round(z)*v.w+Math.round(u)
      if(v.distance[p]<1.2||Math.abs(depth[p]-pixels[i+2])>limit) continue
      const left=u|0,top=z|0,ix=top*v.w+left,a=u-left,b=z-top
      const d=(contrast[ix]*(1-a)+contrast[ix+1]*a)*(1-b)+(contrast[ix+v.w]*(1-a)+contrast[ix+v.w+1]*a)*b
      observations[j]++
      sum[j]+=d
      if(d>peak[j]) peak[j]=d
    }
    if(k%3===0) await tick((k+1)/views.length)
  }
  const colors=new Float32Array(n*3)
  let covered=0,marked=0
  for(let j=0;j<n;j++) {
    const count=observations[j]
    if(count>=2) covered++
    // Trim the strongest observation. A single transient flash never
    // appears on the metal and unobserved areas remain neutral.
    const d=count<2?0:Math.max(0,(sum[j]-peak[j])/(count-1)-.025)
    const shade=1-.28*Math.min(1,d*3.5)
    if(shade<.985) marked++
    colors[j*3]=colors[j*3+1]=colors[j*3+2]=shade
  }
  geometry.setAttribute('color',new Float32BufferAttribute(colors,3))
  return {
    observedFraction:covered/n,contrastFraction:marked/n,
    silhouetteIoU:overlaps.reduce((a,b)=>a+b,0)/overlaps.length,
    weakestFrame:views[overlaps.indexOf(Math.min(...overlaps))].frameIndex
  }
}
