import { useNavigate } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { ERPLayout } from "@/components/layout/ERPLayout";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AdminOverviewTab } from "@/components/notifications/AdminOverviewTab";
import { AdminDeliveryLogTab } from "@/components/notifications/AdminDeliveryLogTab";
import { AdminBroadcastTab } from "@/components/notifications/AdminBroadcastTab";
import { AdminModulesTab } from "@/components/notifications/AdminModulesTab";
import { AdminRetentionTab } from "@/components/notifications/AdminRetentionTab";

export default function NotificationAdminPage() {
  const navigate = useNavigate();
  return (
    <ERPLayout>
      <div className="space-y-5">
        <PageHeader title="Notification admin" description="Broadcast, monitor delivery and set defaults" icon={ShieldCheck}>
          <Button variant="outline" size="sm" onClick={() => navigate("/notifications")}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to inbox
          </Button>
        </PageHeader>

        <Tabs defaultValue="overview" className="space-y-4">
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="log">Delivery log</TabsTrigger>
            <TabsTrigger value="broadcast">Broadcast</TabsTrigger>
            <TabsTrigger value="modules">Module defaults</TabsTrigger>
            <TabsTrigger value="retention">Retention</TabsTrigger>
          </TabsList>
          <TabsContent value="overview"><AdminOverviewTab /></TabsContent>
          <TabsContent value="log"><AdminDeliveryLogTab /></TabsContent>
          <TabsContent value="broadcast"><AdminBroadcastTab /></TabsContent>
          <TabsContent value="modules"><AdminModulesTab /></TabsContent>
          <TabsContent value="retention"><AdminRetentionTab /></TabsContent>
        </Tabs>
      </div>
    </ERPLayout>
  );
}
