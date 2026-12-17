import assert from 'node:assert/strict'
import test from 'node:test'
import {BoxGeometry,Mesh,Group,Vector3} from 'three'
import {finishGeometry} from '../src/finish.js'
import {createSample,encodeGLB,importGLB,metalMaterial} from '../src/jewels.js'
import {makeDemoFrames} from '../src/recon-demo.js'
import {reconstruct} from '../src/reconstruct.js'

// The synthetic plain band is generated from a torus of major radius 9 mm.
// The fitter sees only the pixel reconstruction. Its inputs contain no
// ground-truth profile, radius, or segmentation data.
function meanAngularError(geometry){
  const {position:p,normal:n}=geometry.attributes
  let error=0
  for(let i=0;i<p.count;i++){
    const x=p.getX(i),z=p.getZ(i),r=Math.hypot(x,z)
    const ideal=new Vector3(x*(1-9/r),p.getY(i),z*(1-9/r)).normalize()
    const normal=new Vector3().fromBufferAttribute(n,i)
    assert.ok(Math.abs(normal.length()-1)<.00001)
    error+=Math.acos(Math.max(-1,Math.min(1,ideal.dot(normal))))
  }
  return error/p.count
}

test('polished band normals approach the known surface without moving the measured mesh',async()=>{
  const {geometry:g}=await reconstruct(makeDemoFrames(),{resolution:152})
  const {position,normal,color}=g.attributes
  const xyz=position.array.slice(),idx=g.index.array.slice(),raw=normal.array.slice(),detail=color.array.slice()
  const before=meanAngularError(g)
  assert.equal(finishGeometry(g,.5),g)
  const middle=meanAngularError(g)
  finishGeometry(g)
  const after=meanAngularError(g)
  assert.ok(after<before*.7 && after<middle && middle<before,JSON.stringify({before,middle,after}))
  assert.deepEqual(position.array,xyz)
  assert.deepEqual(g.index.array,idx)
  assert.deepEqual(color.array,detail)
  const polished=normal.array.slice()
  finishGeometry(g,0)
  assert.deepEqual(normal.array,raw)
  finishGeometry(g)
  assert.deepEqual(normal.array,polished)
  const model=new Group()
  model.add(new Mesh(g,metalMaterial()))
  const reopened=(await importGLB(await encodeGLB(model))).children[0].geometry
  assert.deepEqual(reopened.attributes.normal.array,polished)
  finishGeometry(reopened,0)
  // glTF retains the finished NORMAL. Rebuilding the raw normals after
  // re-centering the mesh has single-precision round-off.
  assert.ok(reopened.attributes.normal.array.every((v,i)=>Math.abs(v-raw[i])<.00001))
})

test('reconstructed solitaire keeps the crown and directional marks, with fewer stray band reflections',async()=>{
  const object=createSample({flat:true})
  const {geometry:g}=await reconstruct(makeDemoFrames({object}),{resolution:132})
  const {position:p,normal:n}=g.attributes
  const before=p.array.slice(),bound=g.boundingBox.clone()
  // A circular shank has radial normals. Measure the magnitude of stray
  // circumferential components on the half furthest from the raised crown.
  function tangential(){
    let error=0
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),z=p.getZ(i)-2.22
      if(z>0)error+=Math.abs(x*n.getZ(i)-z*n.getX(i))/Math.hypot(x,z)
    }
    return error
  }
  const raw=tangential()
  finishGeometry(g)
  assert.ok(tangential()<raw*.4)
  assert.deepEqual(p.array,before)
  assert.ok(g.boundingBox.equals(bound))
  assert.ok(n.array.every(Number.isFinite))
  // Recessing or relocating a stone updates the positions and invalidates
  // previous shading. The new raw field must reflect those edits.
  p.setY(0,p.getY(0)+.15)
  p.needsUpdate=true
  finishGeometry(g,0)
  const copy=g.clone()
  copy.computeVertexNormals()
  assert.deepEqual(n.array,copy.attributes.normal.array)
})

test('hard-edged pendant stays planar, without rounded corners or cross-face diffusion',()=>{
  const g=new BoxGeometry(13,2,17,24,5,24)
  const raw=g.attributes.normal.array.slice()
  finishGeometry(g)
  assert.deepEqual(g.attributes.normal.array,raw)
})
