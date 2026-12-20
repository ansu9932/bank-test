import { animate } from 'animejs';
import { isAdminPhone, phoneMessage } from '../../services/adminPhone';
import React, { useEffect, useRef } from 'react';
import { Outlet, NavLink, useNavigate, useLocation } from 'react-router-dom';
import './adminResponsive.css';
import AdminUpdate from './AdminUpdate';
import {
  RiDashboardLine, RiGroupLine, RiExchangeLine,
  RiFileShield2Line, RiCustomerService2Line,
  RiLogoutBoxLine, RiBankLine, RiShieldLine,
  RiShieldCheckLine, RiMenuLine, RiCloseLine,
  RiBankCard2Line, RiUserFollowLine, RiShieldKeyholeLine, RiGlobalLine,
  RiMailSendLine, RiMailLine, RiMessage2Line, RiWhatsappLine,
} from 'react-icons/ri';

const navItems = [
  { to: '/admin', icon: RiDashboardLine, label: 'Dashboard', end: true },
  { to: '/admin/users', icon: RiGroupLine, label: 'Users & KYC' },
  { to: '/admin/loans', icon: RiBankLine, label: 'Loan applications' },
  { to: '/admin/onboarding', icon: RiUserFollowLine, label: 'Onboarding' },
  { to: '/admin/devices', icon: RiShieldKeyholeLine, label: 'Devices' },
  { to: '/admin/kyc-review', icon: RiShieldCheckLine, label: 'KYC Review' },
  { to: '/admin/activation-payments', icon: RiBankCard2Line, label: 'Activation Payments' },
  { to: '/admin/transactions', icon: RiExchangeLine, label: 'Transactions' },
  { to: '/admin/neft-requests', icon: RiBankLine, label: 'NEFT Requests' },
  { to: '/admin/swift-requests', icon: RiGlobalLine, label: 'SWIFT Requests' },
  { to: '/admin/approved-cards', icon: RiBankCard2Line, label: 'Approved Cards' },
  { to: '/admin/tickets', icon: RiCustomerService2Line, label: 'Tickets' },
  { to: '/admin/send-email', icon: RiMailSendLine, label: 'Send Email' },
  { to: '/admin/mail-history', icon: RiMailLine, label: 'Mail History' },
  { to: '/admin/whatsapp', icon: RiWhatsappLine, label: 'WhatsApp Banking' },
  { to: '/admin/sms-settings', icon: RiMessage2Line, label: 'SMS Settings' },
  { to: '/admin/audit', icon: RiFileShield2Line, label: 'Audit Logs' },
];

const mobileShortcuts = [
  { to: '/admin', icon: RiDashboardLine, label: 'Home', end: true },
  { to: '/admin/users', icon: RiGroupLine, label: 'Users' },
  { to: '/admin/kyc-review', icon: RiShieldCheckLine, label: 'KYC' },
  { to: '/admin/activation-payments', icon: RiBankCard2Line, label: 'Deposits' },
];

export default function AdminLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const drawer = useRef(null);
  const menuButton = useRef(null);

  useEffect(() => { drawer.current?.close(); }, [location.pathname]);

  const reveal = useRef(null);
  useEffect(() => () => reveal.current?.revert(), []);
  const openDrawer = () => {
    const menu = drawer.current;
    reveal.current?.revert();
    menu.showModal();
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      reveal.current = animate(menu, { y: [20, 0], opacity: [0.7, 1], duration: 180, ease: 'out(3)' });
    }
  };

  const closeDrawer = () => drawer.current?.close();

  const handleLogout = () => {
    closeDrawer();
    localStorage.removeItem('adminToken');
    if (isAdminPhone()) return phoneMessage({ kind: 'lock' });
    navigate('/admin/login');
  };

  // Sidebar inner content (shared between the static desktop rail and the
  // mobile off-canvas drawer) so the nav is defined exactly once.
  const SidebarContent = (
    <>
      <div className="flex items-center justify-between gap-3 px-5 py-5 border-b border-white/[0.05]">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-brand-500 flex items-center justify-center flex-shrink-0">
            <RiShieldLine className="text-white text-sm" />
          </div>
          <div>
            <p className="font-display font-700 text-white text-sm">Admin Panel</p>
            <p className="text-dark-400 text-[10px]">Alister Bank</p>
          </div>
        </div>
        {/* Close button — mobile drawer only */}
        <button
          onClick={closeDrawer}
          className="lg:hidden grid min-h-11 min-w-11 place-items-center rounded-lg text-dark-300 hover:text-white hover:bg-white/[0.05]"
          aria-label="Close menu"
        >
          <RiCloseLine className="text-xl" />
        </button>
      </div>
      <nav aria-label="All admin sections" className="min-h-0 flex-1 px-3 py-3 space-y-1 overflow-y-auto">
        {navItems.map(({ to, icon: Icon, label, end }) => (
          <NavLink key={to} to={to} end={end}
            onClick={closeDrawer}
            className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <Icon className="text-lg flex-shrink-0" />
            <span className="text-sm">{label}</span>
          </NavLink>
        ))}
      </nav>
      <div className="px-3 pb-4 border-t border-white/[0.05] pt-3">
        <button onClick={handleLogout} className="nav-item w-full text-red-400 hover:text-red-300 hover:bg-red-500/10">
          <RiLogoutBoxLine className="text-lg" />
          <span className="text-sm">{isAdminPhone() ? 'Lock app' : 'Sign out'}</span>
        </button>
      </div>
    </>
  );

  return (
    <div className="admin-shell bg-dark-900">
      <aside className="hidden lg:flex w-56 flex-col bg-dark-800 border-r border-white/[0.05] flex-shrink-0">
        {SidebarContent}
      </aside>

      <div className="flex flex-1 flex-col min-w-0">
        <header className="hidden lg:flex h-14 shrink-0 items-center gap-2 px-6 border-b border-white/[0.05] bg-dark-800/50">
          <RiBankLine className="text-brand-400 shrink-0" aria-hidden="true" />
          <p className="text-white text-sm font-medium truncate">Alister Bank Administration</p>
        </header>
        <main className="admin-content flex-1 min-h-0 min-w-0 overflow-y-auto">
          <AdminUpdate />
          <Outlet />
        </main>
        <nav className="admin-mobile-nav lg:hidden" aria-label="Admin shortcuts">
          {mobileShortcuts.map(({ to, icon: Icon, label, end }) => (
            <NavLink key={to} to={to} end={end} className="admin-mobile-nav-item">
              <Icon aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
          <button ref={menuButton} type="button" aria-haspopup="dialog" aria-controls="admin-menu"
            className="admin-mobile-nav-item" onClick={openDrawer}>
            <RiMenuLine aria-hidden="true" />
            <span>Menu</span>
          </button>
        </nav>
      </div>

      <dialog id="admin-menu" ref={drawer} className="admin-menu bg-dark-800" aria-label="Admin menu"
        onClose={() => menuButton.current?.focus()}
        onClick={(event) => { if (event.target === event.currentTarget) closeDrawer(); }}>
        <div className="flex h-full min-h-0 flex-col">
          {SidebarContent}
        </div>
      </dialog>
    </div>
  );
}
