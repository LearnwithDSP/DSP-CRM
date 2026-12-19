import React from 'react';
import { ArrowLeft } from 'lucide-react';

type LegalPageKind = 'privacy' | 'terms';

interface LegalPageProps {
  kind: LegalPageKind;
  onBack: () => void;
}

const privacySections = [
  { title: '1. Who we are and scope', body: [
    'DSP CRM (the “Service”) is operated by DSP Academy Ltd, a company registered in Nigeria (“DSP Academy”, “we”, “us” or “our”). The Service is a business workspace for managing customer relationships, projects, team activity, marketing operations and supported integrations. This Privacy Policy explains how information is handled when you visit or use the Service.',
    'The organisation that creates a workspace is responsible for the personal information it adds to that workspace and for ensuring it has an appropriate legal basis and notices for that use. DSP CRM processes that information to provide the Service and its features.'
  ]},
  { title: '2. Information we process', body: [
    'Depending on how you use the Service, information may include account details such as your name, work email address, authentication and workspace membership; organisation details; contacts, leads, notes, tasks, messages and files entered by workspace users; and usage, device, diagnostic and security information such as log events and access history.',
    'If you connect third-party services, we process the information needed to establish and maintain those connections. The categories depend on the provider, the permissions you approve and the features you use.'
  ]},
  { title: '3. Gmail and Google account data', body: [
    'If you choose to connect Gmail, DSP CRM requests access to the Google account and Gmail data described on the Google consent screen. The intended features include viewing mailbox messages and threads and sending or replying to messages at your direction. The permissions granted by Google determine the actual access available.',
    'Gmail data is used only to provide the email features you enable, such as displaying relevant messages in the Unified Inbox and sending messages you request. We do not use Gmail data to serve advertising, sell it, or build advertising profiles. We do not use Gmail content to train general-purpose AI models.',
    'Gmail access tokens and refresh tokens are handled by server-side systems and protected using access controls and secure storage. You can disconnect the integration through the Service; you can also revoke DSP CRM access from your Google Account security settings. Disconnecting stops future access but does not automatically delete copies of messages or records already saved in a workspace. Workspace administrators can manage those records under their retention policies.',
    'DSP CRM’s use and transfer of information received from Google APIs will comply with the Google API Services User Data Policy, including its Limited Use requirements.'
  ]},
  { title: '4. Other connected services', body: [
    'When you connect social or advertising services, including TikTok, the Service processes the profile, account, content, campaign, performance and authorisation information permitted by the scopes and API access you approve. Social publishing and advertising connections are separate and may require separate authorisation.',
    'We use connected-service data to perform the actions you or an authorised workspace user request, show relevant reporting, and maintain connection status. We do not claim that a provider feature is available unless the provider has granted the required access.'
  ]},
  { title: '5. AI features and automated workflows', body: [
    'When you use AI assistance, information you submit and relevant workspace context may be sent to the configured AI service provider to generate the response or perform the requested task. Do not submit information you are not authorised to share. AI outputs may be inaccurate and should be reviewed before being relied on.',
    'Workflows may process records and trigger actions according to the configuration and permissions set by workspace users. Sending external messages, publishing content and making material advertising changes should be subject to the applicable user authorisation and approval controls. Workspace administrators remain responsible for configuring workflows appropriately.'
  ]},
  { title: '6. How we use information', body: [
    'We use information to provide and maintain the Service; authenticate users and administer workspaces; operate integrations and requested communications; support billing and customer service; protect the Service against fraud, abuse and security incidents; troubleshoot, test and improve reliability; and comply with legal obligations.',
    'We do not sell personal information. We do not use connected Gmail content for targeted advertising.'
  ]},
  { title: '7. Sharing and service providers', body: [
    'We may make information available to infrastructure, hosting, database, authentication, email delivery, AI and other service providers that help us operate the Service. They may process information only to provide their services to us and subject to appropriate contractual and security protections.',
    'Information may also be disclosed where required by law, to protect users or the Service, or as part of a business transfer subject to appropriate safeguards. Workspace administrators and other users with permissions may access information within their workspace.'
  ]},
  { title: '8. International transfers', body: [
    'Our service providers and infrastructure may process information in countries other than the country where you are located. Where required, we use appropriate safeguards for international transfers and take reasonable steps to protect information in accordance with applicable law.'
  ]},
  { title: '9. Retention and deletion', body: [
    'We retain information for as long as needed to provide the Service, maintain legitimate business records, resolve disputes, enforce agreements and meet legal or security requirements. Retention periods vary by information type and workspace configuration.',
    'When a workspace or integration is deleted or disconnected, some information may remain in backups, security logs or records that must be retained for legitimate or legal reasons. We apply deletion or de-identification procedures when information is no longer required.'
  ]},
  { title: '10. Security', body: [
    'We use technical and organisational measures designed to protect information, including access controls, workspace permissions, secure authentication, server-side handling of integration credentials and monitoring for security issues. No internet service or storage system can be guaranteed completely secure. Users must protect their login credentials and promptly report suspected unauthorised access.'
  ]},
  { title: '11. Your choices and rights', body: [
    'Depending on your location and applicable law, you may have rights to access, correct, delete, restrict or object to certain processing, or request a copy of your information. You can manage connected accounts through the Service and the relevant provider’s security settings.',
    'If your information is held in an organisation’s workspace, contact that organisation’s workspace administrator first. You may also contact us with a privacy request. We may need to verify your identity and may be unable to fulfil requests that conflict with legal obligations or another person’s rights.'
  ]},
  { title: '12. Children', body: [
    'The Service is intended for business and professional use and is not designed for children. We do not knowingly collect personal information directly from children in violation of applicable law.'
  ]},
  { title: '13. Changes to this policy', body: [
    'We may update this Privacy Policy as the Service, integrations or legal requirements change. We will publish the updated version on this page and revise the effective date. Material changes may also be communicated through the Service where appropriate.'
  ]},
  { title: '14. Contact', body: [
    'For privacy questions or requests, contact the DSP CRM team through the support channel made available in your account or on the Service website. If you are a workspace member, you may also contact your workspace administrator.'
  ]}
];

