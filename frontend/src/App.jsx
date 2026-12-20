import React, { useEffect, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { dashboardDestination } from './services/dashboardDestination';
import { Toaster } from 'react-hot-toast';
import { useSelector, useDispatch } from 'react-redux';
import { getMe } from './store/slices/authSlice';

import PageLoader from './components/common/PageLoader';
// Website theme switcher — auto day/night (light by day, dark from 7 PM)
import ThemeToggle from './components/common/ThemeToggle';
// AVA — floating bank chatbot, available on every page (hidden on /admin)
import AvaChatWidget from './components/chatbot/AvaChatWidget';
// Native APK only: on-launch version check + update dialog (renders null on web)
import UpdateCheck from './components/native/UpdateCheck';
import appStorage from './services/appStorage';

// Auth pages
import LoginPage from './pages/auth/LoginPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';

// Public marketing site (lazy-loaded for fast initial paint)
import PublicLayout from './components/public/PublicLayout';
const HomePage = lazy(() => import('./pages/public/HomePage'));
const AccountsPage = lazy(() => import('./pages/public/AccountsPage'));
const CardsPublicPage = lazy(() => import('./pages/public/CardsPage'));
const LoansPage = lazy(() => import('./pages/public/LoansPage'));
const CustomerLoans = lazy(() => import('./loans/CustomerLoans'));
const AdminLoans = lazy(() => import('./loans/AdminLoans'));
const InvestmentsPage = lazy(() => import('./pages/public/InvestmentsPage'));
const PaymentsPage = lazy(() => import('./pages/public/PaymentsPage'));
const AboutPage = lazy(() => import('./pages/public/AboutPage'));
const ContactPage = lazy(() => import('./pages/public/ContactPage'));
const CareersPage = lazy(() => import('./pages/public/CareersPage'));
const PressPage = lazy(() => import('./pages/public/PressPage'));
const PrivacyPolicyPage = lazy(() => import('./pages/public/PrivacyPolicyPage'));
const TermsOfServicePage = lazy(() => import('./pages/public/TermsOfServicePage'));
const DownloadAppPage = lazy(() => import('./pages/public/DownloadAppPage'));
const AccountGuidePage = lazy(() => import('./pages/public/AccountGuidePage'));
// SWIFT email self-approval — public review page opened from the emailed link
const SwiftApprovalPage = lazy(() => import('./pages/public/SwiftApprovalPage'));

// Mobile app UI (/app/*) — the native APK's dedicated surface (lazy-loaded)
const MobileApp = lazy(() => import('./app/MobileApp'));

// Account opening flow (lazy-loaded — only fetched when these routes are hit)
import DashboardLayout from './components/layout/DashboardLayout';
import AdminLayout from './components/layout/AdminLayout';
import AdminDeviceGate from './components/AdminDeviceGate';
const AccountOpeningPage = lazy(() => import('./pages/account-opening/AccountOpeningPage'));
const VideoKYC = lazy(() => import('./pages/video-kyc/VideoKYC'));
const AccountSetupPage = lazy(() => import('./pages/account-opening/AccountSetupPage'));
const ActivateDepositPage = lazy(() => import('./pages/account-opening/ActivateDepositPage'));

// Dashboard (lazy-loaded — layout shell stays eager, page content is split)
const DashboardPage = lazy(() => import('./pages/dashboard/DashboardPage'));
const TransactionsPage = lazy(() => import('./pages/dashboard/TransactionsPage'));
const TransferPage = lazy(() => import('./pages/dashboard/TransferPage'));
const DepositFunds = lazy(() => import('./pages/dashboard/DepositFunds'));
const BeneficiariesPage = lazy(() => import('./pages/dashboard/BeneficiariesPage'));
const StatementPage = lazy(() => import('./pages/dashboard/StatementPage'));
const ProfilePage = lazy(() => import('./pages/dashboard/ProfilePage'));
const SecurityPage = lazy(() => import('./pages/dashboard/SecurityPage'));
const SupportPage = lazy(() => import('./pages/dashboard/SupportPage'));
const AnalyticsPage = lazy(() => import('./pages/dashboard/AnalyticsPage'));
const CardsPage = lazy(() => import('./pages/dashboard/CardsPage'));

// Admin (lazy-loaded — layout shell stays eager, page content is split)
const AdminLoginPage = lazy(() => import('./pages/admin/AdminLoginPage'));
const AdminDashboardPage = lazy(() => import('./pages/admin/AdminDashboardPage'));
const AdminUsersPage = lazy(() => import('./pages/admin/AdminUsersPage'));
const AdminOnboardingPage = lazy(() => import('./pages/admin/AdminOnboardingPage'));
const AdminActivationPaymentsPage = lazy(() => import('./pages/admin/AdminActivationPaymentsPage'));
const AdminDevicesPage = lazy(() => import('./pages/admin/AdminDevicesPage'));
const AdminUserDetailPage = lazy(() => import('./pages/admin/AdminUserDetailPage'));
const AdminKYCReviewPage = lazy(() => import('./pages/admin/AdminKYCReviewPage'));
const AdminTransactionsPage = lazy(() => import('./pages/admin/AdminTransactionsPage'));
const AdminNeftRequestsPage = lazy(() => import('./pages/admin/AdminNeftRequestsPage'));
const AdminSwiftRequestsPage = lazy(() => import('./pages/admin/AdminSwiftRequestsPage'));
const AdminAuditPage = lazy(() => import('./pages/admin/AdminAuditPage'));
const AdminTicketsPage = lazy(() => import('./pages/admin/AdminTicketsPage'));
const AdminApprovedCardsPage = lazy(() => import('./pages/admin/AdminApprovedCardsPage'));
const AdminSendEmailPage = lazy(() => import('./pages/admin/AdminSendEmailPage'));
const AdminMailHistoryPage = lazy(() => import('./pages/admin/AdminMailHistoryPage'));
const AdminWhatsAppPage = lazy(() => import('./pages/admin/AdminWhatsAppPage'));
const AdminSmsSettingsPage = lazy(() => import('./pages/admin/AdminSmsSettingsPage'));

// Wraps a lazy page element in a Suspense boundary with the shared loader.
const withSuspense = (element) => (
  <Suspense fallback={<PageLoader />}>{element}</Suspense>
);

// Guards
const PrivateRoute = ({ children }) => {
  const { isAuthenticated, user } = useSelector(s => s.auth);
  const { pathname } = useLocation();
  if (!isAuthenticated) return <Navigate to="/login" replace state={{ destination: dashboardDestination(pathname) }} />;
  if (user?.account_status === 'pending') return <Navigate to="/account-setup" replace />;
  return children;
};

const AdminRoute = ({ children }) => {
  const adminToken = appStorage.getItem('adminToken');
  if (!adminToken) return <Navigate to="/admin/login" replace />;
  return children;
};

const GuestRoute = ({ children }) => {
  const { isAuthenticated } = useSelector(s => s.auth);
  const { state } = useLocation();
  if (isAuthenticated) return <Navigate to={dashboardDestination(state?.destination)} replace />;
  return children;
};

export default function App() {
  const dispatch = useDispatch();
  const { isAuthenticated } = useSelector(s => s.auth);

  useEffect(() => {
    if (isAuthenticated) dispatch(getMe());
  }, []);

  return (
    <BrowserRouter>
      <UpdateCheck />
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#1e1e2e',
            color: '#fff',
            border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: '12px',
            fontSize: '14px',
          },
          success: { iconTheme: { primary: '#22c55e', secondary: '#1e1e2e' } },
          error:   { iconTheme: { primary: '#c8102e', secondary: '#1e1e2e' } },
        }}
      />

      <Routes>
        {/* Public marketing site (Navbar + Footer shell) */}
        <Route element={<PublicLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/accounts" element={<AccountsPage />} />
          <Route path="/cards" element={<CardsPublicPage />} />
          <Route path="/loans" element={<LoansPage />} />
          <Route path="/loans/apply" element={<LoansPage apply />} />
          <Route path="/investments" element={<InvestmentsPage />} />
          <Route path="/payments" element={<PaymentsPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          {/* Android app download — additive public page, no impact on web flows */}
          <Route path="/download" element={<DownloadAppPage />} />
          <Route path="/careers" element={<CareersPage />} />
          <Route path="/press" element={<PressPage />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/terms-of-service" element={<TermsOfServicePage />} />
        </Route>

        {/* Mobile app — completely separate UI surface (native APK boots here).
            Lazy-loaded: web visitors never download this bundle. */}
        <Route path="/app/*" element={withSuspense(<MobileApp />)} />

        {/* Auth */}
        <Route path="/login" element={<GuestRoute><LoginPage /></GuestRoute>} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        {/* Account Opening */}
        <Route path="/account-guide" element={withSuspense(<AccountGuidePage />)} />
        <Route path="/open-account" element={withSuspense(<AccountOpeningPage />)} />
        {/* Live production Video KYC — email secure links land here (?token=...) */}
        <Route path="/video-kyc" element={withSuspense(<VideoKYC />)} />
        {/* Public showcase / demo of the same vKYC wizard (no token = demo mode) */}
        <Route path="/cyber-kyc" element={withSuspense(<VideoKYC />)} />
        <Route path="/account-setup" element={withSuspense(<AccountSetupPage />)} />
        {/* Activation deposit (sandbox simulation) — emailed secure-token link */}
        <Route path="/activate-deposit" element={withSuspense(<ActivateDepositPage />)} />
        {/* SWIFT email self-approval — public review page (?token=…) + email OTP */}
        <Route path="/swift-approval" element={withSuspense(<SwiftApprovalPage />)} />

        {/* Dashboard */}
        <Route path="/dashboard" element={<PrivateRoute><DashboardLayout /></PrivateRoute>}>
          <Route index element={withSuspense(<DashboardPage />)} />
          <Route path="loans" element={withSuspense(<CustomerLoans />)} />
          <Route path="loans/apply" element={withSuspense(<CustomerLoans apply />)} />
          <Route path="transactions" element={withSuspense(<TransactionsPage />)} />
          <Route path="transfer" element={withSuspense(<TransferPage />)} />
          <Route path="deposit" element={withSuspense(<DepositFunds />)} />
          <Route path="beneficiaries" element={withSuspense(<BeneficiariesPage />)} />
          <Route path="cards" element={withSuspense(<CardsPage />)} />
          <Route path="statement" element={withSuspense(<StatementPage />)} />
          <Route path="analytics" element={withSuspense(<AnalyticsPage />)} />
          <Route path="profile" element={withSuspense(<ProfilePage />)} />
          <Route path="security" element={withSuspense(<SecurityPage />)} />
          <Route path="support" element={withSuspense(<SupportPage />)} />
        </Route>

        {/* Admin */}
        <Route path="/admin/login" element={<AdminDeviceGate>{withSuspense(<AdminLoginPage />)}</AdminDeviceGate>} />
        <Route path="/admin" element={<AdminDeviceGate><AdminRoute><AdminLayout /></AdminRoute></AdminDeviceGate>}>
          <Route index element={withSuspense(<AdminDashboardPage />)} />
          <Route path="loans" element={withSuspense(<AdminLoans />)} />
          <Route path="users" element={withSuspense(<AdminUsersPage />)} />
          <Route path="onboarding" element={withSuspense(<AdminOnboardingPage />)} />
          <Route path="activation-payments" element={withSuspense(<AdminActivationPaymentsPage />)} />
          <Route path="devices" element={withSuspense(<AdminDevicesPage />)} />
          <Route path="users/:id" element={withSuspense(<AdminUserDetailPage />)} />
          <Route path="kyc-review" element={withSuspense(<AdminKYCReviewPage />)} />
          <Route path="transactions" element={withSuspense(<AdminTransactionsPage />)} />
          {/* NEFT transfers awaiting admin approval (approve = complete, reject = refund) */}
          <Route path="neft-requests" element={withSuspense(<AdminNeftRequestsPage />)} />
          {/* SWIFT international transfers awaiting admin approval (demo/simulated) */}
          <Route path="swift-requests" element={withSuspense(<AdminSwiftRequestsPage />)} />
          {/* approved cards — sandbox allow-list for the activation-deposit simulator */}
          <Route path="approved-cards" element={withSuspense(<AdminApprovedCardsPage />)} />
          {/* audit — matches the /admin/audit path used in Sidebar and AdminLayout */}
          <Route path="audit" element={withSuspense(<AdminAuditPage />)} />
          {/* audit-logs — alias so old bookmarks still work */}
          <Route path="audit-logs" element={withSuspense(<AdminAuditPage />)} />
          <Route path="tickets" element={withSuspense(<AdminTicketsPage />)} />
          {/* Manual / broadcast email composer — send a message to one, many, or all users */}
          <Route path="send-email" element={withSuspense(<AdminSendEmailPage />)} />
          {/* Mail history — log of every manual email campaign sent from the panel */}
          <Route path="mail-history" element={withSuspense(<AdminMailHistoryPage />)} />
          <Route path="whatsapp" element={withSuspense(<AdminWhatsAppPage />)} />
          <Route path="sms-settings" element={withSuspense(<AdminSmsSettingsPage />)} />
        </Route>

        {/* 404 */}
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>

      {/* AVA chatbot — floating widget on every page (self-hides on /admin) */}
      <AvaChatWidget />

      {/* Theme switcher — auto day/night; self-hides on /app and /admin */}
      <ThemeToggle />
    </BrowserRouter>
  );
}
