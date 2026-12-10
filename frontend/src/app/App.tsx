import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes } from "react-router-dom";

import { ToastProvider } from "@/components/ui/toast";
import { AnnouncementsAdminPage } from "@/features/announcements/AnnouncementsAdminPage";
import { AuditPage } from "@/features/audit/AuditPage";
import { LoginPage } from "@/features/auth/LoginPage";
import { DashboardPage } from "@/features/dashboard/DashboardPage";
import { ProjectPage } from "@/features/projects/ProjectPage";
import { ProjectsAdminPage } from "@/features/projects/ProjectsAdminPage";
import { NotFoundPage } from "@/features/NotFoundPage";
import { ProfilePage } from "@/features/profile/ProfilePage";
import { ChatPage } from "@/features/chat/ChatPage";
import { DeliveriesPage } from "@/features/deliveries/DeliveriesPage";
import { FinancePage } from "@/features/finance/FinancePage";
import { ToolsRoute } from "@/features/tools/ToolsPage";
import { TaskDetailPage } from "@/features/tasks/TaskDetailPage";
import { TasksPage } from "@/features/tasks/TasksPage";
import { UsersPage } from "@/features/users/UsersPage";
import { ApiError } from "@/lib/api";

import { AuthProvider, RequireAuth, RequirePermission } from "./auth";
import { Layout } from "./Layout";
import { RealtimeProvider } from "./realtime";
import { ThemeSync } from "./theme";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
    },
  },
});

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <AuthProvider>
            <ThemeSync />
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                element={
                  <RequireAuth>
                    <RealtimeProvider>
                      <Layout />
                    </RealtimeProvider>
                  </RequireAuth>
                }
              >
                <Route index element={<DashboardPage />} />
                <Route path="tasks" element={<TasksPage />} />
                <Route path="tasks/:id" element={<TaskDetailPage />} />
                <Route path="chat" element={<ChatPage />} />
                <Route path="chat/:id" element={<ChatPage />} />
                <Route path="projects/:id" element={<ProjectPage />} />
                <Route path="tools" element={<ToolsRoute />} />
                <Route path="deliveries" element={<DeliveriesPage />} />
                <Route path="finance" element={<FinancePage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route path="admin/users" element={<RequirePermission code="user.manage"><UsersPage /></RequirePermission>} />
                <Route path="admin/projects" element={<RequirePermission code="project.manage"><ProjectsAdminPage /></RequirePermission>} />
                <Route path="admin/announcements" element={<RequirePermission code="announcement.manage"><AnnouncementsAdminPage /></RequirePermission>} />
                <Route path="admin/audit" element={<RequirePermission code="audit.view"><AuditPage /></RequirePermission>} />
                <Route path="*" element={<NotFoundPage />} />
              </Route>
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
