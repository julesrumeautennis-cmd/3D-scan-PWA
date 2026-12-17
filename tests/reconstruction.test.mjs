import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3, BoxGeometry, Mesh, MeshStandardMaterial, TorusGeometry, Vector3} from 'three'
import {makeDemoFrames} from '../src/recon-demo.js'
import {detectCard,estimateSubject,reconstruct} from '../src/reconstruct.js'
import {createSample} from '../src/jewels.js'

const near=(a,b,tolerance)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b} ± ${tolerance}`)
const fixture=makeDemoFrames({size:256,count:20})

test('metric pose is recovered from pixels including tilted and inverted cards',()=>{
  for(const {image,azimuth,elevation} of fixture) {
    const c=detectCard(image)
    assert.ok(c)
    near(Math.sin(c.azimuth-azimuth),0,.018)
    near(Math.cos(c.azimuth-azimuth),1,.018)
    near(c.elevation,elevation,.05)
    near(c.focalPx,1.8*image.width,25)
    const s=estimateSubject(image)
    assert.equal(s.visible,true)
    assert.equal(s.clipped,false)
    near(s.width,20.9*1.8/92,.035)
    near(s.centerX,.5,.03)
  }
})

function checkMesh(g) {
  let volume=0
  const sides=new Map(),p=g.attributes.position
  assert.ok(g.index.count>1000)
  for(let i=0;i<g.index.count;i+=3) {
    const tri=g.index.array.slice(i,i+3)
    const [a,b,c]=Array.from(tri,id=>new Vector3().fromBufferAttribute(p,id))
    volume+=a.dot(b.cross(c))/6
    for(let j=0;j<3;j++) {
      const u=tri[j],v=tri[(j+1)%3],key=Math.min(u,v)*p.count+Math.max(u,v)
      sides.set(key,(sides.get(key)||0)+1)
    }
  }
  assert.ok([...sides.values()].every(x=>x===2),'Boundary or non-manifold edge')
  assert.ok(volume>0,'Outward winding must give positive volume')
  return volume
}

test('metric hull retains the aperture, has outward winding and ignores incorrect free angles/width',async()=>{
  const unposed=fixture.map(({image})=>({image,azimuth:0,elevation:0}))
  const progress=[]
  const {geometry:g,diagnostics:d}=await reconstruct(unposed,{diameterMM:70,resolution:108,onProgress:x=>progress.push(x)})
  assert.ok(d.calibrated)
  assert.ok(progress.every((v,i)=>!i||v>=progress[i-1]))
  assert.equal(progress.at(-1),1)
  assert.equal(d.framesUsed,fixture.length)
  assert.ok(d.detail.silhouetteIoU>.9)
  assert.ok(d.coverageDegrees>=315)
  near(d.dimensionsMM[0],20.9,.25)
  near(d.dimensionsMM[1],2.9,.65)
  near(d.dimensionsMM[2],20.9,.25)
  const p=g.attributes.position
  let innerRadius=Infinity
  for(let i=0;i<p.count;i++) innerRadius=Math.min(innerRadius,Math.hypot(p.getX(i),p.getZ(i)))
  near(innerRadius,9-1.45,.45)
  near(checkMesh(g),2*Math.PI**2*9*1.45**2,60)
  assert.ok(d.projections.every(p=>p.matrix.length===12&&p.matrix.every(Number.isFinite)))
})

test('solitaire shape responds to real pixel changes, including the asymmetric crown',async()=>{
  const object=createSample({flat:true})
  const size=new Box3().setFromObject(object).getSize(new Vector3())
  const frames=makeDemoFrames({object})
  const {geometry,diagnostics:d}=await reconstruct(frames,{resolution:120})
  assert.ok(d.calibrated)
  checkMesh(geometry)
  for(const [i,mm] of size.toArray().entries()) near(d.dimensionsMM[i],mm,.55)
  assert.ok(d.dimensionsMM[2]-d.dimensionsMM[0]>3)
  assert.ok(d.framesUsed>=18)
  const first=d.projections[0].matrix,vertex=[0,0,-size.z*.5]
  const at=i=>first[i]*vertex[0]+first[i+1]*vertex[1]+first[i+2]*vertex[2]+first[i+3]
  near(at(0)/at(8),143.5,2)
  assert.ok(at(4)/at(8)<125,'The crown projects toward the far side of the table')
})

test('plain-background ring follows entered outer width and is marked approximate',async()=>{
  const object=new Mesh(new TorusGeometry(9,1.45,20,70),new MeshStandardMaterial({color:0xc4c4c4}))
  object.rotation.x=-Math.PI/2
  object.position.y=1.45
  const frames=makeDemoFrames({card:false,count:20,size:224,object})
  const {diagnostics:d}=await reconstruct(frames,{diameterMM:24,resolution:84})
  assert.equal(d.calibrated,false)
  near(d.dimensionsMM[0],24,.7)
  near(d.dimensionsMM[2],24,.7)
  assert.ok(d.warnings.some(x=>x.includes('approximate')))
})

test('rejects empty and degenerate captures without returning invented geometry',async()=>{
  const image={data:new Uint8ClampedArray(192*192*4).fill(255),width:192,height:192}
  assert.equal(estimateSubject(image).visible,false)
  assert.equal(detectCard(image),null)
  await assert.rejects(reconstruct(Array(8).fill({image})),/isolate/)
  await assert.rejects(reconstruct(Array(10).fill(fixture[0])),/orbit/)
  const still=makeDemoFrames({card:false,count:1})[0]
  await assert.rejects(reconstruct(Array(8).fill(still)),/never changed/)
  await assert.rejects(reconstruct(fixture.slice(0,2)),/five/)
  await assert.rejects(reconstruct(fixture,{signal:AbortSignal.abort()}),{name:'AbortError'})
})

test('consistent surface marks survive projection while single-frame flashes are discarded',async()=>{
  const frames=makeDemoFrames({count:20,size:288})
  for(let i=0;i<frames.length;i++) {
    const {image}=frames[i], matrix=detectCard(image).projection
    for(const X of [9,-9]) {
      if(X<0&&i!==12) continue
      const evalRow=j=>matrix[j]*X+matrix[j+1]*2.9+matrix[j+3]
      const u=evalRow(0)/evalRow(8),v=evalRow(4)/evalRow(8)
      for(let y=Math.floor(v)-2;y<=v+2;y++) for(let x=Math.floor(u)-2;x<=u+2;x++) {
        if((u-x)**2+(v-y)**2>3) continue
        const p=4*(y*image.width+x)
        image.data[p]=image.data[p+1]=image.data[p+2]=14
      }
    }
  }
  const {geometry,diagnostics}=await reconstruct(frames,{resolution:140})
  const {color,position}=geometry.attributes
  assert.equal(color.count,position.count)
  assert.ok(diagnostics.detail.observedFraction>.3)
  const shade=[1,1]
  for(let i=0;i<position.count;i++) {
    const x=position.getX(i)
    if(Math.abs(Math.abs(x)-9)>.4 || position.getY(i)<1 || Math.abs(position.getZ(i))>.4) continue
    shade[x<0?0:1]=Math.min(shade[x<0?0:1],color.getX(i))
  }
  assert.ok(shade[1]<.9 && shade[0]>shade[1]+.09,`Unexpected projection ${shade}`)
  const {geometry:plain}=await reconstruct(frames,{resolution:70,details:false})
  assert.equal(plain.attributes.color,undefined)
})

test('calibrated reconstruction also follows a solid rectangular pendant with measured height under exposure shifts',async()=>{
  const object=new Mesh(new BoxGeometry(12,3.5,20),new MeshStandardMaterial({color:0xabc5bb}))
  object.position.y=1.75
  const frames=makeDemoFrames({object,count:24,size:260})
  for(let i=0;i<frames.length;i++) {
    const {data}=frames[i].image
    for(let j=0;j<data.length;j+=4) {
      const exposure=.72+.23*Math.sin(i*.7)
      for(let c=0;c<3;c++) data[j+c]=data[j+c]*exposure+5+((j*3+c*i)%7)
    }
  }
  const {diagnostics:d}=await reconstruct(frames,{resolution:108,heightMM:3.5})
  assert.ok(d.calibrated)
  near(d.dimensionsMM[0],12,.7)
  near(d.dimensionsMM[1],3.5,.75)
  near(d.dimensionsMM[2],20,.7)
  assert.ok(d.detail.silhouetteIoU>.84)
})
