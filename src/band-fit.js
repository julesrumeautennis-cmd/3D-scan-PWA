// Fit an upright wide band on a light surface. Returned geometry is a
// profile estimate constrained by the supplied OUTER diameter. Subpixel
// decorative relief and hidden surfaces are not measured by this fit.
// Angles are in radians, image coordinates in pixels, physical sizes in mm.
const TAU=2*Math.PI
function median(a) {
  if(!a.length) return NaN
  const s=a.slice().sort((a,b)=>a-b)
  return s[s.length>>1]
}

function prepare({width:w,height:h,data}) {
  const n=w*h, gray=new Uint8Array(n),hist=new Uint32Array(256)
  for(let i=0;i<n;i++) hist[gray[i]=(data[4*i]*54+data[4*i+1]*183+data[4*i+2]*19)>>8]++
  function percentile(p) {
    let sum=0
    for(let i=0;i<256;i++) if((sum+=hist[i])>=n*p) return i
    return 255
  }
  const background=percentile(.64),black=percentile(.015)
  if(background<52||black>background*.74) return {}
  const threshold=black*.32+background*.39
  const queue=new Int32Array(n),seen=new Uint8Array(n),out=[]
  for(let i=0;i<n;i++) {
    if(seen[i]||gray[i]>=threshold) continue
    let count=1,read=0,left=w,right=0,top=h,bottom=0
    queue[0]=i;seen[i]=1
    while(read<count) {
      const p=queue[read++],x=p%w,y=(p/w)|0
      if(x<left) left=x
      if(x>right) right=x
      if(y<top) top=y
      if(y>bottom) bottom=y
      if(x&&gray[p-1]<threshold&&!seen[p-1]) {seen[p-1]=1;queue[count++]=p-1}
      if(x<w-1&&gray[p+1]<threshold&&!seen[p+1]) {seen[p+1]=1;queue[count++]=p+1}
      if(gray[p-w]<threshold&&!seen[p-w]) {seen[p-w]=1;queue[count++]=p-w}
      if(gray[p+w]<threshold&&!seen[p+w]) {seen[p+w]=1;queue[count++]=p+w}
    }
    const width=right-left,height=bottom-top
    if(count<n*.004||width<Math.min(w,h)*.12||height<width*.35||width<height*.78) continue
    if(left<=2||top<=2||right>=w-3||bottom>=h-3) continue
    out.push({count,left,right,top,bottom,cx:(left+right)/2,cy:(top+bottom)/2,radius:width*.5})
  }
  out.sort((a,b)=>b.count-a.count)
  const candidate=out[0]
  // A bright polished lip can split the dark rear and front walls.
  // Accept the wider component as the physical envelope when concentric.
  if(candidate) for(const other of out.slice(1)) {
    const r=Math.max(candidate.radius,other.radius)
    if(other.count<candidate.count*.22||Math.abs(other.cx-candidate.cx)>r*.12||
       Math.abs(other.cy-candidate.cy)>1.6*r||Math.min(candidate.radius,other.radius)<r*.58) continue
    const rear=other.cy<candidate.cy?other:candidate
    if(rear.radius<r*.95&&rear.radius>r*.55) candidate.separateRatio=rear.radius/r
    if(other.radius>candidate.radius) {
      candidate.cx=other.cx
      candidate.radius=other.radius
    }
    candidate.top=Math.min(candidate.top,other.top)
    candidate.bottom=Math.max(candidate.bottom,other.bottom)
    candidate.cy=(candidate.top+candidate.bottom)*.5
  }
  return {gray,w,h,background,black,threshold,candidate}
}

function section(view,x) {
  const {w,h,gray,background,candidate:{cy,radius:r}}=view
  const lo=Math.max(1,Math.round(cy-1.4*r)),hi=Math.min(h-1,Math.round(cy+1.16*r))
  const luma=new Float32Array(h)
  const dx=Math.round(.021*r)
  for(let y=lo;y<hi;y++) {
    let total=0
    for(let xx=x-dx;xx<=x+dx;xx++) total+=gray[y*w+xx]
    luma[y]=total/(2*dx+1)
  }
  function local(y,d) {
    let n=0,s=0
    for(let j=Math.max(lo,y);j<Math.min(hi,y+d);j++) {s+=luma[j];n++}
    return s/n
  }
  const step=Math.max(3,Math.round(.053*r))
  const surface=local(lo,step*2)
  if(surface<background*.5) return null
  let back=null
  for(let y=lo+step;y<cy-.09*r;y++) {
    if(luma[y]<surface*.67 && local(y,step*2)<surface*.70) {back=y;break}
  }
  if(!back) return null
  const interior=local(back+step,2*step)
  let lip=null
  for(let y=back+Math.round(r*.38);y<Math.min(hi-2*step,back+1.78*r);y++) {
    const before=local(y-2*step,2*step)
    if(before>Math.max(interior+surface*.08,surface*.48)
       && luma[y]<.8*before && local(y,step*2)<.72*before) {lip=y;break}
  }
  if(!lip) return null
  let peak=0,base
  for(let y=back+Math.round(.22*r);y<lip-step;y++){
    const before=local(y-step,step)
    const diff=local(y,step)-before
    if(diff>peak&&before<interior+surface*.1) {peak=diff;base=y}
    if(peak>surface*.058&&diff<peak*.5) break
  }
  if(!base||peak<surface*.027) return null
  return {x,back,lip,base}
}
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi))
const spread=a=>{const mid=median(a);return median(a.map(v=>Math.abs(v-mid)))}

