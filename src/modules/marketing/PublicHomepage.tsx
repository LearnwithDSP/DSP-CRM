import React, { useState } from 'react';
import {
  ArrowRight, Play, Check, Zap, Bot, Workflow, BriefcaseBusiness,
  FolderKanban, Megaphone, Users, BarChart3, ShieldCheck, Globe2,
  MessageSquareText, Sparkles, CheckCircle2, X, Layers, Clock3,
  ChartNoAxesCombined, Handshake
} from 'lucide-react';
import { HomepageHeader } from '../../components/marketing/HomepageHeader';
import { HeroDashboardPreview } from '../../components/marketing/HeroDashboardPreview';

interface PublicHomepageProps {
  onLogin: () => void;
  onStartTrial: () => void;
  isAuthenticated?: boolean;
  onDashboard?: () => void;
}

const benefits = [
  { icon: <FolderKanban className="w-5 h-5" />, title: 'Keep projects organized', text: 'Bring client work, tasks, campaigns and team activity into one workspace instead of jumping between disconnected tools.' },
  { icon: <Bot className="w-5 h-5" />, title: 'Let AI handle the busywork', text: 'Use AI assistance to create drafts, develop ideas, summarize information and move routine work forward faster.' },
  { icon: <Workflow className="w-5 h-5" />, title: 'Automate repeatable work', text: 'Connect everyday processes with workflows, reminders and follow-ups so fewer important details slip through.' },
  { icon: <Megaphone className="w-5 h-5" />, title: 'Run marketing and media', text: 'Plan content, coordinate campaigns and bring advertising operations into the same business environment.' },
];

const modules = [
  { icon: <BriefcaseBusiness className="w-5 h-5" />, title: 'Client & project operations', text: 'Organize client relationships, workstreams, responsibilities and team activity across your workspace.' },
  { icon: <Users className="w-5 h-5" />, title: 'CRM & unified engagement', text: 'Manage leads, customer records and conversations, then keep follow-up visible to the right people.' },
  { icon: <Sparkles className="w-5 h-5" />, title: 'AI-powered assistance', text: 'Give your team a practical AI assistant for drafting, planning, research and day-to-day business support.' },
  { icon: <Workflow className="w-5 h-5" />, title: 'Automations & workflows', text: 'Reduce repetitive administration with connected workflows and structured handoffs.' },
  { icon: <Megaphone className="w-5 h-5" />, title: 'Marketing & media buying', text: 'Coordinate content and campaign activity, with advertising tools for teams managing paid media.' },
  { icon: <ChartNoAxesCombined className="w-5 h-5" />, title: 'Performance & reporting', text: 'Bring operational and campaign visibility together to understand progress and make better decisions.' },
];

const faqs = [
  { q: 'Who is DSP SMART built for?', a: 'DSP SMART is designed for freelancers, virtual assistants, agencies, marketing teams and growing businesses that manage multiple clients, projects or business workflows.' },
  { q: 'Can I manage more than one client or project?', a: 'DSP SMART brings client relationships, team activity, marketing workflows and business operations into one workspace. The exact capabilities available depend on your workspace plan and permissions.' },
  { q: 'How does AI help my team?', a: 'AI can assist with planning, drafting, research and other supported workflows. It is designed to help people work faster, while important business decisions remain under human control.' },
  { q: 'Does DSP SMART include marketing and media buying?', a: 'Yes. DSP SMART brings marketing operations and advertising capabilities into the platform. Access to specific tools depends on your plan and workspace configuration.' },
  { q: 'Can I control what my team members can access?', a: 'Workspace owners can manage team access and permissions so members can work with the areas relevant to their responsibilities.' },
  { q: 'Do I need to be a technical person to use it?', a: 'No specialist technical background is required to get started with the core workspace. You can introduce tools and workflows as your team becomes more familiar with the platform.' },
];

