import {BufferGeometry,Float32BufferAttribute} from 'three'
const tau=2*Math.PI
const clamp=(v,l=0,h=1)=>Math.min(h,Math.max(l,v))
const median=v=>v.slice().sort((a,b)=>a-b)[v.length>>1]
const smooth=v=>clamp(v)**2*(3-2*clamp(v))
function grey(image,x,y){
 const {width:w,height:h,data}=image
 if(x<0||x>=w-1||y<0||y>=h-1)return 0
 const i=Math.floor(x),j=Math.floor(y),p=4*(i+w*j),a=x-i,b=y-j
 const l=k=>(data[k]+data[k+1]*2+data[k+2])/4
 return (l(p)*(1-a)+l(p+4)*a)*(1-b)+(l(p+4*w)*(1-a)+l(p+4*w+4)*a)*b
}
// Radial harmonics of several perimeter traces give independent evidence of
// how many units go around the band. A second harmonic supports the first.
export function perimeter(frames,views){
 const scores=new Float64Array(36)
 for(const v of views){
  const image=frames[v.frameIndex].image
  for(const scale of [.945,.96,.975,.99,1,1.014]){
   const r=v.radius*scale
   const l=Array.from({length:384},(_,i)=>{
    const a=tau*i/384
    return grey(image,v.cx+r*Math.sin(a),v.cy+r*Math.cos(a)*Math.sin(v.elevation||Math.PI/2))
   })
   for(let n=5;n<scores.length;n++){
    let re=0,im=0
    for(let j=0;j<l.length;j++){
     const a=n*j*tau/l.length
     re+=l[j]*Math.cos(a);im+=l[j]*Math.sin(a)
    }
    scores[n]+=Math.hypot(re,im)/l.length
   }
  }
 }
 const base=Math.max(median(Array.from(scores).slice(5)),1)
 return Array.from({length:19},(_,i)=>({n:i+6,power:(scores[i+6]+.32*(scores[(i+6)*2]||0))/base})).sort((a,b)=>b.power-a.power)
}
function mirrorAxis(tile){
 let best={similarity:-1}
 for(let y=21;y<=36;y++){
  let ab=0,aa=0,bb=0
  for(let d=3;d<=Math.min(15,H-y-3);d++)for(let x=5;x<59;x++){
   const a=tile[(y-d)*64+x]-.35,b=tile[(y+d)*64+x]-.35
   ab+=a*b;aa+=a*a;bb+=b*b
  }
  const similarity=ab/Math.sqrt(aa*bb+1e-6)
  if(similarity>best.similarity)best={similarity,y}
 }
 return best
}
const W=360,H=52,arc=2.16
export function unfold(image,v){
 const arr=new Float32Array(W*H)
 const {radius:r,frontY,cx,elevation,tilt,faceHeightPx}=v
 for(let x=0;x<W;x++){
  const a=(x-W/2)*arc/W
  const dx=r*Math.sin(a)*1.045
  const cy=frontY+dx*Math.tan(tilt)+r*Math.sin(elevation)*(Math.cos(a)-1)*1.05
  for(let y=0;y<H;y++)arr[y*W+x]=grey(image,cx+dx,cy+((y+.5)/H-.5)*faceHeightPx)
 }
 const sorted=arr.slice().sort()
 const lo=sorted[Math.floor(arr.length*.15)],hi=sorted[Math.floor(arr.length*.92)]
 for(let i=0;i<arr.length;i++)arr[i]=clamp((arr[i]-lo)/Math.max(hi-lo,18))
 return {arr,contrast:hi-lo,view:v}
}
function similarity(a,period){
 let aa=0,ab=0,bb=0,mean=0,c=0
 for(let y=6;y<H-6;y+=2)for(let x=10;x<W-10;x+=3){mean+=a[y*W+x];c++}
 mean/=c
 for(let y=6;y<H-6;y+=2)for(let x=14;x<W-period-14;x+=2){
  const p=y*W+x,l=a[p]-mean,r=a[p+period]-mean
  aa+=l*l;ab+=l*r;bb+=r*r
 }
 return ab/Math.sqrt(aa*bb+1e-8)
}
function bestMatch(strip,count){
 const p0=W*tau/(arc*count)
 let period,score=-Infinity
 for(let p=Math.round(p0*.94);p<=Math.round(p0*1.06);p++){
  const sim=similarity(strip.arr,p)-Math.abs(p/p0-1)*1.4
  if(sim>score){score=sim;period=p}
 }
 return {period,score}
}
export function readRelief(frames,fit,override=0){
 const strips=fit.views.filter(v=>v.faceHeightPx>=14&&v.elevation<1.05).map(v=>unfold(frames[v.frameIndex].image,v)).filter(s=>s.contrast>19)
 if(strips.length<3)return null
 const candidates=perimeter(frames,fit.overhead||[])
 for(const c of candidates){
  const matches=strips.map(s=>bestMatch(s,c.n))
  c.similarity=median(matches.map(m=>m.score))
  c.score=c.similarity+.115*Math.min(4,c.power)
 }
 candidates.sort((a,b)=>b.score-a.score)
 const best=(override&&candidates.find(c=>c.n===override))||candidates[0]
 if(!override&&(best.score<.28||best.similarity<.055))return null
 const ranked=strips.map(s=>{
  const match=bestMatch(s,best.n)
  const quality=match.score*Math.sqrt(clamp(s.contrast/75))*Math.min(1,s.view.radius/105)
  return {...s,...match,quality}
 }).sort((a,b)=>b.quality-a.quality)
 const primary=ranked[0]
 const {arr,period}=primary
 // Phase lock on a dim separator between motifs. Average corresponding
 // columns before choosing the seam so a single flash does not move it.
 let offset=0,minimum=Infinity
 for(let i=0;i<period;i++){
  let v=0,weight=0
  for(let j=i;j<W;j+=period)for(let y=3;y<H-3;y++){
   const w=Math.sin(Math.PI*j/W)
   v+=w*(arr[y*W+j]+arr[y*W+clamp(j+2,0,W-1)]+arr[y*W+clamp(j-2,0,W-1)])
   weight+=w
  }
  if(v/weight<minimum){minimum=v/weight;offset=i}
 }
 const start=offset+period*Math.round((W/2-offset-period/2)/period)
 const tile=new Float32Array(64*H)
 for(let j=0;j<H;j++)for(let i=0;i<64;i++){
  const x=start+i*period/64
  const sample=x=>{
   const xx=clamp(x,0,W-2),index=Math.floor(xx)+j*W,t=xx%1
   return arr[index]*(1-t)+arr[index+1]*t
  }
  const mid=sample(x)
  const neighbor=median([mid,sample(x-period),sample(x+period)])
  tile[j*64+i]=(.78*mid+.22*neighbor)*smooth(Math.min(i,64-i)/4)*smooth(Math.min(j,H-1-j)/4)
 }
 // When a photographed relief is mirror-symmetric, estimate its axis
 // from opposing pixels. The lower edge is foreshortened by the tabletop.
 // Extend the visible half only if both views of the pattern agree.
 const axis=mirrorAxis(tile)
 const restored=axis.similarity>.42 && axis.y>H*.535
 if(restored){
  const original=tile.slice()
  for(let y=0;y<H;y++)for(let x=0;x<64;x++){
   const t=Math.abs(2*y/(H-1)-1)
   const row=axis.y-t*(axis.y-4)
   const k=Math.floor(row),f=row-k
   const value=original[k*64+x]*(1-f)+original[(k+1)*64+x]*f
   tile[y*64+x]=value*smooth((1-t)*10)
  }
 }
 return {tile,restored,axis,count:best.n,source:primary.view.frameIndex,similarity:best.similarity,power:best.power,period,offset:start}
}