function overheadFit(view,frameIndex) {
  const {w,h,candidate,gray,threshold,background}=view
  let {cx,cy,radius}=candidate
  if((candidate.bottom-candidate.top)<radius*1.72) return null
  const count=96
  const sample=(x,y)=>x>=0&&x<w-1&&y>=0&&y<h-1?gray[Math.round(y)*w+Math.round(x)]:255
  let error,inner
  for(let iter=0;iter<4;iter++) {
    const points=[],innerSamples=[]
    for(let j=0;j<count;j++) {
      const a=j*TAU/count,c=Math.cos(a),s=Math.sin(a)
      let edge
      for(let t=1.18*radius;t>=.72*radius;t--) {
        const v=sample(cx+t*c,cy+t*s)
        if(v<threshold && sample(cx+(t-2)*c,cy+(t-2)*s)<threshold+12) {edge=t;break}
      }
      if(!edge) continue
      points.push([edge,c,s])
      if(iter===3) {
        let strongest=0,location
        for(let t=radius*.57;t<radius*.875;t++) {
          const delta=sample(cx+(t-3)*c,cy+(t-3)*s)-sample(cx+(t+3)*c,cy+(t+3)*s)
          if(delta>strongest) {strongest=delta;location=t}
        }
        if(strongest>background*.13) innerSamples.push(location)
      }
    }
    if(points.length<count*.91)return null
    const r=median(points.map(([v])=>v))
    let dx=0,dy=0
    for(const [v,c,s] of points) {dx+=c*(v-r);dy+=s*(v-r)}
    cx+=dx*2/points.length;cy+=dy*2/points.length
    error=points.reduce((a,[v])=>a+Math.abs(v-r),0)/(points.length*r)
    radius=r
    if(iter===3&&innerSamples.length>count*.46) inner=median(innerSamples)
  }
  const ratio=inner/radius
  if(!(ratio>.61&&ratio<.91)||error>.029) return null
  return {frameIndex,cx,cy,radius,innerRadius:inner,elevation:Math.PI*.5,tilt:0,error}
}

// Find the textured zone between the two polished edges. Integrate tangent
// contrast along cylindrical arcs instead of looking for a specific motif.
function locateFace(view,fit) {
  const {cx,radius:r,tilt,lip,heightPx:H,elevation}=fit
  const {gray,w,h}=view
  const curve=r*Math.sin(elevation)
  const rows=[]
  for(let i=Math.ceil(.10*H);i<=1.28*H;i++) {
    let contrast=0,n=0
    for(let dx=-Math.floor(.54*r);dx<.54*r;dx++) {
      const y=Math.round(lip+i+tilt*dx+curve*(Math.sqrt(1-(dx/r)**2)-1))
      if(y<0||y>=h) continue
      const p=y*w+Math.round(cx)+dx
      contrast+=Math.min(120,Math.abs(gray[p+1]-gray[p-1]))
      n++
    }
    if(n) rows.push({y:lip+i,strength:contrast/n})
  }
  if(!rows.length) return null
  const sorted=rows.map(v=>v.strength).sort((a,b)=>a-b)
  const floor=sorted[Math.floor(sorted.length*.24)]
  const peak=sorted[Math.floor(sorted.length*.84)]
  const active=rows.filter(row=>row.strength>floor+.32*(peak-floor))
  const frontY=median(active.map(row=>row.y))
  if(!isFinite(frontY)) return null
  const faceHeightPx=clamp(spread(active.map(row=>row.y))*4,H*.5,H*.99)
  return {frontY,faceHeightPx,texture:peak}
}

