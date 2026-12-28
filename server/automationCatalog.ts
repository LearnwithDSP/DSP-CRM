import type {
  AutomationActionKey,
  AutomationCatalogAction,
  AutomationCatalogTrigger,
  AutomationConditionOperator,
  AutomationConditionRule,
  AutomationConditionStep,
  AutomationDefinition,
  AutomationLibraryCategory,
  AutomationScheduleConfig,
  AutomationStep,
  AutomationTemplateItem,
  AutomationTriggerKey,
} from '../src/types/dspSmart.ts';
import {
  ADDITIONAL_LIBRARY_TEMPLATES,
  AUTOMATION_LIBRARY_CATEGORIES,
} from './automationLibraryTemplates.ts';

export { AUTOMATION_LIBRARY_CATEGORIES };

export const VALID_LIBRARY_CATEGORIES = new Set<AutomationLibraryCategory>(
  AUTOMATION_LIBRARY_CATEGORIES.map((c) => c.key)
);

export const AUTOMATION_TRIGGER_CATALOG: AutomationCatalogTrigger[] = [
  {
    key: 'lead.created',
    label: 'Lead Created',
    category: 'crm',
    description: 'Fires immediately when a new lead or CRM enquiry enters the workspace.',
    sampleFields: ['contactName', 'email', 'phone', 'leadSource', 'interestedProduct', 'estimatedValueNaira', 'stageName'],
  },
  {
    key: 'contact.created',
    label: 'Contact Created',
    category: 'crm',
    description: 'Fires when a new contact record is added to CRM.',
    sampleFields: ['firstName', 'lastName', 'email', 'phone', 'company', 'leadSource'],
  },
  {
    key: 'contact.updated',
    label: 'Contact Updated',
    category: 'crm',
    description: 'Fires when contact profile fields are updated.',
    sampleFields: ['firstName', 'lastName', 'email', 'phone', 'company', 'notes'],
  },
  {
    key: 'contact.tagged',
    label: 'Contact Tagged',
    category: 'crm',
    description: 'Fires when a segment or tag is added to a contact.',
    sampleFields: ['contactName', 'tag', 'email', 'leadSource'],
  },
  {
    key: 'lead.qualification_changed',
    label: 'Lead Qualification Changed',
    category: 'crm',
    description: 'Fires when an opportunity qualification status or lead score changes.',
    sampleFields: ['title', 'qualificationStatus', 'leadScore', 'estimatedValueNaira'],
  },
  {
    key: 'opportunity.created',
    label: 'Opportunity Created',
    category: 'crm',
    description: 'Fires when a new sales opportunity is created in the pipeline.',
    sampleFields: ['title', 'stageName', 'estimatedValueNaira', 'leadSource', 'assignedTo'],
  },
  {
    key: 'opportunity.stage_changed',
    label: 'Opportunity Stage Changed',
    category: 'crm',
    description: 'Fires when an opportunity moves from one pipeline stage to another.',
    sampleFields: ['title', 'previousStage', 'stageName', 'estimatedValueNaira', 'contactName'],
  },
  {
    key: 'opportunity.won',
    label: 'Opportunity Won',
    category: 'crm',
    description: 'Fires when an opportunity reaches the Won stage.',
    sampleFields: ['title', 'estimatedValueNaira', 'contactName', 'email'],
  },
  {
    key: 'opportunity.lost',
    label: 'Opportunity Lost',
    category: 'crm',
    description: 'Fires when an opportunity moves to Lost.',
    sampleFields: ['title', 'estimatedValueNaira', 'contactName', 'notes'],
  },
  {
    key: 'whatsapp.message_received',
    label: 'WhatsApp Message Received',
    category: 'messaging',
    description: 'Fires when an inbound WhatsApp message arrives for this workspace.',
    sampleFields: ['contactName', 'phone', 'messageBody', 'threadId'],
  },
  {
    key: 'email.sent',
    label: 'Email Sent',
    category: 'messaging',
    description: 'Fires after an outbound CRM email is accepted by the email provider.',
    sampleFields: ['recipientEmail', 'subject', 'contactId'],
  },
  {
    key: 'task.created',
    label: 'Task Created',
    category: 'operations',
    description: 'Fires when a new task or approval item is logged in the workspace.',
    sampleFields: ['title', 'category', 'priority', 'itemKind'],
  },
  {
    key: 'task.completed',
    label: 'Task Completed',
    category: 'operations',
    description: 'Fires when a workspace task is marked completed.',
    sampleFields: ['title', 'category', 'status'],
  },
  {
    key: 'approval.reviewed',
    label: 'Approval Reviewed',
    category: 'operations',
    description: 'Fires when a human reviewer approves or rejects a workspace approval item.',
    sampleFields: ['title', 'status', 'relatedEntityType'],
  },
  {
    key: 'staff.invitation_created',
    label: 'Staff Invitation Created',
    category: 'operations',
    description: 'Fires when an owner creates a secure pending invitation for a team member.',
    sampleFields: ['staffId', 'roleKey', 'inviteStatus', 'workspace.crm.contactCount', 'workspace.staff.activeCount', 'workspace.business.activeProjectCount'],
  },
  {
    key: 'staff.member_joined',
    label: 'Staff Member Joined',
    category: 'operations',
    description: 'Fires only after an invitee accepts their staff invitation and activates workspace membership.',
    sampleFields: ['staffId', 'userId', 'roleKey', 'workspace.staff.activeCount', 'workspace.operations.openTaskCount'],
  },
  {
    key: 'staff.task_assigned',
    label: 'Staff Task Assigned',
    category: 'operations',
    description: 'Fires when a new deliverable or task is assigned to a staff member.',
    sampleFields: ['staffId', 'taskId', 'title', 'priority', 'dueAt', 'workspace.staff.activeCount'],
  },
  {
    key: 'business.project_created',
    label: 'Business Project Created',
    category: 'operations',
    description: 'Fires when a new project is added to the workspace.',
    sampleFields: ['projectId', 'projectName', 'projectType', 'workspace.business.projectCount', 'workspace.crm.openOpportunityCount'],
  },
  {
    key: 'finance.invoice_overdue',
    label: 'Invoice Overdue',
    category: 'operations',
    description: 'Fires when an invoice becomes overdue and remains unpaid.',
    sampleFields: ['invoiceId', 'invoiceNumber', 'outstandingAmountMinor', 'currency', 'workspace.finance.overdueInvoiceCount'],
  },
  {
    key: 'schedule.recurring',
    label: 'Recurring Schedule',
    category: 'schedule',
    description: 'Runs on a recurring hourly, daily, weekly, or monthly schedule in your workspace timezone.',
    sampleFields: ['scheduledAt', 'timezone', 'scheduleType'],
  },
  {
    key: 'manual.triggered',
    label: 'Manual Run',
    category: 'operations',
    description: 'Triggered directly from the Automation Centre on demand.',
    sampleFields: ['triggeredBy', 'notes'],
  },
];

