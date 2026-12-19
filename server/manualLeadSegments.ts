import type { Express, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
type Auth=(req:any,res:Response,next:NextFunction)=>any;
type Authorize=(req:any,res:Response,orgId:string,permission?:string)=>Promise<boolean>;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const str=(v:unknown,n=120)=>typeof v==='string'?v.trim().slice(0,n):'';
export function registerManualLeadSegmentRoutes(app:Express,o:{serviceDb:SupabaseClient|null;requireAuth:Auth;assertOrgAccess:Authorize}){
 const {serviceDb,requireAuth,assertOrgAccess}=o;
 app.post('/api/crm/lead-segments/:id/members',requireAuth,async(req:any,res:Response)=>{
  const org=str(req.header('x-organization-id'),64),id=str(req.params.id,64),ids:string[]=Array.isArray(req.body?.contactIds)?Array.from(new Set<string>((req.body.contactIds as unknown[]).filter((x):x is string=>typeof x==='string'&&UUID.test(x)))).slice(0,500):[];
  if(!UUID.test(org)||!UUID.test(id)||!ids.length)return res.status(400).json({error:'Select a segment and at least one valid contact.'});
  if(!(await assertOrgAccess(req,res,org,'crm.write')))return;
  if(!serviceDb)return res.status(503).json({error:'Segment service unavailable.'});
  const {data:segment,error:segmentError}=await serviceDb.from('crm_lead_segments').select('id,segment_type').eq('organization_id',org).eq('id',id).maybeSingle();
  if(segmentError||!segment)return res.status(404).json({error:'Segment not found.'});
  if(segment.segment_type!=='manual')return res.status(409).json({error:'Only manual segments accept direct membership changes.'});
  const {data:contacts,error:contactError}=await serviceDb.from('contacts').select('id').eq('organization_id',org).in('id',ids);
  if(contactError||!contacts||contacts.length!==ids.length)return res.status(422).json({error:'One or more contacts do not belong to this workspace.'});
  const rows=ids.map((contact_id:string)=>({organization_id:org,segment_id:id,contact_id,added_by:req.user?.id||null}));
  const {error}=await serviceDb.from('crm_lead_segment_members').upsert(rows,{onConflict:'organization_id,segment_id,contact_id',ignoreDuplicates:true});
  if(error)return res.status(500).json({error:'Could not add contacts to segment.'});
  return res.json({added:ids.length});
 });
 app.delete('/api/crm/lead-segments/:id/members/:contactId',requireAuth,async(req:any,res:Response)=>{
  const org=str(req.header('x-organization-id'),64),id=str(req.params.id,64),contactId=str(req.params.contactId,64);
  if(!UUID.test(org)||!UUID.test(id)||!UUID.test(contactId))return res.status(400).json({error:'Invalid segment or contact.'});
  if(!(await assertOrgAccess(req,res,org,'crm.write')))return;
  if(!serviceDb)return res.status(503).json({error:'Segment service unavailable.'});
  const {error}=await serviceDb.from('crm_lead_segment_members').delete().eq('organization_id',org).eq('segment_id',id).eq('contact_id',contactId);
  if(error)return res.status(500).json({error:'Could not remove contact from segment.'});
  return res.json({ok:true});
 });
}