function obliqueFit(view,frameIndex) {
  const {cx,radius:r}=view.candidate
  const sections=[]
  for(let j=-16;j<=16;j++){
    const sectionAtX=section(view,Math.round(cx+j*r*.0475))
    if(sectionAtX) sections.push(sectionAtX)
  }
  const central=sections.filter(s=>Math.abs(s.x-cx)<.24*r)
  if(central.length<5||sections.length<18) return null
  const back=median(central.map(s=>s.back)),lip=median(central.map(s=>s.lip))
  const heightPx=median(central.map(s=>s.base-s.back))
  const span=lip-back
  const rows=sections.filter(s=>Math.abs(s.base-s.back-heightPx)<.11*r)
  const tilt=median(rows.filter(s=>Math.abs(s.x-cx)>.22*r).map(s=>(s.lip+s.back-lip-back)*.5/(s.x-cx)))
  const radii=rows.filter(s=>Math.abs(s.x-cx)>.37*r&&s.lip-s.back<span*.96)
    .map(s=>Math.abs(s.x-cx)/Math.sqrt(1-((s.lip-s.back)/span)**2))
  const innerRadius=median(radii)
  if(radii.length<3||!Number.isFinite(tilt)||Math.abs(tilt)>.27||rows.length<15||
      innerRadius<.56*r||innerRadius>1.05*r||heightPx<.19*r||heightPx>.92*r) return null
  const residuals=rows.map(s=>Math.abs((s.lip-s.back)-span*Math.sqrt(Math.max(0,1-((s.x-cx)/innerRadius)**2))))
  const error=median(residuals)/r
  if(error>.09||spread(rows.map(s=>s.base-s.back))>r*.085) return null
  const cy=(lip+back+heightPx)*.5
  const elevation=Math.asin(clamp(.5*span/innerRadius,.15,.99))
  const fit={frameIndex,cx,cy,radius:r,innerRadius,elevation,heightPx,tilt,lip,error,span,separateRatio:view.candidate.separateRatio}
  const face=locateFace(view,fit)
  if(!face)return null
  return {...fit,...face}
}

export function analyzeBand(frames,diameterMM) {
  if(!Array.isArray(frames)||frames.length<3||!Number.isFinite(diameterMM)||diameterMM<=0)return null
  const overhead=[],views=[]
  for(const [frameIndex,f] of frames.entries()) {
    if(!f?.image?.data||f.image.width<64||f.image.height<64) continue
    const v=prepare(f.image)
    if(!v.candidate) continue
    const top=overheadFit(v,frameIndex)
    if(top)overhead.push(top)
    const fit=obliqueFit(v,frameIndex)
    if(fit) views.push(fit)
  }
  // A single circular boundary is insufficient evidence. Each supporting
  // image must show opposed arcs, an aperture and a measurable inner wall.
  const side=views.filter(v=>v.elevation<1.12&&v.elevation>.25&&v.texture>4.5)
  const required=Math.max(3,Math.ceil(frames.length*.2))
  if(side.length<required) return null
  const ratios=side.map(v=>v.innerRadius/v.radius)
  if(spread(ratios)>.075) return null
  // At oblique angles the distant arc also includes the lip. The visible
  // opening in a near-vertical view, in contrast, loses area to the wall.
  // Bracket the physical aperture between these two silhouette estimates.
  const walls=side.map(v=>v.separateRatio).filter(Number.isFinite)
  const ratio=walls.length>side.length*.6?median(walls):overhead.length?
    .5*(median(ratios)+median(overhead.map(v=>v.innerRadius/v.radius))):
    median(ratios)
  if(ratio<.55||ratio>.94) return null
  const candidates=[]
  for(const v of side) {
    const innerRadius=v.radius*ratio, sinElevation=v.span/(walls.length>side.length*.6?v.radius+innerRadius:2*innerRadius)
    if(sinElevation<.32||sinElevation>.94) continue
    const elevation=Math.asin(sinElevation)
    const heightRatio=v.heightPx/(2*v.radius*Math.cos(elevation))
    if(heightRatio<.175||heightRatio>.67) continue
    candidates.push({...v,innerRadius,elevation,heightRatio,tilt:Math.atan(v.tilt)})
  }
  const heightRatios=candidates.map(v=>v.heightRatio)
  const heightRatio=median(heightRatios)
  if(candidates.length<required||spread(heightRatios)>.07) return null
  const consistent=candidates.filter(v=>Math.abs(v.heightRatio-heightRatio)<.075)
  if(consistent.length<required) return null
  // Prefer sharp, large front faces for unwrapping the visible pattern.
  const score=v=>v.texture*Math.sqrt(v.faceHeightPx*v.radius)/(1+v.error*8)
  consistent.sort((a,b)=>score(b)-score(a))
  overhead.sort((a,b)=>b.radius/(1+12*b.error)-a.radius/(1+12*a.error))
  const confidence=clamp(.52+.34*consistent.length/frames.length+.1*(overhead.length>0)-spread(ratios)-spread(heightRatios),0,.96)
  return {
    innerMM:diameterMM*ratio,heightMM:diameterMM*heightRatio,
    views:consistent,overhead,confidence
  }
}
