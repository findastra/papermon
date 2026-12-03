'use client';
import {useEffect,useState,type CSSProperties} from 'react';
import {Sparkles} from 'lucide-react';
import {cardDesign} from '@/lib/cards';
import {base} from '@/lib/edition';
import type {Paper} from '@/lib/science';

type Figure = {url:string;caption:string};
const figures=new Map<string,Promise<Figure|null>>();
function getFigure(paper:Paper) {
  if(figures.has(paper.pmcid))return figures.get(paper.pmcid)!;
  const promise=(async()=>{
    const elife=/^10\.7554\/elife\.(\d+)/i.exec(paper.doi);
    if(!elife)return null;
    try {
      const r=await fetch(`https://api.elifesciences.org/articles/${elife[1]}/versions/1`,{signal:AbortSignal.timeout(12000)});
      if(!r.ok)return null;
      const data=await r.json();let figure:Figure|null=null;
      function walk(v:any){
        if(figure||!v||typeof v!=='object')return;
        if(v.type==='figure') {
          const asset=v.assets?.find((a:any)=>a.type==='image'&&a.image?.source?.uri);
          if(asset){
            const caption=[asset.label,asset.title,...(asset.caption||[]).map((p:any)=>p.text||'')].join(' ').replace(/<[^>]*>/g,'');
            const url=asset.image.source.uri;
            if(/^https:\/\/iiif\.elifesciences\.org\//.test(url)&&!/all rights reserved|permission|not covered|excluded from/i.test(caption))figure={url,caption};
          }
        }
        if(!figure)Object.values(v).forEach(walk);
      }
      walk(data);return figure;
    }catch{return null;}
  })();figures.set(paper.pmcid,promise);return promise;
}
export function PaperGirlCard({paper,compact=false}:{paper:Paper;compact?:boolean}) {
  const design=cardDesign(paper),[figure,setFigure]=useState<Figure|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{let active=true;setFigure(null);setFailed(false);getFigure(paper).then(f=>{if(active)setFigure(f)});return()=>{active=false}},[paper.pmcid,paper.doi]);
  return <div className={'collectible'+(compact?' compact':'')} style={{'--card-tint':design.color,'--card-tilt':`${design.rotation}deg`} as CSSProperties}>
    <div className="collectible-brand"><Sparkles size={15}/><span>Paper Girl Cards</span><span className="card-number">{design.number}</span></div>
    <div className={'collectible-art '+(figure&&!failed?'with-figure':'illustration-only')}>
      {design.constellation.map((s,i)=><span key={i} className="card-spark" style={{left:s.x+'%',top:s.y+'%'}} aria-hidden="true">{i%2?'✧':'·'}</span>)}
      {figure&&!failed&&<img className="research-figure" src={figure.url} alt={figure.caption} onError={()=>setFailed(true)}/>}
      <img className="card-mascot" src={base+'art/'+design.art} alt="Paper Girl illustrated science mascot"/>
      <span className="card-seal" aria-hidden="true">{paper.year}<br/>✦</span>
    </div>
    <div className="collectible-caption"><span>{paper.journal} · {paper.year}</span><h2>{paper.title.replace(/\.$/,'')}</h2><p>One little card. A whole new rabbit hole.</p></div>
    <div className="collectible-footer"><span>papergirl · collect your curiosity</span><span>✧</span></div>
    {!compact&&figure&&!failed&&<details className="figure-credit"><summary>Research image & credits</summary><p>{figure.caption}</p><p>{paper.copyright||paper.authors} · <a href={paper.licenseUrl} target="_blank" rel="noreferrer">CC BY</a> · <a href={paper.articleUrl} target="_blank" rel="noreferrer">Original paper</a>. Decorative mascot by Paper Girl.</p></details>}
  </div>;
}
