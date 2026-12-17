import {build} from 'esbuild'
import {createHash} from 'node:crypto'
import {mkdir,cp,readFile,writeFile,readdir,rm} from 'node:fs/promises'
import {PNG} from 'pngjs'
await rm('dist',{recursive:true,force:true})
await mkdir('dist')
await cp('public','dist',{recursive:true})
for(const n of [192,512]){
 const png=new PNG({width:n,height:n})
 for(let j=0;j<n*n;j++){
  const x=Math.abs((j%n)/n-.5),y=Math.floor(j/n)/n-.5
  const mark=Math.min(Math.abs(x+.78*y-.208),Math.abs(x-.78*y-.208),Math.abs(x-.38*y-.102),Math.abs(x+.38*y-.102))<.013 && x+.78*Math.abs(y)<.225
  png.data.set(mark?[239,218,176,255]:[30,43,39,255],j*4)
 }
 await writeFile('dist/icon-'+n+'.png',PNG.sync.write(png))
}
await build({entryPoints:['src/main.js'],bundle:true,minify:true,format:'esm',splitting:true,outdir:'dist',target:'es2022',loader:{'.woff2':'file'},logLevel:'info',legalComments:'linked'})
const assets=(await readdir('dist')).filter(x=>!x.endsWith('.txt')).map(x=>'/'+x)
const hash=createHash('sha256')
for(const path of assets.sort())hash.update(await readFile('dist'+path))
const sw=await readFile('tools/service-worker.js','utf8')
await writeFile('dist/sw.js','const cacheName="artefax-'+hash.update(sw).digest('hex').slice(0,14)+'",assets='+JSON.stringify([...assets,'/'])+';\n'+sw)
