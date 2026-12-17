import {test} from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {randomBytes,randomUUID} from 'node:crypto'
import {serveRender,receiveRender} from '../src/bridge.js'

function pairKey(){return randomUUID()+'.'+randomBytes(32).toString('base64url')}
function channels(tamper=false){
  const a=new EventEmitter(), b=new EventEmitter()
  const packets=[]
  for(const [from,to] of [[a,b],[b,a]]) {
    from.open=true
    from.close=()=>{if(!from.open)return;from.open=to.open=false;from.emit('close');to.emit('close')}
    from.send=bytes=>{
      const data=bytes.slice(0)
      if(tamper&&packets.length===4)new Uint8Array(data)[0]^=1
      packets.push(Buffer.from(data))
      queueMicrotask(()=>to.emit('data',data))
    }
  }
  return {a,b,packets}
}
test('Encrypted pairing streams a multi-window model and four files in sequence',async()=>{
  const {a,b,packets}=channels()
  const secret=pairKey()
  const glb=new Uint8Array(randomBytes(1080000)).buffer
  const files={'macro.png':glb,'studio.blend':glb,'polished.glb':glb,'report.json':new TextEncoder().encode('A unique private report').buffer}
  const [results]=await Promise.all([
    receiveRender(a,secret,glb),
    serveRender(b,secret,async(bytes,notify)=>{
      assert.deepEqual(bytes,glb)
      await notify('Rendering')
      return async name=>files[name]
    }),
  ])
  assert.deepEqual(results,files)
  const wire=Buffer.concat(packets)
  assert.equal(wire.includes(Buffer.from(files['report.json'])),false)
  assert.equal(wire.includes(Buffer.from(glb).subarray(0,40)),false)
})
for(const reason of ['modified packet','wrong secret'])test('Refuse a '+reason+' before rendering',async()=>{
  const {a,b}=channels(reason==='modified packet')
  const pair=pairKey()
  let invoked=false
  const results=await Promise.allSettled([
    receiveRender(a,pair,new Uint8Array(99).buffer).finally(()=>a.close()),
    serveRender(b,reason==='wrong secret'?pairKey():pair,async()=>{invoked=true}).finally(()=>b.close()),
  ])
  assert.equal(invoked,false)
  assert.equal(results[0].status,'rejected')
  assert.equal(results[1].status,'rejected')
})