export const AUTOMATION_ACTION_CATALOG: AutomationCatalogAction[] = [
  {
    key: 'create_task',
    kind: 'action',
    label: 'Create Follow-Up Task',
    description: 'Creates an assigned task in DSP CRM with due date and priority.',
    defaultConfig: {
      title: 'Follow up with {{trigger.contactName}}',
      description: 'Triggered by {{trigger.eventType}}',
      category: 'Sales Follow-up',
      priority: 'high',
      dueHours: 24,
    },
  },
  {
    key: 'update_opportunity_stage',
    kind: 'action',
    label: 'Move Pipeline Stage',
    description: 'Moves the linked opportunity to a selected CRM pipeline stage.',
    defaultConfig: {
      stageName: 'Contacted',
      nextAction: 'Review automated outreach',
    },
  },
  {
    key: 'update_contact',
    kind: 'action',
    label: 'Update Contact Record',
    description: 'Appends notes or updates safe CRM contact attributes.',
    defaultConfig: {
      appendNote: 'Processed by automation workflow',
    },
  },
  {
    key: 'assign_owner',
    kind: 'action',
    label: 'Assign Team Owner',
    description: 'Assigns the contact and opportunity to a verified workspace team member.',
    defaultConfig: {
      assigneeUserId: '',
    },
  },
  {
    key: 'log_crm_activity',
    kind: 'action',
    label: 'Log CRM Activity',
    description: 'Records a structured activity entry on the contact & opportunity timeline.',
    defaultConfig: {
      activityType: 'note',
      title: 'Automated workflow touchpoint',
      details: 'Workflow logged an automated update for {{trigger.contactName}}.',
    },
  },
  {
    key: 'notify_team',
    kind: 'action',
    label: 'Send Internal Notification',
    description: 'Sends an in-app alert to workspace owners/admins or the assigned owner.',
    defaultConfig: {
      title: 'Automation Alert: {{trigger.contactName}}',
      body: 'Event {{trigger.eventType}} requires team attention.',
      recipientMode: 'admins',
    },
  },
  {
    key: 'send_email',
    kind: 'action',
    label: 'Send Email (Resend)',
    description: 'Sends a consent-checked email via the verified DSP CRM sender profile.',
    requiresIntegration: 'resend',
    defaultConfig: {
      subject: 'Next steps with {{org.name}}',
      bodyHtml: '<p>Hi {{trigger.firstName}},</p><p>Thank you for connecting with us. Our team has received your enquiry.</p>',
      usePaddyDraftFromStepId: '',
    },
  },
  {
    key: 'send_whatsapp',
    kind: 'action',
    label: 'Send WhatsApp Message',
    description: 'Sends a WhatsApp Business reply inside an open, consented 24-hour customer window.',
    requiresIntegration: 'whatsapp_business',
    defaultConfig: {
      body: 'Hi {{trigger.firstName}}, thank you for reaching out! How can our team help you today?',
      usePaddyDraftFromStepId: '',
    },
  },
  {
    key: 'condition',
    kind: 'logic',
    label: 'If / Else Branch',
    description: 'Splits the workflow based on lead value, stage, channel, or Paddy AI decision.',
    defaultConfig: {
      matchMode: 'all',
      rules: [{ field: 'estimatedValueNaira', operator: 'greater_than', value: 100000 }],
    },
  },
  {
    key: 'delay',
    kind: 'timing',
    label: 'Wait / Delay',
    description: 'Pauses execution durably for minutes, hours, or days (survives restarts).',
    defaultConfig: {
      durationValue: 2,
      durationUnit: 'hours',
    },
  },
  {
    key: 'approval',
    kind: 'approval',
    label: 'Human Approval Gate',
    description: 'Pauses execution until an authorized team reviewer approves or rejects the action.',
    defaultConfig: {
      approvalTitle: 'Approve outreach for {{trigger.contactName}}',
      approvalSummary: 'Review drafted content or commercial change before proceeding.',
      expiresHours: 48,
    },
  },
  {
    key: 'paddy_decision',
    kind: 'ai',
    label: 'Paddy AI Decision',
    description: 'Evaluates lead context with Paddy AI and outputs a structured decision branch.',
    defaultConfig: {
      instruction: 'Classify lead urgency and fit based on deal value, source, and enquiry notes.',
      allowedDecisions: ['high_priority', 'standard_follow_up', 'nurture'],
      defaultDecision: 'standard_follow_up',
      trueDecisionValue: 'high_priority',
    },
  },
  {
    key: 'paddy_generate',
    kind: 'ai',
    label: 'Generate Content with Paddy',
    description: 'Drafts personalized, brand-grounded email, WhatsApp, or task copy.',
    defaultConfig: {
      outputFormat: 'email',
      instruction: 'Write a concise, helpful first response acknowledging their enquiry and offering a quick discovery call.',
      tone: 'consultative',
      useBrandContext: true,
    },
  },
];