const termsSections = [
  { title: '1. Agreement and eligibility', body: [
    'These Terms of Service (“Terms”) govern access to and use of DSP CRM (the “Service”), operated by DSP Academy Ltd, a company registered in Nigeria (“DSP Academy”, “we”, “us” or “our”). By creating an account, joining a workspace or using the Service, you agree to these Terms. If you use the Service for an organisation, you confirm that you are authorised to accept these Terms on its behalf.',
    'You must be legally able to enter into a binding agreement to use the Service. The Service is intended for business and professional use.'
  ]},
  { title: '2. Accounts and workspaces', body: [
    'You must provide accurate account information, keep your sign-in credentials secure and promptly update material changes. You are responsible for activity under your account and must notify us if you suspect unauthorised access.',
    'Workspace owners and administrators control membership, roles, permissions, integrations and workspace content. They are responsible for inviting appropriate users, assigning suitable permissions and ensuring that their use of the Service complies with applicable law and these Terms.'
  ]},
  { title: '3. Subscription, limits and billing', body: [
    'Some features require a paid subscription. Plan descriptions, prices, billing periods, usage allowances and limits are displayed in the Service or at checkout and may change prospectively. Access to features may be limited by the subscription tier, workspace configuration, usage limits or provider permissions.',
    'Unless otherwise stated at checkout, subscriptions renew for the selected billing period until cancelled. You authorise the payment method selected at checkout to be charged applicable fees and taxes. You are responsible for keeping payment details current. Cancellation takes effect as described in the billing interface or checkout terms.',
    'Third-party advertising spend, messaging charges, provider fees and other external costs may be separate from the DSP CRM subscription and remain your responsibility where you authorise them.'
  ]},
  { title: '4. Acceptable use', body: [
    'You must not use the Service to violate law or another person’s rights; send spam or unlawful communications; process data without the required authority or consent; distribute malware; attempt to bypass access controls or usage limits; interfere with the Service; reverse engineer or exploit the Service except where law permits; or use integrations in breach of a provider’s terms or policies.',
    'You must not access another workspace or account without permission. We may investigate suspected misuse and restrict or suspend access where reasonably necessary to protect users, providers or the Service.'
  ]},
  { title: '5. Your content and instructions', body: [
    'You retain your rights in the data, files, messages, prompts and other material you submit to the Service (“Your Content”). You grant us a limited, non-exclusive permission to host, process, transmit and display Your Content as needed to provide, secure and support the Service and the features you request.',
    'You are responsible for Your Content, including its accuracy, lawfulness, permissions and any notices or consents required from individuals. You must not upload confidential or personal information unless you are authorised to do so.'
  ]},
  { title: '6. Integrations and third-party services', body: [
    'The Service may connect to third-party services such as Google, Gmail, TikTok, payment providers, AI providers and communication platforms. Your use of those services is also governed by their own terms, policies and permissions.',
    'You choose whether to connect an account and are responsible for authorising the appropriate workspace and actions. Provider availability, API permissions, review status, rate limits and policy changes may affect functionality. We do not control third-party services and are not responsible for their independent operation, content or decisions.',
    'You may disconnect integrations through the Service or revoke access directly with the provider. Disconnecting an integration may disable related features.'
  ]},
  { title: '7. AI-generated content and automation', body: [
    'AI features can produce incomplete, inaccurate, outdated or unsuitable results. You are responsible for reviewing and validating AI-generated material before using or sharing it, particularly for legal, financial, medical, employment, advertising or other consequential decisions.',
    'Automations operate according to the triggers, data, permissions and instructions configured by users. You are responsible for testing workflows, setting appropriate approval steps, checking recipients and destinations, and monitoring their operation. Do not configure an automation to send messages, publish content, spend money or modify records unless you have authority to do so.'
  ]},
  { title: '8. Intellectual property', body: [
    'The Service, including its software, design, branding and documentation, is owned by or licensed to its respective rights holders and is protected by applicable intellectual property laws. Subject to these Terms and payment of applicable fees, we grant you a limited, non-exclusive, non-transferable, revocable right to use the Service for your internal business purposes during your subscription or authorised access.',
    'You may not copy, resell, sublicense or commercially exploit the Service except with our written permission or as permitted by law. Feedback you provide may be used to improve the Service without obligation to you, provided we do not disclose your confidential information.'
  ]},
  { title: '9. Availability and changes', body: [
    'We aim to keep the Service available and reliable but do not guarantee uninterrupted or error-free operation. Maintenance, security events, provider outages, API changes or circumstances outside our reasonable control may affect availability.',
    'We may add, modify, suspend or discontinue features where reasonably necessary. Where a change materially affects paid functionality, we will use reasonable efforts to provide notice or an appropriate transition.'
  ]},
  { title: '10. Suspension and termination', body: [
    'You may stop using the Service and cancel a subscription using the available account or billing controls. We may suspend or terminate access for material breach, unlawful activity, security risk, non-payment or where required by law or a provider, taking reasonable steps to notify you where appropriate.',
    'When access ends, your right to use the Service ends. Workspace data may be retained or deleted in accordance with the Privacy Policy, applicable retention settings and legal obligations.'
  ]},
  { title: '11. Disclaimers', body: [
    'To the maximum extent permitted by law, the Service is provided on an “as available” basis. We disclaim implied warranties of merchantability, fitness for a particular purpose and non-infringement to the extent permitted by law. We do not warrant that AI outputs, third-party data, campaign results or business outcomes will be accurate or successful.'
  ]},
  { title: '12. Limitation of liability', body: [
    'To the maximum extent permitted by law, we will not be liable for indirect, incidental, special, consequential, exemplary or punitive damages, or for loss of profits, revenue, goodwill, data or business opportunities arising from use of the Service.',
    'To the maximum extent permitted by law, our aggregate liability arising out of or relating to the Service or these Terms will not exceed the fees paid by you for the Service during the twelve months immediately before the event giving rise to the claim. Nothing in these Terms excludes liability that cannot lawfully be excluded or limited.'
  ]},
  { title: '13. Indemnity', body: [
    'To the extent permitted by law, you agree to defend and indemnify the Service and its operators against third-party claims, losses and reasonable costs arising from Your Content, your unlawful use of the Service, your breach of these Terms or your violation of another person’s rights. We will provide reasonable notice of a claim and cooperate in its defence.'
  ]},
  { title: '14. Privacy', body: [
    'Our Privacy Policy explains how personal information is handled and forms part of the context in which you use the Service. By using the Service, you acknowledge that you have read the Privacy Policy. You must provide any notices and obtain any permissions required for personal information you submit or process through your workspace.'
  ]},
  { title: '15. Changes to these Terms', body: [
    'We may update these Terms to reflect changes to the Service, business operations or applicable law. Updated Terms will be posted on this page with a revised effective date. Continued use after the updated Terms take effect constitutes acceptance where permitted by law. If you do not agree, stop using the Service and cancel any applicable subscription.'
  ]},
  { title: '16. Governing law and contact', body: [
    'These Terms are governed by the laws of the Federal Republic of Nigeria. Subject to any mandatory rights or rules that apply under the law, the courts of competent jurisdiction in Nigeria will have jurisdiction over disputes arising from or relating to these Terms or the Service.',
    'For questions about these Terms, contact the DSP CRM team through the support channel made available in your account or on the Service website.'
  ]}
];

