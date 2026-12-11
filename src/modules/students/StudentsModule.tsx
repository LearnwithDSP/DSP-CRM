import React from 'react';
import { GraduationCap, Users, CheckCircle2, CreditCard } from 'lucide-react';
import { useApp } from '../../contexts/AppContext';
import { formatMoneyMinor } from '../../services/apiClient';
import { PageHeader, StatCard, StatusLabel, EmptyState } from '../../components/ui/DataPrimitives';

export const StudentsModule: React.FC = () => {
  const { workspace, activeOrganization } = useApp();

  const students = workspace?.students || [];
  const activeCount = students.filter((s) => s.status === 'active').length;
  const avgProgress =
    students.length > 0
      ? Math.round(students.reduce((s, st) => s + st.progressPercent, 0) / students.length)
      : 0;
  const totalTuitionMinor = students.reduce((s, st) => s + st.amountPaidMinor, 0);

  return (
    <div>
      <PageHeader
        eyebrow={`Entitlement Module · ${activeOrganization?.name || 'DSP Academy'}`}
        title="Students & coaching"
        subtitle="Track enrolled cohorts, coach assignments, attendance signals, and tuition fulfillment."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard
          label="Enrolled students"
          value={students.length}
          detail={`${activeCount} actively progressing`}
          icon={<GraduationCap className="w-4 h-4" />}
        />
        <StatCard
          label="Average progress"
          value={`${avgProgress}%`}
          detail="Curriculum milestones"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label="Active coaches"
          value={new Set(students.map((s) => s.coachName)).size}
          detail="Assigned accountability leads"
          icon={<Users className="w-4 h-4" />}
        />
        <StatCard
          label="Tuition collected"
          value={formatMoneyMinor(totalTuitionMinor)}
          detail="Verified student enrollments"
          icon={<CreditCard className="w-4 h-4" />}
        />
      </div>

      {students.length === 0 ? (
        <EmptyState
          title="No student enrollments in this workspace"
          description="The Students & Coaching module is active for internal education and academy workspaces."
        />
      ) : (
        <div className="bg-white border border-[#e6ece8] rounded-[11px] overflow-x-auto">
          <table className="w-full border-collapse min-w-[740px]">
            <thead>
              <tr className="bg-[#f8faf8] text-[#77847c] text-[10px] uppercase tracking-[0.08em]">
                <th className="text-left px-4 py-3 font-extrabold">Student</th>
                <th className="text-left px-4 py-3 font-extrabold">Program & cohort</th>
                <th className="text-left px-4 py-3 font-extrabold">Coach</th>
                <th className="text-left px-4 py-3 font-extrabold">Progress</th>
                <th className="text-left px-4 py-3 font-extrabold">Attendance</th>
                <th className="text-left px-4 py-3 font-extrabold">Paid</th>
                <th className="text-left px-4 py-3 font-extrabold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf1ee] text-xs">
              {students.map((st) => (
                <tr key={st.id} className="hover:bg-[#fbfdfb]">
                  <td className="px-4 py-3">
                    <strong className="text-[#15221b] block">{st.studentName}</strong>
                    <span className="text-[11px] text-[#718078]">{st.email}</span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-[#15221b] font-medium block">{st.programTitle}</span>
                    <span className="text-[11px] text-[#718078]">{st.cohort}</span>
                  </td>
                  <td className="px-4 py-3 text-[#52635a]">{st.coachName}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <div className="w-20 h-1.5 bg-[#edf1ee] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#16834b] rounded-full"
                          style={{ width: `${st.progressPercent}%` }}
                        />
                      </div>
                      <span className="font-mono-num tabular-nums font-semibold">
                        {st.progressPercent}%
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums text-[#33453a]">
                    {st.attendancePercent}%
                  </td>
                  <td className="px-4 py-3 font-mono-num tabular-nums font-bold text-[#15221b]">
                    {formatMoneyMinor(st.amountPaidMinor)}
                  </td>
                  <td className="px-4 py-3">
                    <StatusLabel
                      label={st.status}
                      tone={
                        st.status === 'active' || st.status === 'completed'
                          ? 'success'
                          : st.status === 'onboarding'
                          ? 'warning'
                          : 'neutral'
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
