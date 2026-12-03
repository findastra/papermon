import {createClient,type SupabaseClient} from '@supabase/supabase-js';
import {base} from './edition';
let clientPromise:Promise<SupabaseClient|null>|undefined;
function isPublicKey(key:unknown):key is string {
  if(typeof key!=='string')return false;
  if(/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))return true;
  // Legacy projects use an anon JWT. Never initialize with a privileged key.
  try {const payload=key.split('.')[1];return !!payload&&JSON.parse(atob(payload.replace(/-/g,'+').replace(/_/g,'/'))).role==='anon';}catch{return false;}
}
export function accountClient(){
  return clientPromise??=(async()=>{
    try{
      const response=await fetch(base+'account-config.json',{cache:'no-store',signal:AbortSignal.timeout(10000)});
      if(!response.ok)return null;
      const config=await response.json() as {url:string;publishableKey:string};
      if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.url||'')||!isPublicKey(config.publishableKey))return null;
      return createClient(config.url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
    }catch{return null;}
  })();
}