export const AUTOMATION_TEMPLATES: AutomationTemplateItem[] = [
  {
    id: 'tpl-speed-to-lead',
    name: 'Speed-to-Lead Response & Assignment',
    category: 'lead_management',
    libraryCategory: 'lead_management',
    description: 'Scores incoming leads with Paddy AI, drafts a tailored response, creates a follow-up task, and alerts the sales team.',
    businessProblem: 'Slow responses to fresh leads let buyers move on to competitors.',
    expectedOutcome: 'Every lead is triaged quickly with a human-reviewed reply draft and follow-up task.',
    requiredIntegrations: ['resend'],
    requiredPermissions: ['automation.write', 'approvals.review', 'ai.use'],
    usesPaddyAi: true,
    requiresApproval: true,
    complexity: 'moderate',
    activationRequirements: [
      'Connected workspace email sender (Resend).',
      'Contact email consent respected automatically.',
      'Paddy AI usage quota available.',
    ],
    featured: true,
    tags: ['leads', 'paddy', 'email', 'speed'],
    addedAt: '2026-12-17',
    definition: {
      triggerEvent: 'lead.created',
      actionSummary: 'Paddy lead triage -> draft reply -> human approval -> send email + create task',
      steps: [
        {
          id: 'step_paddy_triage',
          type: 'paddy_decision',
          label: 'Paddy AI Lead Triage',
          instruction: 'Evaluate if this lead is high_priority (clear product interest, strong deal value, or urgent enquiry) or standard_follow_up.',
          allowedDecisions: ['high_priority', 'standard_follow_up'],
          defaultDecision: 'standard_follow_up',
          trueDecisionValue: 'high_priority',
          trueSteps: [
            {
              id: 'step_notify_vip',
              type: 'action',
              label: 'Alert Workspace Team (High Priority)',
              actionKey: 'notify_team',
              config: {
                title: 'High-Priority Lead: {{trigger.contactName}}',
                body: 'Paddy flagged {{trigger.contactName}} ({{trigger.interestedProduct}}) as high priority.',
                recipientMode: 'admins',
              },
            },
          ],
          falseSteps: [],
        },
        {
          id: 'step_paddy_draft',
          type: 'paddy_generate',
          label: 'Draft Brand-Aligned Follow-Up Email',
          outputFormat: 'email',
          instruction: 'Draft a warm, concise response referencing the prospect interest and proposing next steps.',
          tone: 'professional',
          useBrandContext: true,
        },
        {
          id: 'step_approval',
          type: 'approval',
          label: 'Approve Outbound Email',
          approvalTitle: 'Approve Paddy follow-up email for {{trigger.contactName}}',
          approvalSummary: 'Review the AI-generated message before sending via Resend.',
          expiresHours: 48,
        },
        {
          id: 'step_send_email',
          type: 'action',
          label: 'Send Approved Email',
          actionKey: 'send_email',
          config: {
            subject: '{{steps.step_paddy_draft.subject}}',
            bodyHtml: '{{steps.step_paddy_draft.bodyHtml}}',
            usePaddyDraftFromStepId: 'step_paddy_draft',
          },
        },
        {
          id: 'step_create_task',
          type: 'action',
          label: 'Create 24h Qualification Task',
          actionKey: 'create_task',
          config: {
            title: 'Qualification call with {{trigger.contactName}}',
            description: 'Follow up on {{trigger.interestedProduct}}.',
            category: 'Sales Follow-up',
            priority: 'high',
            dueHours: 24,
          },
        },
      ],
    },
  },
  {
    id: 'tpl-high-value-deal-alert',
    name: 'High-Value Pipeline Deal Escalation',
    category: 'lead_management',
    libraryCategory: 'sales_pipeline',
    description: 'Detects opportunities over ₦250,000 entering Proposal Sent or Negotiation and creates executive review tasks.',
    businessProblem: 'Large opportunities move through late stages without leadership visibility.',
    expectedOutcome: 'Admins are alerted and a proposal review task is created promptly.',
    requiredIntegrations: [],
    requiredPermissions: ['automation.write'],
    usesPaddyAi: false,
    requiresApproval: false,
    complexity: 'moderate',
    featured: true,
    tags: ['sales', 'pipeline', 'high-value', 'escalation'],
    addedAt: '2026-12-17',
    definition: {
      triggerEvent: 'opportunity.stage_changed',
      actionSummary: 'If deal >= ₦250,000 -> notify leadership & create proposal review task',
      steps: [
        {
          id: 'step_value_check',
          type: 'condition',
          label: 'Check Deal Value >= ₦250,000',
          matchMode: 'all',
          rules: [
            { field: 'estimatedValueNaira', operator: 'greater_than', value: 249999 },
            { field: 'stageName', operator: 'in_list', value: ['Proposal Sent', 'Negotiation'] },
          ],
          trueSteps: [
            {
              id: 'step_notify_exec',
              type: 'action',
              label: 'Notify Workspace Admins',
              actionKey: 'notify_team',
              config: {
                title: 'High-value deal in {{trigger.stageName}}: {{trigger.title}}',
                body: 'Deal value ₦{{trigger.estimatedValueNaira}} moved from {{trigger.previousStage}}.',
                recipientMode: 'admins',
              },
            },
            {
              id: 'step_exec_task',
              type: 'action',
              label: 'Create Executive Deal Review Task',
              actionKey: 'create_task',
              config: {
                title: 'Executive review: {{trigger.title}}',
                description: 'Verify commercial terms and approval readiness.',
                category: 'Pipeline Governance',
                priority: 'high',
                dueHours: 12,
              },
            },
          ],
          falseSteps: [
            {
              id: 'step_log_standard',
              type: 'action',
              label: 'Log Stage Activity',
              actionKey: 'log_crm_activity',
              config: {
                activityType: 'status_change',
                title: 'Stage transition tracked',
                details: 'Moved to {{trigger.stageName}}.',
              },
            },
          ],
        },
      ],
    },
  },
  {
    id: 'tpl-won-onboarding',
    name: 'Won Deal Client Onboarding Kickoff',
    category: 'client_operations',
    libraryCategory: 'client_operations',
    description: 'When an opportunity is won, schedules a 1-hour delay, notifies delivery leads, and creates onboarding tasks.',
    businessProblem: 'Handoffs from sales to delivery stall after a deal is closed.',
    expectedOutcome: 'Delivery receives clear notice and a kickoff task right after every win.',
    requiredIntegrations: [],
    requiredPermissions: ['automation.write'],
    usesPaddyAi: false,
    requiresApproval: false,
    complexity: 'simple',
    featured: true,
    tags: ['onboarding', 'won', 'client'],
    addedAt: '2026-12-17',
    definition: {
      triggerEvent: 'opportunity.won',
      actionSummary: 'Log won milestone -> notify team -> wait 1h -> create onboarding task',
      steps: [
        {
          id: 'step_won_log',
          type: 'action',
          label: 'Log Won Deal Milestone',
          actionKey: 'log_crm_activity',
          config: {
            activityType: 'note',
            title: 'Deal Won — Onboarding Initiated',
            details: 'Automated kickoff started for {{trigger.title}}.',
          },
        },
        {
          id: 'step_won_notify',
          type: 'action',
          label: 'Alert Delivery Team',
          actionKey: 'notify_team',
          config: {
            title: 'Deal Won: {{trigger.title}}',
            body: 'Prepare onboarding checklist for {{trigger.contactName}}.',
            recipientMode: 'admins',
          },
        },
        {
          id: 'step_wait_1h',
          type: 'delay',
          label: 'Wait 1 Hour Before Kickoff Task',
          durationValue: 1,
          durationUnit: 'hours',
        },
        {
          id: 'step_kickoff_task',
          type: 'action',
          label: 'Create Client Onboarding Task',
          actionKey: 'create_task',
          config: {
            title: 'Schedule kickoff call for {{trigger.contactName}}',
            description: 'Send welcome pack and confirm workspace setup.',
            category: 'Onboarding',
            priority: 'high',
            dueHours: 24,
          },
        },
      ],
    },
  },
  {
    id: 'tpl-whatsapp-inbound',
    name: 'WhatsApp Inbound Concierge Triage',
    category: 'marketing',
    libraryCategory: 'whatsapp_automation',
    description: 'Uses Paddy AI to classify incoming WhatsApp enquiries, draft a suggested reply, and route for quick human review.',
    businessProblem: 'Inbound WhatsApp messages arrive constantly and take time to triage.',
    expectedOutcome: 'Each inbound message gets a drafted reply ready for one-click approval.',
    requiredIntegrations: ['whatsapp_business'],
    requiredPermissions: ['automation.write', 'approvals.review', 'ai.use'],
    usesPaddyAi: true,
    requiresApproval: true,
    complexity: 'moderate',
    activationRequirements: [
      'Connected WhatsApp Business channel.',
      'Respects the 24-hour customer service window and opt-out status.',
    ],
    featured: true,
    tags: ['whatsapp', 'ai', 'paddy', 'inbound'],
    addedAt: '2026-12-17',
    definition: {
      triggerEvent: 'whatsapp.message_received',
      actionSummary: 'Paddy classify enquiry -> draft WhatsApp reply -> human approval -> send WhatsApp',
      steps: [
        {
          id: 'step_wa_draft',
          type: 'paddy_generate',
          label: 'Draft WhatsApp Reply with Paddy',
          outputFormat: 'whatsapp',
          instruction: 'Write a friendly, concise WhatsApp reply addressing the customer message: {{trigger.messageBody}}',
          tone: 'helpful',
          useBrandContext: true,
        },
        {
          id: 'step_wa_approval',
          type: 'approval',
          label: 'Human Review Before WhatsApp Reply',
          approvalTitle: 'Approve WhatsApp reply to {{trigger.contactName}}',
          approvalSummary: 'Confirm Paddy suggested WhatsApp response before dispatch.',
          expiresHours: 12,
        },
        {
          id: 'step_wa_send',
          type: 'action',
          label: 'Send WhatsApp Reply',
          actionKey: 'send_whatsapp',
          config: {
            body: '{{steps.step_wa_draft.body}}',
            usePaddyDraftFromStepId: 'step_wa_draft',
          },
        },
      ],
    },
  },
  ...ADDITIONAL_LIBRARY_TEMPLATES,
];

