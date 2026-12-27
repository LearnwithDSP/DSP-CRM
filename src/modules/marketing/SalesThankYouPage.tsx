import React from 'react';
import { ArrowRight, CheckCircle2, MessageCircle, Phone, Play, ShieldCheck, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';

const SALES_PHONE = '07031067895';
const SALES_NAME = 'Oluwatobi';

export const SalesThankYouPage: React.FC = () => (
  <main className="min-h-screen overflow-hidden bg-[#07150d] text-white">
    <div className="pointer-events-none fixed inset-0 opacity-60" aria-hidden="true">
      <div className="absolute -left-40 -top-40 h-[480px] w-[480px] rounded-full bg-[#16834b]/25 blur-3xl" />
      <div className="absolute -bottom-48 right-0 h-[560px] w-[560px] rounded-full bg-[#a4f53b]/10 blur-3xl" />
    </div>
    <div className="relative mx-auto max-w-[1120px] px-5 py-10 sm:px-8 lg:py-16">
      <a href="/sale-pitch" className="inline-flex items-center gap-2 text-sm font-black tracking-tight"><span className="grid h-9 w-9 place-items-center rounded-xl bg-[#a4f53b] text-[#07150d]">D</span> DSP SMART</a>
      <motion.section initial={{ opacity: 0, y: 22 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .55 }} className="mx-auto mt-14 max-w-3xl text-center">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-2xl bg-[#a4f53b] text-[#07150d] shadow-xl shadow-[#a4f53b]/10"><CheckCircle2 className="h-8 w-8" /></span>
        <p className="mt-7 text-xs font-extrabold uppercase tracking-[.2em] text-[#a4f53b]">Request received</p>
        <h1 className="mt-4 text-4xl !font-black !text-white leading-tight tracking-[-.04em] drop-shadow-[0_2px_14px_rgba(0,0,0,0.35)] sm:text-6xl">Your next chapter of connected work starts here.</h1>
        <p className="mx-auto mt-5 max-w-2xl text-base leading-8 text-[#c2d3c8] sm:text-lg">Thank you for requesting a DSP SMART demo. Our team is ready to help you see how one connected platform can bring your clients, people, marketing and operations together.</p>
      </motion.section>

      <div className="mt-14 grid gap-6 lg:grid-cols-[1.1fr_.9fr]">
        <motion.section initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .12, duration: .55 }} className="rounded-3xl border border-white/10 bg-white/[.055] p-5 shadow-2xl backdrop-blur sm:p-7">
          <div className="flex items-center gap-3"><span className="grid h-10 w-10 place-items-center rounded-xl bg-white/10 text-[#a4f53b]"><Play className="h-5 w-5" /></span><div><p className="text-xs font-bold uppercase tracking-wider text-[#a4f53b]">See it in action</p><h2 className="text-xl font-extrabold">DSP SMART video walkthrough</h2></div></div>
          <div className="mt-5 flex aspect-video items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#020a05]">
            <div className="max-w-sm px-6 text-center"><span className="mx-auto grid h-14 w-14 place-items-center rounded-full border border-[#a4f53b]/40 bg-[#a4f53b]/10 text-[#a4f53b]"><Play className="ml-1 h-6 w-6 fill-current" /></span><p className="mt-4 text-sm font-bold text-white">Your product demo will appear here</p><p className="mt-2 text-xs leading-6 text-[#9db4a4]">A guided tour of the workspace, CRM, AI assistant, automations, marketing studio and reporting.</p></div>
          </div>
          <p className="mt-4 text-xs leading-6 text-[#9db4a4]">Our sales team can also walk you through the platform live and answer questions about your workflow.</p>
        </motion.section>

        <motion.section initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: .2, duration: .55 }} className="rounded-3xl bg-[#a4f53b] p-6 text-[#07150d] shadow-2xl sm:p-8">
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[.16em]"><Sparkles className="h-4 w-4" /> Speak with our team</div>
          <h2 className="mt-5 text-3xl font-black tracking-tight">Let’s get you onboarded.</h2>
          <p className="mt-3 text-sm leading-7 text-[#29442f]">Contact our sales representative directly. They’ll help you arrange your walkthrough and guide you through getting started.</p>
          <div className="mt-7 rounded-2xl border border-[#07150d]/10 bg-white/50 p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[#48604b]">Sales contact</p>
            <p className="mt-2 text-xl font-black">{SALES_NAME}</p>
            <p className="mt-1 text-lg font-bold tabular-nums">{SALES_PHONE}</p>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <a href={`tel:${SALES_PHONE}`} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#07150d] px-3 py-3 text-sm font-bold text-white transition hover:bg-[#173321]"><Phone className="h-4 w-4" /> Call</a>
              <a href="https://wa.me/2347031067895?text=Hello%20Oluwatobi%2C%20I%20just%20requested%20a%20DSP%20SMART%20demo.%20Please%20help%20me%20get%20onboarded." target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#07150d]/20 px-3 py-3 text-sm font-bold text-[#07150d] transition hover:bg-white/40"><MessageCircle className="h-4 w-4" /> WhatsApp</a>
            </div>
          </div>
          <p className="mt-5 flex items-start gap-2 text-xs leading-5 text-[#36513a]"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" /> Your details are used to respond to your demo request and assist with onboarding.</p>
        </motion.section>
      </div>
      <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-white/10 pt-7 text-xs text-[#8da596] sm:flex-row"><span>© {new Date().getFullYear()} DSP SMART. All rights reserved.</span><a href="/sale-pitch" className="inline-flex items-center gap-2 font-bold text-white hover:text-[#a4f53b]">Back to DSP SMART <ArrowRight className="h-3.5 w-3.5" /></a></div>
    </div>
  </main>
);
