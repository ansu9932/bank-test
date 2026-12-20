// Preserve only existing dashboard screens when an external banking shortcut needs sign-in.
// Drop query strings, fragments and arbitrary redirects, even if history.state was edited.
const pages = new Set([
  '/dashboard/loans', '/dashboard/loans/apply',
  '/dashboard', '/dashboard/transactions', '/dashboard/transfer', '/dashboard/deposit',
  '/dashboard/beneficiaries', '/dashboard/cards', '/dashboard/statement', '/dashboard/analytics',
  '/dashboard/profile', '/dashboard/security', '/dashboard/support',
]);
export const dashboardDestination = path => pages.has(path) ? path : '/dashboard';