export const VALID_TRIGGER_KEYS = new Set<string>(AUTOMATION_TRIGGER_CATALOG.map((t) => t.key));
export const VALID_ACTION_KEYS = new Set<string>([
  'create_task',
  'update_opportunity_stage',
  'update_contact',
  'log_crm_activity',
  'assign_owner',
  'notify_team',
  'send_email',
  'send_whatsapp',
]);

export const VALID_OPERATORS = new Set<AutomationConditionOperator>([
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'greater_than',
  'less_than',
  'exists',
  'not_exists',
  'in_list',
]);

const BLOCKED_PATH_SEGMENTS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  '__definegetter__',
  '__definesetter__',
]);

const SENSITIVE_KEY_PATTERN = /(secret|token|password|api[_-]?key|authorization|private[_-]?key|service[_-]?role)/i;

export function isSafeTemplatePathSegment(segment: string): boolean {
  if (!segment) return false;
  const lower = segment.toLowerCase();
  if (BLOCKED_PATH_SEGMENTS.has(lower)) return false;
  if (SENSITIVE_KEY_PATTERN.test(segment)) return false;
  return true;
}

export function getValueByPath(obj: Record<string, any> | null | undefined, path: string): any {
  if (!obj || !path) return undefined;
  const parts = String(path).split('.').filter(Boolean);
  let cur: any = obj;
  for (const part of parts) {
    if (!isSafeTemplatePathSegment(part)) return undefined;
    if (cur == null || typeof cur !== 'object') return undefined;
    if (!Object.prototype.hasOwnProperty.call(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function interpolateTemplate(template: string, context: Record<string, any>): string {
  if (typeof template !== 'string' || !template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_match, rawPath: string) => {
    const direct = getValueByPath(context, rawPath);
    if (direct !== undefined && direct !== null) return String(direct);
    const fromTrigger = getValueByPath(context.trigger, rawPath);
    if (fromTrigger !== undefined && fromTrigger !== null) return String(fromTrigger);
    return '';
  });
}

export function interpolateObjectTemplates(input: any, context: Record<string, any>): any {
  if (typeof input === 'string') return interpolateTemplate(input, context);
  if (Array.isArray(input)) return input.map((v) => interpolateObjectTemplates(v, context));
  if (input && typeof input === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input)) {
      out[k] = interpolateObjectTemplates(v, context);
    }
    return out;
  }
  return input;
}

export function evaluateConditionRule(
  rule: AutomationConditionRule,
  context: Record<string, any>
): boolean {
  let actual = getValueByPath(context.trigger, rule.field);
  if (actual === undefined) {
    actual = getValueByPath(context, rule.field);
  }

  const op = rule.operator;
  const expected = rule.value;

  switch (op) {
    case 'exists':
      return actual !== undefined && actual !== null && String(actual).trim() !== '';
    case 'not_exists':
      return actual === undefined || actual === null || String(actual).trim() === '';
    case 'equals':
      return String(actual ?? '').trim().toLowerCase() === String(expected ?? '').trim().toLowerCase();
    case 'not_equals':
      return String(actual ?? '').trim().toLowerCase() !== String(expected ?? '').trim().toLowerCase();
    case 'contains':
      return String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'not_contains':
      return !String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'greater_than':
      return Number(actual) > Number(expected);
    case 'less_than':
      return Number(actual) < Number(expected);
    case 'in_list': {
      const list = Array.isArray(expected)
        ? expected.map((v) => String(v).trim().toLowerCase())
        : String(expected ?? '')
            .split(',')
            .map((v) => v.trim().toLowerCase())
            .filter(Boolean);
      return list.includes(String(actual ?? '').trim().toLowerCase());
    }
    default:
      return false;
  }
}

export function evaluateConditionRules(
  rules: AutomationConditionRule[] | undefined,
  matchMode: 'all' | 'any' = 'all',
  context: Record<string, any>
): boolean {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  if (matchMode === 'any') {
    return rules.some((rule) => evaluateConditionRule(rule, context));
  }
  return rules.every((rule) => evaluateConditionRule(rule, context));
}

export function summarizeWorkflowSteps(steps: AutomationStep[]): string {
  if (!Array.isArray(steps) || steps.length === 0) return 'No steps configured';
  const labels = steps.slice(0, 4).map((s) => s.label || s.type);
  return steps.length > 4 ? `${labels.join(' -> ')} (+${steps.length - 4} more)` : labels.join(' -> ');
}

export function validateAutomationDefinition(
  rawDef: any,
  options: { requireSteps?: boolean } = {}
): {
  valid: boolean;
  errors: string[];
  warnings: string[];
  requiredIntegrations: string[];
  normalized: AutomationDefinition;
} {
  const errors: string[] = [];
  const warnings: string[] = [];
  const requiredIntegrations = new Set<string>();
  const seenStepIds = new Set<string>();

  const def = (rawDef && typeof rawDef === 'object' ? rawDef : {}) as Record<string, any>;
  const triggerEvent = String(def.triggerEvent || 'lead.created').trim() as AutomationTriggerKey;
  if (!VALID_TRIGGER_KEYS.has(triggerEvent)) {
    errors.push(`Unsupported trigger "${triggerEvent}".`);
  }

  const normalizeStepList = (rawSteps: any, depth = 0): AutomationStep[] => {
    if (depth > 4) {
      errors.push('Workflow nesting depth exceeds the maximum allowed depth (4 levels).');
      return [];
    }
    if (!Array.isArray(rawSteps)) return [];
    const list: AutomationStep[] = [];
    for (let i = 0; i < rawSteps.length; i++) {
      const s = rawSteps[i];
      if (!s || typeof s !== 'object') {
        errors.push(`Step at index ${i} must be an object.`);
        continue;
      }
      const id = String(s.id || `step_${depth}_${i + 1}`).trim();
      if (!/^[a-zA-Z0-9_-]{2,64}$/.test(id)) {
        errors.push(`Invalid step ID "${id}". Use alphanumeric, underscore, or hyphen characters.`);
        continue;
      }
      if (seenStepIds.has(id)) {
        errors.push(`Duplicate step ID "${id}". Each step must have a unique identifier.`);
        continue;
      }
      seenStepIds.add(id);

      const type = String(s.type || '');
      const label = String(s.label || type).trim().slice(0, 140);

      if (type === 'condition') {
        const matchMode = s.matchMode === 'any' ? 'any' : 'all';
        const rules: AutomationConditionRule[] = Array.isArray(s.rules)
          ? s.rules
              .filter((r: any) => r && typeof r === 'object' && r.field)
              .map((r: any) => {
                const op = VALID_OPERATORS.has(r.operator) ? r.operator : 'equals';
                return {
                  field: String(r.field).trim(),
                  operator: op,
                  value: r.value,
                };
              })
          : [];
        if (rules.length === 0) {
          errors.push(`Condition step "${label}" must define at least one rule.`);
        }
        const condStep: AutomationConditionStep = {
          id,
          type: 'condition',
          label: label || 'If / Else Condition',
          description: s.description ? String(s.description).slice(0, 300) : undefined,
          matchMode,
          rules,
          trueSteps: normalizeStepList(s.trueSteps, depth + 1),
          falseSteps: normalizeStepList(s.falseSteps, depth + 1),
        };
        list.push(condStep);
      } else if (type === 'delay') {
        const val = Math.max(1, Math.min(365, Math.round(Number(s.durationValue || 1))));
        const unit = ['minutes', 'hours', 'days'].includes(s.durationUnit) ? s.durationUnit : 'hours';
        if (unit === 'days' && val > 90) {
          errors.push(`Delay step "${label}" cannot exceed 90 days.`);
        }
        list.push({
          id,
          type: 'delay',
          label: label || `Wait ${val} ${unit}`,
          durationValue: val,
          durationUnit: unit,
        });
      } else if (type === 'action') {
        const actionKey = String(s.actionKey || '') as AutomationActionKey;
        if (!VALID_ACTION_KEYS.has(actionKey)) {
          errors.push(`Unsupported action "${actionKey}" on step "${label}".`);
          continue;
        }
        if (actionKey === 'send_email') requiredIntegrations.add('resend');
        if (actionKey === 'send_whatsapp') requiredIntegrations.add('whatsapp_business');
        const cfg = s.config && typeof s.config === 'object' ? { ...s.config } : {};
        if (actionKey === 'create_task' && !String(cfg.title || '').trim()) {
          cfg.title = 'Automated follow-up task';
        }
        if (actionKey === 'send_email' && !cfg.usePaddyDraftFromStepId && (!String(cfg.subject || '').trim() || !String(cfg.bodyHtml || cfg.body || '').trim())) {
          errors.push(`Send Email step "${label}" requires a subject and body (or a Paddy draft reference).`);
        }
        if (actionKey === 'send_whatsapp' && !cfg.usePaddyDraftFromStepId && !String(cfg.body || '').trim()) {
          errors.push(`Send WhatsApp step "${label}" requires a message body (or a Paddy draft reference).`);
        }
        if (actionKey === 'update_opportunity_stage' && !String(cfg.stageName || '').trim()) {
          errors.push(`Move Pipeline Stage step "${label}" requires a target stageName.`);
        }
        list.push({
          id,
          type: 'action',
          label: label || actionKey,
          actionKey,
          config: cfg,
        });
      } else if (type === 'approval') {
        list.push({
          id,
          type: 'approval',
          label: label || 'Human Approval Gate',
          approvalTitle: String(s.approvalTitle || label || 'Approve workflow step').slice(0, 180),
          approvalSummary: s.approvalSummary ? String(s.approvalSummary).slice(0, 400) : undefined,
          approverRole: s.approverRole ? String(s.approverRole) : 'approvals.review',
          expiresHours: Math.max(1, Math.min(336, Number(s.expiresHours || 48))),
        });
      } else if (type === 'paddy_decision') {
        const allowed = Array.isArray(s.allowedDecisions) && s.allowedDecisions.length >= 2
          ? s.allowedDecisions.map((d: any) => String(d).trim()).filter(Boolean)
          : ['high_priority', 'standard_follow_up'];
        const trueDecisionValue = String(s.trueDecisionValue || allowed[0]).trim();
        list.push({
          id,
          type: 'paddy_decision',
          label: label || 'Paddy AI Decision',
          instruction: String(s.instruction || 'Classify this CRM event and choose the best next branch.').slice(0, 1000),
          allowedDecisions: allowed,
          defaultDecision: String(s.defaultDecision || allowed[allowed.length - 1]).trim(),
          trueDecisionValue,
          trueSteps: normalizeStepList(s.trueSteps || [], depth + 1),
          falseSteps: normalizeStepList(s.falseSteps || [], depth + 1),
        });
      } else if (type === 'paddy_generate') {
        const outputFormat = ['email', 'whatsapp', 'task_summary', 'internal_note'].includes(s.outputFormat)
          ? s.outputFormat
          : 'email';
        list.push({
          id,
          type: 'paddy_generate',
          label: label || 'Generate Content with Paddy',
          outputFormat,
          instruction: String(s.instruction || 'Draft a concise, brand-aligned follow-up message.').slice(0, 1000),
          tone: s.tone ? String(s.tone).slice(0, 60) : 'professional',
          useBrandContext: s.useBrandContext !== false,
        });
      } else {
        errors.push(`Unsupported step type "${type}" on step "${label}".`);
      }
    }
    return list;
  };

  const steps = normalizeStepList(def.steps || []);
  if (options.requireSteps !== false && steps.length === 0) {
    errors.push('Add at least one step before saving or activating this workflow.');
  }

  let scheduleConfig: AutomationScheduleConfig | null = null;
  if (triggerEvent === 'schedule.recurring') {
    const rawSched = def.scheduleConfig && typeof def.scheduleConfig === 'object' ? def.scheduleConfig : {};
    const scheduleType = ['interval', 'daily', 'weekly', 'monthly'].includes(rawSched.scheduleType)
      ? rawSched.scheduleType
      : 'daily';
    scheduleConfig = {
      scheduleType,
      intervalMinutes: scheduleType === 'interval' ? Math.max(15, Math.min(1440, Number(rawSched.intervalMinutes || 60))) : undefined,
      timeOfDay: typeof rawSched.timeOfDay === 'string' && /^\d{2}:\d{2}$/.test(rawSched.timeOfDay) ? rawSched.timeOfDay : '09:00',
      dayOfWeek: rawSched.dayOfWeek !== undefined ? Math.max(0, Math.min(6, Number(rawSched.dayOfWeek))) : 1,
      dayOfMonth: rawSched.dayOfMonth !== undefined ? Math.max(1, Math.min(28, Number(rawSched.dayOfMonth))) : 1,
      timezone: typeof rawSched.timezone === 'string' && rawSched.timezone.trim() ? rawSched.timezone.trim() : 'Africa/Lagos',
    };
  }

  const normalized: AutomationDefinition = {
    triggerEvent,
    triggerLabel:
      AUTOMATION_TRIGGER_CATALOG.find((t) => t.key === triggerEvent)?.label || triggerEvent,
    triggerFilters: Array.isArray(def.triggerFilters)
      ? def.triggerFilters
          .filter((r: any) => r && r.field && VALID_OPERATORS.has(r.operator))
          .map((r: any) => ({ field: String(r.field).trim(), operator: r.operator, value: r.value }))
      : [],
    scheduleConfig,
    actionSummary: String(def.actionSummary || summarizeWorkflowSteps(steps)).slice(0, 300),
    steps,
    metadata: {
      generatedByPaddy: Boolean(def.metadata?.generatedByPaddy),
      copilotSummary: def.metadata?.copilotSummary ? String(def.metadata.copilotSummary).slice(0, 500) : undefined,
      requiredIntegrations: Array.from(requiredIntegrations),
      warnings,
      sourceTemplateId:
        typeof def.metadata?.sourceTemplateId === 'string' &&
        /^[a-zA-Z0-9_-]{2,80}$/.test(def.metadata.sourceTemplateId.trim())
          ? def.metadata.sourceTemplateId.trim()
          : undefined,
      libraryCategory:
        typeof def.metadata?.libraryCategory === 'string' &&
        VALID_LIBRARY_CATEGORIES.has(def.metadata.libraryCategory as AutomationLibraryCategory)
          ? (def.metadata.libraryCategory as AutomationLibraryCategory)
          : undefined,
    },
  };

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    requiredIntegrations: Array.from(requiredIntegrations),
    normalized,
  };
}

