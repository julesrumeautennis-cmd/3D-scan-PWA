import {detectCard} from './recon-card.js'

const median=values=>values.sort((a,b)=>a-b)[values.length>>1]

// Estimate a low-order background gradient from robust corner swatches.
// This tolerates moderate exposure drift and shadow over a matte support.
function sampleBackground(image) {
  const {width:w,height:h,data}=image
  const corners=[]
  for(const x0 of [0,w-Math.ceil(w*.12)]) for(const y0 of [0,h-Math.ceil(h*.12)]) {
    const channels=[[],[],[]]
    for(let y=0;y<h*.12;y+=2) for(let x=0;x<w*.12;x+=2) {
      const p=4*((y+y0)*w+x+x0)
      for(let i=0;i<3;i++) channels[i].push(data[p+i])
    }
    corners.push(channels.map(median))
  }
  return corners
}

function matteMask(image) {
  const {width:w,height:h,data}=image
  const [a,b,c,d]=sampleBackground(image), mask=new Uint8Array(w*h)
  const rowL=[],rowR=[]
  for(let y=0;y<h;y++) {
    for(let j=0;j<3;j++) {
      rowL[j]=a[j]+(b[j]-a[j])*y/h
      rowR[j]=c[j]+(d[j]-c[j])*y/h
    }
    for(let x=0;x<w;x++) {
      const p=y*w+x
      let d2=0
      for(let k=0;k<3;k++) {
        const diff=data[4*p+k]-rowL[k]-(rowR[k]-rowL[k])*x/w
        d2+=diff*diff
      }
      if(d2>43*43) mask[p]=1
    }
  }
  return mask
}

function chromaMask(image,card) {
  const {width:w,height:h,data}=image, mask=new Uint8Array(w*h)
  // Sample the unprinted gaps between adjacent discs. Normalize chroma so
  // blue cast shadows stay background even when the phone changes exposure.
  const probes=[]
  for(let j=0;j<4;j++) {
    const a=card.points[j], b=card.points[(j+1)%4]
    for(const k of [0.20,0.32,0.68,0.80]) {
      const x=Math.round(a.x*(1-k)+b.x*k),y=Math.round(a.y*(1-k)+b.y*k)
      const i=4*(x+y*w)
      if(data[i+2]-data[i]>22) probes.push([data[i]/data[i+2],data[i+1]/data[i+2]])
    }
  }
  const red=probes.length?median(probes.map(p=>p[0])):48/204
  const green=probes.length?median(probes.map(p=>p[1])):121/204
  for(let p=0;p<mask.length;p++) {
    const r=data[4*p],g=data[4*p+1],b=data[4*p+2]
    if(b>24 && Math.abs(r-red*b)<0.22*b+8 && Math.abs(g-green*b)<0.20*b+8) continue
    mask[p]=1
  }
  for(const point of card.points) {
    const radius=1.5*Math.sqrt(point.count/Math.PI)/Math.sqrt(Math.max(.17,Math.sin(card.elevation)))
    for(let y=Math.max(0,Math.floor(point.y-radius));y<Math.min(h,point.y+radius);y++)
      for(let x=Math.max(0,Math.floor(point.x-radius));x<Math.min(w,point.x+radius);x++)
        if((x-point.x)**2+(y-point.y)**2<radius**2) mask[y*w+x]=0
  }
  return mask
}

function closeSmallGaps(mask,w,h) {
  const a=new Uint8Array(mask.length)
  for(let i=w+1;i<mask.length-w-1;i++)
    a[i]=mask[i]|mask[i+1]|mask[i-1]|mask[i-w]|mask[i+w]
  for(let i=w+1;i<mask.length-w-1;i++)
    mask[i]=a[i]&a[i+1]&a[i-1]&a[i-w]&a[i+w]
}

