import React, { useEffect, useMemo, useState } from 'react';
import { Mail, MessageCircle, Users, ShieldCheck, Sparkles, Send, CheckCircle2, AlertCircle } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import type { AiExecutionLog } from '../../types/dspSmart';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { HelpTip } from '../../components/ui/HelpTip';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';
import { EmailCampaignPlanner } from './EmailCampaignPlanner';

export const LeadEngagementModule: React.FC = () => {
  const { workspace, activeOrganization, activeOrgId, hasPermission, refreshWorkspace, showToast } = useApp();
  const contacts = workspace?.contacts || [];
  const [channel, setChannel] = useState<'email' | 'whatsapp'>('email');
  const [segment, setSegment] = useState('all');
  const [savedSegments, setSavedSegments] = useState<Array<{id:string;name:string;description?:string;conditions?:Array<{field:string;operator:string;value?:unknown}>;match_mode?:'all'|'any';segment_type?:'manual'|'dynamic'}>>([]);
  const [savedSegmentContactIds, setSavedSegmentContactIds] = useState<string[] | null>(null);
  const [objective, setObjective] = useState('');
  const [draft, setDraft] = useState('');
  const [savedForApproval, setSavedForApproval] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tone, setTone] = useState('Helpful and professional');
  const [channelConsents, setChannelConsents] = useState<Record<string, 'opted_in' | 'opted_out' | 'pending'>>({});
  const [consentLoading, setConsentLoading] = useState(false);
  const [savingConsent, setSavingConsent] = useState<string | null>(null);
  const [consentEvidence, setConsentEvidence] = useState<Record<string, string>>({});

  const segments = useMemo(() => Array.from(new Set(contacts.flatMap((contact) => contact.tags || []))).sort(), [contacts]);
  useEffect(() => { setSegment('all'); setSavedSegmentContactIds(null); if (!activeOrgId || activeOrgId === 'all') { setSavedSegments([]); return; } let cancelled=false; apiRequest<Array<{id:string;name:string;description?:string;conditions?:Array<{field:string;operator:string;value?:unknown}>;match_mode?:'all'|'any';segment_type?:'manual'|'dynamic'}>>('/api/crm/lead-segments',{headers:{'X-Organization-Id':activeOrgId}}).then(rows=>{if(!cancelled)setSavedSegments(rows||[]);}).catch(()=>{if(!cancelled)setSavedSegments([]);}); return ()=>{cancelled=true;}; },[activeOrgId]);
  useEffect(() => { if (!segment.startsWith('saved:') || !activeOrgId || activeOrgId === 'all') { setSavedSegmentContactIds(null); return; } let cancelled=false; const id=segment.slice(6); apiRequest<{contactIds:string[]}>(`/api/crm/lead-segments/${id}/preview`,{method:'POST',headers:{'X-Organization-Id':activeOrgId},body:'{}'}).then(r=>{if(!cancelled)setSavedSegmentContactIds(r.contactIds||[]);}).catch((e:any)=>{if(!cancelled){setSavedSegmentContactIds([]);setError(e?.message||'Could not evaluate saved segment.');}}); return ()=>{cancelled=true;}; },[segment,activeOrgId]);
  const selectedSavedSegment = useMemo(
    () => segment.startsWith('saved:') ? savedSegments.find((item) => item.id === segment.slice(6)) || null : null,
    [segment, savedSegments]
  );
  const audienceSegmentLabel = segment === 'all'
    ? 'All contacts'
    : selectedSavedSegment?.name || (segment.startsWith('saved:') ? 'Selected saved segment' : segment);
  const audienceSegmentDefinition = selectedSavedSegment
    ? JSON.stringify({
        type: selectedSavedSegment.segment_type || 'dynamic',
        description: selectedSavedSegment.description || '',
        matchMode: selectedSavedSegment.match_mode || 'all',
        conditions: selectedSavedSegment.conditions || [],
      })
    : segment === 'all' ? 'All contacts in this workspace' : JSON.stringify({ type: 'CRM tag', tag: segment });
  const audience = contacts.filter((contact) => segment === 'all' || (segment.startsWith('saved:') ? (savedSegmentContactIds||[]).includes(contact.id) : (contact.tags || []).includes(segment)));
  const eligible = audience.filter((contact) => channel === 'email' && channelConsents[contact.id] === 'opted_in' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email?.trim() || ''));
  const missing = audience.length - eligible.length;

  useEffect(() => {
    if (!activeOrgId || activeOrgId === 'all' || !hasPermission('marketing.write')) { setChannelConsents({}); return; }
    let cancelled = false;
    setConsentLoading(true);
    apiRequest<Array<{contact_id:string;channel:string;consent_status:'opted_in'|'opted_out'|'pending'}>>('/api/engagement/channel-consent', {
      headers: { 'X-Organization-Id': activeOrgId },
    }).then((records) => {
      if (cancelled) return;
      const next: Record<string, 'opted_in' | 'opted_out' | 'pending'> = {};
      (records || []).filter((item) => item.channel === channel).forEach((item) => { next[item.contact_id] = item.consent_status; });
      setChannelConsents(next);
    }).catch((err:any) => { if (!cancelled) setError(err?.message || 'Could not load channel consent records.'); })
      .finally(() => { if (!cancelled) setConsentLoading(false); });
    return () => { cancelled = true; };
  }, [activeOrgId, channel, hasPermission]);

  const saveConsent = async (contactId: string, consentStatus: 'opted_in' | 'opted_out' | 'pending') => {
    if (!activeOrgId || activeOrgId === 'all') return;
    if (consentStatus === 'opted_in' && !(consentEvidence[contactId] || '').trim()) { setError('Add an evidence reference before recording opt-in.'); return; }
    setSavingConsent(contactId); setError(null);
    try {
      await apiRequest('/api/engagement/channel-consent', {
        method: 'POST', headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          organizationId: activeOrgId, contactId, channel, consentStatus,
          consentSource: 'manual_crm_record',
          evidenceReference: consentEvidence[contactId] || null,
        }),
      });
      setChannelConsents((current) => ({ ...current, [contactId]: consentStatus }));
      showToast('Channel consent record updated.');
    } catch (err:any) { setError(err?.message || 'Could not update consent.'); }
    finally { setSavingConsent(null); }
  };


  const prepareDraft = async () => {
    if (!activeOrgId || activeOrgId === 'all') { setError('Select one project before asking Paddy AI to draft a message.'); return; }
    if (!hasPermission('ai.use')) { setError('You do not have permission to use Paddy AI in this project.'); return; }
    if (!objective.trim()) { setError('Describe what this message should achieve first.'); return; }
    setDraftingAi(true);
    setSavedForApproval(false);
    setError(null);
    try {
      const result = await apiRequest<AiExecutionLog>('/api/ai/orchestrate', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeOrgId },
        body: JSON.stringify({
          organizationId: activeOrgId,
          agentKey: 'email_whatsapp',
          prompt: [
            'Write the finished, ready-to-send message itself. Do not give me a strategy, outline, summary, or generic suggestions.',
            'Use the selected project business name, products/services, differentiators, brand voice, and audience context from its saved brand profile and knowledge base.',
            'Follow my objective precisely. Make the opening specific to the audience and situation, explain a concrete relevant benefit, and include one clear call to action.',
            'For email, format as Subject: on the first line, then Preview: on the second line, then the complete email with natural paragraphs and sign-off. No generic filler or invented prices, offers, dates, testimonials, or guarantees.',
            'Channel: ' + channel + '.',
            'Audience segment name: ' + audienceSegmentLabel + '.',
            'Audience segment definition: ' + audienceSegmentDefinition + '.',
            'Audience size: ' + audience.length + ' contacts. Tailor the message to the segment criteria, needs, and likely context. Do not assume every contact has identical circumstances or invent personal details.',
            'Objective: ' + objective.trim() + '.',
            'Tone: ' + tone + '.',
            'Use the project brand profile and verified business context available to you.',
            'For WhatsApp, return only the finished conversational message. If required business facts are missing, insert [PLACEHOLDER] instead of guessing.',
            'Avoid unsupported claims, deceptive urgency, or guarantees. Do not claim the message has been sent.',
          ].join('\n'),
        }),
      });
      if (!result.responseText?.trim()) throw new Error('Paddy AI returned an empty draft.');
      setDraft(result.responseText.trim());
      showToast('Paddy AI prepared a draft. Review it before submitting for approval.');
    } catch (err: any) {
      setError(err?.message || 'Paddy AI could not prepare the message.');
    } finally {
      setDraftingAi(false);
    }
  };

  const canCreateCampaign = hasPermission('marketing.write');

  const saveForApproval = async () => {
    const organizationId = activeOrgId;
    if (!organizationId || organizationId === 'all') { setError('Select one project before saving a campaign.'); return; }
    if (!canCreateCampaign) { setError('You do not have permission to create marketing campaigns in this project.'); return; }
    if (!draft.trim()) { setError('Prepare and review a message before submitting it.'); return; }
    setSaving(true);
    setError(null);
    try {
      const campaignName = `${channel === 'email' ? 'Email' : 'WhatsApp'} nurture · ${audienceSegmentLabel}`;
      const savedCampaign = await apiRequest<{ recipientSnapshot?: { eligible: number; excluded: number } }>('/api/marketing/campaigns', {
        method: 'POST',
        headers: { 'X-Organization-Id': organizationId },
        body: JSON.stringify({
          organizationId,
          name: campaignName,
          channel,
          audienceSegment: `${audienceSegmentLabel} · ${eligible.length} currently eligible`,
          subjectOrTemplate: channel === 'email' ? (draft.split('\n')[0] || 'Email follow-up') : 'WhatsApp follow-up',
          bodyContent: draft,
          contactIds: audience.map((contact) => contact.id),
        }),
      });
      await refreshWorkspace();
      setSavedForApproval(true);
      const snapshot = savedCampaign?.recipientSnapshot;
      showToast(snapshot ? `Saved for approval · ${snapshot.eligible} eligible, ${snapshot.excluded} excluded. No messages were sent.` : 'Campaign saved for approval. No messages were sent.');
    } catch (err: any) {
      setError(err?.message || 'Unable to save this campaign.');
    } finally {
      setSaving(false);
    }
  };

  return <div>
    <PageHeader eyebrow="CRM · Relationship building" title="Lead engagement"
      subtitle={`Plan, personalise and review follow-ups for ${activeOrganization?.name || 'this project'}.`}
      actions={<div className="flex items-center gap-2 text-xs text-[#718078]">Approval required <HelpTip title="Human approval">Paddy AI can help prepare communication. A team member must review and approve every campaign before any sending workflow can begin.</HelpTip></div>} />
    <AiOptionalUsageNotice compact className="mb-4" />
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-5">
      <StatCard label="Contacts selected" value={audience.length} detail="Contacts in the selected audience" icon={<Users className="w-4 h-4"/>}/>
      <StatCard label="Eligible contacts" value={eligible.length} detail={channel === 'email' ? 'Opted-in contacts with a valid email' : 'WhatsApp-specific opt-in is not yet recorded'} icon={channel === 'email' ? <Mail className="w-4 h-4"/> : <MessageCircle className="w-4 h-4"/>}/>
      <StatCard label="Excluded" value={missing} detail={channel === 'whatsapp' ? 'Excluded until explicit WhatsApp opt-in is recorded' : 'Missing email or no recorded opt-in'} icon={<ShieldCheck className="w-4 h-4"/>}/>
    </div>

    <section className="bg-white border border-[#e6ece8] rounded-xl p-5 mb-4">
      <div className="flex items-center gap-2 mb-2"><h2 className="font-bold text-sm text-[#15221b]">Audience permissions</h2><HelpTip title="Channel consent">Record explicit permission separately for email and WhatsApp. A general CRM opt-in is not enough to qualify someone for a channel campaign. Keep evidence in your source records; this register stores the source and optional evidence reference.</HelpTip></div>
      <p className="text-[11px] text-[#718078] mb-3">Showing contacts in the selected segment. Consent is tracked independently for {channel === 'email' ? 'email' : 'WhatsApp'}.</p>
      {consentLoading ? <p className="text-xs text-[#718078] py-3">Loading consent records…</p> : audience.length === 0 ? <p className="text-xs text-[#718078] py-3">No contacts in this segment.</p> :
        <div className="max-h-72 overflow-y-auto divide-y divide-[#eef2ef]">{audience.map((contact) => {
          const status = channelConsents[contact.id] || 'pending';
          const detail = channel === 'email' ? contact.email : (contact.phone || contact.email);
          return <div key={contact.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
            <div className="min-w-0"><div className="text-xs font-semibold text-[#33453a] truncate">{contact.firstName} {contact.lastName}</div><div className="text-[10px] text-[#829087] truncate">{detail || 'No contact detail'}</div></div>
            <div className="flex flex-wrap items-center gap-2"><select aria-label={'Consent for '+contact.firstName} value={status} onChange={e=>setChannelConsents(current=>({...current,[contact.id]:e.target.value as 'opted_in'|'opted_out'|'pending'}))} className="border border-[#dfe7e1] rounded-md p-1.5 text-[10px] bg-white"><option value="pending">Not recorded</option><option value="opted_in">Opted in</option><option value="opted_out">Opted out</option></select>{status==='opted_in' && <input aria-label={'Evidence reference for '+contact.firstName} value={consentEvidence[contact.id]||''} onChange={e=>setConsentEvidence(current=>({...current,[contact.id]:e.target.value}))} placeholder="Evidence reference *" className="w-28 border border-[#dfe7e1] rounded-md p-1.5 text-[10px]"/>}<button disabled={savingConsent===contact.id} onClick={()=>saveConsent(contact.id,status)} className="rounded-md border border-[#dfe7e1] px-2.5 py-1.5 text-[10px] font-semibold disabled:opacity-50">{savingConsent===contact.id?'Saving…':'Save'}</button></div>
          </div>;
        })}</div>}
    </section>
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.1fr)_minmax(320px,.9fr)] gap-4">
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4"><h2 className="font-bold text-sm text-[#15221b]">1. Choose your audience and message</h2><HelpTip title="Message brief">Choose who you want to reach, select a channel and tell Paddy AI what the communication should achieve.</HelpTip></div>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">Audience segment</label>
        <select value={segment} onChange={e=>setSegment(e.target.value)} className="w-full border border-[#dfe7e1] rounded-lg p-2.5 text-sm mb-4 bg-white">
          <option value="all">All contacts</option><optgroup label="Saved CRM segments">{savedSegments.map(item=><option key={item.id} value={`saved:${item.id}`}>{item.name}</option>)}</optgroup><optgroup label="Contact tags">{segments.map(tag=><option key={tag} value={tag}>{tag}</option>)}</optgroup>
        </select>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">Communication channel</label>
        <div className="grid grid-cols-2 gap-2 mb-4">
          <button onClick={()=>{setChannel('email');setSavedForApproval(false)}} className={`rounded-lg border p-3 text-sm font-semibold flex items-center justify-center gap-2 ${channel==='email'?'border-[#16834b] bg-[#eef8f1] text-[#17683c]':'border-[#e6ece8] text-[#52635a]'}`}><Mail className="w-4 h-4"/> Email</button>
          <button onClick={()=>{setChannel('whatsapp');setSavedForApproval(false)}} className={`rounded-lg border p-3 text-sm font-semibold flex items-center justify-center gap-2 ${channel==='whatsapp'?'border-[#16834b] bg-[#eef8f1] text-[#17683c]':'border-[#e6ece8] text-[#52635a]'}`}><MessageCircle className="w-4 h-4"/> WhatsApp</button>
        </div>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">What should this message achieve?</label>
        <textarea value={objective} onChange={e=>setObjective(e.target.value)} rows={3} placeholder="e.g. Follow up with people who asked about our services and invite them to book a consultation." className="w-full border border-[#dfe7e1] rounded-lg p-3 text-sm mb-4 resize-y"/>
        <label className="block text-xs font-semibold text-[#52635a] mb-1.5">Writing style</label>
        <select value={tone} onChange={e=>setTone(e.target.value)} className="w-full border border-[#dfe7e1] rounded-lg p-2.5 text-sm mb-4 bg-white"><option>Helpful and professional</option><option>Warm and conversational</option><option>Direct and concise</option><option>Educational and reassuring</option></select>
        <button onClick={prepareDraft} disabled={draftingAi} className="w-full rounded-lg bg-[#16834b] hover:bg-[#116d3e] disabled:opacity-50 text-white py-2.5 text-sm font-bold flex items-center justify-center gap-2"><Sparkles className="w-4 h-4"/> {draftingAi ? "Paddy AI is drafting…" : "Draft with Paddy AI"}</button>
        <p className="text-[11px] text-[#829087] mt-2">Paddy AI prepares an editable draft. Review it carefully before submitting it for approval.</p>
      </section>
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3"><h2 className="font-bold text-sm text-[#15221b]">2. Review your message</h2><HelpTip title="Approval gate">Review the message and preliminary audience estimate before approval. Dispatch must re-check channel-specific consent, suppression lists and provider limits.</HelpTip></div>
        <div className="flex items-center justify-between mb-3"><span className="text-xs text-[#718078]">Estimated recipients</span><strong className="text-sm tabular-nums">{eligible.length}</strong></div>
        <div className="flex items-center justify-between mb-4"><span className="text-xs text-[#718078]">Writing style</span><span className="text-xs font-semibold text-[#52635a]">{tone}</span></div>
        <textarea value={draft} onChange={e=>{setDraft(e.target.value);setSavedForApproval(false)}} rows={12} placeholder="Your message draft will appear here. Review and edit it before approval." className="w-full border border-[#dfe7e1] rounded-lg p-3 text-sm resize-y"/>
        {error && <p role="alert" className="text-xs text-[#b34848] mt-3">{error}</p>}
        {draft && <div className="mt-3 flex items-center gap-2"><button disabled={saving || savedForApproval || !canCreateCampaign} onClick={saveForApproval} className="flex-1 rounded-lg bg-[#16834b] disabled:opacity-50 text-white py-2.5 text-xs font-bold flex items-center justify-center gap-2"><CheckCircle2 className="w-4 h-4"/>{saving ? 'Saving…' : savedForApproval ? 'Submitted for approval' : 'Submit for approval'}</button><button disabled={saving} onClick={()=>{setDraft('');setSavedForApproval(false)}} className="rounded-lg border border-[#e6ece8] px-3 py-2.5 text-xs font-semibold">Clear</button></div>}
        {savedForApproval && <div className="mt-3"><StatusLabel label="Persisted · awaiting human approval" tone="warning"/></div>}
        <div className="mt-4 p-3 rounded-lg bg-[#f7f9f7] border border-[#e8eee9] flex gap-2"><AlertCircle className="w-4 h-4 text-[#718078] shrink-0 mt-0.5"/><p className="text-[11px] leading-relaxed text-[#647168]">This screen submits campaigns for approval; it does not send immediately. Use the email delivery panel below to choose Resend campaign delivery or open Gmail conversations in Unified Inbox.</p></div>
      </section>
    </div>
    {channel === 'email' && <EmailCampaignPlanner contactIds={audience.filter(contact => /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(contact.email?.trim() || '')).map(contact => contact.id)} audienceLabel={audienceSegmentLabel} />}
  </div>;
};
