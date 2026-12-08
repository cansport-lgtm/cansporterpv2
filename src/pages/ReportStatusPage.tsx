import { Navigate } from "react-router-dom";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { SubmissionStatusCard } from "@/components/dashboard/SubmissionStatusCard";
import { useAuth } from "@/contexts/AuthContext";
import { canViewSubmissionStatus } from "@/lib/submissionStatus";

/** Daily report submission status on its own page, for super admins and the allow-listed login IDs. */
export default function ReportStatusPage() {
  const { user, hasRole } = useAuth();
  if (!canViewSubmissionStatus(user?.user_id, hasRole("super_admin"))) return <Navigate to="/" replace />;

  return (
    <ERPLayout>
      <div className="space-y-6 animate-fade-in">
        <SubmissionStatusCard />
      </div>
    </ERPLayout>
  );
}
