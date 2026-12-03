'use client';
import {useEffect,useState} from 'react';
import {accountClient} from '@/lib/accounts';
import {base} from '@/lib/edition';
export function AccountPanel({signedIn,onSignOut}:{signedIn:boolean;onSignOut:()=>Promise<void>}) {
 const [ready,setReady]=useState<boolean|null>(null),[email,setEmail]=useState(''),[username,setUsername]=useState(''),[login,setLogin]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 useEffect(()=>{let active=true;accountClient().then(c=>{if(active)setReady(!!c)});return()=>{active=false}},[]);
 async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');setMessage('');try{const client=await accountClient();if(!client)throw new Error('Email signup is not connected yet.');const {error}=await client.auth.signInWithOtp({email:email.trim(),options:{shouldCreateUser:!login,...(!login?{data:{username:username.trim()}}:{}),emailRedirectTo:new URL(base,location.origin).href}});if(error)throw error;setMessage('Check your inbox for your one-time sign-in link. Open it to finish signing in and save your collection.')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 if(signedIn)return <><p>Sign in with the same email on another device to find your account cards. You can add this device’s existing cards from My stack.</p><button className="collect-button" disabled={busy} onClick={async()=>{setBusy(true);setError('');try{await onSignOut()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}}>{busy?'Signing out…':'Sign out'}</button>{error&&<p role="alert">{error}</p>}</>;
 return <form onSubmit={submit} className="account-form">
  <label>Email<input type="email" autoComplete="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} disabled={ready!==true||busy}/></label>
  {!login&&<label>Username<input autoComplete="username" required minLength={3} maxLength={30} pattern="[A-Za-z0-9_]{3,30}" title="3–30 letters, numbers or underscores" value={username} onChange={e=>setUsername(e.target.value)} disabled={ready!==true||busy}/></label>}
  <p className="form-note">No password to remember. We email you a one-time sign-in link. Your email is private; your collection belongs to you.</p>
  {ready===null&&<p role="status">Checking account availability…</p>}
  {ready===false&&<p className="account-error" role="status">Email signup is not connected yet. Cards can currently be saved on this device only.</p>}
  <button className="collect-button" disabled={ready!==true||busy} type="submit">{busy?'Sending link…':login?'Email me a sign-in link':'Create account'}</button>
  <button className="account-switch" type="button" onClick={()=>{setLogin(!login);setMessage('');setError('')}}>{login?'New here? Create an account':'Already have an account? Sign in'}</button>
  {message&&<p role="status" className="form-note">{message}</p>}{error&&<p className="account-error" role="alert">{error}</p>}
 </form>;
}
