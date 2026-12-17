// Planar metric calibration. Markers are ordered clockwise, from the top-left.
// Camera coordinates are right, down and forward. The table is the XZ plane.
export const dots = [[-14,-14], [14,-14], [14,14], [-14,14]]
export const ink = [[237,51,36], [247,215,21], [33,213,75], [230,35,204]]
export const blue = [48,121,204]

function classify(r,g,b) {
  const span = Math.max(r,g,b) - Math.min(r,g,b)
  if (span < 40 || span < 0.34 * Math.max(r,g,b)) return 0
  if (r - g > 0.56*span && r - b > 0.62*span) return 1
  if (r - b > 0.72*span && g - b > 0.55*span) return 2
  if (g - r > 0.55*span && g - b > 0.42*span) return 3
  if (r - g > 0.56*span && b - g > 0.43*span) return 4
  return 0
}

// Find the largest solid connected patch of each ink. Area and convexity
// checks keep colored stones and stray reflections from triggering a pose.
function findDots({width:w,height:h,data}) {
  const n = w*h, cls = new Uint8Array(n)
  for(let i=0; i<n; i++) cls[i] = classify(data[4*i],data[4*i+1],data[4*i+2])
  const options = [[],[],[],[]], queue = new Int32Array(n)
  for(let i=0; i<n; i++) {
    const label = cls[i]
    if (!label) continue
    let read=0, count=1, sx=0, sy=0, loX=w,hiX=0,loY=h,hiY=0
    cls[i]=0; queue[0]=i
    while(read<count) {
      const p=queue[read++], x=p%w, y=(p/w)|0
      sx+=x; sy+=y
      if(x<loX) loX=x
      if(x>hiX) hiX=x
      if(y<loY) loY=y
      if(y>hiY) hiY=y
      if(x && cls[p-1]===label) {cls[p-1]=0;queue[count++]=p-1}
      if(x<w-1 && cls[p+1]===label) {cls[p+1]=0;queue[count++]=p+1}
      if(cls[p-w]===label) {cls[p-w]=0;queue[count++]=p-w}
      if(cls[p+w]===label) {cls[p+w]=0;queue[count++]=p+w}
    }
    if(count < Math.max(8,n*0.00012) || count>n*0.035 || !loX || !loY || hiX===w-1 || hiY===h-1) continue
    if(count < (hiX-loX+1)*(hiY-loY+1)*0.25) continue
    const cx=sx/count,cy=sy/count
    // Saturated gold, ruby or emerald may share a dot's hue. The printed
    // dots are surrounded by a blue annulus; colored stones usually are not.
    let surrounding=0
    for(let a=0;a<12;a++) {
      const t=a*Math.PI/6
      const x=Math.round(cx+Math.cos(t)*(hiX-loX+1)*.88)
      const y=Math.round(cy+Math.sin(t)*(hiY-loY+1)*.88)
      if(x<0||y<0||x>=w||y>=h) continue
      const k=4*(x+w*y)
      if(data[k+2]-data[k]>32 && data[k+2]-data[k+1]>12) surrounding++
    }
    if(surrounding<4) continue
    options[label-1].push({x:cx,y:cy,count,surrounding})
  }
  if(options.some(list=>!list.length)) return null
  for(const list of options) {
    list.sort((a,b)=>b.surrounding-a.surrounding||b.count-a.count)
    list.length=Math.min(list.length,4)
  }
  let selected=null,best=Infinity
  for(const one of options[0]) for(const two of options[1])
    for(const three of options[2]) for(const four of options[3]) {
      const points=[one,two,three,four]
      let error=0
      for(let i=0;i<4;i++) {
        const a=points[i],b=points[(i+1)%4],c=points[(i+3)%4]
        const det=(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x)
        if(det<n*.016||a.count/det<.002||a.count/det>.054) {error=Infinity;break}
        const expected=Math.PI*1.8**2/28**2
        error+=Math.abs(Math.log(a.count/(det*expected)))+(12-a.surrounding)*.07
      }
      if(error<best) {best=error;selected=points}
    }
  return selected
}

function solve(A) {
  for(let col=0;col<8;col++) {
    let k=col
    for(let j=col+1;j<8;j++) if(Math.abs(A[j][col])>Math.abs(A[k][col])) k=j
    const t=A[col]; A[col]=A[k]; A[k]=t
    const d=A[col][col]
    if(Math.abs(d)<1e-10) return null
    for(let j=col;j<=8;j++) A[col][j]/=d
    for(let i=0;i<8;i++) if(i!==col) {
      const v=A[i][col]
      for(let j=col;j<=8;j++) A[i][j]-=A[col][j]*v
    }
  }
  return A.map(row=>row[8])
}
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const norm=a=>Math.sqrt(dot(a,a))

export function detectCard(image, focalPx) {
  const pts=findDots(image)
  if(!pts) return null
  const cx=(image.width-1)/2, cy=(image.height-1)/2
  const A=[]
  for(let i=0;i<4;i++) {
    const [x,z]=dots[i],u=pts[i].x-cx,v=pts[i].y-cy
    A.push([x,z,1,0,0,0,-x*u,-z*u,u],[0,0,0,x,z,1,-x*v,-z*v,v])
  }
  const h=solve(A)
  if(!h) return null
  // Fit square pixels from equal norm and orthogonality of K^-1 H columns.
  const [a,b,c,d,e,g,j,k]=h
  const aa=a*a+d*d-b*b-e*e, bb=j*j-k*k, cc=2*(a*b+d*e), dd=2*j*k
  const f2=-(aa*bb+cc*dd)/(bb*bb+dd*dd)
  const dim=Math.max(image.width,image.height)
  const inferred=Math.sqrt(f2)
  const f=focalPx || (inferred>0.37*dim && inferred<8*dim ? inferred : dim*1.2)
  const rx=[a/f,d/f,j],rz=[b/f,e/f,k],t=[c/f,g/f,1]
  const l=(norm(rx)+norm(rz))*0.5
  if(Math.abs(dot(rx,rz))/(l*l)>0.18 || Math.abs(norm(rx)-norm(rz))/l>0.18) return null
  const ry=cross(rz,rx).map(v=>v/l)
  const pos=[rx,ry,rz].map(axis=>-dot(t,axis)/(l*l))
  if(pos[1]<2 || pos[1]>1500) return null
  const projection=[
    a+cx*j, f*ry[0]+cx*ry[2], b+cx*k,c+cx,
    d+cy*j, f*ry[1]+cy*ry[2], e+cy*k,g+cy,
    j,ry[2],k,1
  ]
  return {
    projection, points:pts, focalPx:f, position:pos,
    azimuth:Math.atan2(pos[0],pos[2]),
    elevation:Math.atan2(pos[1],Math.hypot(pos[0],pos[2])),
    pxPerMM:f*l
  }
}
