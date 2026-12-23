import React, { useState, useEffect } from 'react';
import { Mail, MessageSquare, Sparkles, Send } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, EmptyState } from '../../components/ui/DataPrimitives';
import type { AiExecutionLog, InboxMessage } from '../../types/dspSmart';
import { AiOptionalUsageNotice } from '../../components/ai/AiOptionalUsageNotice';

export const UnifiedInboxModule: React.FC = () => {
  const { workspace, hasPermission, refreshWorkspace, showToast } = useApp();

  const threads = workspace?.inboxThreads || [];
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(threads[0]?.id || null);
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [syncingGmail, setSyncingGmail] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);
  const [providerNotice, setProviderNotice] = useState<string | null>(null);

  useEffect(() => {
    if (threads.length > 0 && !threads.some((t) => t.id === selectedThreadId)) {
      setSelectedThreadId(threads[0].id);
    } else if (threads.length === 0) {
      setSelectedThreadId(null);
    }
  }, [threads, selectedThreadId]);

  const activeThread = threads.find((t) => t.id === selectedThreadId) || null;
  const canReply = hasPermission('inbox.write');

  const openThreads = threads.filter((t) => t.status === 'open').length;
  const whatsappCount = threads.filter((t) => t.channel === 'whatsapp').length;
  const emailCount = threads.filter((t) => t.channel === 'email').length;

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !replyText.trim()) return;
    setSending(true);
    setProviderNotice(null);
    try {
      if (activeThread.channel === 'email') {
        const result = await apiRequest<{ accepted: boolean; message: InboxMessage }>(
          `/api/integrations/google_gmail/mailbox/threads/${activeThread.id}/reply`,
          { method: 'POST', body: JSON.stringify({ body: replyText.trim() }) }
        );
        setReplyText('');
        setProviderNotice(result.accepted ? 'Gmail accepted your reply.' : 'Gmail did not accept this reply.');
        showToast('Gmail reply submitted.');
      } else if (activeThread.channel === 'whatsapp') {
        const result = await apiRequest<{ accepted: boolean; message: InboxMessage }>(
          '/api/integrations/whatsapp/send',
          {
            method: 'POST',
            headers: { 'X-Organization-Id': activeThread.organizationId },
            body: JSON.stringify({ threadId: activeThread.id, body: replyText.trim() }),
          }
        );
        setReplyText('');
        setProviderNotice(result.accepted ? 'Accepted by WhatsApp Cloud API. Delivery status will update through provider webhooks.' : 'WhatsApp did not accept this message.');
        showToast('WhatsApp message submitted to the provider.');
      } else {
        const res = await apiRequest<{ message: InboxMessage; providerNotice: string }>(
          `/api/inbox/threads/${activeThread.id}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({ body: replyText.trim() }),
          }
        );
        setReplyText('');
        setProviderNotice(res.providerNotice);
        showToast('Reply saved to conversation thread.');
      }
      await refreshWorkspace();
    } catch (err: any) {
      showToast(err?.message || 'Unable to send reply.');
    } finally {
      setSending(false);
    }
  };

  const handleAiDraft = async () => {
    if (!activeThread) return;
    setDraftingAi(true);
    try {
      const lastMsg = activeThread.messages[activeThread.messages.length - 1]?.body || '';
      const res = await apiRequest<AiExecutionLog>('/api/ai/orchestrate', {
        method: 'POST',
        headers: { 'X-Organization-Id': activeThread.organizationId },
        body: JSON.stringify({
          organizationId: activeThread.organizationId,
          agentKey: 'communications',
          prompt: `Draft a helpful, polite ${activeThread.channel} reply to ${activeThread.contactName}. Their last message: "${lastMsg}"`,
        }),
      });
      setReplyText(res.responseText);
      showToast('AI draft inserted for your review.');
    } catch (err: any) {
      showToast(err?.message || 'AI draft unavailable.');
    } finally {
      setDraftingAi(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Omnichannel Messaging"
        title="Unified inbox"
        subtitle="Coordinate authorized WhatsApp, email, and social conversations from one workspace."
      />

      <AiOptionalUsageNotice compact className="mb-4" />

      {hasPermission('inbox.read') && (
        <div className="flex justify-end mb-3">
          <button
            type="button"
            disabled={syncingGmail}
            aria-busy={syncingGmail}
            onClick={async () => {
              if (syncingGmail) return;
              setSyncingGmail(true);
              try {
                const result = await apiRequest<{ success: boolean; importedMessages: number; skippedThreads: number }>(
                  '/api/integrations/google_gmail/mailbox/sync',
                  { method: 'POST', body: JSON.stringify({ maxResults: 20, q: 'in:inbox' }) }
                );
                await refreshWorkspace();
                showToast(`Gmail sync complete: ${result.importedMessages} messages imported; ${result.skippedThreads} threads skipped.`);
              } catch (err: any) {
                showToast(err?.message || 'Gmail sync failed. Check the Gmail connection and try again.');
              } finally {
                setSyncingGmail(false);
              }
            }}
            className="px-3 py-2 rounded-lg border border-[#d4ebdc] bg-[#eaf5ee] text-[#17683c] text-xs font-bold cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            {syncingGmail ? 'Syncing Gmail…' : 'Sync Gmail inbox'}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Open conversations"
          value={openThreads}
          detail={`${threads.length} total threads`}
          icon={<Mail className="w-4 h-4" />}
        />
        <StatCard
          label="WhatsApp threads"
          value={whatsappCount}
          detail="Consent-verified messaging"
          icon={<MessageSquare className="w-4 h-4" />}
        />
        <StatCard
          label="Email threads"
          value={emailCount}
          detail="Connected domain sync"
          icon={<Mail className="w-4 h-4" />}
        />
        <StatCard
          label="AI draft assist"
          value="Enabled"
          detail="Human review required"
          icon={<Sparkles className="w-4 h-4" />}
        />
      </div>

      {threads.length === 0 ? (
        <EmptyState
          title="No conversations in this workspace"
          description="Inbound WhatsApp, email, and social threads for this organization will appear here."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4">
          {/* Thread List */}
          <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14px] font-bold text-[#15221b] m-0">Conversations</h3>
              <StatusLabel label={`${threads.length}`} tone="success" />
            </div>
            <div className="divide-y divide-[#eff3f0]">
              {threads.map((t) => {
                const selected = t.id === activeThread?.id;
                return (
                  <button
                    key={t.id}
                    onClick={() => {
                      setSelectedThreadId(t.id);
                      setProviderNotice(null);
                    }}
                    className={`w-full text-left py-2.5 px-2 rounded-lg transition-colors cursor-pointer ${
                      selected ? 'bg-[#eaf5ee]' : 'hover:bg-[#fafcfb]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-[9px] bg-[#edf6f0] text-[#17683c] flex items-center justify-center font-extrabold text-[11px] shrink-0">
                          {t.contactName.slice(0, 1).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <strong className="text-xs text-[#15221b] block truncate">
                            {t.contactName}
                          </strong>
                          <span className="text-[10px] text-[#718078] capitalize block truncate">
                            {t.channel} · {t.preview}
                          </span>
                        </div>
                      </div>
                      <span className="text-[10px] text-[#718078] shrink-0 tabular-nums">
                        {t.timeLabel}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active Conversation */}
          {activeThread && (
            <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)] flex flex-col">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#eff3f0]">
                <div>
                  <h3 className="text-[14px] font-bold text-[#15221b] m-0">
                    {activeThread.contactName}
                  </h3>
                  <span className="text-[11px] text-[#718078] capitalize">
                    {activeThread.channel} · Assigned to {activeThread.assignedToName}
                  </span>
                </div>
                <StatusLabel
                  label={activeThread.status.toUpperCase()}
                  tone={activeThread.status === 'opted_out' ? 'danger' : 'success'}
                />
              </div>

              <div className="flex-1 bg-[#f5f8f6] rounded-[10px] p-4 my-3 space-y-3 min-h-[220px] max-h-[380px] overflow-y-auto">
                {activeThread.messages.map((msg) => {
                  const isOutbound = msg.direction === 'outbound';
                  return (
                    <div
                      key={msg.id}
                      className={`p-3 rounded-[9px] max-w-[80%] text-xs ${
                        isOutbound
                          ? 'bg-[#e4f4e9] ml-auto text-[#15221b]'
                          : 'bg-white border border-[#e6ece8] text-[#15221b]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3 mb-1">
                        <strong className="text-[10px] text-[#52635a]">{msg.senderName}</strong>
                        <span className="text-[10px] text-[#718078]">
                          {msg.deliveryStatus.replace('_', ' ')}
                        </span>
                      </div>
                      <p className="m-0 leading-relaxed whitespace-pre-wrap">{msg.body}</p>
                    </div>
                  );
                })}
              </div>

              {providerNotice && (
                <div className="mb-3 p-2.5 rounded-lg bg-[#fff5e5] border border-[#f2dbb3] text-[#986019] text-[11px]">
                  {providerNotice}
                </div>
              )}

              {canReply && (
                <form onSubmit={handleSendReply} className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Write a reply for this conversation..."
                      className="flex-1 border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                    />
                    <button
                      type="button"
                      disabled={draftingAi}
                      onClick={handleAiDraft}
                      className="px-3 py-2 rounded-lg bg-[#eaf5ee] border border-[#d4ebdc] text-[#17683c] text-xs font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {draftingAi ? 'Drafting...' : 'AI draft'}
                    </button>
                    <button
                      type="submit"
                      disabled={sending || !replyText.trim()}
                      className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {sending ? 'Saving...' : 'Queue reply'}
                    </button>
                  </div>
                  <p className="text-[10px] text-[#718078] m-0">
                    WhatsApp replies are sent through the connected Cloud API when the 24-hour service window is open. Other channels remain queued until their provider is connected.
                  </p>
                </form>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
