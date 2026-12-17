import { Vector3 } from 'three'
import {detectCard} from './recon-card.js'
import {segment, signedDistance} from './recon-mask.js'
import {keepBodies, surfaceNets} from './recon-surface.js'
import {projectDetail} from './recon-detail.js'
export {detectCard}
export {estimateSubject} from './recon-mask.js'

const TAU=Math.PI*2
const median=arr=>arr.sort((a,b)=>a-b)[arr.length>>1]
const delay=()=>new Promise(resolve=>setTimeout(resolve,0))
const check=signal=>{if(signal?.aborted) throw signal.reason||new DOMException('Scan cancelled','AbortError')}
const minViews=5

// The center of the through-hole is stabler than the outer silhouette of
// a solitaire. A crown can change the bounding-box center by 2–3 mm as it
// orbits. Seek opposing inner edges iteratively in two orthogonal directions.
function ringAnchor(m,w,h) {
  let x=Math.round(m.cx),y=Math.round(m.cy), left,right,top,bottom
  for(let i=0;i<4;i++) {
    if(m.mask[y*w+x]) return null
    left=right=x
    while(left>0&&!m.mask[y*w+left]) left--
    while(right<w-1&&!m.mask[y*w+right]) right++
    x=Math.round((left+right)/2)
    top=bottom=y
    while(top>0&&!m.mask[top*w+x]) top--
    while(bottom<h-1&&!m.mask[bottom*w+x]) bottom++
    y=Math.round((top+bottom)/2)
  }
  const width=right-left,height=bottom-top
  if(!left||!top||right===w-1||bottom===h-1||width<m.width*.42||height<m.height*.18||height>width*1.1) return null
  return {cx:(left+right)/2,cy:(top+bottom)/2,width,height}
}

function freeProjection(view,diameter,width,anchor) {
  const {azimuth:a,elevation:e,m}=view
  const ca=Math.cos(a),sa=Math.sin(a),ce=Math.cos(e),se=Math.sin(e)
  const k=width/diameter
  if(!anchor) return [ca*k,0,-sa*k,m.cx,se*sa*k,-ce*k,se*ca*k,m.cy,0,0,0,1]
  // Weak-perspective fallback for video without intrinsics, with first-order
  // perspective correction to account for the nearer edge of the ring.
  const f=Math.max(view.w,view.h)*1.6
  const cx=anchor.cx,cy=anchor.cy-anchor.width**2*.25*se*ce/f
  const x=-sa*ce*k/f,y=-se*k/f,z=-ca*ce*k/f
  return [ca*k+cx*x,cx*y,-sa*k+cx*z,cx,se*sa*k+cy*x,-ce*k+cy*y,se*ca*k+cy*z,cy,x,y,z,1]
}

function centeredProjection(m,center) {
  const p=m.slice()
  for(let i=0;i<12;i+=4) p[i+3]+=p[i]*center.x+p[i+1]*center.y+p[i+2]*center.z
  return p
}

function buildViews(candidates,calibrated,diameter) {
  const width=median(candidates.map(c=>c.m.width/c.w))
  const anchors=calibrated?[]:candidates.map(c=>ringAnchor(c.m,c.w,c.h))
  const ratios=anchors.map((a,i)=>a?candidates[i].m.width/a.width:null).filter(Boolean).sort((a,b)=>a-b)
  const useAnchor=ratios.length>=Math.max(minViews,candidates.length*.65)
  const ratio=ratios[Math.floor(ratios.length*.18)]
  const views=[]
  for(const [i,c] of candidates.entries()) {
    // Freehand mode assumes an approximately constant distance. Use a small
    // scale correction for camera drift without forcing every silhouette to
    // have the same width, which would destroy asymmetrical details.
    const relative=c.m.width/c.w/width
    if(!calibrated && (relative<.52||relative>1.85)) continue
    const anchor=useAnchor&&anchors[i]
    if(useAnchor&&!anchor) continue
    const adjusted=anchor?ratio*anchor.width:c.w*width*(.6+.4*relative)
    const matrix=calibrated?c.m.card.projection:freeProjection(c,diameter,adjusted,anchor)
    views.push({
      frameIndex:c.frameIndex, matrix,w:c.w,h:c.h,
      azimuth:calibrated?c.m.card.azimuth:c.azimuth,
      elevation:calibrated?c.m.card.elevation:c.elevation,
      pxPerMM:calibrated?c.m.card.pxPerMM:adjusted/diameter,
      distance:signedDistance(c.m.mask,c.w,c.h)
    })
  }
  return views
}

