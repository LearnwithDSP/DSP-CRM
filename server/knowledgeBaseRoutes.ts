import type { Express, Request, Response, NextFunction } from 'express';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createOpenAiTextClient } from './paddyArchitect.ts';
import type { OpenAiTextClient } from './paddyArchitect.ts';

type Middleware = (req: Request, res: Response, next: NextFunction) => any;
export interface KnowledgeBaseRoutesOptions {
  serviceDb: SupabaseClient | null;
  requireAuth: Middleware;
  requirePlatformAdmin: Middleware;
  textClient?: OpenAiTextClient;
}

const PLATFORM_CONTEXT = [
  'DSP SMART is a connected business growth and operations platform for freelancers, virtual assistants, agencies, marketing teams and growing businesses. Its promise is managing multiple clients, projects and business workflows in one platform with less operational stress.',
  'Platform areas: workspace and client operations; CRM contacts, leads, opportunities and pipeline; email and WhatsApp engagement and Unified Inbox; marketing campaigns and Content Studio; Advertising Manager and Programmatic DSP; Publisher Network, Ad Inventory and Supply Partners; Paddy AI / DSP AI Brain; Automations; Finance and Media Finance; Reports and Business Intelligence; Team, approvals, OKRs and staff portal; Integrations; Settings, subscriptions and permissions.',
  'AI assists with planning, drafting, research and supported workflows. Human approvals and permission controls govern consequential actions. Channel availability depends on authorized integrations. Feature access depends on subscription, permissions and workspace configuration.',
  'Security: Platform Super Admin and customer Workspace Owner/Admin are separate. Managers and staff have scoped permissions. Dashboards, Command Centre, Platform Admin, staff dashboards, finance records, private customer records, credentials, audit logs and internal settings are restricted. Never link to or expose dashboard routes, private screens, private data or role-specific navigation.',
  'Never invent UI labels, exact paths, integrations, limits, prices, guarantees, customer testimonials, compliance claims or results. Mark unconfirmed details [CONFIRM IN PRODUCT]. Explain prerequisites and access dependencies.',
  'Write middle-of-funnel or bottom-of-funnel only: compare approaches, explain workflows, solve implementation objections, show use cases and help readers take a relevant next step. No generic awareness-only posts.'
].join('\n\n');

const slugify = (v: unknown) => String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 100);
const clean = (v: unknown, max = 20000) => String(v ?? '').trim().slice(0, max);
const bad = (res: Response, status: number, error: string) => res.status(status).json({ error });

