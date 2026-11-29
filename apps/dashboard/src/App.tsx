import { lazy, Suspense, useEffect } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AppLayout } from "@/layouts/AppLayout";
import { LoginPage } from "@/pages/LoginPage";
import { Spinner } from "@/components/ui";
import { api, setUnauthorizedHandler } from "@/services/api";
import { useAuth, type CurrentUser } from "@/stores";
import { useRealtimeSocket } from "@/hooks/useRealtime";

// Lazy loading từng trang (giảm tải lần đầu trên máy cấu hình thấp)
const OverviewPage = lazy(() => import("@/pages/OverviewPage"));
const MessagesPage = lazy(() => import("@/pages/MessagesPage"));
const AccountsPage = lazy(() => import("@/pages/AccountsPage"));
const ContactsPage = lazy(() => import("@/pages/ContactsPage"));
const GroupsPage = lazy(() => import("@/pages/GroupsPage"));
const BotControlPage = lazy(() => import("@/pages/BotControlPage"));
const AiAssistantPage = lazy(() => import("@/pages/AiAssistantPage"));
const PersonasPage = lazy(() => import("@/pages/PersonasPage"));
const KnowledgePage = lazy(() => import("@/pages/KnowledgePage"));
const MemoryPage = lazy(() => import("@/pages/MemoryPage"));
const AutomationPage = lazy(() => import("@/pages/AutomationPage"));
const GuardianPage = lazy(() => import("@/pages/GuardianPage"));
const ToolkitPage = lazy(() => import("@/pages/ToolkitPage"));
const HelpPage = lazy(() => import("@/pages/HelpPage"));
const ApprovalsPage = lazy(() => import("@/pages/ApprovalsPage"));
const LogsPage = lazy(() => import("@/pages/LogsPage"));
const StatsPage = lazy(() => import("@/pages/StatsPage"));
const AiSettingsPage = lazy(() => import("@/pages/AiSettingsPage"));
const SystemSettingsPage = lazy(() => import("@/pages/SystemSettingsPage"));

const Fallback = () => (
  <div className="flex h-full items-center justify-center">
    <Spinner className="size-6" />
  </div>
);

export function App() {
  const { user, checked, setUser } = useAuth();
  const navigate = useNavigate();

  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api.get<{ user: CurrentUser }>("/api/auth/me"),
    retry: false,
  });
  useEffect(() => {
    if (me.isSuccess) setUser(me.data.user);
    if (me.isError) setUser(null);
  }, [me.isSuccess, me.isError, me.data, setUser]);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      navigate("/login");
    });
  }, [navigate, setUser]);

  useRealtimeSocket(!!user);

  if (!checked) return <Fallback />;
  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }
  return (
    <Routes>
      <Route element={<AppLayout />}>
        {[
          ["/", OverviewPage],
          ["/messages", MessagesPage],
          ["/messages/:id", MessagesPage],
          ["/accounts", AccountsPage],
          ["/contacts", ContactsPage],
          ["/groups", GroupsPage],
          ["/bot", BotControlPage],
          ["/assistant", AiAssistantPage],
          ["/personas", PersonasPage],
          ["/knowledge", KnowledgePage],
          ["/memory", MemoryPage],
          ["/automation", AutomationPage],
          ["/guardian", GuardianPage],
          ["/toolkit", ToolkitPage],
          ["/help", HelpPage],
          ["/approvals", ApprovalsPage],
          ["/logs", LogsPage],
          ["/stats", StatsPage],
          ["/ai-settings", AiSettingsPage],
          ["/settings", SystemSettingsPage],
        ].map(([path, Comp]) => {
          const C = Comp as React.ComponentType;
          return (
            <Route
              key={path as string}
              path={path as string}
              element={
                <Suspense fallback={<Fallback />}>
                  <C />
                </Suspense>
              }
            />
          );
        })}
        <Route path="/login" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
