// Only random peer IDs and WebRTC negotiation go to the signaling provider.
// Application frames are independently authenticated inside the DTLS channel.
const utf = new TextEncoder()
const decode = new TextDecoder('utf-8', {fatal:true})
const CHUNK = 15 * 1024
const WINDOW = 32
const INPUT = 64 * 1024 * 1024
const OUTPUT = 384 * 1024 * 1024
const files = ['macro.png','polished.glb','report.json','studio.blend']
const sleep = ms => new Promise(done => setTimeout(done, ms))
function check(value, message = 'Invalid studio transfer.') {
  if (!value) throw Error(message)
}
function unpack(pair) {
  check(/^[a-zA-Z0-9-]{8,80}\.[A-Za-z0-9_-]{43}$/.test(pair), 'Scan a new pairing code on your desktop.')
  const [peerId, text] = pair.split('.')
  const secret = Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')+'='), c=>c.charCodeAt(0))
  return {peerId, secret}
}

export async function startPeer(peerId,signal) {
  signal?.throwIfAborted()
  const {Peer} = await import('peerjs')
  // Explicit STUN-only configuration avoids a shared TURN relay. If the two
  // networks cannot connect, the operator can use a private HTTPS worker.
  const peer = new Peer(peerId || crypto.randomUUID(), {
    debug:0, secure:true,
    config:{iceServers:[{urls:'stun:stun.l.google.com:19302'}]},
  })
  return new Promise((resolve,reject)=>{
    const fail=()=>{
      signal?.removeEventListener('abort',fail)
      clearTimeout(timer)
      peer.destroy()
      reject(Error('Could not reach the pairing service. Check your network and retry.'))
    }
    const timer=setTimeout(fail,20000)
    signal?.addEventListener('abort',fail,{once:true})
    if(signal?.aborted) return fail()
    peer.once('error',fail)
    peer.once('open',()=>{
      clearTimeout(timer)
      signal?.removeEventListener('abort',fail)
      peer.off('error',fail)
      resolve(peer)
    })
  })
}

async function secureChannel(conn, secret, desktop) {
  const queue = []
  let waiter, stopped
  const stop = (error=Error('Desktop disconnected. Keep both screens open and retry.'))=>{
    stopped = error
    waiter?.reject(error)
    waiter = null
  }
  conn.on('close',()=>stop())
  conn.on('error',()=>stop())
  conn.on('data',data=>{
    if (stopped) return
    if (!(data instanceof ArrayBuffer) || data.byteLength > CHUNK + 16 || queue.length > WINDOW + 4) {
      stop(Error('Invalid studio packet.'))
      conn.close()
    } else if (waiter) {
      waiter.resolve(data)
      waiter = null
    } else queue.push(data)
  })
  const receive = async(timeout=60000)=>{
    if (stopped) throw stopped
    if (queue.length) return queue.shift()
    let timer
    try {
      return await new Promise((resolve,reject)=>{
        waiter = {resolve,reject}
        timer = setTimeout(()=>stop(Error('Studio timed out. Check your network and keep both screens open.')),timeout)
      })
    } finally { clearTimeout(timer) }
  }
  const start = Date.now()
  while (!conn.open) {
    if (stopped) throw stopped
    check(Date.now()-start < 20000,'Desktop unavailable. Check the pairing code and try the same Wi-Fi.')
    await sleep(25)
  }
  // Both parties supply a fresh random challenge. An intercepted transcript
  // cannot start a job in a new session, even under the same QR code.
  const mine = crypto.getRandomValues(new Uint8Array(32))
  conn.send(mine.buffer)
  const theirs = new Uint8Array(await receive(12000))
  check(theirs.length === 32)
  const salt = new Uint8Array(desktop ? [...mine,...theirs] : [...theirs,...mine])
  const master = await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveKey'])
  const key = await crypto.subtle.deriveKey({
    name:'HKDF', hash:'SHA-256', salt, info:utf.encode('artefax-render/v1'),
  }, master, {name:'AES-GCM',length:256}, false, ['encrypt','decrypt'])
  let sent=0, received=0
  function packet(outgoing) {
    const iv=new Uint8Array(12)
    iv[0]=desktop===outgoing?1:0
    new DataView(iv.buffer).setUint32(8,outgoing?sent++:received++)
    return {name:'AES-GCM',iv}
  }
  async function send(bytes) {
    if (stopped) throw stopped
    check(bytes.byteLength > 0 && bytes.byteLength <= CHUNK)
    conn.send(await crypto.subtle.encrypt(packet(true),key,bytes))
  }
  async function read() {
    const data=await receive()
    try {return new Uint8Array(await crypto.subtle.decrypt(packet(false),key,data))}
    catch {throw Error('Pairing verification failed. Scan a new code.')}
  }
  const tell = msg=>send(utf.encode(JSON.stringify(msg)))
  const listen = async()=>JSON.parse(decode.decode(await read()))
  await tell(desktop?'desktop':'phone')
  check(await listen()===(desktop?'phone':'desktop'))
  async function sendFile(name,buffer) {
    const bytes=new Uint8Array(buffer)
    await tell({name,size:bytes.length})
    for(let i=0,part=1;i<bytes.length;i+=CHUNK,part++) {
      await send(bytes.subarray(i,i+CHUNK))
      if (part%WINDOW===0) check(await listen()===part)
    }
    check(await listen()==='ok')
  }
  async function readFile(meta,limit) {
    check(Number.isSafeInteger(meta.size) && meta.size>0 && meta.size<=limit,'File too large for this device.')
    const all = new Uint8Array(meta.size)
    for(let i=0,part=1;i<all.length;i+=CHUNK,part++) {
      const bytes=await read()
      check(bytes.length===Math.min(CHUNK,all.length-i))
      all.set(bytes,i)
      if (part%WINDOW===0) await tell(part)
    }
    await tell('ok')
    return all.buffer
  }
  return {tell,listen,sendFile,readFile}
}

