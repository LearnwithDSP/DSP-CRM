import React,{useEffect,useRef,useState} from 'react';
import {apiRequest} from '../../services/apiClient';
import {useApp} from '../../contexts/AppContext';

type Campaign={id:string;name:string;subject:string;status:string;approval_status:string;next_run_at:string|null;timezone:string;recurrence_enabled:boolean;recurrence_days:number[];delivery_times:string[];sent_count:number;failed_count:number;send_immediately?:boolean};
const weekdays=[{value:1,label:'Mon'},{value:2,label:'Tue'},{value:3,label:'Wed'},{value:4,label:'Thu'},{value:5,label:'Fri'},{value:6,label:'Sat'},{value:7,label:'Sun'}];

export const EmailCampaignPlanner:React.FC<{contactIds:string[];audienceLabel:string;initialDraft?:{name:string;subject:string;htmlContent:string};sourceTopicId?:string}>=({contactIds:audienceContactIds,audienceLabel,initialDraft,sourceTopicId})=>{
 const {activeOrgId,hasPermission,showToast}=useApp();
 const editor=useRef<HTMLDivElement>(null);
 const [name,setName]=useState(initialDraft?.name||'Email campaign');
 const [subject,setSubject]=useState(initialDraft?.subject||'');
 const [html,setHtml]=useState(initialDraft?.htmlContent||'');
 const [imageUrl,setImageUrl]=useState('');
 const [segment,setSegment]=useState('All contacts');
 const [recurring,setRecurring]=useState(true);
 const [days,setDays]=useState<number[]>([1,3,5]);
 const [times,setTimes]=useState<string[]>(['10:00','17:00']);
 const [scheduledAt,setScheduledAt]=useState('');
 const [campaigns,setCampaigns]=useState<Campaign[]>([]);
 const [provider,setProvider]=useState<'resend'|'gmail'>('resend');
 const [resendConnected,setResendConnected]=useState(false);
 const [loading,setLoading]=useState(false);
 const [saving,setSaving]=useState(false);
 const [error,setError]=useState('');
 const canWrite=hasPermission('marketing.write');

 const load=async()=>{if(!activeOrgId||activeOrgId==='all')return;setLoading(true);try{const [result,resend]=await Promise.all([apiRequest<{campaigns:Campaign[]}>('/api/email/campaign-plans',{headers:{'X-Organization-Id':activeOrgId}}),apiRequest<{connected:boolean}>('/api/email/resend-connection')]);setCampaigns(result.campaigns||[]);setResendConnected(Boolean(resend.connected));}catch(e:any){setError(e?.message||'Unable to load email calendar.');}finally{setLoading(false);}};
 useEffect(()=>{void load();},[activeOrgId]);
 useEffect(()=>{if(initialDraft){setName(initialDraft.name);setSubject(initialDraft.subject);setHtml(initialDraft.htmlContent);if(editor.current)editor.current.innerHTML=initialDraft.htmlContent;}},[initialDraft?.name,initialDraft?.subject,initialDraft?.htmlContent]);
 const command=(cmd:string,value?:string)=>{editor.current?.focus();document.execCommand(cmd,false,value);if(editor.current)setHtml(editor.current.innerHTML);};
 const addImage=()=>{const url=imageUrl.trim();if(!/^https:\/\//i.test(url)){setError('Use a secure HTTPS image URL.');return;}command('insertImage',url);setImageUrl('');};
 const toggleDay=(day:number)=>setDays(old=>old.includes(day)?old.filter(x=>x!==day):[...old,day].sort((a,b)=>a-b));
 const toggleTime=(time:string)=>setTimes(old=>old.includes(time)?old.filter(x=>x!==time):[...old,time].sort());
 const save=async(sendImmediately=false)=>{if(!activeOrgId||activeOrgId==='all'){setError('Select one workspace.');return;}if(!canWrite){setError('You do not have permission to schedule campaigns.');return;}
 const body=editor.current?.innerHTML||html;if(!subject.trim()||!body.replace(/<[^>]*>/g,'').trim()){setError('Add an email subject and body.');return;}
 const ids=audienceContactIds;
 if(!ids.length){setError('Paste at least one contact ID from your CRM audience.');return;}
 if(!sendImmediately&&recurring&&(!days.length||!times.length)){setError('Select at least one weekday and delivery time.');return;}
 if(!sendImmediately&&!recurring&&!scheduledAt){setError('Choose a send date and time.');return;}
 setSaving(true);setError('');
 try{const result=await apiRequest<{campaign:Campaign;dispatchEnabled:boolean}>('/api/email/campaign-plans',{method:'POST',headers:{'X-Organization-Id':activeOrgId},body:JSON.stringify({name,subject,htmlContent:body,audienceSegment:segment,contactIds:ids,sourceTopicId:sourceTopicId||null,recurrenceEnabled:sendImmediately?false:recurring,sendNow:sendImmediately,recurrenceDays:days,deliveryTimes:times,timezone:'Africa/Lagos',scheduledAt:sendImmediately||recurring?null:new Date(scheduledAt).toISOString()})});
 setCampaigns(old=>[result.campaign,...old]);setSubject('');setHtml('');if(editor.current)editor.current.innerHTML='';showToast(sendImmediately?'Saved as pending approval. Once approved, it is queued for immediate dispatch.':'Campaign saved for approval and scheduling.');
 }catch(e:any){setError(e?.message||'Campaign could not be saved.');}finally{setSaving(false);}
 };
 const approve=async(id:string)=>{if(!activeOrgId)return;try{await apiRequest('/api/email/campaign-plans/'+id+'/approval',{method:'POST',headers:{'X-Organization-Id':activeOrgId},body:JSON.stringify({action:'approve'})});await load();showToast('Campaign approved and scheduled.');}catch(e:any){setError(e?.message||'Could not approve campaign.');}};
 const action=async(id:string,actionName:'pause'|'resume')=>{if(!activeOrgId)return;try{await apiRequest('/api/email/campaign-plans/'+id,{method:'PATCH',headers:{'X-Organization-Id':activeOrgId},body:JSON.stringify({action:actionName})});await load();showToast('Campaign '+(actionName==='pause'?'paused.':'resumed.'));}catch(e:any){setError(e?.message||'Could not update campaign.');}};
 return <section className="mt-5 bg-white border border-[#e6ece8] rounded-xl p-5">
  <div className="flex flex-wrap items-center justify-between gap-2 mb-4"><div><h2 className="font-bold text-base text-[#15221b]">Email campaign calendar</h2><p className="text-xs text-[#718078] mt-1">Create, schedule and manage email campaigns with your personal Resend connection.</p></div><span className="text-[10px] rounded-full bg-[#f3f7f4] px-3 py-1 text-[#52635a]">Africa/Lagos · WAT</span></div>
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4"><button type="button" onClick={()=>setProvider('resend')} className={'text-left border rounded-xl p-3 '+(provider==='resend'?'border-[#16834b] bg-[#f1faf4]':'border-[#e6ece8]')}><strong className="block text-sm">Resend · Campaigns</strong><span className="block text-xs text-[#718078] mt-1">Bulk and scheduled email with consent, suppression and unsubscribe controls.</span><span className="text-[10px] mt-2 block">{resendConnected?'Personal Resend connected':'Resend connection required'}</span></button><button type="button" onClick={()=>setProvider('gmail')} className={'text-left border rounded-xl p-3 '+(provider==='gmail'?'border-[#16834b] bg-[#f1faf4]':'border-[#e6ece8]')}><strong className="block text-sm">Gmail · Personal replies</strong><span className="block text-xs text-[#718078] mt-1">Reply to an existing Gmail conversation from Unified Inbox.</span><span className="text-[10px] mt-2 block">Use connected Gmail mailbox</span></button></div>
  {provider==='gmail'?<div className="rounded-xl border border-[#e6ece8] bg-[#f8faf8] p-4"><h3 className="text-sm font-bold">Send a Gmail reply</h3><p className="text-xs text-[#718078] mt-1">Gmail replies are sent from the matching conversation in Unified Inbox so recipient and thread context are preserved. Gmail is not used for bulk campaign blasts.</p><p className="text-xs mt-2"><a href="/?module=inbox" className="font-semibold text-[#16834b] underline">Open Unified Inbox</a></p></div>:null}
  <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
   {provider==='resend'&&<><div className="space-y-3">
    <div><label className="block text-xs font-semibold mb-1">Campaign name</label><input value={name} onChange={e=>setName(e.target.value)} className="w-full border rounded-lg p-2.5 text-sm"/></div>
    <div><label className="block text-xs font-semibold mb-1">Email subject</label><input value={subject} onChange={e=>setSubject(e.target.value)} placeholder="A clear, engaging subject line" className="w-full border rounded-lg p-2.5 text-sm"/></div>
    <div><label className="block text-xs font-semibold mb-1">Selected CRM audience</label><div className="w-full border rounded-lg p-2.5 text-sm">{audienceLabel} · {audienceContactIds.length} contacts selected</div></div>
    <div><label className="block text-xs font-semibold mb-2">Email content</label>
     <div className="flex flex-wrap gap-1 border border-b-0 rounded-t-lg p-2 bg-[#f8faf8]">
      {['bold','italic','underline','insertUnorderedList','insertOrderedList'].map(cmd=><button key={cmd} type="button" onClick={()=>command(cmd)} className="border rounded px-2 py-1 text-xs">{cmd==='insertUnorderedList'?'• List':cmd==='insertOrderedList'?'1. List':cmd[0].toUpperCase()+cmd.slice(1)}</button>)}
      <button type="button" onClick={()=>{const url=window.prompt('Enter the HTTPS link URL');if(url&&/^https:\/\//i.test(url))command('createLink',url);}} className="border rounded px-2 py-1 text-xs">Link</button>
     </div>
     <div ref={editor} contentEditable suppressContentEditableWarning onInput={e=>setHtml(e.currentTarget.innerHTML)} className="min-h-48 border rounded-b-lg p-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#16834b]" data-placeholder="Write your email here…"/>
     <div className="flex gap-2 mt-2"><input value={imageUrl} onChange={e=>setImageUrl(e.target.value)} placeholder="HTTPS image URL" className="flex-1 border rounded-lg p-2 text-xs"/><button type="button" onClick={addImage} className="border rounded-lg px-3 text-xs font-semibold">Insert image</button></div>
    </div>
   </div>
   <div className="space-y-4">
    <div className="border rounded-lg p-3"><h3 className="text-sm font-bold mb-3">Delivery schedule</h3><div className="flex gap-2 mb-3"><button onClick={()=>setRecurring(true)} className={'rounded-lg border px-3 py-2 text-xs '+(recurring?'bg-[#eef8f1] border-[#16834b]':'')}>Recurring</button><button onClick={()=>setRecurring(false)} className={'rounded-lg border px-3 py-2 text-xs '+(!recurring?'bg-[#eef8f1] border-[#16834b]':'')}>One-time</button></div>
    {recurring?<><p className="text-xs text-[#718078] mb-2">Days of the week</p><div className="flex flex-wrap gap-2 mb-4">{weekdays.map(d=><button key={d.value} onClick={()=>toggleDay(d.value)} className={'rounded-md border px-3 py-2 text-xs '+(days.includes(d.value)?'bg-[#eef8f1] border-[#16834b] text-[#17683c]':'')}>{d.label}</button>)}</div><p className="text-xs text-[#718078] mb-2">Delivery times (Lagos time)</p><div className="flex flex-wrap gap-2">{['10:00','17:00','12:00','15:00','18:00'].map(t=><button key={t} onClick={()=>toggleTime(t)} className={'rounded-md border px-3 py-2 text-xs '+(times.includes(t)?'bg-[#eef8f1] border-[#16834b] text-[#17683c]':'')}>{t}</button>)}</div></>:<div><label className="block text-xs mb-1">Send date and time (Lagos)</label><input type="datetime-local" value={scheduledAt} onChange={e=>setScheduledAt(e.target.value)} className="w-full border rounded-lg p-2.5 text-sm"/></div>}
    <p className="text-[11px] text-[#718078]">Default recurrence: Monday, Wednesday and Friday at 10:00 AM and 5:00 PM. Timezone is Africa/Lagos.</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2"><button type="button" onClick={()=>void save(true)} disabled={saving||!canWrite} className="rounded-lg border border-[#16834b] text-[#17683c] py-3 text-sm font-bold disabled:opacity-50">{saving?'Saving…':'Submit for approval · send now'}</button><button type="button" onClick={()=>void save(false)} disabled={saving||!canWrite} className="rounded-lg bg-[#16834b] text-white py-3 text-sm font-bold disabled:opacity-50">{saving?'Saving…':'Schedule campaign'}</button></div>
    <p className="text-[11px] text-[#8a6b31]">No email is sent at this step. An authorised approver must approve the campaign; immediate dispatch then depends on the production email worker.</p>
    </div>
    <div className="border rounded-lg p-3"><div className="flex justify-between items-center mb-3"><h3 className="text-sm font-bold">Scheduled campaigns</h3><button onClick={()=>void load()} className="text-xs underline">Refresh</button></div>
     {loading?<p className="text-xs text-[#718078]">Loading calendar…</p>:campaigns.length===0?<p className="text-xs text-[#718078]">No campaigns saved yet.</p>:<div className="space-y-2 max-h-80 overflow-y-auto">{campaigns.map(c=><div key={c.id} className="border rounded-lg p-3"><div className="flex justify-between gap-2"><strong className="text-xs">{c.name}</strong><span className="text-[10px] uppercase text-[#52635a]">{c.status} · {c.approval_status||'pending'}</span></div><p className="text-xs text-[#718078] mt-1">{c.subject}</p><p className="text-[10px] text-[#718078] mt-1">{c.recurrence_enabled?'Repeats · '+c.recurrence_days.map(d=>weekdays[d-1]?.label).join(', ')+' · '+c.delivery_times.join(', '):'One-time'} · {c.next_run_at?new Date(c.next_run_at).toLocaleString('en-US',{timeZone:'Africa/Lagos'}):'No next run'}</p><div className="flex justify-between items-center mt-2"><span className="text-[10px] text-[#718078]">Sent {c.sent_count||0} · Failed {c.failed_count||0}</span>{c.status==='draft'&&c.approval_status==='pending'&&<button onClick={()=>void approve(c.id)} className="text-xs underline font-semibold">{c.send_immediately?'Approve & send now':'Approve & schedule'}</button>}{['scheduled','paused'].includes(c.status)&&<button onClick={()=>void action(c.id,c.status==='paused'?'resume':'pause')} className="text-xs underline">{c.status==='paused'?'Resume':'Pause'}</button>}</div></div>)}</div>}
    </div>
    </div>
   </>}
  </div>
  {error&&<p role="alert" className="text-xs text-red-600 mt-3">{error}</p>}
 </section>;
};