// Select the most central substantial component, retaining smaller adjacent
// islands (stone tips, detached links). Border components are likely room
// clutter beyond the card. Holes in the piece are intentionally not filled.
export function segment(image,card=detectCard(image)) {
  const {width:w,height:h}=image, n=w*h
  const mask=card?chromaMask(image,card):matteMask(image)
  closeSmallGaps(mask,w,h)
  const ids=new Int32Array(n), q=new Int32Array(n), components=[]
  let best=0, target=null, id=0
  for(let i=0;i<n;i++) {
    if(!mask[i] || ids[i]) continue
    let count=1, read=0, left=w, right=0, top=h, bottom=0
    q[0]=i;ids[i]=++id
    while(read<count) {
      const p=q[read++],x=p%w,y=(p/w)|0
      if(x<left) left=x
      if(x>right) right=x
      if(y<top) top=y
      if(y>bottom) bottom=y
      if(x && mask[p-1] && !ids[p-1]) {ids[p-1]=id;q[count++]=p-1}
      if(x+1<w && mask[p+1] && !ids[p+1]) {ids[p+1]=id;q[count++]=p+1}
      if(mask[p-w] && !ids[p-w]) {ids[p-w]=id;q[count++]=p-w}
      if(mask[p+w] && !ids[p+w]) {ids[p+w]=id;q[count++]=p+w}
    }
    if(count<n*0.00015 || count>n*.72) continue
    const clipped=left<=2||top<=2||right>=w-3||bottom>=h-3
    const cx=(left+right)*.5,cy=(top+bottom)*.5
    const centerPenalty=1+22*((cx/w-0.5)**2+(cy/h-0.5)**2)
    const score=count/centerPenalty*(clipped?.015:1)
    const c={left,right,top,bottom,cx,cy,count,id,clipped}
    components.push(c)
    if(score>best) {best=score;target=c}
  }
  if(!target || target.count<n*.0015) return null
  let {left,right,top,bottom}=target
  const padding=Math.max(right-left,bottom-top)*.14
  const include=new Uint8Array(id+1)
  include[target.id]=1
  for(const c of components) {
    if(c.clipped || c.count<target.count*.002 || c.left>target.right+padding || c.right<target.left-padding ||
       c.top>target.bottom+padding || c.bottom<target.top-padding) continue
    include[c.id]=1
    left=Math.min(left,c.left);right=Math.max(right,c.right);top=Math.min(top,c.top);bottom=Math.max(bottom,c.bottom)
  }
  let area=0
  for(let i=0;i<n;i++) {mask[i]=include[ids[i]];area+=mask[i]}
  return {mask,width:right-left+1,height:bottom-top+1,cx:(left+right)/2,cy:(top+bottom)/2,
    area,clipped:target.clipped,card}
}

export function estimateSubject(image) {
  const m=segment(image)
  if(!m) return {visible:false,centerX:0.5,centerY:0.5,width:0,height:0,clipped:false}
  return {visible:true,centerX:m.cx/image.width,centerY:m.cy/image.height,width:m.width/image.width,
    height:m.height/image.height,clipped:m.clipped,area:m.area/(image.width*image.height),card:m.card}
}

// Signed chamfer distance (positive inside), including at through-holes.
// Supports subpixel surface extraction without blurring across thin prongs.
export function signedDistance(mask,w,h) {
  const n=mask.length,d=new Float32Array(n).fill(1e5)
  for(let p=w+1;p<n-w-1;p++) {
    const m=mask[p]
    if(m!==mask[p-1]||m!==mask[p+1]||m!==mask[p-w]||m!==mask[p+w]) d[p]=.5
    else d[p]=Math.min(d[p-1]+1,d[p-w]+1,d[p-w-1]+1.4142,d[p-w+1]+1.4142)
  }
  for(let p=n-w-2;p>w;p--)
    d[p]=Math.min(d[p],d[p+1]+1,d[p+w]+1,d[p+w-1]+1.4142,d[p+w+1]+1.4142)
  for(let p=0;p<n;p++) if(!mask[p]) d[p]=-d[p]
  return d
}