export const PublicHomepage: React.FC<PublicHomepageProps> = ({ onLogin, onStartTrial, isAuthenticated = false, onDashboard }) => {
  const [overviewOpen, setOverviewOpen] = useState(false);
  const scrollToSection = (sectionId: string) => {
    if (sectionId === 'top') { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div id="top" className="min-h-screen overflow-x-clip bg-white text-[#15221b]">
      <section className="relative overflow-hidden bg-gradient-to-br from-[#071b10] via-[#102d1d] to-[#06140c] text-white">
        <div className="pointer-events-none absolute -right-32 -top-40 h-[560px] w-[560px] rounded-full bg-[#16834b]/25 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-48 left-1/4 h-[420px] w-[620px] rounded-full bg-[#a4f53b]/10 blur-3xl" />
        <HomepageHeader onNavigateSection={scrollToSection} onLogin={onLogin} onStartTrial={onStartTrial} isAuthenticated={isAuthenticated} onDashboard={onDashboard} />
        <div className="relative z-10 mx-auto grid max-w-[1320px] grid-cols-1 items-center gap-12 px-5 pb-20 pt-10 sm:px-8 lg:grid-cols-[0.95fr_1.05fr] lg:pb-24 lg:pt-16">
          <div className="max-w-[610px]">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-[#4b7959] bg-white/5 px-3.5 py-2 text-xs font-semibold text-[#d7efe0]">
              <Sparkles className="h-4 w-4 text-[#a4f53b]" /> Your work. Your clients. All connected.
            </div>
            <h1 className="mb-6 text-[42px] font-extrabold leading-[1.04] tracking-[-0.045em] text-white sm:text-[54px] lg:text-[66px]">
              Manage Multiple Projects.<br />
              One Platform. <span className="text-[#a4f53b]">Less Stress.</span>
            </h1>
            <p className="mb-8 max-w-[560px] text-base leading-8 text-[#c8d9ce] sm:text-lg">
              From freelancers and virtual assistants to agencies and growing businesses, DSP SMART brings client work, AI, automations, CRM and media buying together — so you can spend less time juggling tools and more time getting work done.
            </p>
            <div className="mb-8 flex flex-col gap-3 sm:flex-row">
              <button type="button" onClick={onStartTrial} className="group inline-flex items-center justify-center gap-2 rounded-xl bg-[#a4f53b] px-7 py-4 text-sm font-extrabold text-[#06160a] shadow-lg shadow-[#a4f53b]/15 transition hover:-translate-y-0.5 hover:bg-[#b5ff52]">
                Get Started <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
              </button>
              <button type="button" onClick={() => setOverviewOpen(true)} className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/25 bg-white/5 px-6 py-4 text-sm font-semibold text-white transition hover:bg-white/10">
                <Play className="h-4 w-4 fill-current" /> Explore the platform
              </button>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-3 text-sm font-medium text-[#e0ece4]">
              {['AI-powered work', 'Connected workflows', 'Marketing & media tools'].map((item) => (
                <span key={item} className="inline-flex items-center gap-2"><Check className="h-4 w-4 text-[#a4f53b]" />{item}</span>
              ))}
            </div>
          </div>
          <div className="relative">
            <div className="absolute -inset-5 rounded-[30px] bg-[#a4f53b]/10 blur-2xl" />
            <div className="relative rounded-2xl border border-white/15 bg-[#07150d]/70 p-2 shadow-2xl shadow-black/30 backdrop-blur">
              <HeroDashboardPreview />
            </div>
            <div className="absolute -bottom-6 -left-4 hidden rounded-xl border border-[#dcebe1] bg-white p-4 text-[#15221b] shadow-xl sm:block">
              <div className="flex items-center gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#eaf5ee] text-[#16834b]"><Workflow className="h-5 w-5" /></span><div><p className="text-xs font-bold">Less repetitive work</p><p className="text-[11px] text-[#718078]">More time for what matters</p></div></div>
            </div>
          </div>
        </div>
        <div className="relative z-10 border-t border-white/10 bg-black/10">
          <div className="mx-auto grid max-w-[1320px] grid-cols-2 gap-5 px-5 py-6 text-center sm:grid-cols-4 sm:px-8">
            {[['Freelancers','Manage your client work'],['Virtual assistants','Stay on top of every task'],['Agencies','Coordinate teams and campaigns'],['Businesses','Connect everyday operations']].map(([title,desc]) => (
              <div key={title}><p className="text-sm font-bold text-white">{title}</p><p className="mt-1 text-xs text-[#b8cabe]">{desc}</p></div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-white py-20 lg:py-24">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <div className="mx-auto mb-12 max-w-2xl text-center">
            <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#16834b]">A calmer way to work</p>
            <h2 className="text-3xl font-extrabold tracking-tight text-[#15221b] sm:text-4xl">Stop switching between tools to keep work moving.</h2>
            <p className="mt-4 text-base leading-7 text-[#718078]">Your projects, clients, people and growth activities deserve a connected home — not another collection of disconnected tabs.</p>
          </div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {benefits.map((item, i) => (
              <article key={item.title} className="rounded-2xl border border-[#e6ece8] bg-white p-6 shadow-[0_8px_30px_rgba(23,49,34,0.04)] transition hover:-translate-y-1 hover:shadow-[0_16px_36px_rgba(23,49,34,0.08)]">
                <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-[#eaf5ee] text-[#16834b]">{item.icon}</div>
                <h3 className="mb-2 text-base font-bold text-[#15221b]">{item.title}</h3>
                <p className="text-sm leading-6 text-[#718078]">{item.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="platform" className="bg-[#f4f7f5] py-20 lg:py-24">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <div className="mb-12 max-w-2xl">
            <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#16834b]">One workspace. Connected capabilities.</p>
            <h2 className="text-3xl font-extrabold tracking-tight text-[#15221b] sm:text-4xl">Everything you need to keep the work moving.</h2>
            <p className="mt-4 text-base leading-7 text-[#718078]">Bring the operational side of your work together, then give your team the tools and access they need.</p>
          </div>
          <div id="solutions" className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {modules.map((item, i) => (
              <article key={item.title} className="group rounded-2xl border border-[#e3eae5] bg-white p-6 transition hover:border-[#b9d9c4] hover:shadow-lg">
                <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl bg-[#eaf5ee] text-[#16834b] transition group-hover:bg-[#16834b] group-hover:text-white">{item.icon}</div>
                <h3 className="mb-2 text-lg font-bold text-[#15221b]">{item.title}</h3>
                <p className="text-sm leading-6 text-[#718078]">{item.text}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-white py-20 lg:py-24">
        <div className="mx-auto grid max-w-[1180px] grid-cols-1 items-center gap-12 px-5 sm:px-8 lg:grid-cols-2">
          <div>
            <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#16834b]">Built for people who do a lot</p>
            <h2 className="text-3xl font-extrabold tracking-tight text-[#15221b] sm:text-4xl">One workspace for every client, project and responsibility.</h2>
            <p className="mt-5 text-base leading-7 text-[#718078]">Whether you support several clients as a virtual assistant, run an agency with multiple accounts, freelance across projects or manage a growing business, DSP SMART helps bring the moving parts into one organized workspace.</p>
            <ul className="mt-7 space-y-3">
              {['Keep client and lead information organized','Coordinate team responsibilities and follow-ups','Connect marketing activity with customer management','Give each team member access to the areas they need'].map((item) => <li key={item} className="flex items-start gap-3 text-sm font-medium text-[#35463b]"><CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#16834b]" />{item}</li>)}
            </ul>
          </div>
          <div className="rounded-3xl border border-[#e6ece8] bg-[#f4f7f5] p-5 sm:p-8">
            <div className="mb-4 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-wider text-[#718078]">Your connected workspace</p><p className="mt-1 text-lg font-extrabold text-[#15221b]">One place to move work forward</p></div><span className="rounded-full bg-[#e2f3e8] px-3 py-1 text-[11px] font-bold text-[#16834b]">DSP SMART</span></div>
            <div className="grid grid-cols-2 gap-3">
              {[['Clients & CRM',<Users className="h-5 w-5" />],['Projects & tasks',<FolderKanban className="h-5 w-5" />],['AI assistance',<Bot className="h-5 w-5" />],['Automations',<Workflow className="h-5 w-5" />],['Marketing',<Megaphone className="h-5 w-5" />],['Reporting',<BarChart3 className="h-5 w-5" />]].map(([label,icon]) => <div key={String(label)} className="flex min-h-[92px] flex-col justify-between rounded-xl border border-[#e4ebe6] bg-white p-4"><span className="text-[#16834b]">{icon}</span><span className="text-sm font-bold text-[#26382d]">{label}</span></div>)}
            </div>
            <p className="mt-4 text-xs leading-5 text-[#718078]">A connected view of the tools available across your DSP SMART workspace. Access depends on your plan and assigned permissions.</p>
          </div>
        </div>
      </section>

      <section id="programmatic" className="overflow-hidden bg-[#07140d] py-20 text-white lg:py-24">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <div className="grid items-center gap-12 lg:grid-cols-[0.9fr_1.1fr]">
            <div>
              <p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#a4f53b]">AI + automation + advertising</p>
              <h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Do more of the work that grows your business. Less of the work that slows it down.</h2>
              <p className="mt-5 text-base leading-7 text-[#b9cabe]">Use AI to support planning and creation. Use automations to reduce repetitive steps. Use marketing and media tools to reach audiences and manage campaigns — with people staying in control of important decisions.</p>
              <button type="button" onClick={onStartTrial} className="mt-8 inline-flex items-center gap-2 rounded-xl bg-[#a4f53b] px-6 py-3.5 text-sm font-extrabold text-[#06160a] transition hover:bg-[#b5ff52]">Explore DSP SMART <ArrowRight className="h-4 w-4" /></button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-6"><Bot className="mb-5 h-7 w-7 text-[#a4f53b]" /><h3 className="text-lg font-bold">AI assistance</h3><p className="mt-2 text-sm leading-6 text-[#b9cabe]">Move from blank page to useful first draft, plan or idea faster.</p></div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-6"><Workflow className="mb-5 h-7 w-7 text-[#a4f53b]" /><h3 className="text-lg font-bold">Automated workflows</h3><p className="mt-2 text-sm leading-6 text-[#b9cabe]">Make repeatable processes easier to manage and follow through.</p></div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-6"><Megaphone className="mb-5 h-7 w-7 text-[#a4f53b]" /><h3 className="text-lg font-bold">Media operations</h3><p className="mt-2 text-sm leading-6 text-[#b9cabe]">Bring campaign planning and advertising activity into your workspace.</p></div>
              <div className="rounded-2xl border border-white/10 bg-white/[0.06] p-6"><ShieldCheck className="mb-5 h-7 w-7 text-[#a4f53b]" /><h3 className="text-lg font-bold">Human oversight</h3><p className="mt-2 text-sm leading-6 text-[#b9cabe]">Keep approvals, access and spend controls visible to your team.</p></div>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-[#f4f7f5] py-20 lg:py-24">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <div className="mx-auto mb-12 max-w-2xl text-center"><p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#16834b]">Made for different ways of working</p><h2 className="text-3xl font-extrabold tracking-tight text-[#15221b] sm:text-4xl">One platform. Different kinds of growth.</h2></div>
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
            {[{icon:<BriefcaseBusiness className="h-6 w-6"/>,title:'Freelancers',text:'Keep client details, deliverables and follow-ups organized as your workload grows.'},{icon:<MessageSquareText className="h-6 w-6"/>,title:'Virtual assistants',text:'Coordinate work for multiple clients without losing track of requests and responsibilities.'},{icon:<Handshake className="h-6 w-6"/>,title:'Agencies',text:'Bring team coordination, client pipelines and campaign operations into one workspace.'},{icon:<ChartNoAxesCombined className="h-6 w-6"/>,title:'Growing businesses',text:'Connect customer management, marketing activity and everyday operations.'}].map(item=><article key={item.title} className="rounded-2xl bg-white p-6 shadow-sm"><div className="mb-5 text-[#16834b]">{item.icon}</div><h3 className="text-lg font-bold text-[#15221b]">{item.title}</h3><p className="mt-2 text-sm leading-6 text-[#718078]">{item.text}</p></article>)}
          </div>
        </div>
      </section>

      <section id="pricing" className="bg-white py-20 lg:py-24">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <div className="mx-auto mb-8 max-w-2xl text-center"><p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#16834b]">Simple plans for growing teams</p><h2 className="text-3xl font-extrabold tracking-tight text-[#15221b] sm:text-4xl">Choose the capacity that fits your next stage.</h2><p className="mt-4 text-sm leading-6 text-[#718078]">Every paid plan includes the complete DSP SMART toolkit. Your package sets the workspace capacity and monthly AI allowance—not which core modules you can open.</p></div>
          <div className="mb-7 rounded-2xl border border-[#dcebe1] bg-[#f5faf6] p-4 text-center"><p className="m-0 text-sm font-bold text-[#17683c]">One complete platform · Four capacity levels</p><p className="mt-1 mb-0 text-xs leading-5 text-[#607067]">Create, upload, organise and manage work manually at any time. AI is an optional assistant, and additional AI credits can be purchased when an important task needs them.</p></div>
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
            {[
              {name:'Starter',price:'₦29,900',annual:'₦299,000',summary:'The complete workspace for individuals and small teams.',features:['3 team seats','1,000 CRM contacts','75 AI requests · 100K tokens / month','3 workflows · 5 campaigns','2 social · 1 ad account','500 MB storage'],featured:false},
              {name:'Growth',price:'₦59,900',annual:'₦599,000',summary:'More room for growing teams and active operations.',features:['10 team seats','10,000 CRM contacts','500 AI requests · 500K tokens / month','15 workflows · 20 campaigns','5 social · 4 ad accounts','2.5 GB storage'],featured:true},
              {name:'Pro + Ads',price:'₦99,900',annual:'₦999,000',summary:'Higher capacity for agencies and multi-channel teams.',features:['25 team seats','50,000 CRM contacts','2,000 AI requests · 2M tokens / month','50 workflows · 60 campaigns','10 social · 12 ad accounts','10 GB storage'],featured:false},
              {name:'Programmatic Advertiser',price:'₦199,900',annual:'₦1,999,000',summary:'Maximum listed capacity for high-volume operations.',features:['40 team seats','100,000 CRM contacts','5,000 AI requests · 5M tokens / month','100 workflows · 150 campaigns','20 social · 30 ad accounts','25 GB storage'],featured:false},
            ].map(tier=><article key={tier.name} className={`relative flex flex-col rounded-2xl border p-6 ${tier.featured?'border-[#16834b] bg-[#f0f8f2] shadow-[0_18px_45px_rgba(22,131,75,0.12)]':'border-[#e4ebe6] bg-white'}`}>
              {tier.featured&&<span className="mb-4 inline-flex w-fit rounded-full bg-[#16834b] px-3 py-1 text-[10px] font-extrabold uppercase tracking-wider text-white">Most popular</span>}
              <h3 className="text-lg font-bold text-[#15221b]">{tier.name}</h3><p className="mt-2 min-h-10 text-sm leading-5 text-[#718078]">{tier.summary}</p>
              <div className="mt-5 flex items-baseline gap-1"><span className="text-3xl font-extrabold tracking-tight text-[#15221b]">{tier.price}</span><span className="text-xs text-[#718078]">/ month</span></div>
              <p className="mt-2 text-xs font-semibold text-[#16834b]">or {tier.annual} yearly</p>
              <ul className="my-7 flex-1 space-y-3">{tier.features.map(feature=><li key={feature} className="flex gap-2 text-sm text-[#435348]"><CheckCircle2 className="h-4 w-4 shrink-0 text-[#16834b]"/>{feature}</li>)}</ul>
              <button type="button" onClick={onStartTrial} className={`w-full rounded-xl px-4 py-3 text-sm font-bold transition ${tier.featured?'bg-[#16834b] text-white hover:bg-[#116d3e]':'border border-[#cbd9cf] bg-white text-[#15221b] hover:border-[#16834b] hover:text-[#16834b]'}`}>Start 7-Day Free Trial</button>
            </article>)}
          </div>
          <p className="mt-7 text-center text-xs text-[#718078]">Explore your workspace with a 7-day free trial. Media spend is funded separately.</p>
        </div>
      </section>

      <section className="bg-[#f4f7f5] py-20 lg:py-24">
        <div className="mx-auto max-w-[900px] px-5 sm:px-8">
          <div className="mb-10 text-center"><p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#16834b]">Frequently asked questions</p><h2 className="text-3xl font-extrabold tracking-tight text-[#15221b] sm:text-4xl">A few things you may want to know.</h2></div>
          <div className="divide-y divide-[#dfe7e1] rounded-2xl border border-[#e1e9e3] bg-white px-6">
            {faqs.map((faq,i)=><details key={faq.q} className="group py-5" open={i===0}><summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-sm font-bold text-[#203126] [&::-webkit-details-marker]:hidden">{faq.q}<span className="text-xl font-normal text-[#16834b] transition group-open:rotate-45">+</span></summary><p className="max-w-[760px] pt-3 text-sm leading-6 text-[#718078]">{faq.a}</p></details>)}
          </div>
        </div>
      </section>

      <section className="bg-[#16834b] py-16 text-white sm:py-20">
        <div className="mx-auto flex max-w-[1180px] flex-col items-start justify-between gap-8 px-5 sm:px-8 md:flex-row md:items-center">
          <div className="max-w-2xl"><p className="mb-3 text-xs font-extrabold uppercase tracking-[0.18em] text-[#d7f4df]">Make room for better work</p><h2 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Spend less time managing tools. More time moving work forward.</h2><p className="mt-4 text-base leading-7 text-white/85">Bring your clients, projects, AI assistance, automations and marketing operations together with DSP SMART.</p></div>
          <button type="button" onClick={onStartTrial} className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-white px-7 py-4 text-sm font-extrabold text-[#116d3e] shadow-lg transition hover:-translate-y-0.5 hover:bg-[#f2f8f3]">Start your free trial <ArrowRight className="h-4 w-4"/></button>
        </div>
      </section>

      <footer id="resources" className="bg-[#07140d] py-12 text-[#b9cabe]">
        <div className="mx-auto grid max-w-[1180px] gap-10 px-5 sm:px-8 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
          <div><div className="mb-3 text-xl font-extrabold tracking-tight text-white">DSP SMART<span className="text-[#a4f53b]">®</span></div><p className="max-w-xs text-sm leading-6 text-[#9eb5a5]">One connected workspace for clients, projects, AI, automations and advertising growth.</p></div>
          <div><h3 className="mb-4 text-xs font-extrabold uppercase tracking-wider text-white">Platform</h3><div className="space-y-3 text-sm"><button onClick={()=>scrollToSection('platform')} className="block hover:text-[#a4f53b]">Overview</button><button onClick={()=>scrollToSection('solutions')} className="block hover:text-[#a4f53b]">Solutions</button><button onClick={()=>scrollToSection('programmatic')} className="block hover:text-[#a4f53b]">AI & advertising</button></div></div>
          <div><h3 className="mb-4 text-xs font-extrabold uppercase tracking-wider text-white">Get started</h3><div className="space-y-3 text-sm"><button onClick={onStartTrial} className="block hover:text-[#a4f53b]">Start free trial</button><button onClick={onLogin} className="block hover:text-[#a4f53b]">Log in</button><button onClick={()=>scrollToSection('pricing')} className="block hover:text-[#a4f53b]">Pricing</button></div></div>
          <div><h3 className="mb-4 text-xs font-extrabold uppercase tracking-wider text-white">Explore</h3><div className="space-y-3 text-sm"><button onClick={()=>scrollToSection('resources')} className="block hover:text-[#a4f53b]">FAQs</button><button onClick={()=>scrollToSection('top')} className="block hover:text-[#a4f53b]">Back to top</button><a href="/privacy-policy" className="block hover:text-[#a4f53b]">Privacy Policy</a><a href="/terms-of-service" className="block hover:text-[#a4f53b]">Terms of Service</a></div></div>
        </div>
        <div className="mx-auto mt-10 flex max-w-[1180px] flex-col gap-2 border-t border-white/10 px-5 pt-6 text-xs text-[#829d8b] sm:px-8 md:flex-row md:items-center md:justify-between"><span>© {new Date().getFullYear()} DSP SMART. All rights reserved.</span><span>Built for people and teams doing meaningful work.</span></div>
      </footer>

      {overviewOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm" onClick={e=>e.target===e.currentTarget&&setOverviewOpen(false)} role="dialog" aria-modal="true" aria-labelledby="overview-title">
        <div className="w-full max-w-xl rounded-2xl border border-[#dce8df] bg-white p-6 text-[#15221b] shadow-2xl">
          <div className="mb-5 flex items-start justify-between gap-4"><div><p className="text-xs font-extrabold uppercase tracking-wider text-[#16834b]">Meet your connected workspace</p><h3 id="overview-title" className="mt-2 text-2xl font-extrabold">One platform. Less stress.</h3></div><button onClick={()=>setOverviewOpen(false)} aria-label="Close overview" className="rounded-lg p-2 text-[#718078] hover:bg-[#f0f5f1]"><X className="h-5 w-5"/></button></div>
          <p className="text-sm leading-6 text-[#718078]">DSP SMART brings client and project operations, CRM, AI assistance, automations and marketing tools into one workspace. Start with the work you need to organize, then expand into more connected capabilities as your team grows.</p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row"><button onClick={()=>{setOverviewOpen(false);onStartTrial();}} className="rounded-xl bg-[#16834b] px-5 py-3 text-sm font-bold text-white hover:bg-[#116d3e]">Start free trial</button><button onClick={()=>{setOverviewOpen(false);onLogin();}} className="rounded-xl border border-[#d5e0d8] px-5 py-3 text-sm font-bold text-[#203126] hover:bg-[#f4f7f5]">Log in</button></div>
        </div>
      </div>}
    </div>
  );
};
