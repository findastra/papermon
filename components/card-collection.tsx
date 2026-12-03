'use client';
import {useEffect,useState,useRef} from 'react';
import {Layers,Plus,Check,Send,UserRound,Copy} from 'lucide-react';
import {Dialog,DialogContent,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {PaperGirlCard} from './paper-girl-card';
import {addCard,cardLink,isSavedPaper,normalizeStack,readStack,STACK_KEY,validCardId} from '@/lib/cards';
import {accountClient} from '@/lib/accounts';
import {AccountPanel} from './account-panel';
import seedData from '@/lib/data/seeds.json';
import type {User} from '@supabase/supabase-js';
import type {Paper} from '@/lib/science';

export function CardCollection({paper,onOpen}:{paper:Paper;onOpen:(paper:Paper)=>void}) {
  const [stack,setStack]=useState<Paper[]>([]),[open,setOpen]=useState(false),[account,setAccount]=useState(false),[message,setMessage]=useState(''),[user,setUser]=useState<User|null>(null),[saving,setSaving]=useState(false),[loading,setLoading]=useState(true),[loadFailed,setLoadFailed]=useState(false);
  const owner=useRef<string|null>(null);
  const revision=useRef(0),operation=useRef(false),reload=useRef<()=>void>(()=>{});
  useEffect(()=>{let alive=true,initialized=false;let unsubscribe=()=>{};
    const refresh=async(next:User|null,force=false)=>{
      if(!alive)return;
      const id=next?.id||null;
      setUser(next);
      // Token refreshes and focus events must not replace cards just collected.
      if(initialized&&owner.current===id&&!force)return;
      initialized=true;owner.current=id;const request=++revision.current;
      operation.current=false;setSaving(false);setLoadFailed(false);setMessage('');setStack(next?[]:readStack());setLoading(!!next);
      reload.current=()=>{void refresh(next,true)};
      if(!next)return;
      try{
        const client=await accountClient();if(!client)throw new Error('Account connection unavailable.');
        const cards:Paper[]=[],known=[...readStack(),...seedData] as Paper[];
        // Supabase caps response sizes; read every page so the counter stays exact.
        for(let offset=0;;offset+=500){
          const {data,error}=await client.from('card_collections').select('pmcid,paper').eq('user_id',next.id).order('collected_at',{ascending:false}).order('pmcid').range(offset,offset+499);
          if(!alive||revision.current!==request)return;
          if(error)throw error;
          for(const row of data||[]){
            if(!validCardId(row.pmcid))continue;
            const card=isSavedPaper(row.paper)&&row.paper.pmcid===row.pmcid?row.paper:known.find(p=>p.pmcid===row.pmcid);
            cards.push(card||{pmcid:row.pmcid,title:'Open card '+row.pmcid.replace('PMC','#'),journal:'Saved research',year:0,summaryParagraphs:[],doi:'',pmid:'',authors:'',publicationDate:'',articleUrl:'',fullTextUrl:'',summaryLabel:'',abstract:'',licenseUrl:'',copyright:''});
          }
          if(!data||data.length<500)break;
        }
        setStack(normalizeStack(cards));
      }catch{
        if(alive&&revision.current===request){setLoadFailed(true);setMessage('Could not load your account collection. Please retry.');}
      }finally{if(alive&&revision.current===request)setLoading(false);}
    };
    accountClient().then(client=>{if(!alive)return;if(!client){void refresh(null);return;}const {data}=client.auth.onAuthStateChange((_event,session)=>{setTimeout(()=>{void refresh(session?.user||null)},0)});unsubscribe=()=>data.subscription.unsubscribe();});
    const sync=()=>{if(!owner.current)setStack(readStack())};window.addEventListener('storage',sync);
    return()=>{alive=false;revision.current++;unsubscribe();window.removeEventListener('storage',sync)};
  },[]);
  const saved=stack.some(p=>p.pmcid===paper.pmcid);
  async function collect(){
    if(operation.current||loading||loadFailed||saved)return;
    const userId=owner.current,request=revision.current;operation.current=true;setSaving(true);
    try{
      if(userId){const client=await accountClient();if(!client)throw new Error('Account connection is unavailable.');const {error}=await client.from('card_collections').upsert({user_id:userId,pmcid:paper.pmcid,paper},{onConflict:'user_id,pmcid',ignoreDuplicates:true});if(error)throw error;if(revision.current!==request)return;setStack(old=>addCard(old,paper));setMessage('Saved to your account collection.');}
      else{const next=addCard(readStack(),paper);localStorage.setItem(STACK_KEY,JSON.stringify(next));if(revision.current!==request)return;setStack(next);setMessage('Added to your stack on this device.');}
    }catch{if(revision.current===request)setMessage('Could not save this card. Please try again; your existing cards are safe.');}
    finally{if(revision.current===request){operation.current=false;setSaving(false);}}
  }
  async function importGuest(){
    const userId=owner.current,request=revision.current;if(!userId||operation.current||loading||loadFailed)return;operation.current=true;setSaving(true);
    try{const client=await accountClient();if(!client)throw new Error('Account connection unavailable.');const guest=readStack();if(!guest.length){setMessage('There are no device cards to add.');return;}
      for(let offset=0;offset<guest.length;offset+=100){const batch=guest.slice(offset,offset+100);const {error}=await client.from('card_collections').upsert(batch.map(p=>({user_id:userId,pmcid:p.pmcid,paper:p})),{onConflict:'user_id,pmcid',ignoreDuplicates:true});if(error)throw error;if(revision.current!==request)return;setStack(old=>normalizeStack([...batch,...old]));}
      setMessage('Device cards added to your account.');
    }catch{if(revision.current===request)setMessage('Some device cards could not sync. Please retry; cards already saved will not be duplicated.');}
    finally{if(revision.current===request){operation.current=false;setSaving(false);}}
  }
  async function share(copy=false){const url=cardLink(paper.pmcid,location.href);try{if(!copy&&navigator.share){await navigator.share({title:'Paper Girl Card · '+paper.title,text:'I found a little science for you. Collect this Paper Girl Card:',url});setMessage('Card shared. Your copy stays in your stack.')}else{await navigator.clipboard.writeText('A Paper Girl Card for you: '+paper.title+'\n'+url);setMessage('Card link copied. Send it to someone curious!')}}catch(e){if((e as Error).name!=='AbortError')setMessage('Copy this card link to share it: '+url)}}
  return <>
    <section className="collection-bar" aria-label="Your Paper Girl Cards">
      <button className="stack-counter" onClick={()=>{setOpen(true);if(user&&!saving&&!loading)reload.current()}}><Layers size={21}/><span><strong>My stack <b>{loading?'…':loadFailed?'—':stack.length}</b></strong><small>{loading?'Loading your cards…':loadFailed?'Collection unavailable':stack.length===1?'1 card collected':`${stack.length} cards collected`}</small></span></button>
      <div className="collection-actions"><button className="collect-button" onClick={collect} disabled={saved||saving||loading||loadFailed}>{saved?<Check size={17}/>:<Plus size={17}/>} {saving?'Saving…':saved?'In your stack':'Collect card'}</button><button onClick={()=>share()}><Send size={17}/> Send card</button><button onClick={()=>share(true)} aria-label="Copy card link" title="Copy card link"><Copy size={16}/></button><button onClick={()=>setAccount(true)}><UserRound size={17}/> {user?(typeof user.user_metadata?.username==='string'?user.user_metadata.username.slice(0,30):'My account'):'Create account'}</button></div>
    </section>
    <p className="collection-message" role="status">{message||'Collect what makes you curious. Share a card, keep your copy.'} {loadFailed&&<button onClick={()=>reload.current()}>Retry collection</button>}</p>
    <Dialog open={open} onOpenChange={setOpen}><DialogContent className="stack-dialog"><DialogTitle>My stack {!loading&&!loadFailed&&<span>{stack.length} {stack.length===1?'card':'cards'}</span>}</DialogTitle><DialogDescription>Your saved Paper Girl Cards. Open a card to read it or send it to a friend.</DialogDescription><p className="stack-sync-note">{user?'Saved to your account.':'Saved on this device.'} {user?<button disabled={saving||loading||loadFailed} onClick={importGuest}>Add this device’s cards to my account</button>:<button onClick={()=>{setOpen(false);setAccount(true)}}>Create an account to sync your collection</button>}</p>{loading&&<p role="status">Loading your collection…</p>}{!loading&&!loadFailed&&(stack.length?<div className="stack-grid">{stack.map(p=><button className="stack-item" key={p.pmcid} onClick={()=>{onOpen(p);setOpen(false)}} aria-label={'Read '+p.title}><PaperGirlCard paper={p} compact/></button>)}</div>:<div className="stack-empty"><Layers size={42}/><h3>Your first rabbit hole is waiting.</h3><p>Tap “Collect card” on a paper you love. It will appear here.</p><button className="collect-button" disabled={saving} onClick={()=>{collect();setOpen(false)}}>Collect this card</button></div>)}{loadFailed&&<button className="collect-button" onClick={()=>reload.current()}>Retry collection</button>}</DialogContent></Dialog>
    <Dialog open={account} onOpenChange={setAccount}><DialogContent className="account-dialog"><DialogTitle>Your curiosity, everywhere.</DialogTitle><DialogDescription>Create a Paper Girl account with your email and username to keep your collection across devices.</DialogDescription><AccountPanel signedIn={!!user} onSignOut={async()=>{const client=await accountClient();if(client){const {error}=await client.auth.signOut();if(error)throw error;}setAccount(false)}}/></DialogContent></Dialog>
  </>;
}
