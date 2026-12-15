// The host owns the slot. Its negative z-index stays inside the isolated shell.
const css = `
.app-shell:has(> [data-mod-slot="overlay.ambient"] .mist-lake) { isolation:isolate }
.app-shell > [data-mod-slot="overlay.ambient"]:has(.mist-lake) { z-index:-1 }
.mist-lake { display:none }
.app-shell > [data-mod-slot="overlay.ambient"] .mist-lake { display:block; position:absolute; inset:0; pointer-events:none }
.mist-lake::after { content:'';position:absolute;inset:45% -12% 23%;background:radial-gradient(ellipse 60% 19% at 45% 55%,var(--lake-mist),transparent) }
@keyframes lakeDrift { to {transform:translateX(10%);opacity:.42} }
@media(prefers-reduced-motion:no-preference){.mist-lake::after{animation:lakeDrift 19s ease-in-out infinite alternate}}
@media not (forced-colors:active) {
  .app-shell #workspace > header.workspace-topbar > :is(span.bg-surface-1,.thread-topbar),
  .app-shell #thread-pane, .app-shell #resource-pane > .workspace-topbar { background-color:transparent }
  .app-shell .workspace-grid > aside.bg-surface-1,
  .app-shell #resource-pane:not([data-wide="true"]) {
    background-color:color-mix(in srgb,var(--surface-1) 29%,transparent);
    backdrop-filter:blur(2px);
  }
  .app-shell .cds-drawer-panel > aside { background-color:transparent }
  .app-shell .cds-drawer-panel:has(> aside) {
    background-color:color-mix(in srgb,var(--surface-1) 82%,transparent);
    backdrop-filter:blur(18px);
  }
  @media (width < 900px) {
    .app-shell #resource-pane:not([data-wide="true"]) {
      background-color:var(--surface-0);
      backdrop-filter:none;
    }
  }
  .app-shell #workspace .cds-composer:not(.cds-composer-drag) {
    isolation:isolate;
    background-color:transparent;
  }
  /* 只模糊装饰层，避免改变输入框内 fixed 浮层的定位参照系。 */
  .app-shell #workspace .cds-composer:not(.cds-composer-drag)::before {
    content:"";
    position:absolute;
    inset:0;
    z-index:-1;
    pointer-events:none;
    border-radius:inherit;
    background-color:color-mix(in srgb,var(--surface-2) 78%,transparent);
    backdrop-filter:blur(14px);
  }
}
@media(forced-colors:active){.app-shell .mist-lake.mist-lake{visibility:hidden}}
`;

function draw(canvas, dark) {
  const g = canvas.getContext('2d');
  if (!g) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio, 2, 4096/w, 4096/h);
  canvas.width = Math.round(w*scale);
  canvas.height = Math.round(h*scale);
  g.scale(canvas.width/w,canvas.height/h);
  let seed = 728;
  const rnd = () => (seed = seed*16807%2147483647)/2147483647;
  const lake = h*.65;
  const sky = g.createLinearGradient(0,0,0,h);
  sky.addColorStop(0,dark?'#0c1329':'#cce6ef');
  sky.addColorStop(.65,dark?'#526e89':'#ffedd4');
  sky.addColorStop(1,dark?'#11213b':'#a1c9ce');
  g.fillStyle = sky;
  g.fillRect(0,0,w,h);
  if(dark){
    g.fillStyle='#cdf0ff';
    for(let i=0;i<300;i++){
      const size = .5+rnd()*1.6;
      g.fillRect(rnd()*w,rnd()*.43*h,size,size);
    }
  } else {
    g.strokeStyle='#527783';
    for(const [x,y,s] of [[.08,.26,9],[.11,.22,6],[.14,.24,5]]){
      g.beginPath();g.moveTo(x*w-s,y*h-3);g.lineTo(x*w,y*h);g.lineTo(x*w+s,y*h-5);g.stroke();
    }
  }
  g.fillStyle = g.shadowColor = dark?'#abcbe7':'#ff8b57';
  g.shadowBlur=42*scale;
  g.beginPath();g.arc(.83*w,.22*h,Math.min(w,h)*.049,0,Math.PI*2);g.fill();g.shadowBlur=0;
  const colors=dark?['#425576','#2e4763','#1d344d','#0c1b2b']:['#a2bec5','#83a8ae','#638f96','#366771'];
  colors.forEach((color,k)=>{
    const ridge = new Path2D();ridge.moveTo(0,lake);
    const phase = rnd()*6;
    for(let x=0;x<=w;x++){
      const t=x/w;
      let y=.46+k*.077-.19*Math.pow(Math.abs(2*t-1),1.5);
      for(let j=1;j<=64;j*=2) y+=.045*Math.sin(t*16*j+phase*j)/j;
      const top=Math.min(lake,(y+rnd()*.005)*h);
      ridge.lineTo(x,top);
      if(k===3 && top<lake-5 && rnd()<.21){
        const tree=3+rnd()**3*24;
        ridge.lineTo(x-tree/6,top+2);ridge.lineTo(x,top-tree);ridge.lineTo(x+tree/6,top+2);ridge.lineTo(x,top);
      }
    }
    ridge.lineTo(w,lake);ridge.closePath();
    const wash=g.createLinearGradient(0,lake*.53,0,lake);
    wash.addColorStop(0,color);wash.addColorStop(1,color+(k===3?'ef':'38'));
    g.fillStyle=wash;g.fill(ridge);
    g.save();g.translate(0,1.68*lake);g.scale(1,-.68);g.globalAlpha=.43;g.fill(ridge);g.restore();
  });
  for(let i=0;i<600;i++){
    const d=rnd();g.fillStyle=i<440?'#fff3':'#fff7';
    g.fillRect((i<440?rnd():.83+(rnd()-.5)*(.04+d*.17))*w,lake+d*(h-lake),rnd()*22,.9);
  }
  const veil=g.createLinearGradient(0,0,w,0);
  for(const at of [0,.5,1]) veil.addColorStop(at,(dark?'#0d1422':'#faf9f4')+(at===.5?'cd':dark?'85':'54'));
  g.fillStyle=veil;g.fillRect(0,0,w,h);
}

export default function createMod({React}) {
  function Panorama({theme,visible}) {
    const ref=React.useRef(null);
    React.useLayoutEffect(()=>{
      const canvas=ref.current;
      if(!canvas) return;
      const root=canvas.ownerDocument.documentElement;
      const repaint=()=>{
        const dark=(root.dataset.mode || theme)==='dark';
        canvas.parentElement.style.setProperty('--lake-mist',dark?'#90bbee22':'#ffffffbe');
        draw(canvas,dark);
      };
      const mode=new MutationObserver(repaint);
      mode.observe(root,{attributeFilter:['data-mode']});
      const size=new ResizeObserver(repaint);
      size.observe(canvas);
      repaint();
      return ()=>{mode.disconnect();size.disconnect()};
    },[theme,visible]);
    if(!visible) return null;
    return React.createElement('div',{className:'mist-lake'},
      React.createElement('style',null,css),
      React.createElement('canvas',{ref,style:{display:'block',width:'100%',height:'100%'}}));
  }
  return {'overlay.ambient':Panorama};
}
