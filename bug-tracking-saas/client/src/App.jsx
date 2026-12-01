import { Routes, Route, Navigate } from 'react-router-dom'
import { useAuth } from './context/AuthContext'

// Layouts
import AppLayout from './layouts/AppLayout'
import AuthLayout from './layouts/AuthLayout'

// Auth Pages
import LoginPage from './pages/auth/LoginPage'
import RegisterPage from './pages/auth/RegisterPage'
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage'
import ResetPasswordPage from './pages/auth/ResetPasswordPage'
import AcceptInvitePage from './pages/auth/AcceptInvitePage'

// App Pages
import DashboardPage from './pages/DashboardPage'
import ProjectsPage from './pages/projects/ProjectsPage'
import ProjectDetailPage from './pages/projects/ProjectDetailPage'
import ProjectBoardPage from './pages/projects/ProjectBoardPage'
import ProjectBacklogPage from './pages/projects/ProjectBacklogPage'
import ProjectSettingsPage from './pages/projects/ProjectSettingsPage'
import IssuesPage from './pages/issues/IssuesPage'
import IssueDetailPage from './pages/issues/IssueDetailPage'
import CreateIssuePage from './pages/issues/CreateIssuePage'
import SprintsPage from './pages/sprints/SprintsPage'
import SprintDetailPage from './pages/sprints/SprintDetailPage'
import TestPlansPage from './pages/testing/TestPlansPage'
import TestPlanDetailPage from './pages/testing/TestPlanDetailPage'
import TestCasesPage from './pages/testing/TestCasesPage'
import TestRunsPage from './pages/testing/TestRunsPage'
import ReportsPage from './pages/reports/ReportsPage'
import TeamMembersPage from './pages/org/TeamMembersPage'
import OrgSettingsPage from './pages/org/OrgSettingsPage'
import BillingPage from './pages/billing/BillingPage'
import AuditLogsPage from './pages/admin/AuditLogsPage'
import AdminDashboardPage from './pages/admin/AdminDashboardPage'
import NotificationsPage from './pages/NotificationsPage'
import NotFoundPage from './pages/NotFoundPage'
import KnowledgePage from './pages/knowledge/KnowledgePage'
import IntegrationsPage from './pages/integrations/IntegrationsPage'
import ReleasesPage from './pages/releases/ReleasesPage'
import ReleaseDetailPage from './pages/releases/ReleaseDetailPage'
import ProfilePage from './pages/ProfilePage'
import SettingsPage from './pages/SettingsPage'
import CustomerPortalPage from './pages/portal/CustomerPortalPage'

// Automated Testing Lab Pages
import LabDashboardPage from './pages/lab/LabDashboardPage'
import LabUrlTestPage from './pages/lab/LabUrlTestPage'
import LabZipTestPage from './pages/lab/LabZipTestPage'
import LabJobDetailPage from './pages/lab/LabJobDetailPage'
import LabJobsListPage from './pages/lab/LabJobsListPage'
import LabReportsPage from './pages/lab/LabReportsPage'
import LabHealthPage from './pages/lab/LabHealthPage'
import LabInnovationPage from './pages/lab/LabInnovationPage'

const ProtectedRoute = ({ children }) => {
  const { isAuthenticated, isLoading } = useAuth()
  if (isLoading) return <div className="flex items-center justify-center h-screen"><div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-500" /></div>
  if (!isAuthenticated) return <Navigate to="/login" replace />
  return children
}

const PublicRoute = ({ children }) => {
  const { isAuthenticated, isLoading } = useAuth()
  if (isLoading) return null
  if (isAuthenticated) return <Navigate to="/" replace />
  return children
}

const SuperAdminRoute = ({ children }) => {
  const { user } = useAuth()
  if (user?.role !== 'super_admin') return <Navigate to="/" replace />
  return children
}

export default function App() {
  return (
    <Routes>
      {/* Public Auth Routes */}
      <Route element={<AuthLayout />}>
        <Route path="/login" element={<PublicRoute><LoginPage /></PublicRoute>} />
        <Route path="/register" element={<PublicRoute><RegisterPage /></PublicRoute>} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
        <Route path="/accept-invite/:token" element={<AcceptInvitePage />} />
      </Route>

      {/* Public Customer Bug Intake Portal (M15) */}
      <Route path="/portal" element={<CustomerPortalPage />} />
      <Route path="/portal/:orgSlug" element={<CustomerPortalPage />} />
      <Route path="/portal/:orgSlug/status" element={<CustomerPortalPage />} />

      {/* Protected App Routes */}
      <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />

        {/* Projects */}
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/new" element={<Navigate to="/projects?create=true" replace />} />
        <Route path="/projects/:id" element={<ProjectDetailPage />} />
        <Route path="/projects/:id/board" element={<ProjectBoardPage />} />
        <Route path="/projects/:id/backlog" element={<ProjectBacklogPage />} />
        <Route path="/projects/:id/settings" element={<ProjectSettingsPage />} />

        {/* Issues */}
        <Route path="/issues" element={<IssuesPage />} />
        <Route path="/issues/new" element={<CreateIssuePage />} />
        <Route path="/issues/:id" element={<IssueDetailPage />} />

        {/* Sprints */}
        <Route path="/sprints" element={<SprintsPage />} />
        <Route path="/sprints/:id" element={<SprintDetailPage />} />

        {/* Testing */}
        <Route path="/test-plans" element={<TestPlansPage />} />
        <Route path="/test-plans/new" element={<Navigate to="/test-plans?create=true" replace />} />
        <Route path="/test-plans/:id" element={<TestPlanDetailPage />} />
        <Route path="/test-cases" element={<TestCasesPage />} />
        <Route path="/test-runs" element={<TestRunsPage />} />

        {/* Automated Testing Lab */}
        <Route path="/lab" element={<LabDashboardPage />} />
        <Route path="/lab/url-test" element={<LabUrlTestPage />} />
        <Route path="/lab/zip-test" element={<LabZipTestPage />} />
        <Route path="/lab/jobs" element={<LabJobsListPage />} />
        <Route path="/lab/jobs/:jobId" element={<LabJobDetailPage />} />
        <Route path="/lab/reports" element={<LabReportsPage />} />
        <Route path="/lab/health" element={<LabHealthPage />} />
        <Route path="/lab/innovation" element={<LabInnovationPage />} />

        {/* Releases */}
        <Route path="/releases" element={<ReleasesPage />} />
        <Route path="/releases/:id" element={<ReleaseDetailPage />} />

        {/* Reports */}
        <Route path="/reports" element={<ReportsPage />} />

        {/* Knowledge */}
        <Route path="/knowledge" element={<KnowledgePage />} />

        {/* Integrations */}
        <Route path="/integrations" element={<IntegrationsPage />} />

        {/* Profile & Settings */}
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/settings" element={<SettingsPage />} />

        {/* Organization */}
        <Route path="/org/members" element={<TeamMembersPage />} />
        <Route path="/org/settings" element={<OrgSettingsPage />} />
        <Route path="/billing" element={<BillingPage />} />
        <Route path="/audit-logs" element={<AuditLogsPage />} />

        {/* Super Admin */}
        <Route path="/admin" element={<SuperAdminRoute><AdminDashboardPage /></SuperAdminRoute>} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

