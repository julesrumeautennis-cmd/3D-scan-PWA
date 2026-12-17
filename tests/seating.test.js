import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Group,Mesh,BoxGeometry} from 'three'
import {applyPlan,findSeat} from '../src/seating.js'
import {metalMaterial} from '../src/jewels.js'
test('reprojecting Astra candidates requires a surface hit and filters duplicate reflections',()=>{
 const base=new Mesh(new BoxGeometry(10,10,6),metalMaterial())
 base.userData.type='metal'
 const model=new Group();model.add(base)
 const pose={matrix:[10,0,0,150,0,-10,0,150,0,0,0,1],azimuth:0,elevation:0}
 const seat=findSeat(base,pose,161,145)
 assert.ok(Math.abs(seat.point.x-1.1)<.01)
 assert.equal(seat.point.z,3)
 assert.equal(seat.pxPerMM,10)
 const gem={x:.5,y:.5,confidence:.95,width:.10,stone:'diamond',cut:'round'}
 const plan={metal:'silver',stones:[gem,gem,{...gem,x:.98},{...gem,x:.6,confidence:.3}]}
 assert.equal(applyPlan(model,plan,pose,300,300),1)
 assert.equal(model.children[1].userData.widthMM,3)
 assert.equal(base.userData.metal,'silver')
})
import {crownFit,suggestCenter,rankReferences} from '../src/seating.js'
import {makeDemoFrames} from '../src/recon-demo.js'
import {createSample} from '../src/jewels.js'
import {reconstruct} from '../src/reconstruct.js'
test('one raised setting fits the visible crown, not a simple band',async()=>{
 const band=await reconstruct(makeDemoFrames(),{resolution:90})
 assert.equal(crownFit(band.geometry),null)
 const scan=await reconstruct(makeDemoFrames({object:createSample({flat:true})}))
 const fit=crownFit(scan.geometry)
 assert.ok(fit&&Math.abs(fit.width-7)<.5)
 const refs=rankReferences(scan.diagnostics,fit)
 assert.equal(refs[0],6)
 const group=new Group()
 group.add(new Mesh(scan.geometry,metalMaterial()))
 const gem=suggestCenter(group,fit)
 assert.ok(gem.userData.socket)
 assert.ok(group.children[0].geometry.attributes._unseated)
})
