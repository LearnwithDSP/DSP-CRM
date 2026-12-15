import React from 'react';
import { Target, Users, TrendingUp, Wallet, CheckCircle2, Clock3, Sparkles, ArrowUpRight, CircleAlert } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import { HelpTip } from '../../components/ui/HelpTip';
import { formatMoneyMinor } from '../../services/apiClient';

export const BusinessIntelligenceModule: React.FC = () => {
  const { workspace, activeOrganization, activeOrgId, setCurrentSection } = useApp();
  const opportunities = workspace?.opportunities || [];
  const tasks = workspace?.tasksAndApprovals || [];
  const campaigns = workspace?.campaigns || [];
  const ads = workspace?.adCampaigns || [];
  const won = opportunities.filter(item=>item.stageName==='Won');
  const open = opportunities.filter(item=>!['Won','Lost'].includes(item.stageName));
  const revenue = (workspace?.financeTransactions || []).filter(item=>item.status==='verified' && item.transactionType!=='refund').reduce((sum,item)=>sum+item.amountMinor,0);
  const spend = ads.reduce((sum,item)=>sum+item.reportedSpendMinor,0);
  const conversion = opportunities.length ? (won.length/opportunities.length*100).toFixed(1) : '0.0';
  const completedTasks = tasks.filter(item=>item.status==='completed' || item.status==='approved').length;
  const pendingTasks = tasks.filter(item=>item.status==='pending' || item.status==='in_progress').length;
  const sourceStats = opportunities.reduce<Record<string,number>>((acc,item)=>{acc[item.leadSource]=(acc[item.leadSource]||0)+1;return acc;},{});
  const bestSource = Object.entries(sourceStats).sort((a,b)=>b[1]-a[1])[0];

  return <div>
    <PageHeader eyebrow={`Business performance · ${activeOrgId==='all'?'Agency overview':activeOrganization?.name||'Project'}`} title="Business intelligence" subtitle="Understand performance, execution and the next decisions that move your business forward."
      actions={<button onClick={()=>setCurrentSection('reports')} className="rounded-lg border border-[#e2e9e4] bg-white px-3 py-2 text-xs font-semibold text-[#33453a]">Detailed reports <ArrowUpRight className="inline w-3.5 h-3.5 ml-1"/></button>}/>
    <div className="flex items-center gap-2 text-xs text-[#718078] mb-4">Live workspace snapshot <HelpTip title="Live workspace snapshot">These measures are calculated from data currently loaded for the selected workspace. Missing integrations are not treated as zero-performance evidence.</HelpTip><StatusLabel label="Connected data" tone="success"/></div>
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-5">
      <StatCard label="Total leads & opportunities" value={opportunities.length} detail={`${open.length} currently open`} icon={<Users className="w-4 h-4"/>}/>
      <StatCard label="Won opportunities" value={won.length} detail={`${conversion}% lead-to-won rate`} icon={<Target className="w-4 h-4"/>}/>
      <StatCard label="Verified revenue" value={formatMoneyMinor(revenue)} detail="Verified finance transactions only" icon={<Wallet className="w-4 h-4"/>}/>
      <StatCard label="Completed deliverables" value={completedTasks} detail={`${pendingTasks} pending or in progress`} icon={<CheckCircle2 className="w-4 h-4"/>}/>
    </div>
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4"><h2 className="text-sm font-bold text-[#15221b]">Business performance</h2><HelpTip title="Performance overview">A concise view of sales pipeline, acquisition spending and campaign activity recorded in this workspace.</HelpTip></div>
        <div className="divide-y divide-[#eef2ef]">
          <div className="py-3 flex items-center justify-between"><span className="text-xs text-[#647168]">Open pipeline value</span><strong className="text-sm">{formatMoneyMinor(open.reduce((sum,item)=>sum+item.estimatedValueMinor,0))}</strong></div>
          <div className="py-3 flex items-center justify-between"><span className="text-xs text-[#647168]">Tracked advertising spend</span><strong className="text-sm">{formatMoneyMinor(spend)}</strong></div>
          <div className="py-3 flex items-center justify-between"><span className="text-xs text-[#647168]">Marketing campaigns</span><strong className="text-sm">{campaigns.length}</strong></div>
          <div className="py-3 flex items-center justify-between"><span className="text-xs text-[#647168]">Lead-to-won conversion</span><strong className="text-sm">{conversion}%</strong></div>
        </div>
      </section>
      <section className="bg-white border border-[#e6ece8] rounded-xl p-5">
        <div className="flex items-center gap-2 mb-4"><h2 className="text-sm font-bold text-[#15221b]">Execution & priorities</h2><HelpTip title="Execution health">Task counts show the operational work currently recorded. Use this to identify pending work and delivery bottlenecks.</HelpTip></div>
        <div className="flex gap-3 items-start py-2"><CheckCircle2 className="w-4 h-4 text-[#16834b] mt-0.5"/><div><strong className="text-xs text-[#15221b]">{completedTasks} completed deliverables</strong><p className="text-[11px] text-[#718078] mt-0.5">Tasks marked completed or approvals marked approved.</p></div></div>
        <div className="flex gap-3 items-start py-2"><Clock3 className="w-4 h-4 text-[#b7791f] mt-0.5"/><div><strong className="text-xs text-[#15221b]">{pendingTasks} items need attention</strong><p className="text-[11px] text-[#718078] mt-0.5">Pending or in-progress tasks and approvals.</p></div></div>
        {bestSource ? <div className="flex gap-3 items-start py-2"><TrendingUp className="w-4 h-4 text-[#16834b] mt-0.5"/><div><strong className="text-xs text-[#15221b]">{bestSource[0]} is the largest recorded lead source</strong><p className="text-[11px] text-[#718078] mt-0.5">{bestSource[1]} opportunities are attributed to this source. Volume alone does not establish lead quality.</p></div></div> : <div className="flex gap-3 items-start py-2"><CircleAlert className="w-4 h-4 text-[#718078] mt-0.5"/><p className="text-[11px] text-[#718078]">No lead-source data is available yet for this workspace.</p></div>}
      </section>
      <section className="xl:col-span-2 rounded-xl border border-[#dcebe1] bg-[#f5faf6] p-5">
        <div className="flex items-center gap-2 mb-2"><Sparkles className="w-4 h-4 text-[#16834b]"/><h2 className="text-sm font-bold text-[#15221b]">Paddy AI · Decision support</h2><HelpTip title="AI decision support">Recommendations should be generated from project data, cite the metrics behind each observation and clearly separate measured facts from hypotheses.</HelpTip></div>
        <p className="text-xs leading-relaxed text-[#52635a]">The workspace data layer is connected to this view. The next intelligence layer will combine CRM, campaigns, content, messaging, advertising, finance and task outcomes into evidence-backed recommendations and goal tracking.</p>
        <div className="mt-3 flex flex-wrap gap-2"><StatusLabel label="CRM data available" tone="success"/><StatusLabel label="Finance data available" tone="success"/><StatusLabel label="Cross-module AI synthesis pending" tone="warning"/></div>
      </section>
    </div>
  </div>;
};