function carveSlice(grid,views,zIndex,sx,sy,step,origin,calibrated,heightMM) {
  const z=origin[2]+zIndex*step
  let p=zIndex*sx*sy
  const max=step*3
  for(let iy=0;iy<sy;iy++) {
    const y=origin[1]+iy*step
    for(let ix=0;ix<sx;ix++,p++) {
      if(ix===0||iy===0||ix===sx-1||iy===sy-1) {grid[p]=-max;continue}
      const x=origin[0]+ix*step
      let lowest=max,second=max,miss=0
      for(let k=0;k<views.length;k++) {
        const v=views[k], m=v.matrix
        const inv=1/(m[8]*x+m[9]*y+m[10]*z+m[11])
        const u=(m[0]*x+m[1]*y+m[2]*z+m[3])*inv
        const j=(m[4]*x+m[5]*y+m[6]*z+m[7])*inv
        let d=-max
        if(u>=1&&j>=1&&u<v.w-2&&j<v.h-2&&inv>0) {
          const col=u|0,row=j|0,base=col+row*v.w,a=u-col,b=j-row,s=v.distance
          d=((s[base]*(1-a)+s[base+1]*a)*(1-b)+(s[base+v.w]*(1-a)+s[base+v.w+1]*a)*b)/v.pxPerMM
        }
        if(d<lowest) {second=lowest;lowest=d}
        else if(d<second) second=d
        if(d<=-max&&++miss>1) break
      }
      // Robust silhouette intersection: at larger view counts one bad frame
      // may be a reflection or lost focus. Preserve the runner-up constraint.
      let value=views.length>=10?second:lowest
      if(calibrated && value>y) value=y
      if(heightMM) value=Math.min(value,calibrated?heightMM-y:heightMM*.5-Math.abs(y))
      grid[p]=Math.max(-max,value)
    }
  }
}

