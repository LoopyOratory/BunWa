import { lazy, Suspense } from "react"
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom"
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { AppSidebar } from "./components/app-sidebar"
import { ThemeProvider } from "./components/theme-provider"
import { AuthProvider, useAuth } from "./lib/auth"
import { LoginPage } from "./pages/login-page"
import { Toaster } from "@/components/ui/sonner"
import { ErrorBoundary } from "./components/ErrorBoundary"
import { Aurora } from "./components/dream"

// Keep the initial shell light: each page is fetched when its route is opened.
const DashboardPage = lazy(() => import("./pages/dashboard-page").then((m) => ({ default: m.DashboardPage })))
const WorkersPage = lazy(() => import("./pages/workers-page").then((m) => ({ default: m.WorkersPage })))
const SessionsPage = lazy(() => import("./pages/sessions-page").then((m) => ({ default: m.SessionsPage })))
const EventMonitorPage = lazy(() => import("./pages/event-monitor-page").then((m) => ({ default: m.EventMonitorPage })))
const ChatPage = lazy(() => import("./pages/chat-page").then((m) => ({ default: m.ChatPage })))
const AppsPage = lazy(() => import("./pages/apps-page").then((m) => ({ default: m.AppsPage })))
const TemplatesPage = lazy(() => import("./pages/templates-page").then((m) => ({ default: m.TemplatesPage })))
const LogsPage = lazy(() => import("./pages/logs-page").then((m) => ({ default: m.LogsPage })))
const AnalyticsPage = lazy(() => import("@/pages/analytics-page").then((m) => ({ default: m.AnalyticsPage })))
const AgentAnalyticsPage = lazy(() => import("@/pages/agent-analytics-page").then((m) => ({ default: m.AgentAnalyticsPage })))
const AgentsPage = lazy(() => import("@/pages/agents-page").then((m) => ({ default: m.AgentsPage })))
const ProfilesPage = lazy(() => import("@/pages/profiles-page").then((m) => ({ default: m.ProfilesPage })))
const MessageTesterPage = lazy(() => import("./pages/message-tester-page").then((m) => ({ default: m.MessageTesterPage })))
const InfrastructurePage = lazy(() => import("./pages/infrastructure-page").then((m) => ({ default: m.InfrastructurePage })))
const NotFoundPage = lazy(() => import("./pages/not-found-page").then((m) => ({ default: m.NotFoundPage })))
const DocsPage = lazy(() => import("./pages/docs-page").then((m) => ({ default: m.DocsPage })))

function RouteFallback() {
  return (
    <div className="mx-auto w-full max-w-screen-2xl px-6 py-10 text-sm text-muted-foreground" role="status">
      Loading…
    </div>
  )
}

function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <SidebarProvider defaultOpen={true}>
      {/* First tab stop on every page: jump past the whole sidebar rail. */}
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      {/* One continuous sky behind sidebar and content alike. */}
      <Aurora />
      <AppSidebar />
      <SidebarInset className="relative z-10 overflow-hidden">
        <div className="relative z-10 flex min-h-dvh flex-col">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  )
}

function AppRoutes() {
  const { isAuthenticated } = useAuth()

  if (!isAuthenticated) {
    return <Routes><Route path="*" element={<LoginPage />} /></Routes>
  }

  return (
    <DashboardLayout>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/sessions" element={<SessionsPage />} />
          <Route path="/sessions/:id/chat" element={<ChatPage />} />
          <Route path="/chat" element={<ChatPage />} />
          <Route path="/workers" element={<WorkersPage />} />
          <Route path="/apps" element={<AppsPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/messages" element={<MessageTesterPage />} />
          <Route path="/messages/:chatId" element={<MessageTesterPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/agent-analytics" element={<AgentAnalyticsPage />} />
          <Route path="/agents" element={<AgentsPage />} />
          <Route path="/profiles" element={<ProfilesPage />} />
          <Route path="/logs" element={<LogsPage />} />
          <Route path="/infrastructure" element={<InfrastructurePage />} />
          {/* Queue monitoring is not wired in this build (no job queue endpoint).
              Keep old bookmarks working by landing on the infrastructure page,
              which owns the queue configuration. */}
          <Route path="/queue" element={<Navigate to="/infrastructure" replace />} />
          <Route path="/events" element={<EventMonitorPage />} />
          {/* Written guide first; the raw Scalar reference stays one click away. */}
          <Route path="/docs" element={<DocsPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </DashboardLayout>
  )
}

function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AuthProvider>
          <TooltipProvider delayDuration={300}>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
            <Toaster richColors closeButton position="top-right" />
          </TooltipProvider>
        </AuthProvider>
      </ThemeProvider>
    </ErrorBoundary>
  )
}

export default App
