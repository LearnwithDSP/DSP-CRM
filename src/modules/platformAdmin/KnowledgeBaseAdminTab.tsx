import React, { useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../services/apiClient';
import { BookOpen, Plus, Sparkles, Save, Eye, FileText, Users, Search, ExternalLink, Loader2, WandSparkles } from 'lucide-react';

type Category = { id:string; name:string; slug:string; description:string; icon:string; sort_order:number; is_published:boolean };
type Article = { id:string; category_id:string; title:string; slug:string; excerpt:string; content_markdown:string; status:string; funnel_stage:string; meta_title:string; meta_description:string; internal_links:any[]; cta_title:string; cta_description:string; cta_button_label:string; word_count:number; generated_by:string; updated_at:string; knowledge_base_categories?:{name:string;slug:string} };
type Lead = { id:string; full_name:string; email:string; whatsapp_number:string; company_name:string; role_or_business_type:string; interest:string; message:string; lead_status:string; created_at:string; knowledge_base_articles?:{title:string} };

const blank = { title:'', slug:'', categoryId:'', prompt:'', writingTips:'', wordCount:1800, structure:'Detailed introduction, who this is for, prerequisites, step-by-step workflow, practical examples, common mistakes, troubleshooting, decision guidance, and clear next steps.', tone:'Expert, clear, practical, reassuring and commercially persuasive without hype.', funnelStage:'middle', excerpt:'', metaTitle:'', metaDescription:'', contentMarkdown:'', internalLinks:[] as any[], ctaTitle:'Ready to put this into practice?', ctaDescription:'Tell us what you want to achieve and our team will help you find the right DSP SMART setup.', ctaButtonLabel:'Talk to our team', status:'draft', generatedBy:'manual' };

export const KnowledgeBaseAdminTab: React.FC = () => {
  const [categories,setCategories]=useState<Category[]>([]);
  const [articles,setArticles]=useState<Article[]>([]);
  const [leads,setLeads]=useState<Lead[]>([]);
  const [tab,setTab]=useState<'guides'|'pillars'|'leads'>('guides');
  const [form,setForm]=useState<any>(blank);
  const [editingId,setEditingId]=useState('');
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [categoryName,setCategoryName]=useState('');
  const [categoryDescription,setCategoryDescription]=useState('');
  const [leadFilter,setLeadFilter]=useState('all');
  const [search,setSearch]=useState('');

  const refresh=async()=>{
    setLoading(true);
    try{const d=await apiRequest<any>('/api/platform-admin/knowledge-base');setCategories(d.categories||[]);setArticles(d.articles||[]);setLeads(d.leads||[]);}
    catch(e:any){setMessage(e?.message||'Unable to load the Knowledge Base.');}
    finally{setLoading(false);}
  };
  useEffect(()=>{void refresh();},[]);
  const set=(key:string,value:any)=>setForm((p:any)=>({...p,[key]:value}));
  const filteredArticles=useMemo(()=>articles.filter(a=>(!search||[a.title,a.excerpt,a.slug].join(' ').toLowerCase().includes(search.toLowerCase()))),[articles,search]);
  const filteredLeads=useMemo(()=>leads.filter(l=>leadFilter==='all'||l.lead_status===leadFilter),[leads,leadFilter]);

  const newGuide=()=>{setForm({...blank,categoryId:categories[0]?.id||''});setEditingId('');setMessage('');};
  const editGuide=(a:Article)=>{setEditingId(a.id);setForm({...blank,title:a.title,slug:a.slug,categoryId:a.category_id,excerpt:a.excerpt,metaTitle:a.meta_title,metaDescription:a.meta_description,contentMarkdown:a.content_markdown,internalLinks:a.internal_links||[],ctaTitle:a.cta_title,ctaDescription:a.cta_description,ctaButtonLabel:a.cta_button_label,status:a.status,funnelStage:a.funnel_stage,generatedBy:a.generated_by});setTab('guides');};
  const generate=async()=>{
    if(!form.title.trim()||!form.prompt.trim()||!form.categoryId){setMessage('Enter a title, select a pillar and provide Paddy with a clear prompt.');return;}
    setBusy(true);setMessage('Paddy is researching the platform knowledge and related published guides…');
    try{const r=await apiRequest<any>('/api/platform-admin/knowledge-base/articles/generate',{method:'POST',body:JSON.stringify({title:form.title,prompt:form.prompt,categoryId:form.categoryId,writingTips:form.writingTips,wordCount:form.wordCount,structure:form.structure,tone:form.tone,funnelStage:form.funnelStage})});setForm((p:any)=>({...p,...r.draft,generatedBy:'paddy'}));setEditingId('');setMessage('Paddy has prepared the guide. Review it, adjust anything necessary, then save as draft or publish.');}
    catch(e:any){setMessage(e?.message||'Paddy could not generate the guide.');}
    finally{setBusy(false);}
  };
  const save=async(status:string)=>{
    if(!form.title.trim()||!form.categoryId||form.contentMarkdown.trim().length<500){setMessage('A title, pillar and at least 500 characters of guide content are required.');return;}
    setBusy(true);
    try{
      const payload={...form,status,slug:form.slug||form.title};
      const r=await apiRequest<any>(editingId?'/api/platform-admin/knowledge-base/articles/'+editingId:'/api/platform-admin/knowledge-base/articles',{method:editingId?'PATCH':'POST',body:JSON.stringify(payload)});
      if(r.article?.id)setEditingId(r.article.id);
      setForm((p:any)=>({...p,status}));
      setMessage(status==='published'?'Guide published in the public Knowledge Base.':'Guide saved as a draft.');
      await refresh();
    }catch(e:any){setMessage(e?.message||'Unable to save guide.');}
    finally{setBusy(false);}
  };
  const addCategory=async(e:React.FormEvent)=>{
    e.preventDefault();if(!categoryName.trim())return;setBusy(true);
    try{const r=await apiRequest<any>('/api/platform-admin/knowledge-base/categories',{method:'POST',body:JSON.stringify({name:categoryName,description:categoryDescription,sortOrder:categories.length})});setCategories(p=>[...p,r.category]);setCategoryName('');setCategoryDescription('');setMessage('Knowledge pillar created.');}
    catch(e:any){setMessage(e?.message||'Unable to create pillar.');}finally{setBusy(false);}
  };
  const updateLead=async(id:string,status:string)=>{
    try{await apiRequest('/api/platform-admin/knowledge-base/leads/'+id,{method:'PATCH',body:JSON.stringify({leadStatus:status})});setLeads(p=>p.map(l=>l.id===id?{...l,lead_status:status}:l));}
    catch(e:any){setMessage(e?.message||'Unable to update lead.');}
  };

  if(loading)return <div className="rounded-xl border bg-white p-10 text-center text-sm text-[#718078]"><Loader2 className="mx-auto mb-3 h-5 w-5 animate-spin"/>Loading Knowledge Base…</div>;
  return <div className="space-y-5">
    <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
      <div><p className="text-[11px] font-extrabold uppercase tracking-[.16em] text-[#16834b]">Product education & conversion</p><h2 className="text-2xl font-extrabold text-[#15221b]">DSP SMART Knowledge Base</h2><p className="mt-1 text-sm text-[#718078]">Create detailed product guides, organize them into pillars and manage enquiries from guide CTAs.</p></div>
      <a href="/help" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-lg border border-[#dce7df] bg-white px-3 py-2 text-xs font-bold text-[#16834b]">Preview public Help Centre <ExternalLink className="h-3.5 w-3.5"/></a>
    </div>
    <div className="grid grid-cols-3 gap-3">
      {[['Pillars',categories.length,<BookOpen/>],['Guides',articles.length,<FileText/>],['Enquiries',leads.length,<Users/>]].map(([label,value,icon]:any)=><div key={label} className="rounded-xl border border-[#e5ece7] bg-white p-4"><div className="mb-2 text-[#16834b]">{icon}</div><p className="text-2xl font-extrabold text-[#15221b]">{value}</p><p className="text-xs text-[#718078]">{label}</p></div>)}
    </div>
    <div className="flex flex-wrap gap-2 rounded-xl border border-[#e5ece7] bg-white p-2">
      {([['guides','Guide Library'],['pillars','Knowledge Pillars'],['leads','CTA Leads']] as const).map(([k,label])=><button key={k} onClick={()=>setTab(k)} className={'rounded-lg px-4 py-2 text-xs font-bold '+(tab===k?'bg-[#16834b] text-white':'text-[#52635a] hover:bg-[#f3f7f4]')}>{label}{k==='leads'?' ('+leads.length+')':''}</button>)}
      <button onClick={()=>{newGuide();setTab('guides');}} className="ml-auto inline-flex items-center gap-2 rounded-lg bg-[#10251a] px-4 py-2 text-xs font-bold text-white"><Plus className="h-3.5 w-3.5"/>New guide</button>
    </div>
    {message&&<div className="rounded-lg border border-[#d9eadd] bg-[#f2faf4] px-4 py-3 text-xs text-[#275d3a]">{message}</div>}

    {tab==='pillars'&&<div className="grid gap-4 lg:grid-cols-[.8fr_1.2fr]">
      <form onSubmit={addCategory} className="space-y-3 rounded-xl border border-[#e5ece7] bg-white p-5"><h3 className="font-bold text-[#15221b]">Add a knowledge pillar</h3><input value={categoryName} onChange={e=>setCategoryName(e.target.value)} placeholder="e.g. Getting Started" className="w-full rounded-lg border p-3 text-sm"/><textarea value={categoryDescription} onChange={e=>setCategoryDescription(e.target.value)} placeholder="Explain what readers will learn in this pillar…" rows={3} className="w-full rounded-lg border p-3 text-sm"/><button disabled={busy} className="rounded-lg bg-[#16834b] px-4 py-2.5 text-sm font-bold text-white">Create pillar</button></form>
      <div className="space-y-3">{categories.map(c=><div key={c.id} className="flex items-center justify-between rounded-xl border border-[#e5ece7] bg-white p-4"><div><p className="font-bold text-[#15221b]">{c.name}</p><p className="text-xs text-[#718078]">{c.description}</p><p className="mt-1 text-[11px] text-[#16834b]">{articles.filter(a=>a.category_id===c.id).length} guides · /help/{c.slug}</p></div><button onClick={async()=>{await apiRequest('/api/platform-admin/knowledge-base/categories/'+c.id,{method:'PATCH',body:JSON.stringify({isPublished:!c.is_published})});setCategories(p=>p.map(x=>x.id===c.id?{...x,is_published:!x.is_published}:x));}} className="rounded-lg border px-3 py-2 text-xs font-bold">{c.is_published?'Published':'Hidden'}</button></div>)}</div>
    </div>}

    {tab==='guides'&&<div className="grid gap-4 xl:grid-cols-[320px_minmax(0,1fr)]">
      <aside className="space-y-3 rounded-xl border border-[#e5ece7] bg-white p-4">
        <div className="flex items-center gap-2 rounded-lg border px-3"><Search className="h-4 w-4 text-[#718078]"/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search guides…" className="w-full py-2 text-xs outline-none"/></div>
        {filteredArticles.map(a=><button key={a.id} onClick={()=>editGuide(a)} className={'w-full rounded-lg border p-3 text-left '+(editingId===a.id?'border-[#16834b] bg-[#f2faf4]':'border-[#edf1ee] hover:bg-[#f8faf8]')}><span className="block text-sm font-bold text-[#24372b]">{a.title}</span><span className="mt-1 block text-[11px] text-[#718078]">{a.knowledge_base_categories?.name||'Unassigned'} · {a.status} · {a.word_count} words</span></button>)}
        {!filteredArticles.length&&<p className="py-6 text-center text-xs text-[#718078]">No guides yet. Generate your first one with Paddy.</p>}
      </aside>
      <div className="space-y-4 rounded-xl border border-[#e5ece7] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="text-lg font-extrabold text-[#15221b]">{editingId?'Edit guide':'Create a guide with Paddy'}</h3><p className="text-xs text-[#718078]">Give Paddy the brief. It researches platform context and existing published guides before writing.</p></div><span className="rounded-full bg-[#eaf5ee] px-3 py-1 text-[11px] font-bold text-[#16834b]">Paddy AI Studio</span></div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs font-bold text-[#52635a]">Guide title<input value={form.title} onChange={e=>set('title',e.target.value)} placeholder="e.g. How to manage multiple client projects in DSP SMART" className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"/></label>
          <label className="text-xs font-bold text-[#52635a]">Knowledge pillar<select value={form.categoryId} onChange={e=>set('categoryId',e.target.value)} className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"><option value="">Select a pillar</option>{categories.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="text-xs font-bold text-[#52635a] md:col-span-2">Paddy writing prompt<textarea value={form.prompt} onChange={e=>set('prompt',e.target.value)} rows={3} placeholder="Explain exactly what this guide should teach, the reader's problem, product workflow and desired action…" className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"/></label>
          <label className="text-xs font-bold text-[#52635a] md:col-span-2">Writing tips<textarea value={form.writingTips} onChange={e=>set('writingTips',e.target.value)} rows={2} placeholder="Specific terminology, examples, points to emphasize or avoid…" className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"/></label>
          <label className="text-xs font-bold text-[#52635a]">Target word count<input type="number" min={500} max={8000} value={form.wordCount} onChange={e=>set('wordCount',Number(e.target.value))} className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"/></label>
          <label className="text-xs font-bold text-[#52635a]">Funnel stage<select value={form.funnelStage} onChange={e=>set('funnelStage',e.target.value)} className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"><option value="middle">Middle of funnel — evaluate & understand</option><option value="bottom">Bottom of funnel — decide & take action</option></select></label>
          <label className="text-xs font-bold text-[#52635a] md:col-span-2">Content structure<textarea value={form.structure} onChange={e=>set('structure',e.target.value)} rows={3} className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"/></label>
          <label className="text-xs font-bold text-[#52635a] md:col-span-2">Tone of voice<input value={form.tone} onChange={e=>set('tone',e.target.value)} className="mt-1 w-full rounded-lg border p-3 text-sm font-normal"/></label>
        </div>
        <button disabled={busy} onClick={generate} className="inline-flex items-center gap-2 rounded-xl bg-[#10251a] px-5 py-3 text-sm font-bold text-white disabled:opacity-60"><WandSparkles className="h-4 w-4 text-[#a4f53b]"/>{busy?'Paddy is researching & writing…':'Research & generate with Paddy AI'}</button>
        {form.contentMarkdown&&<div className="space-y-3 border-t border-[#edf1ee] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="font-extrabold text-[#15221b]">Guide content editor</h4><p className="text-xs text-[#718078]">{form.contentMarkdown.split(/\s+/).filter(Boolean).length} words · Markdown supported for headings, lists, tables and links.</p></div><a href={'/help/'+(categories.find(c=>c.id===form.categoryId)?.slug||'')+'/'+(form.slug||'')} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-[#16834b]"><Eye className="h-3.5 w-3.5"/>Preview URL</a></div>
          <input value={form.slug} onChange={e=>set('slug',e.target.value)} placeholder="guide-url-slug" className="w-full rounded-lg border p-3 text-sm"/>
          <textarea value={form.contentMarkdown} onChange={e=>set('contentMarkdown',e.target.value)} rows={24} className="w-full rounded-xl border border-[#dfe8e2] bg-[#fcfdfc] p-4 font-mono text-xs leading-6 text-[#26382d]"/>
          <div className="grid gap-3 md:grid-cols-2"><label className="text-xs font-bold">Search title<input value={form.metaTitle} onChange={e=>set('metaTitle',e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal"/></label><label className="text-xs font-bold">Meta description<input value={form.metaDescription} onChange={e=>set('metaDescription',e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal"/></label><label className="text-xs font-bold md:col-span-2">Short guide summary<textarea value={form.excerpt} onChange={e=>set('excerpt',e.target.value)} rows={2} className="mt-1 w-full rounded-lg border p-2.5 font-normal"/></label></div>
          <div className="rounded-xl border border-[#dcebe0] bg-[#f5faf6] p-4"><p className="mb-3 text-xs font-extrabold text-[#16834b]">Embedded conversion CTA — rendered automatically on every guide</p><div className="grid gap-3 md:grid-cols-2"><label className="text-xs font-bold">CTA heading<input value={form.ctaTitle} onChange={e=>set('ctaTitle',e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal"/></label><label className="text-xs font-bold">Button label<input value={form.ctaButtonLabel} onChange={e=>set('ctaButtonLabel',e.target.value)} className="mt-1 w-full rounded-lg border p-2.5 font-normal"/></label><label className="text-xs font-bold md:col-span-2">CTA explanation<textarea value={form.ctaDescription} onChange={e=>set('ctaDescription',e.target.value)} rows={2} className="mt-1 w-full rounded-lg border p-2.5 font-normal"/></label></div></div>
          {form.internalLinks?.length>0&&<div className="rounded-xl border border-[#e5ece7] p-4"><p className="mb-2 text-xs font-extrabold text-[#15221b]">Paddy's researched internal links</p>{form.internalLinks.map((l:any,i:number)=><p key={i} className="text-xs text-[#52635a]">↗ {l.anchorText||l.title} → /help/{l.slug} <span className="text-[#89968e]">· {l.reason}</span></p>)}</div>}
          <div className="flex flex-wrap justify-end gap-2 border-t pt-4"><button disabled={busy} onClick={()=>save('draft')} className="inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-xs font-bold"><Save className="h-4 w-4"/>Save draft</button><button disabled={busy} onClick={()=>save('published')} className="rounded-lg bg-[#16834b] px-5 py-2.5 text-xs font-bold text-white">Publish guide</button></div>
        </div>}
      </div>
    </div>}

    {tab==='leads'&&<div className="overflow-hidden rounded-xl border border-[#e5ece7] bg-white"><div className="flex flex-wrap items-center justify-between gap-3 border-b p-4"><div><h3 className="font-bold text-[#15221b]">Knowledge Base enquiries</h3><p className="text-xs text-[#718078]">Leads are attributed to the guide that captured them.</p></div><select value={leadFilter} onChange={e=>setLeadFilter(e.target.value)} className="rounded-lg border p-2 text-xs"><option value="all">All statuses</option>{['new','contacted','qualified','converted','not_qualified'].map(s=><option key={s}>{s}</option>)}</select></div><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-[#f5f8f6] text-[#718078]"><tr>{['Name & contact','Company / role','Interest','Guide source','Date','Lead status'].map(x=><th key={x} className="p-3">{x}</th>)}</tr></thead><tbody className="divide-y">{filteredLeads.map(l=><tr key={l.id}><td className="p-3"><b className="block text-[#15221b]">{l.full_name}</b><span>{l.email}</span><a className="block text-[#16834b]" href={'https://wa.me/'+l.whatsapp_number.replace(/\D/g,'')} target="_blank" rel="noreferrer">{l.whatsapp_number}</a></td><td className="p-3">{l.company_name||'—'}<span className="block text-[#718078]">{l.role_or_business_type}</span></td><td className="p-3">{l.interest||l.message||'—'}</td><td className="p-3">{l.knowledge_base_articles?.title||'General enquiry'}</td><td className="p-3">{new Date(l.created_at).toLocaleDateString()}</td><td className="p-3"><select value={l.lead_status} onChange={e=>updateLead(l.id,e.target.value)} className="rounded-lg border p-2"><option value="new">New</option><option value="contacted">Contacted</option><option value="qualified">Qualified</option><option value="converted">Converted</option><option value="not_qualified">Not qualified</option></select></td></tr>)}</tbody></table></div>{!filteredLeads.length&&<p className="p-8 text-center text-xs text-[#718078]">No enquiries in this view yet.</p>}</div>}
  </div>;
};
