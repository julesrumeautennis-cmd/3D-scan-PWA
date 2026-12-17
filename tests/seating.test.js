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
