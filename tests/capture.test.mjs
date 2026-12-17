import {test} from 'node:test'
import assert from 'node:assert/strict'
import {makeDemoFrames} from '../src/recon-demo.js'
import {cropFrame,inspectFrame,poseSector,coverage,orbitPose} from '../src/capture-core.js'

test('card poses populate separate low and high orbit sectors, including wrapped azimuth',()=>{
  const frames=makeDemoFrames({count:32,size:192})
  const bins=[]
  for(const [index,{image}] of frames.entries()) {
    const q=inspectFrame(image)
    assert.equal(q.ready,true)
    assert.ok(q.card)
    assert.equal(poseSector(q.card),index)
    assert.equal(poseSector(orbitPose(index,32,2)),index)
    bins[poseSector(q.card)]=q
  }
  assert.deepEqual(coverage(bins),{low:16,high:16,count:32,complete:true})
  assert.equal(poseSector({azimuth:-Math.PI/2,elevation:.2}),12)
  assert.equal(poseSector({azimuth:2*Math.PI,elevation:.2}),0)
  assert.equal(orbitPose(12,24,1).azimuth,Math.PI)
})

test('camera feedback detects low exposure, empty field, excessive motion and optical blur',()=>{
  const image={data:new Uint8ClampedArray(192*192*4),width:192,height:192}
  assert.equal(inspectFrame(image).light,false)
  image.data.fill(145)
  assert.equal(inspectFrame(image).distance,false)
  image.data.fill(255)
  assert.match(inspectFrame(image).cue,/glare/)
  const sample=makeDemoFrames({count:2,size:192})[0]
  assert.equal(inspectFrame(sample.image,new Uint8Array(192**2)).stable,false)
  for(let y=0;y<192;y++) for(let x=0;x<192;x++) {
    const value=210-115*Math.exp(-((Math.hypot(x-96,y-96)-40)**2)/95)
    const p=4*(192*y+x)
    image.data[p]=image.data[p+1]=image.data[p+2]=value
  }
  const q=inspectFrame(image)
  assert.equal(q.distance,true)
  assert.equal(q.sharp,false)
  assert.match(q.cue,/focus/)
})

test('capture crop exactly follows phone portrait, landscape and digital framing',()=>{
  const video={videoWidth:1080,videoHeight:1920}
  const ctx={
    drawImage(...args){this.args=args},
    getImageData(...args){return args}
  }
  assert.deepEqual(cropFrame(video,ctx,192),[0,0,192,192])
  assert.deepEqual(ctx.args,[video,0,420,1080,1080,0,0,192,192])
  video.videoWidth=1920;video.videoHeight=1080
  cropFrame(video,ctx,512,2)
  assert.deepEqual(ctx.args,[video,690,270,540,540,0,0,512,512])
})