// A closed annular cross section, with a dark inset for the observed strip.
// Luminance is an appearance cue, never a depth measurement.
export function bandGeometry(outer,inner,height,relief,amount=.19){
 const radius=outer/2,hole=inner/2,wall=radius-hole
 const profile=[],pts=[],tones=[],indices=[]
 const count=relief?.count||4,segments=64*count
 const lip=relief?radius-wall*.48:radius-wall*.32,track=radius-wall*amount,round=Math.min(wall*.11,height*.045)
 const add=(r,y,tone=1,row=-1)=>profile.push([r,y,tone,row])
 const top=height/2
 add(hole+round,-top);add(lip-round,-top);add(lip-round*.26,-top+round*.22);add(lip,-top+round)
 if(relief){
  add(lip,-height*.452,.43);add(track-round,-height*.452,.12);add(track,-height*.426,.07)
  for(let i=0;i<H;i++)add(track,height*(i/(H-1)-.5)*.81,.055,H-1-i)
  add(track,height*.426,.07);add(track-round,height*.452,.12);add(lip,height*.452,.43)
 }else{
  for(let i=1;i<20;i++){const angle=i/20*Math.PI;add(lip+(radius-lip)*Math.sin(angle),-(top-round)*Math.cos(angle))}
 }
 add(lip,top-round);add(lip-round*.26,top-round*.22);add(lip-round,top);add(hole+round,top)
 add(hole+round*.28,top-round*.22);add(hole,top-round);add(hole,0);add(hole,-top+round);add(hole+round*.28,-top+round*.22)
 const stride=profile.length
 for(let j=0;j<segments;j++){
  const theta=tau*(j-32)/segments
  for(let i=0;i<stride;i++){
   const [r,y,t,row]=profile[i]
   let delta=0,tone=t
   if(row!==-1){
    const col=j%64, value=relief.tile[row*64+col]
    const soften=(relief.tile[row*64+(col+1)%64]+relief.tile[row*64+(col+63)%64]+
     relief.tile[Math.max(0,row-1)*64+col]+relief.tile[Math.min(H-1,row+1)*64+col]+3*value)/7
    delta=wall*amount*smooth((soften-.19)/.82)
    tone=.05+.82*smooth((soften-.26)/.62)
   }
   pts.push((r+delta)*Math.sin(theta),y,(r+delta)*Math.cos(theta))
   tones.push(tone,tone,tone)
   const a=j*stride+i,b=(j+1)%segments*stride+i,c=(j+1)%segments*stride+(i+1)%stride,d=j*stride+(i+1)%stride
   indices.push(a,b,c,a,c,d)
  }
 }
 const g=new BufferGeometry()
 g.setAttribute('position',new Float32BufferAttribute(pts,3))
 if(relief)g.setAttribute('color',new Float32BufferAttribute(tones,3))
 g.setIndex(indices);g.computeVertexNormals();g.computeBoundingBox();g.computeBoundingSphere()
 return g
}

