import React, { useState } from 'react';
import { Database, Upload, ShieldCheck, CheckCircle2, AlertCircle } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { apiRequest } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel } from '../../components/ui/DataPrimitives';
import type { DataImportJob } from '../../types/dspSmart';

function parseSimpleCsv(raw: string): Record<string, string>[] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return [];
  const splitLine = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const aliases: Record<string, string> = {
    firstname: 'firstName', first: 'firstName', givenname: 'firstName', fullname: 'fullName', name: 'fullName', contactname: 'fullName',
    lastname: 'lastName', surname: 'lastName', familyname: 'lastName', emailaddress: 'email', email: 'email', mail: 'email',
    phone: 'phone', phonenumber: 'phone', mobile: 'phone', mobilenumber: 'phone', telephone: 'phone', whatsapp: 'phone',
    company: 'company', organization: 'company', organisation: 'company', business: 'company', position: 'position', jobtitle: 'position', title: 'position',
    country: 'country', city: 'city', location: 'city', leadsource: 'leadSource', source: 'leadSource', id: 'id', tags: 'tags', tag: 'tags', segment: 'tags', audience: 'tags', audience segment: 'tags',
  };
  const headers = splitLine(lines[0]).map((h) => {
    const cleaned = h.replace(/^\"|\"$/g, '').trim();
    const key = cleaned.toLowerCase().replace(/[^a-z0-9]/g, '');
    return aliases[key] || cleaned;
  });
  return lines.slice(1).map((line) => {
    const vals = splitLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => { row[h] = (vals[idx] || '').replace(/^\"|\"$/g, '').trim(); });
    if (!row.firstName && row.fullName) {
      const parts = row.fullName.trim().split(/\\s+/);
      row.firstName = parts.shift() || '';
      if (!row.lastName) row.lastName = parts.join(' ');
    }
    return row;
  });
}

export const DataImportModule: React.FC = () => {
  const { user, activeOrgId, organizations, workspace, refreshWorkspace, showToast } = useApp();

  const [tab, setTab] = useState<'csv' | 'supabase'>('csv');
  const [destinationOrgId, setDestinationOrgId] = useState(
    activeOrgId === 'all' ? organizations[0]?.id || 'org-dsp' : activeOrgId
  );
  const [behavior, setBehavior] = useState<'skip_duplicates' | 'insert_new' | 'update_matched'>(
    'skip_duplicates'
  );

  // CSV state
  const [sourceLabel, setSourceLabel] = useState('CRM Contacts CSV');
  const [csvText, setCsvText] = useState(
    'firstName,lastName,email,phone,company,leadSource\nNgozi,Eze,ngozi.eze@example.com,+2348091112233,Eze Holdings,Referral\nIbrahim,Musa,ibrahim.musa@example.com,+2348094445566,Savannah Trade,Website'
  );
  const [importingCsv, setImportingCsv] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);

  // Read-only Supabase-to-Supabase connector state (held in memory only, never persisted)
  const [sourceUrl, setSourceUrl] = useState('');
  const [readOnlyKey, setReadOnlyKey] = useState('');
  const [sourceTable, setSourceTable] = useState('contacts');
  const [inspecting, setInspecting] = useState(false);
  const [executingSupa, setExecutingSupa] = useState(false);
  const [supaError, setSupaError] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<{
    host: string;
    table: string;
    columns: string[];
    previewRows: Record<string, unknown>[];
  } | null>(null);

  const importJobs = workspace?.importJobs || [];
  const parsedPreview = parseSimpleCsv(csvText);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSourceLabel(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setCsvText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleRunCsvImport = async (e: React.FormEvent) => {
    e.preventDefault();
    setCsvError(null);
    if (parsedPreview.length === 0) {
      setCsvError('Provide a CSV header row and at least one data row.');
      return;
    }
    setImportingCsv(true);
    try {
      const job = await apiRequest<DataImportJob>('/api/imports/csv', {
        method: 'POST',
        body: JSON.stringify({
          destinationOrgId,
          targetTable: 'contacts',
          behavior,
          sourceLabel,
          rows: parsedPreview,
        }),
      });
      await refreshWorkspace();
      showToast(
        `Imported ${job.insertedRows ?? 0} contacts (${job.skippedDuplicates ?? 0} duplicates skipped); ${job.failedRows ?? 0} rows need attention.`
      );
    } catch (err: any) {
      setCsvError(err?.message || 'CSV import failed.');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleInspectSupabase = async (e: React.FormEvent) => {
    e.preventDefault();
    setSupaError(null);
    setPreviewData(null);
    setInspecting(true);
    try {
      const res = await apiRequest<{
        connected: boolean;
        host: string;
        table: string;
        columns: string[];
        previewRows: Record<string, unknown>[];
      }>('/api/imports/supabase/inspect', {
        method: 'POST',
        body: JSON.stringify({ sourceUrl, readOnlyKey, sourceTable }),
      });
      setPreviewData(res);
      showToast(`Connected read-only to ${res.host} (${res.table}).`);
    } catch (err: any) {
      setSupaError(err?.message || 'Unable to inspect source Supabase project.');
    } finally {
      setInspecting(false);
    }
  };

  const handleExecuteSupabaseImport = async () => {
    setSupaError(null);
    setExecutingSupa(true);
    try {
      const job = await apiRequest<DataImportJob>('/api/imports/supabase/execute', {
        method: 'POST',
        body: JSON.stringify({
          sourceUrl,
          readOnlyKey,
          sourceTable,
          destinationOrgId,
          behavior,
        }),
      });
      await refreshWorkspace();
      showToast(
        `Read-only Supabase copy complete: ${job.insertedRows} imported, ${job.skippedDuplicates} duplicates skipped.`
      );
    } catch (err: any) {
      setSupaError(err?.message || 'Supabase migration failed.');
    } finally {
      setExecutingSupa(false);
    }
  };

  const totalImported = importJobs.reduce((s, j) => s + j.insertedRows, 0);
  const totalSkipped = importJobs.reduce((s, j) => s + j.skippedDuplicates, 0);

  return (
    <div>
      <PageHeader
        eyebrow="Non-Destructive Data Ingestion"
        title="Data import & migration centre"
        subtitle="Safely import CSV files or copy read-only records from an existing DSP Academy Supabase project into an isolated DSP SMART workspace."
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <StatCard
          label="Import jobs"
          value={importJobs.length}
          detail="Provenance audit logged"
          icon={<Database className="w-4 h-4" />}
        />
        <StatCard
          label="Rows imported"
          value={totalImported}
          detail="Tagged with source_record_id"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Duplicates prevented"
          value={totalSkipped}
          detail="Idempotent re-run protection"
          icon={<ShieldCheck className="w-4 h-4" />}
        />
      </div>

      {/* Mode Selector */}
      <div className="inline-flex rounded-lg border border-[#e6ece8] bg-white p-1 mb-4">
        <button
          onClick={() => setTab('csv')}
          className={`px-4 py-2 rounded-md text-xs font-bold cursor-pointer ${
            tab === 'csv' ? 'bg-[#16834b] text-white' : 'text-[#52635a]'
          }`}
        >
          CSV / File Importer
        </button>
        <button
          onClick={() => setTab('supabase')}
          className={`px-4 py-2 rounded-md text-xs font-bold cursor-pointer ${
            tab === 'supabase' ? 'bg-[#16834b] text-white' : 'text-[#52635a]'
          }`}
        >
          Read-Only Supabase Source Connector
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-4 mb-5">
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          {/* Common Target Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-4 mb-4 border-b border-[#eff3f0]">
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Destination workspace
              </label>
              <select
                value={destinationOrgId}
                onChange={(e) => setDestinationOrgId(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                {organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                Duplicate handling
              </label>
              <select
                value={behavior}
                onChange={(e) => setBehavior(e.target.value as any)}
                className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none"
              >
                <option value="skip_duplicates">Skip duplicates (Recommended)</option>
                <option value="update_matched">Update matched contacts</option>
                <option value="insert_new">Insert new only</option>
              </select>
            </div>
          </div>

          {tab === 'csv' ? (
            <form onSubmit={handleRunCsvImport} className="space-y-3">
              {csvError && (
                <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
                  {csvError}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-bold text-[#69776e]">
                  Upload CSV file or paste rows below
                </label>
                <label className="px-3 py-1.5 rounded-lg border border-[#e6ece8] bg-[#fafcfb] hover:bg-[#eaf5ee] text-xs font-semibold text-[#15221b] inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#16834b]" />
                  Choose CSV
                  <input type="file" accept=".csv,text/csv" onChange={handleFileUpload} className="hidden" />
                </label>
              </div>
              <textarea
                rows={6}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full border border-[#e6ece8] rounded-lg p-3 text-xs font-mono-num outline-none focus:border-[#16834b]"
              />
              <div className="flex items-center justify-between pt-2">
                <span className="text-[11px] text-[#718078] tabular-nums">
                  Parsed preview: <strong>{parsedPreview.length}</strong> rows detected
                </span>
                <button
                  type="submit"
                  disabled={importingCsv}
                  className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                >
                  {importingCsv ? 'Importing...' : 'Run idempotent import'}
                </button>
              </div>
            </form>
          ) : !user?.isPlatformSuperAdmin ? (
            <div className="p-6 text-center bg-[#f8faf8] rounded-lg border border-[#e6ece8]">
              <AlertCircle className="w-7 h-7 text-[#a96a12] mx-auto mb-2" />
              <h4 className="text-xs font-bold text-[#15221b] m-0">
                Platform administrator authorization required
              </h4>
              <p className="text-[11px] text-[#718078] mt-1 m-0">
                External Supabase-to-Supabase source inspection is restricted to platform administrators.
              </p>
            </div>
          ) : (
            <form onSubmit={handleInspectSupabase} className="space-y-3">
              <div className="p-2.5 rounded-lg bg-[#f5f9f6] border border-dashed border-[#cddbd1] text-[11px] text-[#52635a]">
                Read-only protection: This connector validates HTTPS `*.supabase.co` hosts, performs `SELECT` reads only, never alters the source project, and never persists or returns your source key.
              </div>
              {supaError && (
                <div className="p-2.5 rounded-lg bg-[#fff0f0] border border-[#f5c2c2] text-[#b34848] text-xs">
                  {supaError}
                </div>
              )}
              <div>
                <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                  Source Supabase Project URL
                </label>
                <input
                  required
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://xxxxxxxxxxxx.supabase.co"
                  className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Source Read-Only Key
                  </label>
                  <input
                    required
                    type="password"
                    value={readOnlyKey}
                    onChange={(e) => setReadOnlyKey(e.target.value)}
                    placeholder="Read-only API credential"
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-[#69776e] mb-1">
                    Source table
                  </label>
                  <input
                    required
                    value={sourceTable}
                    onChange={(e) => setSourceTable(e.target.value)}
                    placeholder="leads or contacts"
                    className="w-full border border-[#e6ece8] rounded-lg px-3 py-2 text-xs outline-none focus:border-[#16834b]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="submit"
                  disabled={inspecting}
                  className="px-4 py-2 rounded-lg border border-[#e6ece8] bg-white hover:bg-[#f5f8f6] text-xs font-bold text-[#15221b] cursor-pointer disabled:opacity-60"
                >
                  {inspecting ? 'Inspecting...' : 'Inspect & preview source'}
                </button>
                {previewData && (
                  <button
                    type="button"
                    disabled={executingSupa}
                    onClick={handleExecuteSupabaseImport}
                    className="px-4 py-2 rounded-lg bg-[#16834b] hover:bg-[#116d3e] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                  >
                    {executingSupa ? 'Copying...' : 'Copy into DSP SMART'}
                  </button>
                )}
              </div>

              {previewData && (
                <div className="mt-3 p-3 rounded-lg bg-[#f8faf8] border border-[#e6ece8]">
                  <div className="flex items-center justify-between mb-2 text-xs">
                    <strong>
                      Preview: {previewData.host}.{previewData.table}
                    </strong>
                    <StatusLabel
                      label={`${previewData.previewRows.length} sample rows`}
                      tone="success"
                    />
                  </div>
                  <div className="text-[11px] text-[#52635a] font-mono-num overflow-x-auto">
                    Columns: {previewData.columns.join(', ') || 'No rows found'}
                  </div>
                </div>
              )}
            </form>
          )}
        </div>

        {/* Import History */}
        <div className="bg-white border border-[#e6ece8] rounded-[13px] p-4 shadow-[0_10px_35px_rgba(23,49,34,0.04)]">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-[14px] font-bold text-[#15221b] m-0">Import job history</h3>
            <StatusLabel label="Audit trail" tone="neutral" />
          </div>
          {importJobs.length === 0 ? (
            <p className="text-xs text-[#718078] py-4">No import jobs recorded yet.</p>
          ) : (
            <div className="divide-y divide-[#eff3f0]">
              {importJobs.map((job) => (
                <div key={job.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <strong className="text-xs text-[#15221b] block truncate">
                      {job.sourceLabel}
                    </strong>
                    <span className="text-[11px] text-[#718078] tabular-nums">
                      {job.insertedRows} inserted · {job.skippedDuplicates} skipped ·{' '}
                      {job.failedRows} failed
                    </span>
                  </div>
                  <StatusLabel label={job.status} tone="success" />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