export function registerKnowledgeBaseRoutes(app: Express, options: KnowledgeBaseRoutesOptions) {
  const db = options.serviceDb;
  const textClient = options.textClient || (() => { try { return createOpenAiTextClient(); } catch { return undefined; } })();
  const dbOrFail = (res: Response) => { if (!db) { bad(res, 503, 'Knowledge Base database is not configured.'); return null; } return db; };
  const hits = new Map<string, number[]>();

  app.get('/api/knowledge-base/public', async (_req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const [cats, arts] = await Promise.all([
      client.from('knowledge_base_categories').select('id,name,slug,description,icon,sort_order').eq('is_published', true).order('sort_order').order('name'),
      client.from('knowledge_base_articles').select('id,category_id,title,slug,excerpt,word_count,updated_at').eq('status', 'published').order('title')
    ]);
    if (cats.error || arts.error) return bad(res, 500, 'Unable to load the Knowledge Base.');
    return res.json({ categories: (cats.data || []).map(c => ({ ...c, articles: (arts.data || []).filter(a => a.category_id === c.id) })) });
  });

  app.get('/api/knowledge-base/public/articles/:slug', async (req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const { data, error } = await client.from('knowledge_base_articles')
      .select('id,category_id,title,slug,excerpt,content_markdown,meta_title,meta_description,word_count,internal_links,cta_title,cta_description,cta_button_label,updated_at,knowledge_base_categories(name,slug)')
      .eq('slug', slugify(req.params.slug)).eq('status', 'published').maybeSingle();
    if (error) return bad(res, 500, 'Unable to load this guide.');
    if (!data) return bad(res, 404, 'Guide not found.');
    return res.json({ article: data });
  });

  app.post('/api/knowledge-base/public/leads', async (req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now(); const recent = (hits.get(ip) || []).filter(t => now - t < 900000);
    if (recent.length >= 8) return bad(res, 429, 'Please wait before submitting another request.');
    recent.push(now); hits.set(ip, recent);
    const b = req.body || {};
    if (clean(b.website, 300)) return res.status(202).json({ received: true });
    const fullName = clean(b.fullName, 120), email = clean(b.email, 254).toLowerCase(), whatsapp = clean(b.whatsappNumber, 40);
    if (!fullName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\+?[0-9\s().-]{7,25}$/.test(whatsapp)) return bad(res, 400, 'Enter your name, a valid email and WhatsApp number.');
    if (b.consentToContact !== true) return bad(res, 400, 'Please confirm that DSP SMART may contact you.');
    let article: any = null;
    if (b.articleId) {
      const found = await client.from('knowledge_base_articles').select('id,category_id').eq('id', clean(b.articleId, 64)).eq('status', 'published').maybeSingle();
      if (found.error || !found.data) return bad(res, 400, 'This guide is no longer available.');
      article = found.data;
    }
    const { error } = await client.from('knowledge_base_leads').insert({
      article_id: article?.id || null, category_id: article?.category_id || null,
      full_name: fullName, email, whatsapp_number: whatsapp,
      company_name: clean(b.companyName, 160), role_or_business_type: clean(b.roleOrBusinessType, 120),
      interest: clean(b.interest, 200), message: clean(b.message, 3000),
      consent_to_contact: true, source: 'knowledge_base'
    });
    if (error) return bad(res, 500, 'We could not submit your request. Please try again.');
    return res.status(201).json({ received: true, message: 'Thank you. The DSP SMART team will be in touch.' });
  });

  app.get('/api/platform-admin/knowledge-base', options.requireAuth, options.requirePlatformAdmin, async (_req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const [categories, articles, leads] = await Promise.all([
      client.from('knowledge_base_categories').select('*').order('sort_order').order('name'),
      client.from('knowledge_base_articles').select('*,knowledge_base_categories(name,slug)').order('updated_at', { ascending: false }),
      client.from('knowledge_base_leads').select('*,knowledge_base_articles(title,slug)').order('created_at', { ascending: false }).limit(500)
    ]);
    if (categories.error || articles.error || leads.error) return bad(res, 500, 'Unable to load Knowledge Base administration.');
    return res.json({ categories: categories.data || [], articles: articles.data || [], leads: leads.data || [] });
  });

  app.post('/api/platform-admin/knowledge-base/categories', options.requireAuth, options.requirePlatformAdmin, async (req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const name = clean(req.body?.name, 100), slug = slugify(req.body?.slug || name);
    if (!name || !slug) return bad(res, 400, 'Category name is required.');
    const { data, error } = await client.from('knowledge_base_categories').insert({
      name, slug, description: clean(req.body?.description, 500), icon: clean(req.body?.icon, 40) || 'book-open',
      sort_order: Number(req.body?.sortOrder) || 0, is_published: req.body?.isPublished !== false, created_by: (req as any).user?.id || null
    }).select('*').single();
    if (error) return bad(res, error.code === '23505' ? 409 : 400, error.code === '23505' ? 'That category URL already exists.' : error.message);
    return res.status(201).json({ category: data });
  });

  app.patch('/api/platform-admin/knowledge-base/categories/:id', options.requireAuth, options.requirePlatformAdmin, async (req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const b = req.body || {}, patch: any = { updated_at: new Date().toISOString() };
    for (const k of ['name', 'description', 'icon']) if (b[k] !== undefined) patch[k] = clean(b[k], k === 'description' ? 500 : 120);
    if (b.slug !== undefined) patch.slug = slugify(b.slug);
    if (b.sortOrder !== undefined) patch.sort_order = Number(b.sortOrder) || 0;
    if (b.isPublished !== undefined) patch.is_published = Boolean(b.isPublished);
    const { data, error } = await client.from('knowledge_base_categories').update(patch).eq('id', req.params.id).select('*').maybeSingle();
    if (error) return bad(res, 400, error.message); if (!data) return bad(res, 404, 'Category not found.');
    return res.json({ category: data });
  });

  app.post('/api/platform-admin/knowledge-base/articles/generate', options.requireAuth, options.requirePlatformAdmin, async (req, res) => {
    if (!textClient) return bad(res, 503, 'Paddy AI text generation is not configured.');
    const b = req.body || {}, title = clean(b.title, 180), prompt = clean(b.prompt, 12000);
    const tips = clean(b.writingTips, 8000), structure = clean(b.structure, 2000), tone = clean(b.tone, 300);
    const words = Math.min(8000, Math.max(500, Number(b.wordCount) || 1800));
    if (!title || !prompt) return bad(res, 400, 'Provide a guide title and a detailed writing prompt.');
    const client = dbOrFail(res); if (!client) return;
    const { data: category } = await client.from('knowledge_base_categories').select('id,name').eq('id', clean(b.categoryId, 64)).maybeSingle();
    if (!category) return bad(res, 400, 'Choose a valid Knowledge Base pillar.');
    const { data: existing } = await client.from('knowledge_base_articles').select('title,slug,excerpt').eq('status', 'published').limit(1000);
    const guideIndex = (existing || []).map(a => ({ title: a.title, slug: a.slug, excerpt: a.excerpt }));
    const systemInstruction = [
      'You are Paddy, the senior DSP SMART product educator, technical writer, conversion strategist and internal-link researcher.',
      'PLATFORM KNOWLEDGE:', PLATFORM_CONTEXT,
      'WRITING RULES: write only middle-of-funnel or bottom-of-funnel guide content. Follow title, prompt, writing tips, requested word count, structure and tone. Explain prerequisites, exact concepts, step-by-step workflows, decisions, expected outcomes, common mistakes, troubleshooting and next steps. Use descriptive H2/H3 headings, short paragraphs, numbered steps, bullets, checklists and tables where useful. Use generous spacing; never create walls of text.',
      'Never invent UI labels, buttons, exact navigation paths, integrations, limits, prices, guarantees or results. Mark unconfirmed product details [CONFIRM IN PRODUCT]. Never include dashboard-only routes or private screens.',
      'INTERNAL LINK RESEARCH: analyze the supplied published guide index. Select contextually useful related guides only. Do not invent slugs. Return the exact slug from the index. Do not link to dashboards, finance records, integrations, admin pages, private app routes or restricted screens.',
      'Place a natural CTA transition in the guide and explain why the reader should request a consultation or product walkthrough. The app renders the actual lead form after the article.',
      'Return JSON keys: excerpt, metaTitle, metaDescription, contentMarkdown, internalLinks (array of {title,slug,anchorText,reason}), ctaTitle, ctaDescription, ctaButtonLabel. No markdown fences.'
    ].join('\n\n');
    const userPrompt = [
      'GUIDE TITLE: ' + title, 'PILLAR: ' + category.name, 'USER PROMPT: ' + prompt,
      'WRITING TIPS: ' + (tips || 'Use detailed, practical instructions and clear examples.'),
      'WORD COUNT TARGET: ' + words + ' words. Aim close to the target.',
      'CONTENT STRUCTURE: ' + (structure || 'Introduction, prerequisites, step-by-step guide, examples, common mistakes, troubleshooting, decision guidance and next steps.'),
      'TONE: ' + (tone || 'Expert, helpful, clear, confident and commercially persuasive without hype.'),
      'FUNNEL STAGE: ' + (b.funnelStage === 'bottom' ? 'Bottom of funnel' : 'Middle of funnel'),
      'EXISTING PUBLISHED GUIDE INDEX: ' + JSON.stringify(guideIndex),
      'Research the index deeply for relevant internal links. If no genuinely relevant published guide exists, return an empty internalLinks array.'
    ].join('\n\n');
    try {
      const result = await textClient.generateJson({ systemInstruction, prompt: userPrompt });
      const d = result.data || {}, markdown = clean(d.contentMarkdown, 100000);
      if (markdown.length < 500) return bad(res, 502, 'Paddy returned an incomplete guide. Please try again.');
      const validGuides = new Map(guideIndex.map(a => [a.slug, a]));
      const links = Array.isArray(d.internalLinks) ? d.internalLinks.filter((x: any) => x && validGuides.has(x.slug) && typeof x.anchorText === 'string' && x.anchorText.trim()).slice(0, 20) : [];
      // Turn Paddy's verified anchor suggestions into contextual in-body links. Never invent a target slug.
      let linkedMarkdown = markdown;
      const inserted = new Set<string>();
      for (const link of links) {
        const anchor = clean(link.anchorText, 100);
        const guide = validGuides.get(link.slug);
        if (!anchor || !guide || inserted.has(link.slug)) continue;
        const escaped = anchor.replace(/[.*+?^${}()|[\]\\]/g, '\\      const validSlugs = new Set(guideIndex.map(a => a.slug));
      const links = Array.isArray(d.internalLinks) ? d.internalLinks.filter((x: any) => x && validSlugs.has(x.slug)).slice(0, 20) : [];
      return res.json({ draft: {
        title, slug: slugify(title), excerpt: clean(d.excerpt, 500), metaTitle: clean(d.metaTitle, 180),
        metaDescription: clean(d.metaDescription, 320), contentMarkdown: markdown, internalLinks: links,');
        const pattern = new RegExp('(?<!\\[)' + escaped + '(?![^\\]]*\\])', 'i');
        if (pattern.test(linkedMarkdown)) {
          linkedMarkdown = linkedMarkdown.replace(pattern, '[' + anchor + '](/help/article/' + link.slug + ')');
          inserted.add(link.slug);
        }
      }
      const verifiedLinks = links.filter((link: any) => inserted.has(link.slug));
      return res.json({ draft: {
        title, slug: slugify(title), excerpt: clean(d.excerpt, 500), metaTitle: clean(d.metaTitle, 180),
        metaDescription: clean(d.metaDescription, 320), contentMarkdown: linkedMarkdown, internalLinks: verifiedLinks,
        ctaTitle: clean(d.ctaTitle, 180) || 'Ready to put this into practice?',
        ctaDescription: clean(d.ctaDescription, 600) || 'Tell us what you are trying to achieve and our team will help you find the right next step.',
        ctaButtonLabel: clean(d.ctaButtonLabel, 60) || 'Talk to our team',
        wordCount: markdown.split(/\s+/).filter(Boolean).length, modelUsed: result.modelUsed
      } });
    } catch (err: any) { return bad(res, Number(err?.status) || 502, err?.message || 'Paddy could not generate this guide.'); }
  });

  app.post('/api/platform-admin/knowledge-base/articles', options.requireAuth, options.requirePlatformAdmin, async (req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const b = req.body || {}, title = clean(b.title, 180), slug = slugify(b.slug || title), markdown = clean(b.contentMarkdown, 100000);
    if (!title || !slug || !b.categoryId || markdown.length < 500) return bad(res, 400, 'Title, pillar, URL slug and complete guide content are required.');
    const { data: category } = await client.from('knowledge_base_categories').select('id').eq('id', b.categoryId).maybeSingle();
    if (!category) return bad(res, 400, 'Choose a valid Knowledge Base pillar.');
    const links = Array.isArray(b.internalLinks) ? b.internalLinks.filter((x: any) => x && typeof x.slug === 'string' && !/dashboard|admin|settings|finance|integration/i.test(x.slug)).slice(0, 30) : [];
    const { data, error } = await client.from('knowledge_base_articles').insert({
      category_id: b.categoryId, title, slug, excerpt: clean(b.excerpt, 500), content_markdown: markdown,
      status: ['draft', 'published'].includes(b.status) ? b.status : 'draft', funnel_stage: b.funnelStage === 'bottom' ? 'bottom' : 'middle',
      meta_title: clean(b.metaTitle, 180), meta_description: clean(b.metaDescription, 320),
      word_count: markdown.split(/\s+/).filter(Boolean).length, internal_links: links,
      cta_title: clean(b.ctaTitle, 180) || 'Ready to put this into practice?',
      cta_description: clean(b.ctaDescription, 600), cta_button_label: clean(b.ctaButtonLabel, 60) || 'Talk to our team',
      generated_by: b.generatedBy === 'paddy' ? 'paddy' : 'manual',
      created_by: (req as any).user?.id || null, updated_by: (req as any).user?.id || null,
      published_at: b.status === 'published' ? new Date().toISOString() : null
    }).select('*').single();
    if (error) return bad(res, error.code === '23505' ? 409 : 400, error.code === '23505' ? 'That guide URL already exists.' : error.message);
    return res.status(201).json({ article: data });
  });

  app.patch('/api/platform-admin/knowledge-base/articles/:id', options.requireAuth, options.requirePlatformAdmin, async (req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const b = req.body || {}, patch: any = { updated_at: new Date().toISOString(), updated_by: (req as any).user?.id || null };
    const fields: Record<string, string> = { categoryId: 'category_id', title: 'title', excerpt: 'excerpt', contentMarkdown: 'content_markdown', metaTitle: 'meta_title', metaDescription: 'meta_description', funnelStage: 'funnel_stage', ctaTitle: 'cta_title', ctaDescription: 'cta_description', ctaButtonLabel: 'cta_button_label' };
    for (const [k, col] of Object.entries(fields)) if (b[k] !== undefined) patch[col] = clean(b[k], k === 'contentMarkdown' ? 100000 : k === 'ctaDescription' ? 600 : 500);
    if (b.slug !== undefined) patch.slug = slugify(b.slug);
    if (b.internalLinks !== undefined) patch.internal_links = Array.isArray(b.internalLinks) ? b.internalLinks.filter((x: any) => x && typeof x.slug === 'string' && !/dashboard|admin|settings|finance|integration/i.test(x.slug)).slice(0, 30) : [];
    if (b.status !== undefined) { patch.status = ['draft', 'published', 'archived'].includes(b.status) ? b.status : 'draft'; if (patch.status === 'published') patch.published_at = new Date().toISOString(); }
    if (b.contentMarkdown !== undefined) patch.word_count = clean(b.contentMarkdown, 100000).split(/\s+/).filter(Boolean).length;
    const { data, error } = await client.from('knowledge_base_articles').update(patch).eq('id', req.params.id).select('*').maybeSingle();
    if (error) return bad(res, error.code === '23505' ? 409 : 400, error.message);
    if (!data) return bad(res, 404, 'Guide not found.');
    return res.json({ article: data });
  });

  app.get('/api/platform-admin/knowledge-base/leads', options.requireAuth, options.requirePlatformAdmin, async (_req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const { data, error } = await client.from('knowledge_base_leads').select('*,knowledge_base_articles(title,slug)').order('created_at', { ascending: false }).limit(1000);
    if (error) return bad(res, 500, 'Unable to load Knowledge Base enquiries.');
    return res.json({ leads: data || [] });
  });

  app.patch('/api/platform-admin/knowledge-base/leads/:id', options.requireAuth, options.requirePlatformAdmin, async (req, res) => {
    const client = dbOrFail(res); if (!client) return;
    const status = clean(req.body?.leadStatus, 30);
    if (!['new', 'contacted', 'qualified', 'converted', 'not_qualified'].includes(status)) return bad(res, 400, 'Invalid lead status.');
    const { data, error } = await client.from('knowledge_base_leads').update({ lead_status: status, updated_at: new Date().toISOString() }).eq('id', req.params.id).select('id,lead_status').maybeSingle();
    if (error) return bad(res, 400, error.message);
    if (!data) return bad(res, 404, 'Lead not found.');
    return res.json({ lead: data });
  });
}
