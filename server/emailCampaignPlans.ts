import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';

type Auth=(req:any,res:Response,next:NextFunction)=>any;
type Authorize=(req:any,res:Response,orgId:string,permission?:string)=>Promise<boolean>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text=(v:unknown,max=500)=>typeof v==='string'?v.trim().slice(0,max):'';

function safeEmailHtml(input:unknown):string {
  if(typeof input!=='string'||input.length>60000)throw new Error('Email content is required and must be under 60 KB.');
  let html=input;
  html=html.replace(/<(script|iframe|object|embed|form|input|button|textarea|video|audio)[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  html=html.replace(/<(script|iframe|object|embed|form|input|button|textarea|video|audio)\b[^>]*\/?>/gi,'');
  html=html.replace(/\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi,'');
  html=html.replace(/\s+(href|src)\s*=\s*(["'])\s*(javascript:|data:)[\s\S]*?\2/gi,'');
  html=html.replace(/\s+src\s*=\s*(["'])(?!https:\/\/)[\s\S]*?\1/gi,'');
  return html;
}

export function registerEmailCampaignPlanRoutes(app:Express,opts:{serviceDb:SupabaseClient|null;requireAuth:Auth;assertOrgAccess:Authorize}):void {
  const {serviceDb,requireAuth,assertOrgAccess}=opts;
  app.get('/api/email/campaign-plans',requireAuth,async(req:any,res:Response)=>{
    const orgId=text(req.header('x-organization-id'),64);
    if(!UUID.test(orgId))return res.status(400).json({error:'Select one active workspace.'});
    if(!(await assertOrgAccess(req,res,orgId,'marketing.read')))return;
    if(!serviceDb)return res.status(503).json({error:'Email campaign service unavailable.'});
    const {data,error}=await serviceDb.from('email_campaign_plans').select('id,organization_id,created_by,name,subject,audience_segment,scheduled_at,timezone,recurrence_days,recurrence_enabled,delivery_times,next_run_at,status,approval_status,last_run_at,sent_count,failed_count,created_at,updated_at').eq('organization_id',orgId).order('created_at',{ascending:false}).limit(100);
    if(error)return res.status(400).json({error:'Unable to load email campaign plans.'});
    const ids=(data||[]).map(x=>x.id);
    let runs:any[]=[];
    if(ids.length){const result=await serviceDb.from('email_campaign_plan_runs').select('id,campaign_id,recipient_email,status,provider_message_id,error_message,sent_at,scheduled_for,attempt_count').in('campaign_id',ids).order('sent_at',{ascending:false}).limit(500);if(!result.error)runs=result.data||[];}
    return res.setHeader('Cache-Control','no-store').json({campaigns:data||[],runs});
  });

  app.post('/api/email/campaign-plans',requireAuth,async(req:any,res:Response)=>{
    const orgId=text(req.header('x-organization-id'),64);
    if(!UUID.test(orgId))return res.status(400).json({error:'Select one active workspace.'});
    if(!(await assertOrgAccess(req,res,orgId,'marketing.write')))return;
    if(!serviceDb)return res.status(503).json({error:'Email campaign service unavailable.'});
    try{
      const userId=String(req.user?.id||'');
      const name=text(req.body?.name,160),subject=text(req.body?.subject,180),segment=text(req.body?.audienceSegment,160)||'All contacts';
      const html=safeEmailHtml(req.body?.htmlContent);
      const timezone=text(req.body?.timezone,80)||'Africa/Lagos';
      const recurrenceEnabled=req.body?.recurrenceEnabled===true;
      const days=Array.isArray(req.body?.recurrenceDays)?[...new Set(req.body.recurrenceDays.map(Number).filter((n:number)=>Number.isInteger(n)&&n>=1&&n<=7))]:[];
      const times=Array.isArray(req.body?.deliveryTimes)?[...new Set(req.body.deliveryTimes.map((v:unknown)=>text(v,8)).filter((v:string)=>/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)))]:[];
      const contactIds:string[]=Array.isArray(req.body?.contactIds)?[...new Set<string>(req.body.contactIds.filter((v:unknown):v is string=>typeof v==='string'&&UUID.test(v)))].slice(0,10000):[];
      const sendNow=req.body?.sendNow===true;
      const scheduledAt=req.body?.scheduledAt?new Date(req.body.scheduledAt):null;
      if(!name||!subject||!html)return res.status(400).json({error:'Campaign name, subject and email body are required.'});
      if(!Array.isArray(req.body?.contactIds)||contactIds.length===0)return res.status(400).json({error:'Choose at least one audience contact.'});
      if(recurrenceEnabled&&(!days.length||!times.length))return res.status(400).json({error:'Choose at least one weekday and delivery time for a recurring campaign.'});
      if(!recurrenceEnabled&&!sendNow&&(!scheduledAt||Number.isNaN(scheduledAt.getTime())||scheduledAt.getTime()<Date.now()-60000))return res.status(400).json({error:'Choose a valid future send date and time.'});
      const [{data:connection},{data:profile},{data:contacts,error:contactError},{data:consents,error:consentError},{data:suppressions,error:suppressionError}] = await Promise.all([
        serviceDb.from('user_resend_connections').select('sending_domain,verified_at').eq('user_id',userId).maybeSingle(),
        serviceDb.from('email_sender_profiles').select('sender_email').eq('organization_id',orgId).maybeSingle(),
        serviceDb.from('contacts').select('id,email').eq('organization_id',orgId).in('id',contactIds),
        serviceDb.from('contact_channel_consents').select('contact_id,consent_status,revoked_at').eq('organization_id',orgId).eq('channel','email').eq('consent_status','opted_in').is('revoked_at',null).in('contact_id',contactIds),
        serviceDb.from('email_suppressions').select('email').eq('organization_id',orgId)
      ]);
      if(!connection?.verified_at||!connection.sending_domain)return res.status(409).json({error:'Connect and verify your personal Resend account before scheduling email.'});
      if(!profile?.sender_email||!profile.sender_email.toLowerCase().endsWith('@'+connection.sending_domain))return res.status(409).json({error:'Set an email sender profile on your verified personal Resend domain.'});
      if(contactError||!contacts||contacts.length!==contactIds.length)return res.status(422).json({error:'Some selected contacts are unavailable in this workspace.'});
      if(contacts.some((c:any)=>!EMAIL.test(String(c.email||''))))return res.status(422).json({error:'Remove contacts without valid email addresses before scheduling.'});
      if(consentError)return res.status(503).json({error:'Email consent could not be verified. Try again.'});
      const consentedIds=new Set((consents||[]).map((c:any)=>String(c.contact_id)));
      if(contactIds.some((id:string)=>!consentedIds.has(id)))return res.status(422).json({error:'Every selected recipient must have active email marketing consent. Remove contacts without recorded email opt-in.'});
      const suppressedEmails=new Set((suppressions||[]).map((x:any)=>String(x.email||'').toLowerCase()));
      if(contacts.some((c:any)=>suppressedEmails.has(String(c.email||'').toLowerCase())))return res.status(422).json({error:'One or more selected contacts are on the email suppression list.'});
      const sourceTopicId=text(req.body?.sourceTopicId,64);
      if(sourceTopicId&&!UUID.test(sourceTopicId))return res.status(400).json({error:'Invalid email strategy topic.'});
      if(sourceTopicId){
        const {data:sourceTopic,error:sourceTopicError}=await serviceDb.from('email_marketing_topics').select('id,copy_status').eq('id',sourceTopicId).eq('organization_id',orgId).maybeSingle();
        if(sourceTopicError||!sourceTopic||sourceTopic.copy_status!=='approved')return res.status(409).json({error:'Only approved email strategy copy can be connected to a campaign.'});
      }
      const {data:tz,error:tzError}=await serviceDb.rpc('calculate_next_email_campaign_run',{p_after:new Date().toISOString(),p_timezone:timezone,p_days:recurrenceEnabled?days:[],p_times:recurrenceEnabled?times:[]});
      if(tzError&&recurrenceEnabled)return res.status(400).json({error:'The selected timezone or recurrence schedule is invalid.'});
      const nextRun=recurrenceEnabled?tz:(sendNow?new Date().toISOString():scheduledAt!.toISOString());
      if(!nextRun)return res.status(400).json({error:'Could not calculate the next scheduled delivery.'});
      const row={organization_id:orgId,created_by:userId,name,subject,html_content:html,audience_segment:segment,audience_contact_ids:contactIds,source_topic_id:sourceTopicId||null,scheduled_at:recurrenceEnabled?null:nextRun,timezone,recurrence_enabled:recurrenceEnabled,send_immediately:sendNow,recurrence_days:recurrenceEnabled?days:[],delivery_times:recurrenceEnabled?times:[],send_time:times[0]||null,next_run_at:nextRun,status:'draft',approval_status:'pending'};
      const {data,error}=await serviceDb.from('email_campaign_plans').insert(row).select('id,organization_id,created_by,name,subject,audience_segment,scheduled_at,timezone,recurrence_days,recurrence_enabled,delivery_times,next_run_at,status,approval_status,created_at').single();
      if(error)return res.status(400).json({error:'Campaign could not be saved.'});
      if(sourceTopicId){
        const {error:linkError}=await serviceDb.from('email_marketing_topics').update({copy_status:'linked_to_campaign',updated_at:new Date().toISOString()}).eq('id',sourceTopicId).eq('organization_id',orgId).eq('copy_status','approved');
        if(linkError)return res.status(201).json({campaign:data,dispatchEnabled:false,warning:'Campaign was saved, but the strategy topic link needs refreshing.'});
      }
      return res.status(201).json({campaign:data,dispatchEnabled:false,message:'Campaign saved as a draft. An authorized user must approve it before scheduling.'});
    }catch(error){return res.status(400).json({error:error instanceof Error?error.message:'Invalid campaign details.'});}
  });

  app.post('/api/email/campaign-plans/:id/approval',requireAuth,async(req:any,res:Response)=>{
    const orgId=text(req.header('x-organization-id'),64),id=text(req.params.id,64);
    if(!UUID.test(orgId)||!UUID.test(id))return res.status(400).json({error:'Invalid workspace or campaign.'});
    if(!(await assertOrgAccess(req,res,orgId,'marketing.write')))return;
    if(!serviceDb)return res.status(503).json({error:'Email campaign service unavailable.'});
    const action=text(req.body?.action,20);
    if(!['approve','reject','revoke'].includes(action))return res.status(400).json({error:'Unsupported approval action.'});
    const {data:campaign,error:loadError}=await serviceDb.from('email_campaign_plans').select('id,status,approval_status,next_run_at,recurrence_enabled,send_immediately').eq('id',id).eq('organization_id',orgId).maybeSingle();
    if(loadError||!campaign)return res.status(404).json({error:'Campaign not found.'});
    if(action==='approve'&&(campaign.approval_status!=='pending'||campaign.status!=='draft'))return res.status(409).json({error:'Only a pending draft can be approved.'});
    if(action!=='approve'&&campaign.approval_status!=='approved')return res.status(409).json({error:'Only an approved campaign can be rejected or revoked.'});
    const approvalAction=action==='approve'?'approved':action==='reject'?'rejected':'revoked';
    const actor=String(req.user?.id||'');
    const {error:recordError}=await serviceDb.from('email_campaign_plan_approvals').insert({campaign_id:id,organization_id:orgId,actor_user_id:actor,action:approvalAction,note:text(req.body?.note,1000)||null});
    if(recordError)return res.status(503).json({error:'Approval audit record could not be saved.'});
    const nextStatus=action==='approve'?'scheduled':'paused';
    const updates:any={approval_status:approvalAction,updated_at:new Date().toISOString()};
    if(action==='approve'){updates.approved_by=actor;updates.approved_at=new Date().toISOString();updates.status='scheduled';if(campaign.send_immediately)updates.next_run_at=new Date().toISOString();}
    else {updates.status='paused';updates.paused_at=new Date().toISOString();}
    const {error:updateError}=await serviceDb.from('email_campaign_plans').update(updates).eq('id',id).eq('organization_id',orgId);
    if(updateError)return res.status(503).json({error:'Approval was recorded but campaign state could not be updated. Contact support.'});
    return res.json({success:true,approvalStatus:approvalAction,status:nextStatus});
  });

  app.patch('/api/email/campaign-plans/:id',requireAuth,async(req:any,res:Response)=>{
    const orgId=text(req.header('x-organization-id'),64),id=text(req.params.id,64);
    if(!UUID.test(orgId)||!UUID.test(id))return res.status(400).json({error:'Invalid workspace or campaign.'});
    if(!(await assertOrgAccess(req,res,orgId,'marketing.write')))return;
    if(!serviceDb)return res.status(503).json({error:'Email campaign service unavailable.'});
    const action=text(req.body?.action,20);
    if(!['pause','resume'].includes(action))return res.status(400).json({error:'Unsupported campaign action.'});
    const {data,error}=await serviceDb.rpc(action==='pause'?'pause_email_campaign_plan':'resume_email_campaign_plan',{p_campaign_id:id,p_organization_id:orgId});
    if(error)return res.status(400).json({error:'Campaign status could not be updated.'});
    if(data!==true)return res.status(409).json({error:'Campaign could not be changed from its current status.'});
    return res.json({success:true,status:action==='pause'?'paused':'scheduled'});
  });
}
