import React,{useEffect,useMemo,useState} from 'react';
import {useApp} from '../../contexts/AppContext';
import {apiRequest} from '../../services/apiClient';
import {PageHeader,StatCard} from '../../components/ui/DataPrimitives';
import {AiOptionalUsageNotice} from '../../components/ai/AiOptionalUsageNotice';
import {EmailCampaignPlanner} from '../crm/EmailCampaignPlanner';
import {Bold,Italic,Underline,Link as LinkIcon,Image as ImageIcon,List, ListOrdered,AlignLeft,Heading2,Minus} from 'lucide-react';

type Pillar={name:string;purpose:string;audienceTension:string;strategicAngle:string;exampleTopics:string[];recommendedEmailType:string};
type Topic={id:string;plan_id:string;send_date:string;pillar:string;topic:string;purpose:string;email_type:string;audience_stage:string;angle:string;subject_line:string;subject_alternatives:string[];preview_text:string;primary_cta:string;proof_needed:string[];opening_hook:string;body_text:string;body_html:string;cta_url:string;personalization_notes:string[];sales_rationale:string;recommended_follow_up:string;copy_status:string};
type Plan={id:string;name:string;strategy_summary:string;start_date:string;end_date:string;emails_per_week:number;pillars:Pillar[]};
type AudienceContact={id:string;firstName:string;lastName:string;email:string;company:string;tags:string[]};
type Brainstorm={strategicDiagnosis:string;positioningOpportunity:string;audienceSegments:Array<{name:string;pain:string;desire:string;objections:string[];buyingTriggers:string[]}>;emailPillars:Pillar[];discoveryQuestions:Array<{id:string;question:string;whyItMatters:string}>;recommendedCadence:{emailsPerWeek:number;days:string[];reason:string};firstCampaignAngle:string;modelUsed?:string};
const week=[{day:1,label:'Mon'},{day:2,label:'Tue'},{day:3,label:'Wed'},{day:4,label:'Thu'},{day:5,label:'Fri'},{day:6,label:'Sat'},{day:0,label:'Sun'}];
const typeLabel=(v:string)=>v.replace(/_/g,' ').replace(/\b\w/g,x=>x.toUpperCase());
const datePlus=(n:number)=>{const d=new Date();d.setDate(d.getDate()+n);return d.toISOString().slice(0,10);};


