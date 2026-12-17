import test from 'node:test'
import assert from 'node:assert/strict'
import {analyzeBand} from '../src/band-fit.js'
import {makeDemoFrames} from '../src/recon-demo.js'
import {createSample} from '../src/jewels.js'

// Orthographic fixture with independent analytic intersections. Returns RGBA
// pixels alone, with no marker, segmentation, depth, camera or shape metadata.
function syntheticBand({ratio=.8,heightRatio=.31,solid=false,decorated=true}={}) {
  return Array.from({length:10},(_,index)=>{
    const w=300,h=300, data=new Uint8ClampedArray(w*h*4)
    const cx=145+28*Math.sin(index*.98),cy=137+30*Math.cos(index*.71)
    const r=59+index*2, a=r*ratio
    const elevation=.57+index*.035, sine=Math.sin(elevation)
    const height=heightRatio*2*r*Math.cos(elevation)
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      const u=x-cx, v=y-cy+height/2
      const inner=Math.sqrt(Math.max(0,a*a-u*u))*sine
      const outer=Math.sqrt(Math.max(0,r*r-u*u))*sine
      let light=181
      if(Math.abs(u)<r&&v>=-outer&&v<=outer+height) {
        light=161
        if(v>=outer) {
          const angle=Math.asin(u/r)+index*.21
          light=decorated && Math.cos(angle*45)>0 && v>outer+height*.18 && v<outer+height*.8 ? 94:22
        } else if(!solid&&Math.abs(u)<a&&v>-inner&&v<inner) {
          light=v<-inner+height?57:170
        }
      }
      data.set([light,light,light,255],4*(y*w+x))
    }
    return {image:{width:w,height:h,data}}
  })
}

test('wide-band fit estimates a physical profile from only shadow, aperture and face contours',()=>{
  const frames=syntheticBand()
  const d=analyzeBand(frames,21)
  assert.ok(d)
  assert.ok(Math.abs(d.innerMM-16.8)<1,String(d.innerMM))
  assert.ok(Math.abs(d.heightMM-6.51)<1,String(d.heightMM))
  assert.ok(d.views.length>=5)
  assert.ok(d.confidence>.5&&d.confidence<1)
  for(const view of d.views) {
    assert.ok(view.frontY>view.cy)
    assert.ok(view.faceHeightPx>0&&view.faceHeightPx<=view.heightPx)
    assert.ok(view.innerRadius<view.radius)
    assert.ok(Number.isFinite(view.elevation))
  }
  const larger=analyzeBand(frames,42)
  assert.equal(larger.innerMM,d.innerMM*2)
  assert.equal(larger.heightMM,d.heightMM*2)
})

test('solid, plain, blank, calibrated solitaire and thin rings do not trigger decorative profile fitting',()=>{
  assert.equal(analyzeBand(syntheticBand({solid:true}),21),null)
  assert.equal(analyzeBand(syntheticBand({decorated:false}),21),null)
  assert.equal(analyzeBand(syntheticBand({heightRatio:.075}),21),null)
  assert.equal(analyzeBand(makeDemoFrames({object:createSample({flat:true})}),21),null)
  assert.equal(analyzeBand(makeDemoFrames({card:false}),21),null)
  const blank={image:{data:new Uint8ClampedArray(96*96*4).fill(190),width:96,height:96}}
  assert.equal(analyzeBand(Array(5).fill(blank),21),null)
  assert.equal(analyzeBand([],21),null)
})
