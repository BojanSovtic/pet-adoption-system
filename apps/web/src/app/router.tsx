import {
  createBrowserRouter,
  Navigate,
  Outlet,
  type RouteObject,
} from 'react-router-dom';

import { AboutPage } from './about-page';
import { AppShell } from './app-shell';
import { ContactPage } from './contact-page';
import { NotFoundPage } from './not-found-page';
import { PrivacyPage } from './privacy-page';
import { RouteErrorPage } from './route-error-page';
import { TermsPage } from './terms-page';
import { AdminLayout } from '../features/admin/components/admin-layout';
import { AdminApplicationsPage } from '../features/admin/pages/admin-applications-page';
import { AdminAuditPage } from '../features/admin/pages/admin-audit-page';
import { AdminDashboardPage } from '../features/admin/pages/admin-dashboard-page';
import { AdminPetsPage } from '../features/admin/pages/admin-pets-page';
import { AdminReportsPage } from '../features/admin/pages/admin-reports-page';
import { AdminUsersPage } from '../features/admin/pages/admin-users-page';
import { ApplicationsPage } from '../features/applications/pages/applications-page';
import { LoginPage } from '../features/auth/pages/login-page';
import { ConversationPage } from '../features/messages/pages/conversation-page';
import { ConversationsPage } from '../features/messages/pages/conversations-page';
import { RegisterPage } from '../features/auth/pages/register-page';
import { VerifyEmailPage } from '../features/auth/pages/verify-email-page';
import { ComparePetsPage } from '../features/pets/pages/compare-pets-page';
import { PetsPage } from '../features/pets/pages/pets-page';
import { PetDetailsPage } from '../features/pets/pages/pet-details-page';
import { MyPetsPage } from '../features/pets/pages/my-pets-page';
import { PetFormPage } from '../features/pets/pages/pet-form-page';
import { UserProfilePage } from '../features/users/pages/user-profile-page';

const AppLayout = () => {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
};

// Exported separately so tests can mount the same routes in a memory router.
// Two error boundaries: the inner one keeps the header usable when a page
// fails; the outer one catches failures in the shell itself.
export const routes: RouteObject[] = [
  {
    element: <AppLayout />,
    errorElement: <RouteErrorPage fullPage />,
    children: [
      {
        errorElement: <RouteErrorPage />,
        children: [
          {
            index: true,
            element: <Navigate to="/pets" replace />,
          },
          {
            path: '/pets',
            element: <PetsPage />,
          },
          { path: '/pets/:id', element: <PetDetailsPage /> },
          { path: '/compare', element: <ComparePetsPage /> },
          {
            path: '/pets/new',
            element: <PetFormPage />,
          },
          {
            path: '/pets/:id/edit',
            element: <PetFormPage />,
          },
          { path: '/my-pets', element: <MyPetsPage /> },
          { path: '/applications', element: <ApplicationsPage /> },
          { path: '/messages', element: <ConversationsPage /> },
          { path: '/messages/:id', element: <ConversationPage /> },
          { path: '/users/:id', element: <UserProfilePage /> },
          {
            // AdminLayout checks the role; the API enforces it on every request.
            path: '/admin',
            element: <AdminLayout />,
            children: [
              { index: true, element: <AdminDashboardPage /> },
              { path: 'users', element: <AdminUsersPage /> },
              { path: 'pets', element: <AdminPetsPage /> },
              { path: 'applications', element: <AdminApplicationsPage /> },
              { path: 'reports', element: <AdminReportsPage /> },
              { path: 'audit', element: <AdminAuditPage /> },
            ],
          },
          { path: '/login', element: <LoginPage /> },
          { path: '/register', element: <RegisterPage /> },
          // The link in the confirmation email (the API builds it).
          { path: '/verify-email', element: <VerifyEmailPage /> },
          { path: '/about', element: <AboutPage /> },
          { path: '/terms', element: <TermsPage /> },
          { path: '/privacy', element: <PrivacyPage /> },
          { path: '/contact', element: <ContactPage /> },
          {
            path: '*',
            element: <NotFoundPage />,
          },
        ],
      },
    ],
  },
];

export const router: ReturnType<typeof createBrowserRouter> =
  createBrowserRouter(routes);
