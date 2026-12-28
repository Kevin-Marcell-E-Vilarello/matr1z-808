const $=s=>document.querySelector(s)
const products={
 matr1z:['MATR1Z 808','Drum machine','CCS.001 · Released','Play individual voices here or open the full Spanish-language sequencer to program rhythms and record audio.','Tap a pad to hear the original drum engine.'],
 techniqs:['TECHNIQS + MIXER','Dual turntables','V08 · Development','Mix two tracks with pitch, EQ, cue and crossfader controls. This build uses the original funkPSION engine.','Open the mixer, enable audio and load your own local files.'],
 doublebass:['DOUBLEBASS','Plucked strings','Prototype 01 · Development','A plucked-string experiment. A short burst of noise travels through a damped delay loop.','Play the notes below the display. Sustain changes how slowly the string loses energy.'],
 synth:['SYNTH MODULATORS','Frequency modulation','Prototype 01 · Development','Shape a sine wave with a second oscillator. Higher ratios move the overtones farther apart.','Play a note after adjusting the ratio and depth to hear a new timbre.']
}
let audio,engine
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
 machine.append(row)
 return row.lastElementChild
}
function sound(key,n,amount,ratio){
 audio??=new AudioContext()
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
 source.connect(env).connect(c.destination)
 source.start(t);source.stop(t+duration)
}
function problem(){ $('#error').textContent='Audio unavailable. Check browser sound permissions and reload.' }
function render(){
 const key=keys.includes(location.hash.slice(1))?location.hash.slice(1):keys[0]
 if(audio){audio.close();audio=null}
 engine?.remove()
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
 if(key==='techniqs'){
  machine.innerHTML='<a href="techniqs/"><img src="mixer.webp" alt="Open the two-deck mixer"></a>'
  return
 }
 if(location.protocol==="file:" && key==="matr1z")$("#hint").textContent=""
 const drum=key==='matr1z',bass=key==='doublebass'
 machine.innerHTML='<div class="strip">F / 0'+(keys.indexOf(key)+1)+' &nbsp; '+category+'</div><div class="screen"><span id="readout">—</span><small>'+(drum?'VOICE':'NOTE')+'</small></div>'
 let amount,ratio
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
 }
 const pads=document.createElement('div')
 pads.className='pads'
 const labels=drum?['Kick','Snare','Tom L','Tom H','Clap','Bell','Open','Hat']:['C','D','E','F','G','A','B','C↑']
 labels.forEach((label,i)=>{
  const b=document.createElement('button')
  b.textContent=label
  b.disabled=drum
  b.onclick=()=>{
   try{
    if(drum){
     const doc=engine.contentDocument
     if(!doc.querySelector('#power.on'))doc.querySelector('#power').click()
     const lane=['BD','SD','LT','HT','CP','CB','OH','CH'][i]
     doc.querySelector('[data-lane="'+lane+'"] .audition').click()
    }else sound(key,(bass?36:60)+[0,2,4,5,7,9,11,12][i],+amount.value,+ratio?.value)
    $('#readout').textContent=label.toUpperCase()
   }catch{problem()}
  }
  pads.append(b)
 })
 machine.append(pads)
}
$('#about').onclick=()=>$('dialog').showModal()
window.addEventListener('hashchange',render)
render()
