import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emitWorkflowEvent } from './automationEngine.ts';

const emailPattern=/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
const safeEqual=(a:string,b:string)=>{const x=Buffer.from(a),y=Buffer.from(b);return x.length===y.length&&crypto.timingSafeEqual(x,y);};
const makeUnsubscribe=(orgId:string,email:string)=>{const secret=process.env.EMAIL_UNSUBSCRIBE_SECRET||'';if(secret.length<32)throw new Error('Unsubscribe signing is unavailable.');return crypto.createHmac('sha256',secret).update(orgId+':'+email.toLowerCase()).digest('base64url');};

export function registerEmailCampaignDispatcher(app:Express,serviceDb:SupabaseClient|null):void{
 app.post('/api/internal/email-campaign-dispatch',async(req:Request,res:Response)=>{
  const secret=process.env.CRON_SECRET||'';
  const supplied=String(req.header('authorization')||'').replace(/^Bearer\\s+/i,'');
  if(secret.length<32||!safeEqual(secret,supplied))return res.status(401).json({error:'Unauthorized.'});
  if(!serviceDb)return res.status(503).json({error:'Campaign dispatcher unavailable.'});
  const now=new Date();
  const {data:due,error:dueError}=await serviceDb.from('email_campaign_plans').select('id,organization_id,created_by,name,subject,html_content,audience_contact_ids,source_topic_id,timezone,recurrence_enabled,recurrence_days,delivery_times,next_run_at,dispatch_attempts').eq('status','scheduled').eq('approval_status','approved').lte('next_run_at',now.toISOString()).order('next_run_at',{ascending:true}).limit(3);
  if(dueError)return res.status(503).json({error:'Could not load due campaigns.'});
  const outcomes:any[]=[];
  for(const campaign of due||[]){
   const occurrence=String(campaign.next_run_at);
   const lockUntil=new Date(Date.now()+10*60*1000).toISOString();
   const {data:claimed,error:claimError}=await serviceDb.from('email_campaign_plans').update({status:'sending',dispatch_lock_until:lockUntil,dispatch_attempts:Number(campaign.dispatch_attempts||0)+1,updated_at:new Date().toISOString()}).eq('id',campaign.id).eq('organization_id',campaign.organization_id).eq('status','scheduled').eq('approval_status','approved').lte('next_run_at',now.toISOString()).select('id').maybeSingle();
   if(claimError||!claimed){outcomes.push({campaignId:campaign.id,status:'not_claimed'});continue;}
   let sent=0,failed=0,skipped=0;
   try{
    const [{data:contacts,error:contactsError},{data:profile},{data:connection},{data:settings},{data:suppressions,error:suppressionError}]=await Promise.all([
     serviceDb.from('contacts').select('id,email').eq('organization_id',campaign.organization_id).in('id',campaign.audience_contact_ids||[]).limit(10000),
     serviceDb.from('email_sender_profiles').select('sender_name,sender_email,reply_to_email').eq('organization_id',campaign.organization_id).maybeSingle(),
     serviceDb.from('user_resend_connections').select('sending_domain,verified_at').eq('user_id',campaign.created_by).maybeSingle(),
     serviceDb.from('platform_email_settings').select('default_org_daily_limit,daily_limit,default_org_monthly_limit,monthly_limit').eq('id',true).maybeSingle(),
     serviceDb.from('email_suppressions').select('email').eq('organization_id',campaign.organization_id)
    ]);
    if(contactsError||suppressionError||!profile||!connection?.verified_at||!connection.sending_domain||!String(profile.sender_email||'').toLowerCase().endsWith('@'+connection.sending_domain))throw new Error('Sender or audience configuration is unavailable.');
    const {data:key,error:keyError}=await serviceDb.rpc('get_user_resend_secret',{p_user_id:campaign.created_by});
    if(keyError||typeof key!=='string'||!key)throw new Error('Personal Resend credential is unavailable.');
    const suppressionSet=new Set((suppressions||[]).map((x:any)=>String(x.email||'').toLowerCase()));
    for(const contact of contacts||[]){
     const email=String(contact.email||'').trim().toLowerCase();
     if(!emailPattern.test(email)||suppressionSet.has(email)){skipped++;continue;}
     const {data:consent,error:consentError}=await serviceDb.from('contact_channel_consents').select('id').eq('organization_id',campaign.organization_id).eq('contact_id',contact.id).eq('channel','email').eq('consent_status','opted_in').is('revoked_at',null).limit(1);
     if(consentError)throw new Error('Consent check unavailable.');
     if(!consent?.length){skipped++;continue;}
     const {data:run,error:runError}=await serviceDb.from('email_campaign_plan_runs').insert({campaign_id:campaign.id,organization_id:campaign.organization_id,recipient_email:email,contact_id:contact.id,status:'sending',scheduled_for:occurrence,attempt_count:1,sent_at:new Date().toISOString()}).select('id').single();
     if(runError){if(runError.code==='23505'){skipped++;continue;}throw new Error('Could not reserve an idempotent delivery record.');}
     let reservation:string|null=null;
     try{
      const {data:reserved,error:reserveError}=await serviceDb.rpc('reserve_email_quota',{p_organization_id:campaign.organization_id,p_org_daily_limit:settings?.default_org_daily_limit||100,p_platform_daily_limit:settings?.daily_limit||1000,p_org_monthly_limit:settings?.default_org_monthly_limit||3000,p_platform_monthly_limit:settings?.monthly_limit||100000});
      if(reserveError||typeof reserved!=='string')throw new Error('Email quota limit reached.');
      reservation=reserved;
      const token=makeUnsubscribe(campaign.organization_id,email);
      const base=String(process.env.PUBLIC_APP_URL||'').replaceAll(' ','').replace(/\/+$/,'');
      if(!base)throw new Error('Public application URL is not configured.');
      const unsub=base+'/api/email/unsubscribe?organizationId='+campaign.organization_id+'&email='+encodeURIComponent(email)+'&token='+encodeURIComponent(token);
      const html=String(campaign.html_content||'')+'<p style="font-size:12px;color:#777;margin-top:24px"><a href="'+unsub+'">Unsubscribe</a></p>';
      const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({from:profile.sender_name+' <'+profile.sender_email+'>',to:[email],reply_to:profile.reply_to_email||undefined,subject:campaign.subject,html,headers:{'List-Unsubscribe':'<'+unsub+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}}),signal:AbortSignal.timeout(15000)});
      const payload=await response.json() as {id?:string;message?:string};
      if(!response.ok||!payload.id)throw new Error(payload.message||'Resend rejected this recipient.');
      await serviceDb.rpc('finish_email_quota',{p_reservation_id:reservation,p_status:'sent'});
      reservation=null;
      await serviceDb.from('email_campaign_plan_runs').update({status:'sent',provider_message_id:payload.id,sent_at:new Date().toISOString(),updated_at:new Date().toISOString()}).eq('id',run.id);
      try{
       await emitWorkflowEvent({
        db:serviceDb,
        orgId:campaign.organization_id,
        eventType:'email.sent',
        entityType:'contacts',
        entityId:String(contact.id),
        payload:{recipientEmail:email,email,subject:campaign.subject,contactId:contact.id,providerMessageId:payload.id,campaignId:campaign.id,campaignName:campaign.name||'',strategyTopicId:campaign.source_topic_id||null},
        idempotencyKey:`email.sent:${payload.id}`,
       });
      }catch{/* Delivery is complete; workflow event failures must not mark a sent email as failed. */}
      sent++;
     }catch(error){
      if(reservation)await serviceDb.rpc('finish_email_quota',{p_reservation_id:reservation,p_status:'failed'});
      await serviceDb.from('email_campaign_plan_runs').update({status:'failed',error_message:error instanceof Error?error.message:'Delivery failed',updated_at:new Date().toISOString()}).eq('id',run.id);
      failed++;
     }
    }
    const next=campaign.recurrence_enabled?await serviceDb.rpc('calculate_next_email_campaign_run',{p_after:occurrence,p_timezone:campaign.timezone,p_days:campaign.recurrence_days||[],p_times:campaign.delivery_times||[]}):{data:null,error:null};
    if(next.error)throw new Error('Next recurrence could not be calculated.');
    await serviceDb.from('email_campaign_plans').update({status:campaign.recurrence_enabled?'scheduled':'sent',next_run_at:next.data||null,last_run_at:new Date().toISOString(),sent_count:sent,failed_count:failed,dispatch_lock_until:null,updated_at:new Date().toISOString()}).eq('id',campaign.id).eq('status','sending');
    outcomes.push({campaignId:campaign.id,status:'processed',sent,failed,skipped,nextRunAt:next.data||null});
   }catch(error){
    await serviceDb.from('email_campaign_plans').update({status:'failed',dispatch_lock_until:null,failed_count:failed+1,updated_at:new Date().toISOString()}).eq('id',campaign.id).eq('status','sending');
    outcomes.push({campaignId:campaign.id,status:'failed',error:error instanceof Error?error.message:'Dispatch failed'});
   }
  }
  return res.json({processed:outcomes.length,outcomes});
 });
}
