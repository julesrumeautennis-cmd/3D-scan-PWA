import test from 'node:test'
import assert from 'node:assert/strict'
import handler,{validPlan} from '../api/supervise.js'
const plan={decision:'reconstruct',reason:'Ready',stones:[{stone:'diamond',cut:'round',x:.3,y:.6,width:.2,confidence:.8}],metal:'silver'}
test('supervision rejects out-of-frame placement and unknown settings',()=>{
 assert.ok(validPlan(plan))
 assert.ok(!validPlan({...plan,metal:'unknown'}))
 assert.ok(!validPlan({...plan,stones:[{...plan.stones[0],x:2}]}))
})
test('public endpoint never spends without the studio pass',async t=>{
 const token='a'.repeat(32)
 process.env.ARTEFAX_ACCESS_TOKEN=token
 process.env.OPENAI_API_KEY='test-key'
 const res={writeHead(s){this.s=s},end(s){this.data=JSON.parse(s)}}
 const req={method:'POST',headers:{},body:{phase:'plan',images:Array(2).fill('data:image/jpeg;base64,/9j/abc')}}
 const m=t.mock.method(globalThis,'fetch',async(url,{body})=>{
  assert.equal(JSON.parse(body).model,'gpt-6.3-astra')
  return Response.json({output:[{content:[{type:'output_text',text:JSON.stringify(plan)}]}]})
 })
 await handler(req,res);assert.equal(res.s,401);assert.equal(m.mock.callCount(),0)
 req.headers.authorization='Bearer '+token
 await handler(req,res);assert.equal(res.s,200);assert.equal(res.data.metal,'silver')
 req.body.images[0]='https://example.org'
 await handler(req,res);assert.equal(res.s,400);assert.equal(m.mock.callCount(),1)
})
