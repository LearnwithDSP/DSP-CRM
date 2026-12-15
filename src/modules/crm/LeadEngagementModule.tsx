import React, { useMemo, useState } from 'react';
import { Mail, MessageCircle, Users, ShieldCheck, Sparkles, Send, CheckCircle2, AlertCircle } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { HelpTip } from '../../components/ui/HelpTip';

export const LeadEngagementModule: React.FC = () => {
  const { workspace, activeOrganization } = useApp();
  const contacts = workspace?.contacts || [];
  const [channel, setChannel] = useState<'email' | 'whatsapp'>('email');
  const [segment, setSegment] = useState('all');
  const [objective, setObjective] = useState('');
  const [draft, setDraft] = useState('');
  const [approved, setApproved] = useState(false);
  const [tone, setTone] = useState('Helpful and professional');

  const segments = useMemo(() => Array.from(new Set(contacts.flatMap((contact) => contact.tags || []))).sort(), [contacts]);
  const audience = contacts.filter((contact) => segment === 'all' || (contact.tags || []).includes(segment));
  const eligible = audience.filter((contact) => contact.consentStatus === 'opted_in' && (channel === 'email' ? Boolean(contact.email?.trim()) : Boolean(contact.phone?.trim())));
  const missing = audience.length - eligible.length;

  const prepareDraft = () => {
    const label = segment === 'all' ? 'our community' : segment;
    setDraft(channel === 'email'
      ? `Subject: A quick update for you\n\nHello,\n\nWe wanted to share an update with ${label}. ${objective.trim() || 'We have something useful to share with you.'}\n\nWould you like to learn more? Reply to this email and our team will be happy to help.\n\nBest regards`
      : `Hello! We wanted to share an update with ${label}. ${objective.trim() || 'We have something useful to share with you.'} Would you like to learn more? Reply here and our team will be happy to help.`);
    setApproved(false);
  };

  return <div>
    <PageHeader eyebrow="CRM · Relationship building" title="Lead engagement"
      subtitle={`Create thoughtful email and WhatsApp follow-ups for ${activeOrganization?.name || 'this project'}.`}
      actions={<div className="flex items-center gap-2 text-xs text-[#718078]">Approval required <HelpTip title="Human approval">Paddy AI can help prepare communication. A team member must review and approve every campaign before any sending workflow can begin.</HelpTip></div>} />
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
      <StatCard label="Segment audience" value={audience.length} detail="Contacts in the selected audience" icon={<Users className="w-4 h-4"/>}/>
      <StatCard label="Eligible recipients" value={eligible.length} detail={channel === 'email' ? 'Opted-in contacts with email' : 'Opted-in contacts with phone'} icon={channel === 'email' ? <Mail className="w-4 h-4"/> : <MessageCircle className="w-4 h-4'/>}/>
      <StatCard label="Excluded" value={missing} detail="Missing channel details or no recorded opt-in" icon={<ShieldCheck className="w-4 h-4"/>}/>
    </div>
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,.9fr)] gap-4">
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4"><h2 className="font-bold text-sm text-[#15221b]">Build a message</h2><HelpTip title="Message brief">Choose who you want to reach, select a channel and tell Paddy AI what the communication should achieve.</HelpTip></div>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">Audience segment</label>
        <select value={segment} onChange={e=>setSegment(e.target.value)} className="w-full border border-[#dfe7e1] rounded-lg p-2.5 text-sm mb-4 bg-white">
          <option value="all">All contacts</option>{segments.map(tag=><option key={tag} value={tag}>{tag}</option>)}
        </select>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">Communication channel</label>
        <div className="grid grid-cols-2 gap-2 mb-4">
          <button onClick={()=>{setChannel('email');setApproved(false)}} className={`rounded-lg border p-3 text-sm font-semibold flex items-center justify-center gap-2 ${channel==='email'?'border-[#16834b] bg-[#eef8f1] text-[#17683c]':'border-[#e6ece8] text-[#52635a]'}`}><Mail className="w-4 h-4"/> Email</button>
          <button onClick={()=>{setChannel('whatsapp');setApproved(false)}} className={`rounded-lg border p-3 text-sm font-semibold flex items-center justify-center gap-2 ${channel==='whatsapp'?'border-[#16834b] bg-[#eef8f1] text-[#17683c]':'border-[#e6ece8] text-[#52635a]'}`}><MessageCircle className="w-4 h-4"/> WhatsApp</button>
        </div>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">What should this message achieve?</label>
        <textarea value={objective} onChange={e=>setObjective(e.target.value)} rows={3} placeholder="e.g. Follow up with people who asked about our services and invite them to book a consultation." className="w-full border border-[#dfe7e1] rounded-lg p-3 text-sm mb-4 resize-y"/>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">Writing style</label>
        <select value={tone} onChange={e=>setTone(e.target.value)} className="w-full border border-[#dfe7e1] rounded-lg p-2.5 text-sm mb-4 bg-white"><option>Helpful and professional</option><option>Warm and conversational</option><option>Direct and concise</option><option>Educational and reassuring</option></select>
        <button onClick={prepareDraft} className="w-full rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white py-2.5 text-sm font-bold flex items-center justify-center gap-2"><Sparkles className="w-4 h-4"/> Prepare message draft</button>
        <p className="text-[11px] text-[#829087] mt-2">Draft preview scaffold: live Paddy AI generation and campaign persistence are the next integration step.</p>
      </section>
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3"><h2 className="font-bold text-sm text-[#15221b]">Review & approval</h2><HelpTip title="Approval gate">Review the message and recipient count before approval. Approval must be recorded before scheduling or sending is enabled.</HelpTip></div>
        <div className="flex items-center justify-between mb-3"><span className="text-xs text-[#718078]">Estimated recipients</span><strong className="text-sm tabular-nums">{eligible.length}</strong></div>
        <div className="flex items-center justify-between mb-4"><span className="text-xs text-[#718078]">Writing style</span><span className="text-xs font-semibold text-[#52635a]">{tone}</span></div>
        <textarea value={draft} onChange={e=>{setDraft(e.target.value);setApproved(false)}} rows={12} placeholder="Your message draft will appear here. Review and edit it before approval." className="w-full border border-[#dfe7e1] rounded-lg p-3 text-sm resize-y"/>
        {draft && <div className="mt-3 flex items-center gap-2"><button onClick={()=>setApproved(true)} className="flex-1 rounded-lg bg-[#16834b] text-white py-2.5 text-xs font-bold flex items-center justify-center gap-2"><CheckCircle2 className="w-4 h-4"/> Approve draft</button><button onClick={()=>{setDraft('');setApproved(false)}} className="rounded-lg border border-[#e6ece8] px-3 py-2.5 text-xs font-semibold">Clear</button></div>}
        {approved && <div className="mt-3"><StatusLabel label="Draft approved in this session" tone="success"/></div>}
        <div className="mt-4 p-3 rounded-lg bg-[#f7f9f7] border border-[#e8eee9] flex gap-2"><AlertCircle className="w-4 h-4 text-[#718078] shrink-0 mt-0.5"/><p className="text-[11px] leading-relaxed text-[#647168]">Sending is not enabled from this screen yet. Provider compliance, opt-out enforcement, rate limits, scheduling and durable approval records must be connected before campaigns can be dispatched.</p></div>
      </section>
    </div>
  </div>;
};
