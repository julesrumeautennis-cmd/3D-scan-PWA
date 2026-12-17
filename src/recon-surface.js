import {BufferGeometry, Float32BufferAttribute} from 'three'

// Resolve grid faces containing a diagonal-only contact. A surface net
// would otherwise join four quads along one shared edge. Cut the weakest
// of the two positive samples instead of bridging a real physical opening.
function breakDiagonalContacts(grid,sx,sy) {
  const plane=sx*sy, offsets=[1,sx,plane,1]
  let changed=true
  while(changed) {
    changed=false
    for(let p=plane+sx+1;p<grid.length-plane-sx-1;p++) {
      if(grid[p]<=0 && grid[p+1]<=0 && grid[p+sx]<=0 && grid[p+plane]<=0) continue
      for(let i=0;i<3;i++) {
        const a=offsets[i],b=offsets[i+1]
        const m=grid[p]>0
        if(m===(grid[p+a]>0)||m===(grid[p+b]>0)||m!==(grid[p+a+b]>0)) continue
        const u=m?p:p+a,v=m?p+a+b:p+b
        const q=grid[u]<grid[v]?u:v
        grid[q]=-grid[q]
        changed=true
      }
    }
  }
}

// Suppress disconnected specks, retaining secondary bodies of at least
// 0.5% of the main body (links or suspended stones). No hole filling.
export function keepBodies(grid,sx,sy) {
  breakDiagonalContacts(grid,sx,sy)
  const plane=sx*sy
  const neighbors=[1,-1,sx,-sx,plane,-plane]
  const seen=new Uint8Array(grid.length), queue=new Int32Array(grid.length)
  const groups=[]
  let written=0, largest=0
  for(let p=0;p<grid.length;p++) {
    if(grid[p]<=0||seen[p]) continue
    let read=written
    const start=written
    seen[p]=1
    queue[written++]=p
    while(read<written) {
      const cell=queue[read++]
      for(let i=0;i<6;i++) {
        const k=cell+neighbors[i]
        if(grid[k]>0&&!seen[k]) {seen[k]=1;queue[written++]=k}
      }
    }
    const size=written-start
    if(size>largest) largest=size
    groups.push({start,size})
  }
  let retained=0
  for(const {start,size} of groups) {
    if(size>=Math.max(12,largest*0.005)) retained+=size
    else for(let i=start;i<start+size;i++) grid[queue[i]]=-Math.abs(grid[queue[i]])
  }
  return {retained,largest}
}

// Indexed dual surface nets. Each sign-changing cell contributes a vertex
// averaged from its zero crossings. Adjacent cells share their vertices.
// Unlike voxel cubes, this places surfaces at sub-voxel coordinates.
export function surfaceNets(grid,sx,sy,sz,step,origin) {
  const plane=sx*sy, stride=[1,sx,plane]
  const corners=[0,1,sx,1+sx,plane,plane+1,plane+sx,plane+sx+1]
  const indices=[], vertices=[], cellVertex=new Int32Array(grid.length)
  for(let z=0;z<sz-1;z++) for(let y=0;y<sy-1;y++) {
    let p=z*plane+y*sx
    for(let x=0;x<sx-1;x++,p++) {
      const inside=grid[p]>0
      let j=1
      while(j<8&&(grid[p+corners[j]]>0)===inside) j++
      if(j===8) continue
      let cx=0,cy=0,cz=0,n=0
      for(let i=0;i<7;i++) {
        const a=grid[p+corners[i]]
        for(let axis=0;axis<3;axis++) {
          const bit=1<<axis
          if(i&bit) continue
          const b=grid[p+corners[i|bit]]
          if((a>0)===(b>0)) continue
          const t=a/(a-b)
          cx+=(i&1)+(axis===0?t:0)
          cy+=((i>>1)&1)+(axis===1?t:0)
          cz+=((i>>2)&1)+(axis===2?t:0)
          n++
        }
      }
      const v=vertices.length/3
      cellVertex[p]=v
      vertices.push(origin[0]+(x+cx/n)*step,origin[1]+(y+cy/n)*step,origin[2]+(z+cz/n)*step)
      for(let axis=0;axis<3;axis++) {
        if((grid[p+stride[axis]]>0)===inside) continue
        const u=stride[(axis+1)%3], w=stride[(axis+2)%3]
        const b=cellVertex[p-u], c=cellVertex[p-u-w], d=cellVertex[p-w]
        if(inside) indices.push(v,b,c,v,c,d)
        else indices.push(v,d,c,v,c,b)
      }
    }
  }
  const g=new BufferGeometry()
  g.setAttribute('position',new Float32BufferAttribute(vertices,3))
  g.setIndex(indices)
  g.computeVertexNormals()
  g.computeBoundingBox()
  return g
}