export const LegalPage: React.FC<LegalPageProps> = ({ kind, onBack }) => {
  const isPrivacy = kind === 'privacy';
  const sections = isPrivacy ? privacySections : termsSections;
  const title = isPrivacy ? 'Privacy Policy' : 'Terms of Service';
  const effectiveDate = '19 December 2026';

  return (
    <main className="min-h-screen bg-[#f5f8f6] text-[#15221b]">
      <header className="border-b border-[#e1e9e3] bg-white">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-5 py-5 sm:px-8">
          <a href="/" className="text-lg font-extrabold tracking-tight text-[#15221b]">DSP SMART<span className="text-[#16834b]">®</span></a>
          <button type="button" onClick={onBack} className="inline-flex items-center gap-2 rounded-lg border border-[#dce6df] px-3 py-2 text-sm font-semibold hover:bg-[#f4f7f5]"><ArrowLeft className="h-4 w-4"/> Back</button>
        </div>
      </header>
      <article className="mx-auto max-w-4xl px-5 py-12 sm:px-8 lg:py-16">
        <p className="text-xs font-extrabold uppercase tracking-[0.18em] text-[#16834b]">DSP CRM · Legal</p>
        <h1 className="mt-3 text-4xl font-extrabold tracking-tight sm:text-5xl">{title}</h1>
        <p className="mt-4 text-sm text-[#718078]">Effective date: {effectiveDate} · Last updated: {effectiveDate}</p>
        <div className="mt-8 rounded-2xl border border-[#dce8df] bg-white p-5 text-sm leading-7 text-[#526258]">
          {isPrivacy
            ? 'This policy describes how DSP CRM handles account, workspace and connected-service information. Please read it carefully, especially the sections about Gmail, third-party integrations and AI features.'
            : 'These Terms explain the rules for accessing and using DSP CRM, including accounts, subscriptions, integrations, AI-assisted features and automated workflows.'}
        </div>
        <div className="mt-10 space-y-9">
          {sections.map((section) => (
            <section key={section.title}>
              <h2 className="text-xl font-bold tracking-tight text-[#17271d]">{section.title}</h2>
              {section.body.map((paragraph, index) => <p key={index} className="mt-3 text-sm leading-7 text-[#526258]">{paragraph}</p>)}
            </section>
          ))}
        </div>
        <div className="mt-12 border-t border-[#dce6df] pt-6 text-sm text-[#718078]">
          <a href="/privacy-policy" className="font-semibold text-[#16834b] hover:underline">Privacy Policy</a>
          <span className="mx-3">·</span>
          <a href="/terms-of-service" className="font-semibold text-[#16834b] hover:underline">Terms of Service</a>
        </div>
      </article>
    </main>
  );
};
