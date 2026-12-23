import type { Express, NextFunction, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createOpenAiTextClient, loadTenantStrategyContextDb, type OpenAiTextClient } from './paddyArchitect.ts';
import { resolveTrustedActiveWorkspaceOrgId, UUID_REGEX } from './paddyBrandRepo.ts';
import { checkMutationAllowedAndQuotaLive, incrementUsageCounterLive, resolveAvailableAiCompletionTokensLive } from './trialEngine.ts';

type Auth=(req:any,res:Response,next:NextFunction)=>any;
type Authorize=(req:any,res:Response,orgId:string,permission?:string|string[])=>Promise<boolean>;
type Options={serviceDb:SupabaseClient|null;requireAuth:Auth;assertOrgAccess:Authorize;textClient?:OpenAiTextClient};
const clean=(v:unknown,max=2000)=>typeof v==='string'?v.trim().slice(0,max):'';
function plannedDates(start:string,end:string,sendDays:unknown,max=45):string[]{
 const s=new Date(start+'T00:00:00Z'),e=new Date(end+'T00:00:00Z');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!/^\d{4}-\d{2}-\d{2}$/.test(end)||Number.isNaN(s.getTime())||Number.isNaN(e.getTime())||s.toISOString().slice(0,10)!==start||e.toISOString().slice(0,10)!==end||e<s)throw new Error('Choose a valid email planning date range.');
 const selected=new Set((Array.isArray(sendDays)?sendDays:[]).map(Number).filter(n=>Number.isInteger(n)&&n>=0&&n<=6));
 const result:string[]=[];
 for(let ms=s.getTime();ms<=e.getTime()&&result.length<max;ms+=86400000){if(!selected.size||selected.has(new Date(ms).getUTCDay()))result.push(new Date(ms).toISOString().slice(0,10));}
 if(!result.length)throw new Error('No email send dates match the selected days.');
 return result;
}
const htmlEscape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
function sanitizeEmailHtml(input:string):string{
 let html=String(input||'').slice(0,60000);
 html=html.replace(/<(script|style|iframe|object|embed|form|input|button)[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
 html=html.replace(/<(script|style|iframe|object|embed|form|input|button)\b[^>]*\/?\s*>/gi,'');
 html=html.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,'');
 html=html.replace(/\s+(href|src)\s*=\s*(['"])(.*?)\2/gi,(match,attr,quote,url)=>{
  const safe=/^https:\/\//i.test(url.trim())||(/^mailto:/i.test(url.trim())&&String(attr).toLowerCase()==='href');
  return safe?' '+String(attr).toLowerCase()+'="'+url.replace(/"/g,'&quot;')+'"':'';
 });
 html=html.replace(/<(?!\/?(?:div|p|br|h2|h3|strong|b|em|i|u|ul|ol|li|a|img|blockquote|hr)\b)[^>]*>/gi,'');
 html=html.replace(/\s+style\s*=\s*("[^"]*"|'[^']*')/gi,'');
 return html;
}
function plainToHtml(body:string):string{return '<div style="font-family:Arial,sans-serif;line-height:1.65;color:#202820">'+body.split(/\n\s*\n/).map(p=>'<p>'+htmlEscape(p).replace(/\n/g,'<br>')+'</p>').join('')+'</div>';}

export function registerEmailMarketingPlannerRoutes(app:Express,opts:Options):void{
 const {serviceDb,requireAuth,assertOrgAccess}=opts;
 const dbOrFail=(res:Response)=>{if(!serviceDb)res.status(503).json({error:'Email strategy service unavailable.'});return serviceDb;};
 const workspace=async(req:any,res:Response,permission:string)=>{const {orgId,error}=resolveTrustedActiveWorkspaceOrgId(req);if(error){res.status(400).json({error});return null;}if(!(await assertOrgAccess(req,res,orgId,permission)))return null;return orgId;};

 app.get('/api/email/strategy/audience',requireAuth,async(req:any,res:Response)=>{
  const orgId=await workspace(req,res,'marketing.read');if(!orgId)return;
  const db=dbOrFail(res);if(!db)return;
  const [{data:rows,error:contactError},{data:suppressions,error:suppressionError}]=await Promise.all([
   db.from('contacts').select('id,first_name,last_name,email,company,tags').eq('organization_id',orgId).not('email','is',null).limit(5000),
   db.from('email_suppressions').select('email').eq('organization_id',orgId)
  ]);
  if(contactError||suppressionError)return res.status(503).json({error:'Could not load consent-safe email audience.'});
  const ids=(rows||[]).map((c:any)=>c.id);
  if(!ids.length)return res.json({contacts:[]});
  const {data:consents,error:consentError}=await db.from('contact_channel_consents').select('contact_id').eq('organization_id',orgId).eq('channel','email').eq('consent_status','opted_in').is('revoked_at',null).in('contact_id',ids);
  if(consentError)return res.status(503).json({error:'Email consent records could not be verified.'});
  const allowed=new Set((consents||[]).map((c:any)=>String(c.contact_id)));
  const suppressed=new Set((suppressions||[]).map((x:any)=>String(x.email||'').toLowerCase()));
  const contacts=(rows||[]).filter((c:any)=>allowed.has(String(c.id))&&!suppressed.has(String(c.email||'').toLowerCase())&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(c.email||''))).map((c:any)=>({id:c.id,firstName:c.first_name||'',lastName:c.last_name||'',email:c.email,company:c.company||'',tags:c.tags||[]}));
  return res.setHeader('Cache-Control','no-store').json({contacts});
 });

 app.get('/api/email/strategy-plans',requireAuth,async(req:any,res:Response)=>{
  const orgId=await workspace(req,res,'marketing.read');if(!orgId)return;
  const db=dbOrFail(res);if(!db)return;
  const {data:plans,error}=await db.from('email_marketing_plans').select('*').eq('organization_id',orgId).order('created_at',{ascending:false}).limit(50);
  if(error)return res.status(503).json({error:'Unable to load email strategies.'});
  const ids=(plans||[]).map((p:any)=>p.id);let topics:any[]=[];
  if(ids.length){const result=await db.from('email_marketing_topics').select('*').eq('organization_id',orgId).in('plan_id',ids).order('send_date',{ascending:true}).limit(500);if(result.error)return res.status(503).json({error:'Unable to load email topics.'});topics=result.data||[];}
  return res.setHeader('Cache-Control','no-store').json({plans:plans||[],topics});
 });

 app.post('/api/email/strategy/brainstorm',requireAuth,async(req:any,res:Response)=>{
  const orgId=await workspace(req,res,'marketing.write');if(!orgId)return;
  const db=dbOrFail(res);if(!db)return;
  const gate=await checkMutationAllowedAndQuotaLive(db,orgId,'ai_requests',1);if(!gate.allowed)return res.status(gate.statusCode).json({error:gate.reason,upgradeRequired:true,upgradePrompt:gate.upgradePrompt});
  try{
   const body=req.body||{},ctx=await loadTenantStrategyContextDb(db,orgId),client=opts.textClient||createOpenAiTextClient();
   const systemInstruction=`You are Paddy, an elite direct-response email strategist, conversion copy chief and commercially sharp sales operator.
Think like a top-tier closer and customer psychologist: challenge weak positioning, find buying triggers, expose friction, handle objections, create curiosity and make every email earn its place in the sequence. Be bold, witty, decisive and specific—not generic, corporate or AI-sounding.
Do not imitate any living writer or reproduce any person's signature phrasing. Use original copy.
STRATEGY RULES:
- Understand the business, audience, offer, buying journey, objections, alternatives, urgency drivers and email history before proposing a strategy.
- Distinguish acquisition, education, trust, nurture, conversion, onboarding, retention, reactivation and referral jobs.
- Every pillar must connect to a business outcome and a meaningful audience tension or desire.
- Topics must be specific, curiosity-rich, commercially relevant and useful—not vague titles like "Our services" or "Why choose us".
- Never invent product features, prices, results, testimonials, guarantees, case studies, discounts, scarcity or claims. Mark missing proof as a question.
- Do not recommend deceptive urgency, manipulative fear, spam, or sending without consent.
- Ask concise high-value discovery questions where missing information affects strategy.
- Return strict JSON only.`;
   const prompt=JSON.stringify({organization:ctx.organization,brandProfile:ctx.brandProfile,knowledgeDocuments:ctx.knowledgeDocs,crmOutcomeSummary:ctx.crmOutcomeSummary,opportunities:ctx.opportunitiesSummary,brief:{
    businessChallenge:clean(body.businessChallenge),businessDescription:clean(body.businessDescription),audience:clean(body.audience),productsServices:clean(body.productsServices),primaryOffer:clean(body.primaryOffer),salesGoal:clean(body.salesGoal),emailChallenges:clean(body.emailChallenges),pastEmailPerformance:clean(body.pastEmailPerformance),customerObjections:clean(body.customerObjections),competitorsAlternatives:clean(body.competitorsAlternatives),brandVoice:clean(body.brandVoice),proofAssets:clean(body.proofAssets),topicsToAvoid:clean(body.topicsToAvoid),additionalContext:clean(body.additionalContext),clarifyingAnswers:body.clarifyingAnswers||{}
   },requiredOutput:{strategicDiagnosis:'A candid commercial diagnosis, not generic advice.',positioningOpportunity:'The strongest email positioning opportunity.',audienceSegments:[{name:'segment',pain:'pain',desire:'desired outcome',objections:['objection'],buyingTriggers:['trigger']}],emailPillars:[{name:'pillar',purpose:'business job',audienceTension:'specific tension',strategicAngle:'angle',exampleTopics:['specific topic 1','specific topic 2','specific topic 3'],recommendedEmailType:'educational|sales|nurture|authority|storytelling|objection_handling|onboarding|retention|reactivation|referral'}],discoveryQuestions:[{id:'q1',question:'specific question',whyItMatters:'impact'}],recommendedCadence:{emailsPerWeek:3,days:['Tue','Thu','Sat'],reason:'reason'},firstCampaignAngle:'strong first campaign idea'}},null,2);
   const maxCompletionTokens=await resolveAvailableAiCompletionTokensLive(db,orgId,systemInstruction,prompt,4096);
   const ai=await client.generateJson({systemInstruction,prompt,maxCompletionTokens}),raw=ai.data||{};
   await incrementUsageCounterLive(db,orgId,{aiRequests:1,aiTokens:ai.totalTokens||1200});
   return res.json({...raw,modelUsed:ai.modelUsed});
  }catch(error:any){return res.status(error?.status||502).json({error:error?.message||'Paddy could not complete the email strategy brainstorm.'});}
 });

 app.post('/api/email/strategy/plans',requireAuth,async(req:any,res:Response)=>{
  const orgId=await workspace(req,res,'marketing.write');if(!orgId)return;
  const db=dbOrFail(res);if(!db)return;
  const gate=await checkMutationAllowedAndQuotaLive(db,orgId,'ai_requests',1);if(!gate.allowed)return res.status(gate.statusCode).json({error:gate.reason,upgradeRequired:true,upgradePrompt:gate.upgradePrompt});
  try{
   const body=req.body||{},dates=plannedDates(clean(body.startDate,10),clean(body.endDate,10),body.sendDays),ctx=await loadTenantStrategyContextDb(db,orgId),client=opts.textClient||createOpenAiTextClient();
   const pillars=Array.isArray(body.pillars)?body.pillars.slice(0,10):[];
   const systemInstruction=`You are Paddy, the email revenue strategist and direct-response copy chief. Create a high-converting editorial email calendar, not a random list of newsletters.
Produce exactly one topic for each date in targetDates. Each topic must have a distinct strategic job, strong specific angle, compelling working subject line, audience stage, pillar, and primary CTA. Rotate intentionally across education, trust, nurture, authority, objection handling, storytelling, sales/conversion, onboarding, retention and reactivation according to the business goal and audience readiness. Build a coherent sequence: earn attention, deliver value, build belief, handle objections, then ask for action at appropriate moments. Avoid repetitive topics and sales pitches in every email.
Use the brand/business facts supplied. Do not invent claims, offers, prices, case studies, guarantees or urgency. If proof or offer details are missing, use a proof-needed note or question. Respect topics to avoid. Output strict JSON with topics array.`;
   const prompt=JSON.stringify({organization:ctx.organization,brandProfile:ctx.brandProfile,knowledgeDocuments:ctx.knowledgeDocs,crmOutcomeSummary:ctx.crmOutcomeSummary,brief:{
    businessChallenge:clean(body.businessChallenge),businessDescription:clean(body.businessDescription),audience:clean(body.audience),productsServices:clean(body.productsServices),primaryOffer:clean(body.primaryOffer),salesGoal:clean(body.salesGoal),emailChallenges:clean(body.emailChallenges),customerObjections:clean(body.customerObjections),brandVoice:clean(body.brandVoice),topicsToAvoid:clean(body.topicsToAvoid),cadence:body.cadence,sendDays:body.sendDays,timezone:clean(body.timezone,80)||'Africa/Lagos',targetDates:dates,pillars
   },requiredOutput:{planName:'short strategic name',strategySummary:'sequence logic',topics:dates.map((date,i)=>({sendDate:date,pillar:'one supplied pillar',topic:'specific email idea',purpose:'business purpose',emailType:'educational|sales|nurture|authority|storytelling|objection_handling|onboarding|retention|reactivation|referral',audienceStage:'cold|aware|considering|ready_to_buy|customer|inactive',angle:'distinct persuasive angle',subjectLine:'strong subject line',previewText:'preview text',primaryCta:'one action',proofNeeded:'what must be verified or empty'}))}},null,2);
   const maxCompletionTokens=await resolveAvailableAiCompletionTokensLive(db,orgId,systemInstruction,prompt,8192);
   const ai=await client.generateJson({systemInstruction,prompt,maxCompletionTokens}),raw=ai.data||{};
   const generated=Array.isArray(raw.topics)?raw.topics.slice(0,dates.length):[];
   const byDate=new Map(generated.map((t:any)=>[clean(t.sendDate,10),t]));
   if(generated.length!==dates.length||dates.some(date=>!byDate.has(date))||byDate.size!==dates.length)throw new Error('Paddy did not return exactly one topic for every planned send date. Please regenerate.');
   const {data:plan,error:planError}=await db.from('email_marketing_plans').insert({organization_id:orgId,created_by:req.user?.id,name:clean(raw.planName,160)||clean(body.planName,160)||'30-day email strategy',strategy_summary:clean(raw.strategySummary,5000),business_context:body.businessContext||{},pillars,send_days:Array.isArray(body.sendDays)?body.sendDays:[],timezone:clean(body.timezone,80)||'Africa/Lagos',start_date:clean(body.startDate,10),end_date:clean(body.endDate,10),emails_per_week:Number(body.cadence)||dates.length,status:'active'}).select('*').single();
   if(planError||!plan)throw new Error('Email strategy could not be saved.');
   const rows=dates.map((date:string)=>{const t:any=byDate.get(date);return ({organization_id:orgId,plan_id:plan.id,send_date:date,pillar:clean(t.pillar,160),topic:clean(t.topic,300),purpose:clean(t.purpose,500),email_type:clean(t.emailType,40)||'nurture',audience_stage:clean(t.audienceStage,40)||'aware',angle:clean(t.angle,1200),subject_line:clean(t.subjectLine,180),preview_text:clean(t.previewText,250),primary_cta:clean(t.primaryCta,180),proof_needed:clean(t.proofNeeded,1000)?[clean(t.proofNeeded,1000)]:[],copy_status:'idea'});});
   const {data:topics,error:topicError}=await db.from('email_marketing_topics').insert(rows).select('*').order('send_date',{ascending:true});
   if(topicError){await db.from('email_marketing_plans').delete().eq('id',plan.id).eq('organization_id',orgId);throw new Error('Email topics could not be saved.');}
   await incrementUsageCounterLive(db,orgId,{aiRequests:1,aiTokens:ai.totalTokens||1800});
   return res.status(201).json({plan,topics:topics||[],modelUsed:ai.modelUsed});
  }catch(error:any){return res.status(error?.status||400).json({error:error?.message||'Email calendar generation failed.'});}
 });

 app.post('/api/email/strategy/topics/:id/develop',requireAuth,async(req:any,res:Response)=>{
  const orgId=await workspace(req,res,'marketing.write');if(!orgId)return;
  const db=dbOrFail(res);if(!db)return;
  const gate=await checkMutationAllowedAndQuotaLive(db,orgId,'ai_requests',1);if(!gate.allowed)return res.status(gate.statusCode).json({error:gate.reason,upgradeRequired:true,upgradePrompt:gate.upgradePrompt});
  const id=clean(req.params.id,64);if(!UUID_REGEX.test(id))return res.status(400).json({error:'Invalid email topic.'});
  try{
   const {data:topic,error}=await db.from('email_marketing_topics').select('*').eq('id',id).eq('organization_id',orgId).maybeSingle();
   if(error||!topic)return res.status(404).json({error:'Email topic not found.'});
   if(topic.copy_status==='linked_to_campaign')return res.status(409).json({error:'Copy already linked to a campaign cannot be regenerated.'});
   const ctx=await loadTenantStrategyContextDb(db,orgId),client=opts.textClient||createOpenAiTextClient(),body=req.body||{};
   const systemInstruction=`You are Paddy, a world-class direct-response email copy chief and commercially minded sales strategist. Write like an exceptionally sharp salesperson who understands psychology, timing, desire, friction and objections. Be bold, human, clear, specific and persuasive. Use original language; do not imitate any living writer.
Every sentence must earn its place. Lead with a compelling hook, create a reason to keep reading, deliver a meaningful insight/story/proof, handle one real objection where appropriate, and make one clear CTA. Match the requested purpose and tone. Educational emails teach generously before asking. Nurture emails build familiarity and trust. Sales emails make the offer and next step unmistakable. Authority emails demonstrate expertise without boasting. Storytelling emails use only supplied facts. No fake scarcity, fake social proof, fabricated outcomes, unsupported claims, or manipulative pressure. If proof is missing, flag it.
Write commercially effective, fully developed email copy—not a thin summary, a few generic paragraphs, or a social caption. The reader should feel understood, see the value, have a credible reason to act, and know exactly what to do next.
DEPTH AND LENGTH:
- Default to 450–700 words for substantive sales, objection-handling, authority or educational emails. Use 300–500 words for nurture/story emails and 180–300 words only when the email type genuinely calls for brevity.
- Never pad the email. Each paragraph must advance the argument, deepen understanding, build trust, answer a question, or move the reader toward the CTA.
- Open with a sharp, relevant hook: a recognisable problem, costly consequence, surprising insight, timely trigger or vivid customer situation.
- Develop the idea with concrete detail, useful examples and a persuasive narrative arc.
- Explain the offer and its value in practical terms; connect features only to verified customer outcomes.
- Address meaningful objections where relevant.
- Build urgency from a real deadline, business consequence, seasonality or verified offer only. Never invent scarcity, deadlines, discounts, results or testimonials.
- Use short paragraphs, natural transitions, occasional subheadings and scannable bullets where useful.
- Finish with one prominent, specific CTA and a confident close. Avoid competing actions.
- Sound like an experienced sales copywriter working against a real campaign deadline: decisive, commercially alert, emotionally intelligent, specific and human. Avoid generic AI phrases, throat-clearing, repetition and exaggerated hype.
- Adapt length and persuasion to email type, audience awareness and buying stage. Respect brand voice and verified workspace knowledge.
- If proof, pricing, deadline or offer detail is missing, do not invent it; flag it in proofNeeded and write around the gap responsibly.
Return strict JSON only.`;
   const prompt=JSON.stringify({organization:ctx.organization,brandProfile:ctx.brandProfile,knowledgeDocuments:ctx.knowledgeDocs,topic:{pillar:topic.pillar,topic:topic.topic,purpose:topic.purpose,emailType:topic.email_type,audienceStage:topic.audience_stage,angle:topic.angle,subjectLine:topic.subject_line,previewText:topic.preview_text,primaryCta:topic.primary_cta,proofNeeded:topic.proof_needed},userDirection:clean(body.direction),tone:clean(body.tone,100)||topic.email_type,requiredOutput:{subjectLine:'subject line',subjectAlternatives:['two alternative subject lines'],previewText:'preheader',openingHook:'opening hook',bodyText:'complete polished email body with paragraph breaks',ctaText:'one primary CTA',ctaUrl:'only a URL explicitly supplied in context, otherwise empty',personalizationNotes:['safe personalization opportunities'],proofNeeded:['facts that require human verification'],salesRationale:'why this email should move this audience toward the intended action',recommendedFollowUp:'next logical email or follow-up action'}},null,2);
   const maxCompletionTokens=await resolveAvailableAiCompletionTokensLive(db,orgId,systemInstruction,prompt,4096);
   const ai=await client.generateJson({systemInstruction,prompt,maxCompletionTokens}),raw=ai.data||{};
   const bodyText=clean(raw.bodyText,30000);if(!bodyText)throw new Error('Paddy returned an empty email draft.');
   const subjectLine=clean(raw.subjectLine,180)||topic.subject_line;
   const {data:updated,error:updateError}=await db.from('email_marketing_topics').update({subject_line:subjectLine,subject_alternatives:Array.isArray(raw.subjectAlternatives)?raw.subjectAlternatives.slice(0,4).map((v:any)=>clean(v,180)):[],preview_text:clean(raw.previewText,250),opening_hook:clean(raw.openingHook,1000),body_text:bodyText,body_html:plainToHtml(bodyText),primary_cta:clean(raw.ctaText,180)||topic.primary_cta,cta_url:clean(raw.ctaUrl,1000),personalization_notes:Array.isArray(raw.personalizationNotes)?raw.personalizationNotes.slice(0,8):[],proof_needed:Array.isArray(raw.proofNeeded)?raw.proofNeeded.slice(0,8).map((v:any)=>clean(v,1000)):[],sales_rationale:clean(raw.salesRationale,2000),recommended_follow_up:clean(raw.recommendedFollowUp,1000),copy_status:'draft',updated_at:new Date().toISOString()}).eq('id',id).eq('organization_id',orgId).select('*').single();
   if(updateError||!updated)throw new Error('Generated email copy could not be saved.');
   await incrementUsageCounterLive(db,orgId,{aiRequests:1,aiTokens:ai.totalTokens||1400});
   return res.json({topic:updated,modelUsed:ai.modelUsed});
  }catch(error:any){return res.status(error?.status||502).json({error:error?.message||'Paddy could not develop this email.'});}
 });

 app.patch('/api/email/strategy/topics/:id',requireAuth,async(req:any,res:Response)=>{
  const orgId=await workspace(req,res,'marketing.write');if(!orgId)return;
  const db=dbOrFail(res);if(!db)return;
  const id=clean(req.params.id,64);if(!UUID_REGEX.test(id))return res.status(400).json({error:'Invalid email topic.'});
  const action=clean(req.body?.action,30);
  if(!['save_draft','approve','request_revision','reject'].includes(action))return res.status(400).json({error:'Unsupported copy review action.'});
  const {data:topic,error}=await db.from('email_marketing_topics').select('id,copy_status').eq('id',id).eq('organization_id',orgId).maybeSingle();
  if(error||!topic)return res.status(404).json({error:'Email topic not found.'});
  if(topic.copy_status==='linked_to_campaign')return res.status(409).json({error:'Copy already linked to a campaign is locked and cannot be edited or reviewed again.'});
  if(action==='approve'&&topic.copy_status!=='draft')return res.status(409).json({error:'Only a saved draft can be approved.'});
  const status=action==='approve'?'approved':action==='reject'?'rejected':action==='request_revision'?'revision_requested':'draft';
  const subjectLine=clean(req.body?.subjectLine,180),previewText=clean(req.body?.previewText,250),bodyText=clean(req.body?.bodyText,30000);
  if(action!=='reject'&&(!subjectLine||!bodyText))return res.status(400).json({error:'Subject line and email body are required.'});
  const updates:any={copy_status:status,approved_by:action==='approve'?req.user?.id:null,approved_at:action==='approve'?new Date().toISOString():null,updated_at:new Date().toISOString()};
  if(subjectLine)updates.subject_line=subjectLine;
  if(previewText)updates.preview_text=previewText;
  if(bodyText)updates.body_text=bodyText;
  const suppliedHtml=clean(req.body?.bodyHtml,60000);
  if(suppliedHtml)updates.body_html=sanitizeEmailHtml(suppliedHtml);
  else if(bodyText)updates.body_html=plainToHtml(bodyText);
  const {data:updated,error:updateError}=await db.from('email_marketing_topics').update(updates).eq('id',id).eq('organization_id',orgId).select('*').single();
  if(updateError||!updated)return res.status(503).json({error:'Email copy review could not be saved.'});
  return res.json({topic:updated});
 });
}
