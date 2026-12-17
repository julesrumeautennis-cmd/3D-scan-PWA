import {estimateSubject} from './reconstruct.js'
export const sectors=16, tau=2*Math.PI
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))

// A timed orbit only supplies an angle prior. Calibrated images replace it
// with the independently measured pose before any surface is reconstructed.
export function orbitPose(index,total,passes=2) {
  const turn=index/total*passes
  return {azimuth:(turn%1)*tau,elevation:passes===1?.78:turn<1?.58:1.08}
}
export function poseSector({azimuth,elevation}) {
  const col=(Math.round(azimuth/tau*sectors)%sectors+sectors)%sectors
  return (elevation>.85?sectors:0)+col
}
export function coverage(bins) {
  let low=0,high=0
  for(let i=0;i<sectors;i++) {
    if(bins[i]) low++
    if(bins[sectors+i]) high++
  }
  return {low,high,count:low+high,complete:Math.min(low,high)>=sectors-1}
}

export function inspectFrame(image,previous) {
  const {data,width:w,height:h}=image
  const region=estimateSubject(image)
  const gray=new Uint8Array(w*h)
  let movement=0
  for(let i=0;i<w*h;i++) {
    gray[i]=(data[i*4]*54+data[i*4+1]*183+data[i*4+2]*19)>>8
    if(previous) movement+=Math.abs(gray[i]-previous[i])
  }
  movement/=w*h
  const cx=region.centerX*w,cy=region.centerY*h
  const rx=clamp(region.width*.54,.18,.47)*w,ry=clamp(region.height*.55,.15,.47)*h
  let exposure=0,sharpness=0,n=0
  for(let y=Math.max(1,Math.floor(cy-ry));y<Math.min(h-1,cy+ry);y++)
    for(let x=Math.max(1,Math.floor(cx-rx));x<Math.min(w-1,cx+rx);x++) {
      const j=y*w+x
      exposure+=gray[j]
      const lap=4*gray[j]-gray[j-1]-gray[j+1]-gray[j-w]-gray[j+w]
      sharpness+=Math.min(40000,lap*lap)
      n++
    }
  exposure/=Math.max(1,n)
  sharpness/=Math.max(1,n)
  const light=exposure>19 && exposure<247,sharp=sharpness>27,stable=movement<24
  const card=region.card
  const size=Math.max(region.width,region.height)
  const centered=Math.abs(region.centerX-.5)<.22&&Math.abs(region.centerY-.5)<.22
  const near=size>(card?.08:.20)
  const fits=size<.85&&!region.clipped
  const distance=region.visible&&near&&fits&&centered
  const cue=!light?(exposure<20?'Add soft, even light.':'Reduce glare or use a darker surface.'):
    !region.visible?'Center the piece against a contrasting surface.':
    !fits?'Move back until the whole piece fits.':
    !centered?'Bring the piece back to the center.':
    !near?'Move closer to the piece.':
    !stable?'Slow down and hold steady.':
    !sharp?'Hold the camera still to focus.':''
  return {gray,card,light,sharp,stable,distance,exposure,sharpness,movement,region,cue,ready:!cue}
}

export function cropFrame(video,ctx,size,zoom=1) {
  const w=video.videoWidth,h=video.videoHeight,side=Math.min(w,h)/zoom
  if(!side) throw new Error('Waiting for the camera to start.')
  ctx.drawImage(video,(w-side)/2,(h-side)/2,side,side,0,0,size,size)
  return ctx.getImageData(0,0,size,size)
}