// Same coordinate convention as the scanner: world Y up, measured in mm;
// zero azimuth is the +Z view, +pi/2 the +X view; elevation above the table.
// A measured outer width is needed for uncalibrated guided video. Printed
// card mode instead recovers perspective, poses and scale from image pixels.
export async function reconstruct(frames,{diameterMM=21,onProgress=()=>{},resolution=120,details=true,heightMM,signal}={}) {
  if(!Array.isArray(frames)||frames.length<minViews) throw new Error('Capture at least five different views of the piece.')
  if(!Number.isFinite(diameterMM)||diameterMM<=0||diameterMM>1000) throw new Error('Enter a valid outer width in millimeters.')
  if(heightMM!=null && (!Number.isFinite(heightMM)||heightMM<=0||heightMM>1000)) throw new Error('Enter a valid height in millimeters.')
  if(!Number.isFinite(resolution)) throw new Error('Choose a valid reconstruction resolution.')
  check(signal)
  const candidates=[]
  for(let i=0;i<frames.length;i++) {
    const {image,azimuth,elevation}=frames[i]
    if(!image||!image.data||image.width<32||image.height<32||image.data.length!==image.width*image.height*4)
      throw new Error('This frame could not be decoded. Try a different video.')
    const m=segment(image)
    if(m&&!m.clipped&&m.width>=image.width*.08&&m.height>=image.height*.025) {
      candidates.push({m,frameIndex:i,w:image.width,h:image.height,azimuth:azimuth??i*TAU/frames.length,elevation:elevation??.65})
    }
    if(i%3===0) {onProgress(.23*(i+1)/frames.length,'Isolating the piece');await delay();check(signal)}
  }
  const withCard=candidates.filter(c=>c.m.card)
  const calibrated=withCard.length>=minViews
  if(!calibrated&&withCard.length) throw new Error('Keep all four printed dots visible in at least five views.')
  if(candidates.length<minViews) throw new Error('Could not isolate the piece. Use a plain contrasting background and keep the full outline visible.')
  if(!calibrated) {
    // A still image wrapped in a video is not a multi-view capture.
    const reference=candidates[0].m.mask
    if(candidates.every(c=>c.m.mask.length===reference.length&&c.m.mask.every((v,i)=>v===reference[i])))
      throw new Error('The outline never changed. Move around the piece and include a higher angle.')
  }
  onProgress(.24,'Aligning camera views')
  const views=buildViews(calibrated?withCard:candidates,calibrated,diameterMM)
  if(views.length<minViews) throw new Error('Keep a steadier distance and show the entire piece from more angles.')
  const angles=views.map(v=>(v.azimuth%TAU+TAU)%TAU).sort((a,b)=>a-b)
  const largestGap=Math.max(...angles.map((a,i)=>(angles[i+1]??angles[0]+TAU)-a))
  if(largestGap>TAU*.7) throw new Error('The camera covered too little of the piece. Complete a full orbit.')
  check(signal)
  const sx=Math.max(48,Math.min(240,Math.round(resolution))),sz=sx,sy=Math.ceil(sx*.76)
  const width=calibrated?31:diameterMM*1.57, step=width/(sx-1)
  const origin=[-width*.5,calibrated?-2*step:-step*(sy-1)*.5,-width*.5]
  const grid=new Float32Array(sx*sy*sz).fill(-step*3)
  for(let z=1;z<sz-1;z++) {
    carveSlice(grid,views,z,sx,sy,step,origin,calibrated,heightMM)
    if(z%6===0) {onProgress(.29+.43*z/sz,'Intersecting silhouettes');await delay();check(signal)}
  }
  onProgress(.73,'Removing disconnected noise')
  const {largest,retained}=keepBodies(grid,sx,sy)
  if(largest<grid.length*.0002) throw new Error('The views did not agree. Keep the piece still and move the camera slowly around it.')
  await delay();check(signal)
  onProgress(.76,'Extracting the surface')
  const geometry=surfaceNets(grid,sx,sy,sz,step,origin)
  const center=geometry.boundingBox.getCenter(new Vector3())
  const size=geometry.boundingBox.getSize(new Vector3())
  if(size.x>width*.975||size.z>width*.975||size.y>step*(sy-1)*.975)
    throw new Error('The reconstructed piece extends outside the scan area. Center a smaller piece and repeat the orbit.')
  const detail=details?await projectDetail(geometry,frames,views,step,async fraction=>{
    onProgress(.78+.21*fraction,'Checking surface detail across views')
    await delay();check(signal)
  }):null
  geometry.translate(-center.x,-center.y,-center.z)
  geometry.computeBoundingSphere()
  const diagnostics={
    method:calibrated?'Calibrated visual hull':'Guided visual hull',
    calibrated,detail,heightLimitMM:heightMM??null,scaleSource:calibrated?'Printed card':'User-supplied outer width',
    framesUsed:views.length,framesRejected:frames.length-views.length,
    coverageDegrees:Math.round(360*(1-largestGap/TAU)),voxelMM:step,
    dimensionsMM:size.toArray(),triangles:geometry.index.count/3,volumeMM3:retained*step**3,
    projections:views.map(v=>({frameIndex:v.frameIndex,matrix:centeredProjection(v.matrix,center),azimuth:v.azimuth,elevation:v.elevation})),
    warnings:[
      ...(!calibrated?['Camera poses and scale are approximate. Verify with a known measurement.']:[]),
      ...(detail&&detail.silhouetteIoU<.7?['The model does not closely match every outline. Try a steadier orbit or use the printed card.']:[]),
      ...(largestGap>Math.PI*.5?['Some angles are missing. Inspect the uncovered side.']:[]),
      'A silhouette reconstruction cannot recover hidden surfaces or engraved details that never change the outline.'
    ]
  }
  onProgress(1,'Surface ready')
  return {geometry,diagnostics}
}
