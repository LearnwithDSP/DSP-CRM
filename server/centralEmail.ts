import crypto from 'node:crypto';
import type { Express, Request, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolvePlatformAdminAuthorization } from './platformAdminAuth.ts';

type AuthMiddleware = (req: any, res: Response, next: NextFunction) => any;
type OrgAuthorizer = (req: any, res: Response, orgId: string, permission?: string) => Promise<boolean>;
interface Options {
  serviceDb: SupabaseClient | null;
  requireAuth: AuthMiddleware;
  assertOrgAccess: OrgAuthorizer;
  requirePlatformAdmin?: AuthMiddleware;
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clean=(v:unknown,n=500)=>typeof v==='string'?v.trim().slice(0,n):'';
const emailPattern=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function isPlatformAdmin(db:SupabaseClient,userId:string):Promise<boolean>{
  if(!userId)return false;
  const [profileRes, teamRes] = await Promise.all([
    db.from('user_profiles').select('status,is_platform_super_admin,platform_role').eq('id',userId).maybeSingle(),
    db.from('platform_team_members').select('platform_role,is_active').eq('user_id',userId).maybeSingle(),
  ]);
  return resolvePlatformAdminAuthorization({
    profile: profileRes.error ? null : profileRes.data,
    teamMember: teamRes.error ? null : teamRes.data,
  }).isPlatformAdmin;
}
async function centralKey(db:SupabaseClient):Promise<string>{
  const {data,error}=await db.rpc('get_platform_provider_secret',{p_provider_key:'resend'});
  if(error||typeof data!=='string'||!data)throw new Error('Central Resend provider is not configured.');
  return data;
}
async function userResendKey(db:SupabaseClient,userId:string):Promise<string>{
  const {data,error}=await db.rpc('get_user_resend_secret',{p_user_id:userId});
  if(error||typeof data!=='string'||!data)throw new Error('Connect your personal Resend account before sending email.');
  return data;
}
function unsubscribeToken(orgId:string,email:string):string {
  const secret=process.env.EMAIL_UNSUBSCRIBE_SECRET||'';
  if(secret.length<32)throw new Error('EMAIL_UNSUBSCRIBE_SECRET is not configured.');
  return crypto.createHmac('sha256',secret).update(`${orgId}:${email.toLowerCase()}`).digest('base64url');
}
function validUnsubscribeToken(orgId:string,email:string,token:string):boolean {
  try{
    const expected=Buffer.from(unsubscribeToken(orgId,email));
    const supplied=Buffer.from(token);
    return expected.length===supplied.length&&crypto.timingSafeEqual(expected,supplied);
  }catch{return false;}
}
export function registerCentralEmailRoutes(app:Express,{serviceDb,requireAuth,assertOrgAccess,requirePlatformAdmin}:Options):void{
  const platformAdminGuard: AuthMiddleware = requirePlatformAdmin || (async (req:any,res:Response,next:NextFunction)=>{
    if(!serviceDb)return res.status(503).json({error:'Secure provider storage is unavailable.'});
    if(!(await isPlatformAdmin(serviceDb,req.user?.id)))return res.status(403).json({error:'Platform administrator access required.'});
    return next();
  });
  app.get('/api/platform-admin/email-provider',requireAuth,platformAdminGuard,async(_req:any,res:Response)=>{
    if(!serviceDb)return res.status(503).json({error:'Secure provider storage is unavailable.'});
    const {data:settings}=await serviceDb.from('platform_email_settings').select('sending_domain,daily_limit,default_org_daily_limit,monthly_limit,default_org_monthly_limit,verified_at').eq('id',true).maybeSingle();
    const {data:secret}=await serviceDb.from('platform_provider_secret_references').select('provider_key').eq('provider_key','resend').maybeSingle();
    return res.setHeader('Cache-Control','no-store').json({configured:Boolean(secret),settings:settings||null});
  });
  app.put('/api/platform-admin/email-provider',requireAuth,platformAdminGuard,async(req:any,res:Response)=>{
    if(!serviceDb)return res.status(503).json({error:'Secure provider storage is unavailable.'});
    const apiKey=clean(req.body?.apiKey,300),domain=clean(req.body?.sendingDomain,253).toLowerCase().replace(/^@/,'');
    const dailyLimit=Math.max(1,Math.min(100000,Number(req.body?.dailyLimit)||100));
    const orgLimit=Math.max(1,Math.min(10000,Number(req.body?.defaultOrgDailyLimit)||20));
    const monthlyLimit=Math.max(1,Math.min(1000000,Number(req.body?.monthlyLimit)||3000));
    const orgMonthlyLimit=Math.max(1,Math.min(100000,Number(req.body?.defaultOrgMonthlyLimit)||500));
    if(!/^re_[A-Za-z0-9_]+$/.test(apiKey)||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain))return res.status(400).json({error:'A valid Resend API key and sending subdomain are required.'});
    try{
      const check=await fetch('https://api.resend.com/domains',{headers:{Authorization:`Bearer ${apiKey}`},signal:AbortSignal.timeout(12000)});
      if(!check.ok)return res.status(422).json({error:'Resend rejected the API key. Check that it is active.'});
      const payload=await check.json() as {data?:Array<{name?:string;status?:string}>};
      const verified=(payload.data||[]).some(d=>d.name?.toLowerCase()===domain&&d.status==='verified');
      if(!verified)return res.status(422).json({error:'That sending domain is not verified in this Resend account yet.'});
      const stored=await serviceDb.rpc('store_platform_provider_secret',{p_provider_key:'resend',p_secret:apiKey,p_name:'DSP CRM central Resend API key'});
      if(stored.error)throw new Error('Vault storage failed.');
      const {error}=await serviceDb.from('platform_email_settings').upsert({id:true,sending_domain:domain,daily_limit:dailyLimit,default_org_daily_limit:orgLimit,monthly_limit:monthlyLimit,default_org_monthly_limit:orgMonthlyLimit,verified_at:new Date().toISOString(),updated_at:new Date().toISOString()},{onConflict:'id'});
      if(error)throw error;
      return res.json({configured:true,sendingDomain:domain,dailyLimit,defaultOrgDailyLimit:orgLimit,monthlyLimit,defaultOrgMonthlyLimit:orgMonthlyLimit});
    }catch(error){console.error('[Central email configuration]',error instanceof Error?error.name:'unknown');return res.status(502).json({error:'Could not securely configure the central email provider.'});}
  });
  app.get('/api/email/resend-connection',requireAuth,async(req:any,res:Response)=>{
    if(!serviceDb)return res.status(503).json({error:'Email service unavailable.'});
    const {data}=await serviceDb.from('user_resend_connections').select('sending_domain,verified_at,created_at,updated_at').eq('user_id',req.user?.id).maybeSingle();
    return res.setHeader('Cache-Control','no-store').json({connected:Boolean(data?.verified_at),sendingDomain:data?.sending_domain||null,verifiedAt:data?.verified_at||null});
  });
  app.put('/api/email/resend-connection',requireAuth,async(req:any,res:Response)=>{
    if(!serviceDb)return res.status(503).json({error:'Email service unavailable.'});
    const apiKey=clean(req.body?.apiKey,300),domain=clean(req.body?.sendingDomain,253).toLowerCase().replace(/^@/,'');
    if(!/^re_[A-Za-z0-9_]+$/.test(apiKey)||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(domain))return res.status(400).json({error:'Enter a valid Resend API key and sending domain.'});
    try{
      const check=await fetch('https://api.resend.com/domains',{headers:{Authorization:`Bearer ${apiKey}`},signal:AbortSignal.timeout(12000)});
      if(!check.ok)return res.status(422).json({error:'Resend rejected this API key. Check that it is active.'});
      const payload=await check.json() as {data?:Array<{name?:string;status?:string}>};
      const verified=(payload.data||[]).some(d=>d.name?.toLowerCase()===domain&&d.status==='verified');
      if(!verified)return res.status(422).json({error:'This domain is not verified in the Resend account associated with this API key.'});
      const stored=await serviceDb.rpc('store_user_resend_secret',{p_user_id:req.user.id,p_secret:apiKey});
      if(stored.error)throw new Error('Secure credential storage failed.');
      const {error}=await serviceDb.from('user_resend_connections').upsert({user_id:req.user.id,sending_domain:domain,verified_at:new Date().toISOString(),updated_at:new Date().toISOString()},{onConflict:'user_id'});
      if(error)throw error;
      return res.setHeader('Cache-Control','no-store').json({connected:true,sendingDomain:domain});
    }catch(error){console.error('[User Resend connection]',error instanceof Error?error.name:'unknown');return res.status(502).json({error:'Could not securely save your Resend connection.'});}
  });
  app.get('/api/email/sender-profile',requireAuth,async(req:any,res:Response)=>{
    const orgId=clean(req.header('x-organization-id'),64);
    if(!UUID.test(orgId))return res.status(400).json({error:'Select one active workspace.'});
    if(!(await assertOrgAccess(req,res,orgId,'crm.write')))return;
    if(!serviceDb)return res.status(503).json({error:'Email service unavailable.'});
    const [{data:profile},{data:usage},{data:connection}]=await Promise.all([
      serviceDb.from('email_sender_profiles').select('*').eq('organization_id',orgId).maybeSingle(),
      serviceDb.from('email_usage_daily').select('sent,reserved,failed,usage_date').eq('organization_id',orgId).eq('usage_date',new Date().toISOString().slice(0,10)).maybeSingle(),
      serviceDb.from('user_resend_connections').select('sending_domain,verified_at').eq('user_id',req.user?.id).maybeSingle()
    ]);
    const callerIsPlatformAdmin = typeof req.isPlatformAdmin === 'boolean'
      ? req.isPlatformAdmin
      : await isPlatformAdmin(serviceDb, req.user?.id);
    return res.setHeader('Cache-Control','no-store').json({profile:profile||null,usage:usage||{sent:0,reserved:0,failed:0},isPlatformAdmin:callerIsPlatformAdmin,platform:{configured:Boolean(connection?.verified_at),sendingDomain:connection?.sending_domain||null}});
  });
  app.put('/api/email/sender-profile',requireAuth,async(req:any,res:Response)=>{
    const orgId=clean(req.header('x-organization-id'),64);
    if(!UUID.test(orgId))return res.status(400).json({error:'Select one active workspace.'});
    if(!(await assertOrgAccess(req,res,orgId,'crm.write')))return;
    if(!serviceDb)return res.status(503).json({error:'Email service unavailable.'});
    const senderName=clean(req.body?.senderName,100),replyTo=clean(req.body?.replyToEmail,254).toLowerCase();
    const senderLocal=clean(req.body?.senderLocalPart,64).toLowerCase();
    const {data:connection}=await serviceDb.from('user_resend_connections').select('sending_domain,verified_at').eq('user_id',req.user?.id).maybeSingle();
    if(!connection?.sending_domain||!connection.verified_at)return res.status(409).json({error:'Connect and verify your personal Resend account first.'});
    if(!senderName||!/^[a-z0-9._+-]+$/.test(senderLocal)|| (replyTo&&!emailPattern.test(replyTo)))return res.status(400).json({error:'Enter a sender name, valid sender address name and optional valid reply-to email.'});
    const senderEmail=`${senderLocal}@${connection.sending_domain}`;
    const {data,error}=await serviceDb.from('email_sender_profiles').upsert({organization_id:orgId,sender_name:senderName,sender_email:senderEmail,reply_to_email:replyTo||null,updated_at:new Date().toISOString()},{onConflict:'organization_id'}).select('*').single();
    if(error)return res.status(400).json({error:'Unable to save sender identity.'});
    return res.json({profile:data});
  });
  app.get('/api/email/unsubscribe',async(req:any,res:Response)=>{
    const orgId=clean(req.query.organizationId,64),email=clean(req.query.email,254).toLowerCase(),token=clean(req.query.token,200);
    if(!UUID.test(orgId)||!emailPattern.test(email)||!validUnsubscribeToken(orgId,email,token))return res.status(400).send('This unsubscribe link is invalid or expired.');
    return res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Email preferences</title></head><body style="font-family:Arial,sans-serif;max-width:560px;margin:60px auto;padding:24px;color:#17271d"><h2>Unsubscribe from these emails?</h2><p>Confirm that you no longer want to receive marketing emails from this organisation.</p><form method="post" action="/api/email/unsubscribe?organizationId=${encodeURIComponent(orgId)}&email=${encodeURIComponent(email)}&token=${encodeURIComponent(token)}"><button style="background:#172d20;color:white;padding:12px 18px;border:0;border-radius:8px">Unsubscribe</button></form></body></html>`);
  });
  app.post('/api/email/unsubscribe',async(req:any,res:Response)=>{
    const orgId=clean(req.query.organizationId,64),email=clean(req.query.email,254).toLowerCase(),token=clean(req.query.token,200);
    if(!serviceDb||!UUID.test(orgId)||!emailPattern.test(email)||!validUnsubscribeToken(orgId,email,token))return res.status(400).send('Invalid unsubscribe request.');
    const {error}=await serviceDb.from('email_suppressions').upsert({organization_id:orgId,email,reason:'unsubscribe',source:'one_click_unsubscribe'},{onConflict:'organization_id,email'});
    if(error)return res.status(503).send('We could not process your request. Please try again.');
    return res.status(200).send('You have been unsubscribed successfully.');
  });
  app.post('/api/integrations/resend/send',requireAuth,async(req:any,res:Response)=>{
    res.setHeader('Cache-Control','no-store');
    const orgId=clean(req.header('x-organization-id'),64);
    if(!UUID.test(orgId))return res.status(400).json({error:'Select one active workspace.'});
    if(!(await assertOrgAccess(req,res,orgId,'crm.write')))return;
    if(!serviceDb)return res.status(503).json({error:'Email service unavailable.'});
    const to=clean(req.body?.to,254).toLowerCase(),subject=clean(req.body?.subject,180),html=clean(req.body?.html,50000),contactId=clean(req.body?.contactId,64);
    if(!emailPattern.test(to)||!subject||!html)return res.status(400).json({error:'A valid recipient, subject and email body are required.'});
    const [{data:profile},{data:settings},{data:connection}]=await Promise.all([
      serviceDb.from('email_sender_profiles').select('*').eq('organization_id',orgId).maybeSingle(),
      serviceDb.from('platform_email_settings').select('daily_limit,default_org_daily_limit,monthly_limit,default_org_monthly_limit').eq('id',true).maybeSingle(),
      serviceDb.from('user_resend_connections').select('sending_domain,verified_at').eq('user_id',req.user?.id).maybeSingle()
    ]);
    if(!profile)return res.status(409).json({error:'Configure your organisation sender profile before sending.'});
    if(!connection?.verified_at||!connection.sending_domain||!profile.sender_email.toLowerCase().endsWith('@'+connection.sending_domain))return res.status(409).json({error:'Connect your personal Resend account and save a sender identity on its verified domain.'});
    if(contactId&&(!process.env.PUBLIC_APP_URL||String(process.env.EMAIL_UNSUBSCRIBE_SECRET||'').length<32))return res.status(503).json({error:'Marketing email unsubscribe configuration is incomplete. Contact the platform administrator.'});
    if(contactId){
      const {data:contact}=await serviceDb.from('contacts').select('id,email,consent_status,consent').eq('id',contactId).eq('organization_id',orgId).maybeSingle();
      if(!contact||String(contact.email||'').toLowerCase()!==to||(contact.consent!==true&&contact.consent_status!=='opted_in'))return res.status(422).json({error:'Marketing consent is not recorded for this contact.'});
    }
    const {data:suppressed}=await serviceDb.from('email_suppressions').select('id').eq('organization_id',orgId).eq('email',to).maybeSingle();
    if(suppressed)return res.status(422).json({error:'This recipient is on the organisation suppression list.'});
    let reservation:string|undefined;
    try{
      const {data:reserved,error:reserveError}=await serviceDb.rpc('reserve_email_quota',{p_organization_id:orgId,p_org_daily_limit:settings?.default_org_daily_limit||1000,p_platform_daily_limit:settings?.daily_limit||10000,p_org_monthly_limit:settings?.default_org_monthly_limit||10000,p_platform_monthly_limit:settings?.monthly_limit||100000});
      if(reserveError||typeof reserved!=='string')return res.status(429).json({error:reserveError?.message?.includes('platform')?'DSP CRM has reached its daily email capacity. Try again tomorrow.':'This organisation has reached its daily email allowance.'});
      reservation=reserved;
      const key=await userResendKey(serviceDb,req.user.id);
      const token=contactId?unsubscribeToken(orgId,to):'';
      const unsubscribeUrl=contactId?`${process.env.PUBLIC_APP_URL||''}/api/email/unsubscribe?organizationId=${orgId}&email=${encodeURIComponent(to)}&token=${encodeURIComponent(token)}`:undefined;
      const emailHtml=contactId?`${html}<p style="font-size:12px;color:#777;margin-top:24px"><a href="${unsubscribeUrl}">Unsubscribe</a></p>`:html;
      const response=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${key}`,'Content-Type':'application/json'},body:JSON.stringify({from:`${profile.sender_name} <${profile.sender_email}>`,to:[to],reply_to:profile.reply_to_email||undefined,subject,html:emailHtml,headers:contactId?{'List-Unsubscribe':`<${unsubscribeUrl}>`,'List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}:undefined}),signal:AbortSignal.timeout(15000)});
      const result=await response.json() as {id?:string;message?:string};
      if(!response.ok||!result.id){await serviceDb.rpc('finish_email_quota',{p_reservation_id:reservation,p_status:'failed'});return res.status(response.status===429?429:502).json({error:result.message||'Resend could not accept the email.'});}
      await serviceDb.rpc('finish_email_quota',{p_reservation_id:reservation,p_status:'sent'});
      await serviceDb.from('email_campaign_recipients').insert({organization_id:orgId,contact_id:contactId||null,email:to,provider_message_id:result.id,status:'sent'});
      try{
        const { emitWorkflowEvent } = await import('./automationEngine.ts');
        await emitWorkflowEvent({
          db: serviceDb,
          orgId,
          eventType: 'email.sent',
          entityType: 'contacts',
          entityId: contactId || to,
          payload: { recipientEmail: to, email: to, subject, contactId: contactId || null, providerMessageId: result.id },
          idempotencyKey: `email.sent:${result.id}`,
        });
      }catch{}
      return res.status(202).json({accepted:true,providerMessageId:result.id,status:'accepted_by_provider'});
    }catch(error){
      if(reservation)await serviceDb.rpc('finish_email_quota',{p_reservation_id:reservation,p_status:'failed'});
      console.error('[User Resend email send]',error instanceof Error?error.name:'unknown');
      return res.status(503).json({error:'Email could not be sent. Check the central email configuration.'});
    }
  });
}