export function computeNextScheduleRunAt(
  config: AutomationScheduleConfig,
  timezone = 'Africa/Lagos',
  fromDate = new Date()
): Date {
  const safeTz = (() => {
    try {
      Intl.DateTimeFormat('en-US', { timeZone: config.timezone || timezone });
      return config.timezone || timezone;
    } catch {
      return 'UTC';
    }
  })();

  if (config.scheduleType === 'interval') {
    const mins = Math.max(15, Math.min(1440, Number(config.intervalMinutes || 60)));
    return new Date(fromDate.getTime() + mins * 60_000);
  }

  const [hhRaw, mmRaw] = String(config.timeOfDay || '09:00').split(':');
  const targetHour = Math.max(0, Math.min(23, Number(hhRaw || 9)));
  const targetMin = Math.max(0, Math.min(59, Number(mmRaw || 0)));

  // Step forward in 15-minute increments? Or exact local day computation using Intl parts:
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });

  const getLocal = (d: Date) => {
    const map: Record<string, string> = {};
    for (const part of fmt.formatToParts(d)) {
      if (part.type !== 'literal') map[part.type] = part.value;
    }
    const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
      year: Number(map.year),
      month: Number(map.month),
      day: Number(map.day),
      hour: Number(map.hour),
      minute: Number(map.minute),
      weekday: weekdayMap[map.weekday] ?? 0,
    };
  };

  // Search forward up to 35 days at the target minute to accurately respect DST/timezone rules
  const baseUtc = new Date(fromDate.getTime() + 60_000);
  const startLocal = getLocal(baseUtc);
  for (let dayOffset = 0; dayOffset <= 35; dayOffset++) {
    const probeDayUtc = new Date(
      Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day + dayOffset, targetHour, targetMin, 0)
    );
    // Adjust for timezone offset at probeDayUtc
    const probeLocal = getLocal(probeDayUtc);
    const localAsUtc = Date.UTC(probeLocal.year, probeLocal.month - 1, probeLocal.day, probeLocal.hour, probeLocal.minute, 0);
    const offsetMs = localAsUtc - probeDayUtc.getTime();
    const candidate = new Date(
      Date.UTC(startLocal.year, startLocal.month - 1, startLocal.day + dayOffset, targetHour, targetMin, 0) - offsetMs
    );
    if (candidate.getTime() <= fromDate.getTime() + 10_000) continue;

    const candLocal = getLocal(candidate);
    if (config.scheduleType === 'daily') return candidate;
    if (config.scheduleType === 'weekly' && candLocal.weekday === Number(config.dayOfWeek ?? 1)) {
      return candidate;
    }
    if (config.scheduleType === 'monthly' && candLocal.day === Number(config.dayOfMonth ?? 1)) {
      return candidate;
    }
  }

  return new Date(fromDate.getTime() + 24 * 60 * 60_000);
}