const htmlToText=(html:string)=>{const el=document.createElement('div');el.innerHTML=html;return (el.innerText||el.textContent||'').trim();};
const escapeHtml=(value:string)=>value.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]||c));
const plainEmailHtml=(value:string)=>'<div>'+value.split(/\n\s*\n/).map(p=>'<p>'+escapeHtml(p).replace(/\n/g,'<br>')+'</p>').join('')+'</div>';
const RichEmailEditor:React.FC<{value:string;fallbackText:string;onChange:(html:string,text:string)=>void}>=({value,fallbackText,onChange})=>{
 const editor=React.useRef<HTMLDivElement>(null);
 const [imageUrl,setImageUrl]=useState('');
 const [linkUrl,setLinkUrl]=useState('');
 useEffect(()=>{if(editor.current&&editor.current.innerHTML!==(value||plainEmailHtml(fallbackText)))editor.current.innerHTML=value||plainEmailHtml(fallbackText);},[value,fallbackText]);
 const command=(name:string,arg?:string)=>{editor.current?.focus();document.execCommand(name,false,arg);if(editor.current)onChange(editor.current.innerHTML,htmlToText(editor.current.innerHTML));};
 const insertImage=()=>{const url=imageUrl.trim();if(!/^https:\/\//i.test(url)){return;}command('insertImage',url);setImageUrl('');};
 const insertLink=()=>{const url=linkUrl.trim();if(!/^https:\/\//i.test(url)){return;}command('createLink',url);setLinkUrl('');};
 return <div className="rounded-xl border border-[#dfe7e1] overflow-hidden">
  <div className="flex flex-wrap items-center gap-1 bg-[#f7faf8] border-b p-2">
   <button type="button" title="Bold" onClick={()=>command('bold')} className="p-2 rounded hover:bg-white"><Bold size={15}/></button>
   <button type="button" title="Italic" onClick={()=>command('italic')} className="p-2 rounded hover:bg-white"><Italic size={15}/></button>
   <button type="button" title="Underline" onClick={()=>command('underline')} className="p-2 rounded hover:bg-white"><Underline size={15}/></button>
   <span className="w-px h-5 bg-[#dfe7e1] mx-1"/>
   <button type="button" title="Heading" onClick={()=>command('formatBlock','h2')} className="p-2 rounded hover:bg-white"><Heading2 size={15}/></button>
   <button type="button" title="Bulleted list" onClick={()=>command('insertUnorderedList')} className="p-2 rounded hover:bg-white"><List size={15}/></button>
   <button type="button" title="Numbered list" onClick={()=>command('insertOrderedList')} className="p-2 rounded hover:bg-white"><ListOrdered size={15}/></button>
   <button type="button" title="Align left" onClick={()=>command('justifyLeft')} className="p-2 rounded hover:bg-white"><AlignLeft size={15}/></button>
   <button type="button" title="Horizontal divider" onClick={()=>command('insertHorizontalRule')} className="p-2 rounded hover:bg-white"><Minus size={15}/></button>
  </div>
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 p-2 bg-white border-b">
   <div className="flex gap-1"><input value={linkUrl} onChange={e=>setLinkUrl(e.target.value)} placeholder="https:// link URL" className="min-w-0 flex-1 border rounded-md px-2 py-1.5 text-xs"/><button type="button" onClick={insertLink} className="border rounded-md px-2 text-xs inline-flex items-center gap-1"><LinkIcon size={13}/> Link</button></div>
   <div className="flex gap-1"><input value={imageUrl} onChange={e=>setImageUrl(e.target.value)} placeholder="https:// image URL" className="min-w-0 flex-1 border rounded-md px-2 py-1.5 text-xs"/><button type="button" onClick={insertImage} className="border rounded-md px-2 text-xs inline-flex items-center gap-1"><ImageIcon size={13}/> Image</button></div>
  </div>
  <div ref={editor} contentEditable suppressContentEditableWarning onInput={e=>{const html=e.currentTarget.innerHTML;onChange(html,htmlToText(html));}} className="min-h-[360px] max-h-[720px] overflow-y-auto p-4 text-sm leading-7 text-[#24352b] outline-none [&_p]:my-3 [&_h2]:text-lg [&_h2]:font-bold [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_a]:text-[#16834b] [&_a]:underline [&_img]:max-w-full [&_img]:h-auto" data-placeholder="Write your email here..."/>
  <div className="px-3 py-2 border-t bg-[#fbfdfb] text-[10px] text-[#718078]">Use publicly hosted HTTPS images for reliable email display. Image visibility depends on each recipient's email client settings.</div>
 </div>;
};

export const EmailMarketingStudioModule:React.FC=()=>{
 const {activeOrgId,organizations,hasPermission,showToast,switchOrganization}=useApp();
 const [brief,setBrief]=useState({businessChallenge:'',businessDescription:'',audience:'',productsServices:'',primaryOffer:'',salesGoal:'',emailChallenges:'',pastEmailPerformance:'',customerObjections:'',competitorsAlternatives:'',brandVoice:'',proofAssets:'',topicsToAvoid:'',additionalContext:''});
 const [brainstorm,setBrainstorm]=useState<Brainstorm|null>(null);
 const [answers,setAnswers]=useState<Record<string,string>>({});
 const [plans,setPlans]=useState<Plan[]>([]);
 const [contacts,setContacts]=useState<AudienceContact[]>([]);
 const [topics,setTopics]=useState<Topic[]>([]);
 const [activePlanId,setActivePlanId]=useState('');
 const [cadence,setCadence]=useState(3);
 const [sendDays,setSendDays]=useState<number[]>([2,4,6]);
 const [startDate,setStartDate]=useState(datePlus(1));
 const [endDate,setEndDate]=useState(datePlus(30));
 const [timezone,setTimezone]=useState('Africa/Lagos');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [editing,setEditing]=useState<Topic|null>(null);
 const [copyTone,setCopyTone]=useState('Confident, sharp and human direct-response');
 const [revisionDirection,setRevisionDirection]=useState('');
 const [subject,setSubject]=useState('');
 const [preview,setPreview]=useState('');
 const [body,setBody]=useState('');
 const [bodyHtml,setBodyHtml]=useState('');
 const [campaignTopic,setCampaignTopic]=useState<Topic|null>(null);
 const [selectedAudience,setSelectedAudience]=useState<string[]>([]);
 const [audienceSearch,setAudienceSearch]=useState('');
 const canRead=hasPermission('marketing.read')||hasPermission('marketing.write');
 const canWrite=hasPermission('marketing.write');
 const filteredContacts=useMemo(()=>contacts.filter(c=>[c.firstName,c.lastName,c.email,c.company,...(c.tags||[])].join(' ').toLowerCase().includes(audienceSearch.toLowerCase())),[contacts,audienceSearch]);
 const activePlan=plans.find(p=>p.id===activePlanId)||plans[0]||null;
 const activeTopics=topics.filter(t=>!activePlan||t.plan_id===activePlan.id).sort((a,b)=>a.send_date.localeCompare(b.send_date));
 const setField=(key:keyof typeof brief,value:string)=>setBrief(old=>({...old,[key]:value}));
 const load=async()=>{if(!activeOrgId||activeOrgId==='all')return;try{const [r,a]=await Promise.all([apiRequest<{plans:Plan[];topics:Topic[]}>('/api/email/strategy-plans',{headers:{'X-Organization-Id':activeOrgId}}),apiRequest<{contacts:AudienceContact[]}>('/api/email/strategy/audience',{headers:{'X-Organization-Id':activeOrgId}})]);setPlans(r.plans||[]);setTopics(r.topics||[]);setContacts(a.contacts||[]);if(!activePlanId&&r.plans?.[0])setActivePlanId(r.plans[0].id);}catch(e:any){setError(e?.message||'Unable to load email strategy plans.');}};
 useEffect(()=>{void load();},[activeOrgId]);
 const brainstormNow=async()=>{if(!canWrite||!activeOrgId||activeOrgId==='all')return;setBusy(true);setError('');try{const r=await apiRequest<Brainstorm>('/api/email/strategy/brainstorm',{method:'POST',headers:{'X-Organization-Id':activeOrgId},body:JSON.stringify({...brief,clarifyingAnswers:answers})});setBrainstorm(r);setCadence(r.recommendedCadence?.emailsPerWeek||3);setSendDays((r.recommendedCadence?.days||['Tue','Thu','Sat']).map(x=>week.find(d=>d.label.toLowerCase()===x.slice(0,3).toLowerCase())?.day).filter((x):x is number=>x!==undefined));showToast('Paddy has completed the email strategy diagnosis.');}catch(e:any){setError(e?.message||'Email strategy brainstorm failed.');}finally{setBusy(false);}};
 const generateCalendar=async()=>{if(!canWrite||!brainstorm||!activeOrgId||activeOrgId==='all')return;setBusy(true);setError('');try{const r=await apiRequest<{plan:Plan;topics:Topic[];modelUsed:string}>('/api/email/strategy/plans',{method:'POST',headers:{'X-Organization-Id':activeOrgId},body:JSON.stringify({businessContext:{...brief,clarifyingAnswers:answers},...brief,clarifyingAnswers:answers,pillars:brainstorm.emailPillars,cadence,sendDays,startDate,endDate,timezone})});setPlans(old=>[r.plan,...old]);setTopics(old=>[...old,...r.topics]);setActivePlanId(r.plan.id);showToast(`Paddy created ${r.topics.length} email topics for your calendar.`);}catch(e:any){setError(e?.message||'Could not generate the email calendar.');}finally{setBusy(false);}};
 const develop=async(topic:Topic)=>{if(!canWrite)return;setBusy(true);setError('');try{const r=await apiRequest<{topic:Topic}>(`/api/email/strategy/topics/${topic.id}/develop`,{method:'POST',headers:{'X-Organization-Id':activeOrgId},body:JSON.stringify({tone:copyTone,direction:revisionDirection})});setTopics(old=>old.map(t=>t.id===r.topic.id?r.topic:t));setEditing(r.topic);setSubject(r.topic.subject_line);setPreview(r.topic.preview_text);setBody(r.topic.body_text);setBodyHtml(r.topic.body_html||'');setRevisionDirection('');showToast('Paddy developed the email. Review the copy before approval.');}catch(e:any){setError(e?.message||'Email development failed.');}finally{setBusy(false);}};
 const saveCopy=async(action:'save_draft'|'approve'|'request_revision'|'reject')=>{if(!editing)return;setBusy(true);setError('');try{const r=await apiRequest<{topic:Topic}>(`/api/email/strategy/topics/${editing.id}`,{method:'PATCH',headers:{'X-Organization-Id':activeOrgId},body:JSON.stringify({action,subjectLine:subject,previewText:preview,bodyText:body,bodyHtml})});setTopics(old=>old.map(t=>t.id===r.topic.id?r.topic:t));setEditing(r.topic);if(action==='approve'){showToast('Email copy approved. It is ready for campaign delivery.');}else if(action==='request_revision')showToast('Revision requested.');else if(action==='reject')showToast('Email copy rejected.');else showToast('Email draft saved.');}catch(e:any){setError(e?.message||'Could not save email review.');}finally{setBusy(false);}};
 const toggleAudience=(id:string)=>setSelectedAudience(old=>old.includes(id)?old.filter(x=>x!==id):[...old,id]);
 const selectFirst=(count:number)=>setSelectedAudience(old=>Array.from(new Set([...old,...filteredContacts.slice(0,count).map(c=>c.id)])));
 const selectAll=()=>setSelectedAudience(old=>{
  const visibleIds=filteredContacts.map(c=>c.id);
  const allVisible=visibleIds.length>0&&visibleIds.every(id=>old.includes(id));
  return allVisible?old.filter(id=>!visibleIds.includes(id)):Array.from(new Set([...old,...visibleIds]));
 });
 const clearAudience=()=>setSelectedAudience([]);
 if(!canRead)return <div className="p-6 text-sm text-[#718078]">You do not have permission to view Email Marketing Studio.</div>;
 if(!activeOrgId||activeOrgId==='all')return <div className="p-6"><PageHeader eyebrow="Email strategy" title="Email Marketing Studio" subtitle="Select one workspace to build an email revenue strategy."/>{organizations.map(o=><button key={o.id} onClick={()=>switchOrganization(o.id)} className="mr-2 border rounded-lg px-3 py-2 text-xs">{o.name}</button>)}</div>;
 return <div className="space-y-5">
  <PageHeader eyebrow="Paddy AI · Email revenue & conversion" title="Email Marketing Studio" subtitle="Plan and write email campaigns manually, or use Paddy AI for optional strategy and copy assistance. Review, approve and connect campaigns to delivery."/>
  <AiOptionalUsageNotice />
  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
   <StatCard label="Strategy plans" value={plans.length} detail="Saved workspace strategies"/>
   <StatCard label="Planned emails" value={topics.length} detail="Topics across your calendars"/>
   <StatCard label="Approved copy" value={topics.filter(t=>t.copy_status==='approved'||t.copy_status==='linked_to_campaign').length} detail="Human-reviewed emails"/>
  </div>
  <div className="flex flex-wrap gap-2">
   <span className="rounded-full bg-[#eef8f1] px-3 py-1.5 text-xs font-semibold text-[#17683c]">1 · Strategy lab</span>
   <span className="rounded-full bg-[#f2f5f3] px-3 py-1.5 text-xs">2 · 30-day calendar</span>
   <span className="rounded-full bg-[#f2f5f3] px-3 py-1.5 text-xs">3 · Copy approval</span>
   <span className="rounded-full bg-[#f2f5f3] px-3 py-1.5 text-xs">4 · Campaign delivery</span>
  </div>
  <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
   <div className="flex flex-wrap items-center justify-between gap-3 mb-4"><div><h2 className="font-bold text-base">Paddy's email strategy room</h2><p className="text-xs text-[#718078] mt-1">Tell Paddy what is happening in the business. It will challenge the brief and find the commercial angle.</p></div><span className="text-[10px] text-[#718078]">Brand profile + workspace knowledge included</span></div>
   <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
    {([
     ['businessChallenge','What is the biggest business or sales challenge right now?','We are getting leads but they are not converting...'],
     ['businessDescription','Describe the business and how it makes money.','What we sell, how we deliver, our business model...'],
     ['audience','Who exactly are we emailing?','Job titles, industries, buying stage, location, decision makers...'],
     ['productsServices','Products and services to focus on','What you sell and the value customers receive...'],
     ['primaryOffer','What offer should the emails ultimately sell?','Service, product, consultation, demo, course, event...'],
     ['salesGoal','What should email marketing achieve?','Bookings, sales, repeat purchases, activation, retention...'],
     ['emailChallenges','What has not worked with email so far?','Low opens, weak clicks, no replies, poor conversions...'],
     ['pastEmailPerformance','What do you know about previous email performance?','Open rate, clicks, replies, unsubscribes, sales, examples...'],
     ['customerObjections','What objections stop people from buying?','Price, trust, timing, complexity, need for approval...'],
     ['competitorsAlternatives','What alternatives do customers compare you with?','Competitors, doing nothing, DIY, other solutions...'],
     ['brandVoice','How should the brand sound?','Warm expert, challenger, premium, playful, direct...'],
     ['proofAssets','What proof can we use?','Verified results, testimonials, case studies, credentials...'],
     ['topicsToAvoid','Claims or topics Paddy must avoid','Unverified promises, sensitive subjects, unavailable offers...'],
     ['additionalContext','Anything else Paddy should know','Seasonality, sales cycle, customer journey, constraints...'],
    ] as const).map(([key,label,placeholder])=><label key={key} className="block"><span className="block text-xs font-semibold mb-1">{label}</span><textarea value={brief[key]} onChange={e=>setField(key,e.target.value)} placeholder={placeholder} rows={2} className="w-full resize-y rounded-lg border border-[#dfe7e1] p-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#16834b]"/></label>)}
   </div>
   <button disabled={busy||!canWrite} onClick={()=>void brainstormNow()} className="mt-4 rounded-lg bg-[#16834b] px-4 py-2.5 text-xs font-bold text-white disabled:opacity-50">{busy?'Paddy is thinking…':'Brainstorm strategy with Paddy AI'}</button>
   {brainstorm&&<div className="mt-5 space-y-4 border-t pt-4">
    <div className="rounded-xl bg-[#f5faf6] p-4"><h3 className="text-sm font-bold">Commercial diagnosis</h3><p className="text-sm mt-2">{brainstorm.strategicDiagnosis}</p><p className="text-xs mt-2 text-[#17683c]">{brainstorm.positioningOpportunity}</p><p className="text-xs text-[#718078] mt-2">First campaign angle: {brainstorm.firstCampaignAngle}</p></div>
    <div><h3 className="text-sm font-bold mb-2">Audience segments and buying psychology</h3><div className="grid grid-cols-1 md:grid-cols-2 gap-2">{(brainstorm.audienceSegments||[]).map((a,i)=><div key={i} className="border rounded-lg p-3"><strong className="text-xs">{a.name}</strong><p className="text-xs mt-1">Pain: {a.pain}</p><p className="text-xs">Desire: {a.desire}</p><p className="text-[11px] text-[#718078] mt-1">Objections: {(a.objections||[]).join(' · ')}</p></div>)}</div></div>
    <div><h3 className="text-sm font-bold mb-2">Email pillars</h3><div className="grid grid-cols-1 md:grid-cols-2 gap-2">{(brainstorm.emailPillars||[]).map((p,i)=><div key={i} className="border border-[#e6ece8] rounded-lg p-3"><div className="flex justify-between gap-2"><strong className="text-xs">{p.name}</strong><span className="text-[10px] text-[#17683c]">{typeLabel(p.recommendedEmailType)}</span></div><p className="text-xs text-[#718078] mt-1">{p.purpose}</p><p className="text-xs mt-2">{p.strategicAngle}</p><ul className="list-disc pl-4 mt-2 space-y-1">{p.exampleTopics?.map((t,j)=><li key={j} className="text-xs">{t}</li>)}</ul></div>)}</div></div>
    {(brainstorm.discoveryQuestions||[]).length>0&&<div><h3 className="text-sm font-bold mb-2">Paddy's discovery questions</h3>{brainstorm.discoveryQuestions.map(q=><label key={q.id} className="block mb-2"><span className="text-xs font-semibold">{q.question}</span><span className="block text-[10px] text-[#718078]">{q.whyItMatters}</span><input value={answers[q.id]||''} onChange={e=>setAnswers(old=>({...old,[q.id]:e.target.value}))} className="mt-1 w-full border rounded-lg p-2 text-xs" placeholder="Your answer"/></label>)}</div>}
    <div className="rounded-lg border p-3"><h3 className="text-xs font-bold mb-2">Build your first 30-day email calendar</h3><div className="grid grid-cols-1 sm:grid-cols-3 gap-2"><label className="text-xs">Emails per week<input type="number" min={1} max={7} value={cadence} onChange={e=>{const n=Math.max(1,Math.min(7,Number(e.target.value)));setCadence(n);setSendDays(old=>[...new Set([...old,...week.map(d=>d.day)])].slice(0,n));}} className="block w-full border rounded-lg p-2 mt-1"/></label><label className="text-xs">Start date<input type="date" value={startDate} onChange={e=>setStartDate(e.target.value)} className="block w-full border rounded-lg p-2 mt-1"/></label><label className="text-xs">End date<input type="date" value={endDate} onChange={e=>setEndDate(e.target.value)} className="block w-full border rounded-lg p-2 mt-1"/></label></div><div className="flex flex-wrap gap-2 mt-3">{week.map(d=><button type="button" key={d.day} onClick={()=>setSendDays(old=>{const next=old.includes(d.day)?old.filter(x=>x!==d.day):[...old,d.day];setCadence(next.length||1);return next;})} className={'border rounded-md px-3 py-1.5 text-xs '+(sendDays.includes(d.day)?'bg-[#eef8f1] border-[#16834b] text-[#17683c]':'')}>{d.label}</button>)}</div><p className="text-[10px] text-[#718078] mt-2">Paddy will create one topic per selected send date. At three emails per week, a 30-day plan will contain approximately 13 emails.</p><button disabled={busy||!canWrite||!sendDays.length} onClick={()=>void generateCalendar()} className="mt-3 rounded-lg bg-[#16834b] text-white px-4 py-2.5 text-xs font-bold disabled:opacity-50">{busy?'Building calendar…':'Generate email calendar'}</button></div>
   </div>}
  </section>
  {plans.length>0&&<section className="bg-white border border-[#e6ece8] rounded-xl p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-bold text-base">Email strategy calendar</h2><p className="text-xs text-[#718078] mt-1">Select a saved strategy to review and develop its topics.</p></div><select value={activePlan?.id||''} onChange={e=>setActivePlanId(e.target.value)} className="border rounded-lg px-3 py-2 text-xs">{plans.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div><p className="text-xs text-[#718078] mt-3">{activePlan?.strategy_summary}</p>
   <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4">{activeTopics.map(t=><div key={t.id} className="border border-[#e6ece8] rounded-lg p-3"><div className="flex items-center justify-between gap-2"><span className="text-[10px] text-[#718078]">{new Date(t.send_date+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short',weekday:'short'})}</span><span className={'rounded-full px-2 py-1 text-[10px] '+(t.copy_status==='approved'?'bg-[#eef8f1] text-[#17683c]':'bg-[#f3f5f3] text-[#68746c]')}>{typeLabel(t.copy_status)}</span></div><h3 className="text-sm font-bold mt-2">{t.topic}</h3><p className="text-[11px] text-[#718078] mt-1">{t.pillar} · {typeLabel(t.email_type)} · {typeLabel(t.audience_stage)}</p><p className="text-xs mt-2">{t.subject_line}</p><div className="flex flex-wrap gap-2 mt-3">{t.copy_status==='idea'||t.copy_status==='revision_requested'||t.copy_status==='rejected'?<button disabled={busy||!canWrite} onClick={()=>void develop(t)} className="rounded-md bg-[#16834b] text-white px-3 py-1.5 text-xs font-semibold">Paddy: write this email</button>:<button onClick={()=>{setEditing(t);setSubject(t.subject_line);setPreview(t.preview_text);setBody(t.body_text);setBodyHtml(t.body_html||'');}} className="rounded-md border px-3 py-1.5 text-xs">Review copy</button>}{t.copy_status==='approved'&&<button onClick={()=>{setCampaignTopic(t);setSelectedAudience(contacts.map(c=>c.id));}} className="rounded-md border border-[#16834b] text-[#17683c] px-3 py-1.5 text-xs font-semibold">Build campaign</button>}</div></div>)}</div>
  </section>}
  {editing&&<section className="bg-white border border-[#e6ece8] rounded-xl p-5"><div className="flex justify-between gap-3"><div><h2 className="font-bold text-base">Email copy review</h2><p className="text-xs text-[#718078] mt-1">{editing.topic} · {typeLabel(editing.email_type)}</p></div><button onClick={()=>setEditing(null)} className="text-xs underline">Close</button></div><div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-4"><label className="text-xs font-semibold">Copywriting tone<select value={copyTone} onChange={e=>setCopyTone(e.target.value)} className="block w-full border rounded-lg p-2 mt-1"><option>Confident, sharp and human direct-response</option><option>Warm expert and relationship-led</option><option>Story-led and emotionally engaging</option><option>Premium and consultative</option><option>Playful challenger with wit</option><option>Short, punchy and high-urgency without pressure</option></select></label><label className="text-xs font-semibold">Subject line<input value={subject} onChange={e=>setSubject(e.target.value)} maxLength={180} className="block w-full border rounded-lg p-2 mt-1"/></label><label className="text-xs font-semibold">Preview text<input value={preview} onChange={e=>setPreview(e.target.value)} maxLength={250} className="block w-full border rounded-lg p-2 mt-1"/></label></div><div className="mt-3"><div className="text-xs font-semibold mb-1">Email body</div><RichEmailEditor value={bodyHtml} fallbackText={body} onChange={(html,text)=>{setBodyHtml(html);setBody(text);}}/></div><label className="block text-xs font-semibold mt-3">Tell Paddy how to improve this draft<textarea value={revisionDirection} onChange={e=>setRevisionDirection(e.target.value)} rows={2} placeholder="Make the opening stronger, address the price objection, use a more consultative tone..." className="block w-full border rounded-lg p-2 mt-1 text-xs"/></label><button disabled={busy||!canWrite} onClick={()=>void develop(editing)} className="mt-2 border border-[#16834b] text-[#17683c] rounded-lg px-3 py-2 text-xs font-semibold">Ask Paddy to revise this email</button><div className="rounded-lg bg-[#f5faf6] p-3 mt-3"><strong className="text-xs">Paddy's sales rationale</strong><p className="text-xs mt-1">{editing.sales_rationale}</p>{editing.proof_needed?.length>0&&<p className="text-xs text-[#946b20] mt-2">Verify before approval: {editing.proof_needed.join(' · ')}</p>}<p className="text-xs mt-2">Next step: {editing.recommended_follow_up}</p></div><div className="flex flex-wrap gap-2 mt-4"><button disabled={busy} onClick={()=>void saveCopy('save_draft')} className="border rounded-lg px-3 py-2 text-xs font-semibold">Save edits</button><button disabled={busy||!subject.trim()||!body.trim()} onClick={()=>void saveCopy('approve')} className="bg-[#16834b] text-white rounded-lg px-3 py-2 text-xs font-bold">Approve copy</button><button disabled={busy} onClick={()=>void saveCopy('request_revision')} className="border rounded-lg px-3 py-2 text-xs">Request revision</button><button disabled={busy} onClick={()=>void saveCopy('reject')} className="border border-red-200 text-red-700 rounded-lg px-3 py-2 text-xs">Reject</button></div></section>}
  {campaignTopic&&<section className="bg-white border border-[#e6ece8] rounded-xl p-5"><div className="flex justify-between gap-3"><div><h2 className="font-bold text-base">Connect approved email to campaign delivery</h2><p className="text-xs text-[#718078] mt-1">{campaignTopic.topic}</p></div><button onClick={()=>setCampaignTopic(null)} className="text-xs underline">Close</button></div><div className="mt-4"><h3 className="text-xs font-bold">Choose opted-in CRM audience</h3><p className="text-[11px] text-[#718078] mt-1">Only contacts with an email address and recorded email opt-in are shown. The dispatcher rechecks consent and suppression before every send.</p><input value={audienceSearch} onChange={e=>setAudienceSearch(e.target.value)} placeholder="Search contacts, companies or tags" className="w-full border rounded-lg p-2 mt-2 text-xs"/><div className="flex flex-wrap justify-between items-center gap-2 mt-3"><span className="text-xs font-semibold">{selectedAudience.length.toLocaleString()} selected · {contacts.length.toLocaleString()} eligible contacts loaded</span><button onClick={selectAll} className="text-xs underline">{filteredContacts.length>0&&filteredContacts.every(c=>selectedAudience.includes(c.id))?'Clear filtered':'Select filtered'}</button></div><div className="flex flex-wrap items-center gap-2 mt-2"><span className="text-[10px] text-[#718078]">Quick select:</span>{[50,100,250,500].map(n=><button key={n} type="button" disabled={!filteredContacts.length} onClick={()=>selectFirst(n)} className="rounded-md border border-[#dfe7e1] px-2.5 py-1.5 text-[11px] font-semibold hover:border-[#16834b] disabled:opacity-40">Add first {n}</button>)}<button type="button" onClick={clearAudience} disabled={!selectedAudience.length} className="rounded-md border border-[#f0d2d2] px-2.5 py-1.5 text-[11px] text-[#a13636] disabled:opacity-40">Clear all</button></div><div className="max-h-72 overflow-y-auto border rounded-lg mt-2 divide-y">{filteredContacts.map(c=><label key={c.id} className="flex items-center gap-2 p-2.5 text-xs hover:bg-[#f7faf8] cursor-pointer"><input type="checkbox" className="h-4 w-4 accent-[#16834b] shrink-0" checked={selectedAudience.includes(c.id)} onChange={()=>toggleAudience(c.id)}/><span className="min-w-0"><span className="block font-semibold text-[#24372b]">{c.firstName} {c.lastName}</span><span className="block text-[#718078]">{c.email}{c.company ? ' · '+c.company : ''}</span></span></label>)}</div></div><EmailCampaignPlanner key={campaignTopic.id} contactIds={selectedAudience} audienceLabel={`${selectedAudience.length} opted-in CRM contacts`} initialDraft={{name:campaignTopic.topic,subject:campaignTopic.subject_line,htmlContent:campaignTopic.body_html}} sourceTopicId={campaignTopic.id}/></section>}
  {error&&<p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">{error}</p>}
 </div>;
};
