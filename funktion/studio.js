const $=s=>document.querySelector(s)
const products={
 matr1z:['MATR1Z 808','Drum machine','CCS.001 · Released','Play individual voices here or open the full Spanish-language sequencer to program rhythms and record audio.','Tap a pad or focus the pad bank and play A–K.'],
 techniqs:['TECHNIQS + MIXER','Dual turntables','V08 · Development','Mix two tracks with pitch, EQ, cue and crossfader controls. This build uses the original funkPSION engine.','Open the mixer, enable audio and load your own local files.'],
 doublebass:['DOUBLEBASS','Plucked strings','Prototype 02 · Development','A plucked-string experiment. A short burst of noise travels through a damped delay loop.','Play the notes below the display. Sustain changes how slowly the string loses energy.'],
 synth:['SYNTH MODULATORS','Frequency modulation','Prototype 02 · Development','Shape a sine wave with a second oscillator. Higher ratios move the overtones farther apart.','Play a note after adjusting the ratio and depth to hear a new timbre.']
}
let audio,engine,monitor,bus,frame
const shortcuts='asdfghjk'
function trace(node){
 cancelAnimationFrame(frame)
 const canvas=$('#trace'), pen=canvas.getContext('2d')
 const data=new Float32Array(node.fftSize)
 const start=performance.now()
 function draw(){
  node.getFloatTimeDomainData(data)
  pen.clearRect(0,0,canvas.width,canvas.height)
  pen.lineWidth=3;pen.strokeStyle='#dcff93';pen.beginPath()
  data.forEach((v,i)=>pen.lineTo(i*canvas.width/(data.length-1),canvas.height*(.5-Math.max(-.48,Math.min(.48,v*1.9)))))
  pen.stroke()
  if(performance.now()-start<3200)frame=requestAnimationFrame(draw)
 }
 if(!matchMedia('(prefers-reduced-motion: reduce)').matches)draw()
}
const machine=$('#machine')
const keys=Object.keys(products)
for(const [i,key] of keys.entries()){
 const a=document.createElement('a')
 a.href='#'+key
 a.innerHTML='<small>0'+(i+1)+'</small>'+products[key][0]
 $('nav').append(a)
}
function slider(label,min,max,value,step){
 const row=document.createElement('label')
 row.className='row'
 row.innerHTML=label+' <input type="range" min="'+min+'" max="'+max+'" value="'+value+'" step="'+step+'">'
 const input=row.querySelector('input')
 const number=document.createElement('span')
 number.className='value'
 number.setAttribute('aria-hidden','true')
 const sync=()=>{number.textContent=input.value}
 input.addEventListener('input',sync)
 sync();row.append(number);machine.append(row)
 return input
}
function sound(key,n,amount,ratio){
 if(!audio){
  audio=new AudioContext()
  bus=audio.createDynamicsCompressor()
  monitor=audio.createAnalyser()
  bus.connect(audio.destination)
  bus.connect(monitor)
 }
 audio.resume().catch(problem)
 const c=audio,t=c.currentTime,f=440*2**((n-69)/12),env=c.createGain()
 let source,duration
 if(key==='doublebass'){
  duration=3
  const buffer=c.createBuffer(1,c.sampleRate*duration,c.sampleRate)
  const data=buffer.getChannelData(0),period=Math.round(c.sampleRate/f-.5)
  for(let i=0;i<period;i++)data[i]=Math.random()*2-1
  for(let i=period;i<data.length;i++)data[i]=amount*(data[i-period]+(data[i-period-1]||0))/2
  source=c.createBufferSource()
  source.buffer=buffer
 }else{
  duration=1.4
  source=c.createOscillator()
  source.frequency.value=f
  const mod=c.createOscillator(),index=c.createGain()
  mod.frequency.value=f*ratio
  index.gain.value=f*amount
  mod.connect(index).connect(source.frequency)
  mod.start(t);mod.stop(t+duration)
 }
 env.gain.setValueAtTime(0,t)
 env.gain.linearRampToValueAtTime(.16,t+.006)
 env.gain.exponentialRampToValueAtTime(.0001,t+duration)
 source.connect(env).connect(bus)
 trace(monitor)
 source.start(t);source.stop(t+duration)
}
function problem(){ $('#error').textContent='Audio unavailable. Check browser sound permissions and reload.' }
function render(){
 const key=keys.includes(location.hash.slice(1))?location.hash.slice(1):keys[0]
 if(audio){audio.close();audio=null}
 cancelAnimationFrame(frame)
 engine?.remove()
 engine=null
 machine.replaceChildren()
 machine.dataset.voice=key
 for(const a of document.querySelectorAll('nav a')){
  if(a.hash==='#'+key)a.setAttribute('aria-current','page')
  else a.removeAttribute('aria-current')
 }
 const [name,category,status,description,hint]=products[key]
 document.title=name+' — Funktion'
 for(const [id,value] of Object.entries({title:name,category,status,description,hint,error:''}))$('#'+id).textContent=value
 $('#actions').innerHTML=['matr1z','techniqs'].includes(key)?
 '<a class="action" href="'+key+'/">Open instrument ↗</a><a class="action" href="'+(key==='matr1z'?'matr1z/index.html" download="MATR1Z_808.html">Download HTML':'techniqs.zip" download>Download ZIP')+' ↓</a>':'<a class="action" href="studio.zip" download>Download studio ZIP ↓</a>'
 if(location.protocol==="file:" && !["matr1z","techniqs"].includes(key))$("#actions").replaceChildren()
 if(location.protocol==='file:'){
  const open=$('#actions a')
  if(open)open.href=key+'/index.html'
 }
 if(key==='techniqs'){
  machine.innerHTML='<a href="techniqs/index.html"><img src="mixer.webp" alt="Open the two-deck mixer"></a>'
  return
 }
 if(location.protocol==="file:" && key==="matr1z")$("#hint").textContent=""
 const drum=key==='matr1z',bass=key==='doublebass'
 machine.innerHTML='<div class="strip">F / 0'+(keys.indexOf(key)+1)+' &nbsp; '+category+'</div><div class="screen"><span id="readout" aria-live="polite">—</span><canvas id="trace" width="800" height="110" aria-hidden="true"></canvas><small>'+(drum?'VOICE':'NOTE')+'</small></div>'
 let amount,ratio,octave
 if(drum){
  if(location.protocol==="file:"){ machine.textContent="Open the standalone instrument to play offline."; return }
  engine=document.createElement('iframe')
  engine.hidden=true
  engine.title='MATR1Z sound engine'
  engine.src='matr1z/'
  engine.onload=()=>{
   if(!engine.contentDocument?.querySelector('.audition'))return problem()
   for(const b of document.querySelectorAll('.pads button'))b.disabled=false
  }
  document.body.append(engine)
 }else{
  amount=bass?slider('Sustain',.91,.999,.987,.001):slider('Depth',0,6,1.5,.1)
  if(!bass)ratio=slider('Ratio',.5,6,2,.5)
  octave=slider('Octave',bass?1:2,bass?4:6,bass?2:4,1)
 }
 const pads=document.createElement('div')
 pads.className='pads'
 const labels=drum?['Kick','Snare','Tom L','Tom H','Clap','Bell','Open','Hat']:['C','D','E','F','G','A','B','C↑']
 labels.forEach((label,i)=>{
  const b=document.createElement('button')
  b.type='button'
  b.textContent=label
  b.setAttribute('aria-keyshortcuts',shortcuts[i].toUpperCase())
  const kbd=document.createElement('kbd')
  kbd.textContent=shortcuts[i].toUpperCase()
  kbd.setAttribute('aria-hidden','true')
  b.append(kbd)
  b.disabled=drum
  b.onclick=()=>{
   try{
    b.classList.add('hit')
    setTimeout(()=>b.classList.remove('hit'),120)
    if(drum){
     const doc=engine.contentDocument
     if(!doc.querySelector('#power.on'))doc.querySelector('#power').click()
     const lane=['BD','SD','LT','HT','CP','CB','OH','CH'][i]
     doc.querySelector('[data-lane="'+lane+'"] .audition').click()
     if(engine.contentWindow.funktionMonitor)trace(engine.contentWindow.funktionMonitor)
    }else sound(key,12*(1+Number(octave.value))+[0,2,4,5,7,9,11,12][i],+amount.value,+ratio?.value)
    $('#readout').textContent=drum?label.toUpperCase():label[0]+(Number(octave.value)+(i===7?1:0))
   }catch{problem()}
  }
  pads.append(b)
 })
 machine.append(pads)
 pads.tabIndex=0
 pads.setAttribute('role','group')
 pads.setAttribute('aria-label','Play pads with A S D F G H J K while focused')
 pads.addEventListener('keydown',event=>{
  if(event.ctrlKey||event.metaKey||event.altKey||event.repeat)return
  const i=shortcuts.indexOf(event.key.toLowerCase())
  if(i>=0){event.preventDefault();pads.children[i].click()}
 })
}
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)cancelAnimationFrame(frame)
})
$('#about').onclick=()=>$('dialog').showModal()
window.addEventListener('hashchange',render)
render()
