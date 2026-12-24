// The marketing site: one page, its sections as views.
import { arrive, change, opening } from './fx.js';
import './led.js';
import './snow.js';
import { startBoxy } from './boxy.js';

startBoxy();

const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const VIEWS=['home','loop','privacy','faq'];
const NAMES={home:'Home',loop:'Loop',privacy:'Privacy',faq:'FAQ'};
// Each section has its own way in: rings, a loop, doors that shut, rain.
const WAVES={home:'ring',loop:'spiral',privacy:'doors',faq:'rain'};
const root=document.documentElement;
let cur='home',busy=false,again=false;

/* glass cubes */
$$('[data-cube]').forEach(el=>{
  const [st,d,bt]=el.dataset.cube.split(',');
  el.innerHTML=`<div class="par" style="--d:${d}"><div class="flt" style="--bt:${bt}s"><div class="cube" style="--st:${st}s;${+d<0?'--dir:reverse':''}">${'<i></i>'.repeat(6)}</div></div></div>`;
});
/* marquee */
const tr=$('#track');tr.innerHTML+=tr.innerHTML;
/* stagger index per band */
$$('.view .band').forEach(b=>$$('.r',b).forEach((el,i)=>el.style.setProperty('--i',Math.min(i,9))));

/* segmented control */
const placers=[];
function seg(el,cb){
  const k=$('.knob',el);
  const place=()=>{const b=$('button.on',el);if(!b||!b.offsetWidth)return;
    if(getComputedStyle(el).flexDirection==='column'){k.style.width='';k.style.transform=`translateY(${b.offsetTop}px)`}
    else{k.style.width=b.offsetWidth+'px';k.style.transform=`translateX(${b.offsetLeft}px)`}};
  el.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.classList.contains('on'))return;
    $$('button',el).forEach(x=>x.classList.toggle('on',x===b));place();cb&&cb(b.dataset.v)});
  placers.push(place);place();
}

/* nav pill + active */
const menu=$('#menu'),pill=$('#pill');
function movePill(){const a=$('a.on',menu);if(!a||!a.offsetWidth){pill.style.opacity=0;return}pill.style.opacity=1;pill.style.width=a.offsetWidth+'px';pill.style.transform=`translateX(${a.offsetLeft}px)`}
let active='';
function setActive(k){if(k===active)return;active=k;$$('[data-k]').forEach(a=>a.classList.toggle('on',a.dataset.k===k));movePill()}
function placeAll(){placers.forEach(f=>f());movePill()}
addEventListener('resize',placeAll);

/* router */
function parse(){const h=location.hash.slice(1);if(VIEWS.includes(h))return{v:h,s:null};if(h==='how')return{v:'home',s:'how'};return{v:'home',s:null}}
function show(v){$$('.view').forEach(x=>x.classList.toggle('cur',x.id==='v-'+v));cur=v}
function enter(v){const el=$('#v-'+v);el.classList.remove('in');void el.offsetWidth;el.classList.add('in')}
function jump(s){const t=s&&$('#'+s);scrollTo({top:t?t.getBoundingClientRect().top+scrollY-84:0,behavior:'instant'})}
function route(first){
  const {v,s}=parse();
  closeSheet();
  if(first){show(v);setActive(s||v);placeAll();if(s)requestAnimationFrame(()=>jump(s));return}
  if(v===cur){setActive(s||v);const t=s&&$('#'+s);scrollTo({top:t?t.getBoundingClientRect().top+scrollY-84:0,behavior:RM?'auto':'smooth'});return}
  if(RM){show(v);setActive(s||v);placeAll();jump(s);return}
  if(busy){again=true;return}
  busy=true;
  setActive(s||v);
  change(s==='how'?'how it works':NAMES[v].toLowerCase(),WAVES[v],()=>{show(v);placeAll();jump(s);enter(v)}).then(()=>{
    busy=false;if(again){again=false;route()}
  });
}
addEventListener('hashchange',()=>route());
document.addEventListener('click',e=>{
  const a=e.target.closest('a[href^="#"]');if(!a)return;
  const h=a.getAttribute('href');
  if(h===location.hash||(h==='#home'&&!location.hash)){e.preventDefault();route()}
});
addEventListener('scroll',()=>{if(cur!=='home'||busy)return;const r=$('#how').getBoundingClientRect();setActive(r.top<innerHeight*.45&&r.bottom>innerHeight*.45?'how':'home')},{passive:true});

/* mobile sheet */
const burger=$('#burger'),sheet=$('#sheet');
function closeSheet(){sheet.classList.remove('open');burger.classList.remove('x');burger.setAttribute('aria-expanded','false')}
burger.addEventListener('click',()=>{const o=!sheet.classList.contains('open');sheet.classList.toggle('open',o);burger.classList.toggle('x',o);burger.setAttribute('aria-expanded',String(o))});

$('#toTop').addEventListener('click',()=>scrollTo({top:0,behavior:RM?'auto':'smooth'}));

const hero=$('#hero');

/* faq */
$$('.qa button').forEach(b=>b.addEventListener('click',()=>{const q=b.parentElement,o=!q.classList.contains('open');q.classList.toggle('open',o);b.setAttribute('aria-expanded',String(o))}));
seg($('#segFaq'),v=>$$('.qg').forEach(g=>{const on=v==='all'||g.dataset.g===v;g.classList.toggle('hide',!on);g.classList.remove('show');if(on){void g.offsetWidth;g.classList.add('show')}}));

/* opening, or the end of the way in from another page */
function ready(){root.classList.add('rdy');hero.dispatchEvent(new Event('led:on'));enter(cur);setTimeout(placeAll,60)}
route(true);
const came=arrive();
const wall=came||await opening('9box.run');
ready();
wall?.reveal();
document.fonts&&document.fonts.ready.then(placeAll);