export async function receiveRender(conn,pair,buffer,onProgress=()=>{}) {
  check(buffer.byteLength>0 && buffer.byteLength<=INPUT,'Use a GLB under 64 MiB.')
  const ch = await secureChannel(conn,unpack(pair).secret,false)
  onProgress('Sending the model to your desktop…')
  await ch.sendFile('input.glb',buffer)
  let budget = OUTPUT
  const results = {}
  let lastStatus=''
  for (;;) {
    const msg = await ch.listen()
    if (msg==='done') {
      check(files.every(name=>results[name]))
      await ch.tell('received')
      return results
    }
    if (msg.error) throw Error(msg.error)
    if (msg.status) {
      if(msg.status!==lastStatus) onProgress(msg.status)
      lastStatus=msg.status
      continue
    }
    check(files.includes(msg.name) && !results[msg.name])
    onProgress('Receiving '+msg.name+'…')
    results[msg.name] = await ch.readFile(msg,budget)
    budget -= msg.size
  }
}

export async function renderPaired(pair,glbArrayBuffer,onProgress=()=>{},signal) {
  const {peerId}=unpack(pair)
  onProgress('Connecting to your desktop…')
  const peer=await startPeer(undefined,signal)
  const conn=peer.connect(peerId,{serialization:'raw',reliable:true})
  const failed = ()=>conn?.close()
  signal?.addEventListener('abort',failed,{once:true})
  peer.on('error',failed)
  try {
    signal?.throwIfAborted()
    check(conn,'Could not connect to the desktop.')
    return await receiveRender(conn,pair,glbArrayBuffer,onProgress)
  } finally {
    signal?.removeEventListener('abort',failed)
    peer.destroy()
  }
}

// The desktop passes a local function closure for job submission. The browser
// on the phone never receives the private worker address or bearer token.
export async function serveRender(conn,pair,submit) {
  const ch=await secureChannel(conn,unpack(pair).secret,true)
  try {
    const meta=await ch.listen()
    check(meta.name==='input.glb')
    const input=await ch.readFile(meta,INPUT)
    const download=await submit(input,status=>ch.tell({status}))
    for(const name of files) await ch.sendFile(name,await download(name))
    await ch.tell('done')
    check(await ch.listen()==='received')
  } catch (error) {
    await ch.tell({error:'The desktop could not finish the render. Check the studio window.'}).catch(()=>{})
    throw error
  }
}