export function buildBand(frames,fit,options,relief){
 const {diameterMM:outer}=options
 const height=options.heightMM||fit.heightMM
 const geom=bandGeometry(outer,fit.innerMM,height,relief,options.depth??.19)
 const used=new Set([...fit.overhead,...fit.views].map(v=>v.frameIndex))
 const refs=[...new Set([relief?.source,fit.overhead[0]?.frameIndex,...fit.views.map(v=>v.frameIndex)].filter(Number.isInteger))].slice(0,5)
 const warnings=['Uncalibrated scale. The profile is a circular fit. Check proportions against the original views.']
 if(relief)warnings.push('One observed motif is repeated around the band. Relief depth is inferred from brightness.'+(relief.restored?' A symmetric half fills the foreshortened edge.':''))
 return {geometry:geom,diagnostics:{
  method:'Circular band fit',calibrated:false,scaleSource:'Nominal width',framesUsed:used.size,framesRejected:frames.length-used.size,
  dimensionsMM:[outer,height,outer],innerMM:fit.innerMM,ratio:fit.innerMM/outer,heightRatio:height/outer,
  triangles:geom.index.count/3,projections:[],references:refs,warnings,
  repeat:relief?.count||0,repeatFrame:relief?.source,mirrored:!!relief?.restored,patternAgreement:relief?.similarity,
  depthFraction:options.depth??.19
 }}
}
