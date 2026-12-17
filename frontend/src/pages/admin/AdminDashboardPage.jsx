import { TransactionDetailModal } from './AdminTransactionsPage';
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  RiGroupLine,
  RiExchangeLine,
  RiShieldCheckLine,
  RiAlertLine,
  RiTimeLine,
  RiRefreshLine,
  RiUserLine,
  RiBarChartLine,
  RiFileShield2Line,
  RiCustomerService2Line,
  RiArrowRightLine,
  RiArrowUpLine,
  RiArrowDownLine,
  RiFlagLine,
  RiBankCard2Line,
  RiFileList3Line,
  RiCheckboxCircleLine,
  RiCloseCircleLine,
  RiLoader4Line,
} from 'react-icons/ri';
import api from '../../services/api';
import { format, formatDistanceToNow } from 'date-fns';
import toast from 'react-hot-toast';


// ─── Safe date helpers (identical to DashboardPage — no shared module needed) ─
/**
 * Safely formats a raw date string from the database into a display string.
 * Guards against null, undefined, empty string, and non-parseable values.
 * Returns `fallback` instead of throwing a RangeError.
 *
 * @param {string|null|undefined} dateStr
 * @param {string} formatStr   - date-fns format pattern
 * @param {string} fallback    - returned when the date is invalid
 * @returns {string}
 */
function safeFormat(dateStr, formatStr, fallback = 'N/A') {
  if (dateStr === null || dateStr === undefined || dateStr === '') {
    return fallback;
  }
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) {
    return fallback;
  }
  try {
    return format(d, formatStr);
  } catch {
    return fallback;
  }
}

/**
 * Safely produces a relative-time string ("3 minutes ago") from a date string.
 * Falls back to `fallback` when the date is invalid.
 *
 * @param {string|null|undefined} dateStr
 * @param {string} fallback
 * @returns {string}
 */
function safeDistanceToNow(dateStr, fallback = 'Recently') {
  if (dateStr === null || dateStr === undefined || dateStr === '') {
    return fallback;
  }
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) {
    return fallback;
  }
  try {
    return formatDistanceToNow(d, { addSuffix: true });
  } catch {
    return fallback;
  }
}


function MonthlyBarChart({ points }) {
  if (!points.length) return <p className="py-6 text-sm text-dark-300">No transactions in this period</p>;
  const max = Math.max(...points.flatMap(({ credit, debit }) => [credit, debit]), 0);
  const formatUSD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  return (
    <figure className="admin-volume" aria-label="Monthly volume in USD">
      <div className="volume-legend"><span>Credits</span><span>Debits</span></div>
      <div className="volume-plot">
        {points.map(({ month, credit, debit }) => (
          <div key={month} className="volume-month">
            <div className="volume-bars" aria-label={month + ', credits ' + formatUSD.format(credit) + ', debits ' + formatUSD.format(debit)}>
              <i style={{ height: (credit / (max || 1) * 100) + '%' }} title={formatUSD.format(credit)} />
              <i style={{ height: (debit / (max || 1) * 100) + '%' }} title={formatUSD.format(debit)} />
            </div>
            <span>{month}</span>
          </div>
        ))}
      </div>
      <figcaption>{points.filter(p => p.credit === max || p.debit === max).slice(0,1).map(p => (
        <span key={p.month}>Peak {p.credit === max ? 'credits' : 'debits'} · {p.month} · {formatUSD.format(max)}</span>
      ))}</figcaption>
    </figure>
  );
}

// ─── KYC status → badge class map ────────────────────────────────────────────
const KYC_BADGE = {
  pending           : 'badge-warning',
  under_review      : 'badge-info',
  video_kyc_pending : 'badge-brand',
  approved          : 'badge-success',
  rejected          : 'badge-danger',
};

// ─── Transfer mode → badge class map ─────────────────────────────────────────
const TX_MODE_BADGE = {
  NEFT     : 'badge-info',
  RTGS     : 'badge-brand',
  IMPS     : 'badge-warning',
  INTERNAL : 'badge-success',
  SALARY   : 'badge-success',
  INTEREST : 'badge-info',
  SYSTEM   : 'badge-info',
  CHARGE   : 'badge-danger',
};


function AdminTopBar({ onRefresh, refreshing }) {
  const navigate = useNavigate();
  return (
    <header className="dashboard-heading">
      <div>
        <h1 className="page-title">Dashboard</h1>
        <p className="text-sm text-dark-300">{format(new Date(), 'EEEE, d MMM yyyy')}</p>
      </div>
      <button type="button" aria-label="Refresh dashboard data" onClick={onRefresh} disabled={refreshing}>
        <RiRefreshLine className={refreshing ? 'animate-spin' : ''} />
      </button>
      <button type="button" aria-label="Review devices" onClick={() => navigate('/admin/devices')}>
        <RiShieldCheckLine />
      </button>
    </header>
  );
}

// ─── Stat card ────────────────────────────────────────────────────────────────
/**
 * Single metric card used in the 4×2 KPI grid at the top of the admin page.
 */
function StatCard({ label, value }) {
  return (
    <div className="admin-stat-card">
      <p className="text-dark-300 text-xs leading-tight">{label}</p>
      <p className="text-white font-semibold text-xl sm:text-2xl leading-tight mt-2">{typeof value === 'number' ? value.toLocaleString('en-US') : value ?? '—'}</p>
    </div>
  );
}

// ─── Recent-users table row ───────────────────────────────────────────────────
/**
 * Single row in the "Recent registrations" user table.
 * All dates use safeFormat to prevent RangeErrors.
 */
function UserRow({ user, index, onView }) {
  const fullName     = `${user.first_name || ''} ${user.last_name || ''}`.trim() || 'Unknown';
  const kycBadge     = KYC_BADGE[user.kyc_status] || 'badge-warning';
  const joinedDate   = safeFormat(user.created_at || user.createdAt, 'dd MMM yyyy', 'N/A');
  const initials     = (
    (user.first_name?.[0] || '') + (user.last_name?.[0] || '')
  ).toUpperCase() || 'U';

  return (
    <motion.div
      initial={{ opacity: 0, x: -6 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ delay: index * 0.04, duration: 0.22 }}
      className="flex items-center gap-3 py-3 border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02] transition-colors px-1 rounded-lg"
    >
      {/* Avatar */}
      <div className="w-9 h-9 rounded-full bg-brand-500/15 border border-brand-500/20 flex items-center justify-center flex-shrink-0">
        <span className="text-brand-400 text-xs font-bold">{initials}</span>
      </div>

      {/* Name + email */}
      <div className="flex-1 min-w-0">
        <p className="text-white text-sm font-medium truncate leading-tight">{fullName}</p>
        <p className="text-dark-400 text-xs truncate mt-0.5">{user.email || '—'}</p>
      </div>

      {/* Customer ID */}
      <div className="hidden sm:block flex-shrink-0 w-28">
        <p className="text-dark-300 text-xs font-mono">{user.customer_id || '—'}</p>
      </div>

      {/* KYC status badge */}
      <div className="flex-shrink-0">
        <span className={`badge ${kycBadge} text-[10px]`}>
          {(user.kyc_status || 'pending').replace(/_/g, ' ')}
        </span>
      </div>

      {/* Joined date */}
      <div className="hidden md:block flex-shrink-0 w-24 text-right">
        <p className="text-dark-300 text-xs">{joinedDate}</p>
      </div>

      {/* View button */}
      <button
        type="button"
        onClick={() => onView(user.id)}
        className="p-1.5 rounded-lg bg-brand-500/10 text-brand-400 hover:bg-brand-500/20 transition-colors flex-shrink-0"
        aria-label={`View ${fullName}`}
      >
        <RiArrowRightLine className="text-sm" />
      </button>
    </motion.div>
  );
}


// ─── Recent-transactions table row ───────────────────────────────────────────
/**
 * Single row in the "Recent transactions" ledger section.
 * All dates use safeFormat.  Amount parsing is guarded against NaN.
 */
function AdminTxRow({ tx, onOpen }) {
  const isCredit    = tx.transaction_type === 'credit';
  const amount      = parseFloat(tx.amount) || 0;
  const modeBadge   = TX_MODE_BADGE[tx.transfer_mode]    || 'badge-info';
  const txDate      = safeFormat(tx.created_at || tx.createdAt, 'dd MMM, HH:mm', 'N/A');

  return (
    <button type="button" onClick={() => onOpen(tx)}
      className={`w-full text-left flex items-center gap-3 py-3 border-b border-white/[0.04] last:border-0 hover:bg-white/[0.02] transition-colors px-1 rounded-lg ${
        tx.is_flagged ? 'bg-red-500/5 border-l-2 border-l-red-500/30' : ''
      }`}
    >
      {/* Type icon */}
      <div
        className={`w-9 h-9 rounded-2xl flex items-center justify-center flex-shrink-0 ${
          isCredit ? 'bg-green-500/10' : 'bg-red-500/10'
        }`}
      >
        {isCredit
          ? <RiArrowDownLine className="text-green-400 text-sm" />
          : <RiArrowUpLine   className="text-red-400   text-sm" />
        }
      </div>

      {/* Reference + description */}
      <div className="flex-1 min-w-0">
        <p className="text-white text-xs font-medium font-mono truncate leading-tight">
          {tx.reference_number || '—'}
        </p>
        <p className="text-dark-400 text-xs mt-0.5 truncate">
          {tx.description || tx.to_account_name || tx.from_account_name || 'Transaction'}
        </p>
      </div>

      {/* Mode badge */}
      <div className="hidden sm:block flex-shrink-0">
        <span className={`badge ${modeBadge} text-[10px]`}>
          {tx.transfer_mode || 'TXN'}
        </span>
      </div>

      {/* Flag indicator */}
      {tx.is_flagged && (
        <div
          className="flex-shrink-0"
          title={tx.flag_reason || 'Flagged'}
        >
          <RiFlagLine className="text-red-400 text-sm" />
        </div>
      )}

      {/* Date */}
      <div className="hidden md:block flex-shrink-0 w-28 text-right">
        <p className="text-dark-300 text-xs">{txDate}</p>
      </div>

      {/* Amount */}
      <div className="flex-shrink-0 text-right">
        <p className={`text-sm font-bold ${isCredit ? 'text-green-400' : 'text-red-400'}`}>
          {isCredit ? '+' : '-'}${amount.toLocaleString('en-US')}
        </p>
      </div>
    </button>
  );
}


// ─── Data fetching hooks ──────────────────────────────────────────────────────
/**
 * Custom hook that fetches all data the admin dashboard needs:
 *   • /admin/dashboard  — KPI stats + monthly chart data
 *   • /admin/users      — recent user registrations (page 1, limit 8)
 *   • /admin/transactions — recent transactions (page 1, limit 10)
 *
 * The api.js interceptor now attaches the adminToken automatically via
 * the dual-token request interceptor, so we do NOT manually inject
 * Authorization headers here.
 *
 * Returns { stats, recentUsers, recentTxns, loading, error, refresh }
 */
function useAdminDashboardData() {
  const [stats,      setStats]      = useState(null);
  const [recentUsers, setRecentUsers] = useState([]);
  const [recentTxns,  setRecentTxns]  = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState(null);

  const fetchAll = React.useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      // Run all three requests in parallel for speed
      const [statsRes, usersRes, txnsRes] = await Promise.allSettled([
        api.get('/admin/dashboard'),
        api.get('/admin/users', { params: { page: 1, limit: 8 } }),
        api.get('/admin/transactions', { params: { page: 1, limit: 10 } }),
      ]);

      // Stats
      if (statsRes.status === 'fulfilled') {
        setStats(statsRes.value.data?.data ?? null);
      } else {
        console.error('[AdminDashboardPage] /admin/dashboard error:', statsRes.reason);
        setError('Failed to load dashboard statistics.');
      }

      // Recent users
      if (usersRes.status === 'fulfilled') {
        setRecentUsers(usersRes.value.data?.data?.users ?? []);
      }

      // Recent transactions
      if (txnsRes.status === 'fulfilled') {
        setRecentTxns(txnsRes.value.data?.data?.transactions ?? []);
      }

    } catch (err) {
      console.error('[AdminDashboardPage] unexpected fetch error:', err);
      setError('An unexpected error occurred while loading the dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  // Initial load
  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  return { stats, recentUsers, recentTxns, loading, error, refresh: fetchAll };
}


// ─── Service Requests management panel (Feature 4) ────────────────────────────
/**
 * Admin panel for Debit Card / Cheque Book service requests.
 * Lists requests from GET /admin/service-requests and lets an admin
 * process / approve / decline via PATCH /admin/service-requests/:id.
 * Fully responsive: a desktop table (sm+) collapses to stacked cards on mobile.
 */
const REQ_STATUS_BADGE = {
  pending    : 'badge-warning',
  processing : 'badge-info',
  active     : 'badge-success',
  dispatched : 'badge-success',
  delivered  : 'badge-success',
  cancelled  : 'badge-danger',
};
const REQ_TYPE_LABEL = { debit_card: 'Debit Card', cheque_book: 'Cheque Book' };

function ServiceRequestsPanel() {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading]   = useState(true);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [actingId, setActingId] = useState(null);

  const fetchRequests = React.useCallback(async () => {
    setLoading(true);
    try {
      const params = statusFilter ? { status: statusFilter } : {};
      const { data } = await api.get('/admin/service-requests', { params });
      setRequests(data?.data?.requests ?? []);
    } catch (err) {
      console.error('[ServiceRequestsPanel] fetch error:', err);
      toast.error(err?.response?.data?.message || 'Failed to load service requests.');
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => { fetchRequests(); }, [fetchRequests]);

  const act = async (id, action) => {
    setActingId(id);
    try {
      const { data } = await api.patch(`/admin/service-requests/${id}`, { action });
      toast.success(data?.message || `Request ${action}d.`);
      await fetchRequests();
    } catch (err) {
      toast.error(err?.response?.data?.message || `Could not ${action} the request.`);
    } finally {
      setActingId(null);
    }
  };

  const userName = (u) => (u ? `${u.first_name || ''} ${u.last_name || ''}`.trim() || u.email : '—');
  const isActive = (s) => s === 'pending' || s === 'processing';

  const FILTERS = [
    { key: 'pending', label: 'Pending' },
    { key: 'processing', label: 'Processing' },
    { key: 'active', label: 'Issued' },
    { key: 'dispatched', label: 'Approved' },
    { key: 'cancelled', label: 'Declined' },
    { key: '', label: 'All' },
  ];

  return (
    <div className="glass-card min-w-0 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 sm:px-5 py-4 border-b border-white/[0.05]">
        <div className="flex items-center gap-2">
          <RiBankCard2Line className="text-brand-400 text-lg" />
          <p className="text-white font-semibold text-sm">Service Requests</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {FILTERS.map((f) => (
              <button
                key={f.key || 'all'}
                type="button"
                onClick={() => setStatusFilter(f.key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors ${
                  statusFilter === f.key
                    ? 'bg-brand-500/20 text-brand-300 border border-brand-500/40'
                    : 'bg-white/[0.03] text-dark-300 border border-white/[0.06] hover:text-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={fetchRequests}
            disabled={loading}
            className="p-1.5 rounded-lg hover:bg-white/[0.05] text-dark-200 hover:text-white transition-colors disabled:opacity-40"
            aria-label="Refresh service requests"
          >
            <RiRefreshLine className={`text-base ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Desktop column headers */}
      <div className="hidden md:grid grid-cols-12 gap-2 px-5 py-2 border-b border-white/[0.04] text-dark-400 text-xs uppercase tracking-wide">
        <div className="col-span-3">Customer</div>
        <div className="col-span-2">Type</div>
        <div className="col-span-2">Status</div>
        <div className="col-span-2">Requested</div>
        <div className="col-span-3 text-right">Actions</div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-10">
          <div className="spinner" style={{ width: 28, height: 28, borderWidth: 3 }} />
        </div>
      ) : requests.length === 0 ? (
        <div className="text-center py-10">
          <RiFileList3Line className="text-dark-400 text-4xl mx-auto mb-2" />
          <p className="text-dark-400 text-sm">No {statusFilter || ''} service requests.</p>
        </div>
      ) : (
        <div className="px-3 sm:px-5">
          {requests.map((r) => {
            const acting = actingId === r.id;
            return (
              <div
                key={r.id}
                className="grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-2 md:items-center py-3 border-b border-white/[0.04] last:border-0"
              >
                {/* Customer */}
                <div className="md:col-span-3 min-w-0">
                  <p className="text-white text-sm font-medium truncate">{userName(r.user)}</p>
                  <p className="text-dark-400 text-xs truncate">{r.user?.email || '—'}</p>
                </div>
                {/* Type */}
                <div className="md:col-span-2">
                  <span className="text-dark-200 text-xs">{REQ_TYPE_LABEL[r.request_type] || r.request_type}</span>
                </div>
                {/* Status */}
                <div className="md:col-span-2">
                  <span className={`badge ${REQ_STATUS_BADGE[r.status] || 'badge-info'} text-[10px]`}>
                    {r.status}
                  </span>
                </div>
                {/* Requested */}
                <div className="md:col-span-2">
                  <p className="text-dark-300 text-xs">{safeFormat(r.createdAt || r.created_at, 'dd MMM yyyy', 'N/A')}</p>
                </div>
                {/* Actions */}
                <div className="md:col-span-3 flex items-center gap-2 md:justify-end flex-wrap">
                  {isActive(r.status) ? (
                    <>
                      <button
                        type="button"
                        onClick={() => act(r.id, 'approve')}
                        disabled={acting}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-green-500/15 text-green-300 hover:bg-green-500/25 text-xs font-medium transition-colors disabled:opacity-40"
                      >
                        {acting ? <RiLoader4Line className="animate-spin" /> : <RiCheckboxCircleLine />} Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => act(r.id, 'decline')}
                        disabled={acting}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-500/15 text-red-300 hover:bg-red-500/25 text-xs font-medium transition-colors disabled:opacity-40"
                      >
                        {acting ? <RiLoader4Line className="animate-spin" /> : <RiCloseCircleLine />} Decline
                      </button>
                    </>
                  ) : (
                    <span className="text-dark-400 text-xs">No action needed</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}


// ─── Main page component ──────────────────────────────────────────────────────
export default function AdminDashboardPage() {
  const navigate = useNavigate();

  // ── Data ─────────────────────────────────────────────────────────────────
  const { stats, recentUsers, recentTxns, loading, error, refresh } =
    useAdminDashboardData();

  const [selectedTx, setSelectedTx] = useState(null);

  // ── Build monthly chart data from stats.monthlyData ───────────────────────
  // The server returns rows like { month: '2024-11', transaction_type: 'credit', total: '150000' }
  // We need to pivot them into { month: 'Nov 24', credit: 150000, debit: 80000 }.
  const chartPoints = useMemo(() => {
    if (!stats?.monthlyData || !Array.isArray(stats.monthlyData)) return [];

    const pivot = {};
    stats.monthlyData.forEach((row) => {
      // row.month may look like '2024-11' — safely parse it
      let label = row.month || '';
      if (label.match(/^\d{4}-\d{2}$/)) {
        // Convert '2024-11' → 'Nov 24'
        const dateObj = new Date(label + '-01');
        if (!isNaN(dateObj.getTime())) {
          try {
            label = format(dateObj, 'MMM yy');
          } catch {
            label = row.month;
          }
        }
      }

      if (!pivot[label]) {
        pivot[label] = { month: label, credit: 0, debit: 0 };
      }

      const total = parseFloat(row.total) || 0;
      if (row.transaction_type === 'credit') {
        pivot[label].credit += total;
      } else if (row.transaction_type === 'debit') {
        pivot[label].debit += total;
      }
    });

    // Return the most-recent 6 months in chronological order
    return Object.values(pivot).slice(-6);
  }, [stats]);

  // ── KPI cards definition ──────────────────────────────────────────────────
  const kpiCards = useMemo(() => {
    if (!stats) return [];
    return [
      {
        label   : 'Total users',
        value   : stats.totalUsers ?? 0,
      },
      {
        label   : 'Pending KYC',
        value   : stats.pendingKYC ?? 0,
      },
      {
        label   : 'Active accounts',
        value   : stats.activeAccounts ?? 0,
      },
      {
        label   : 'Frozen accounts',
        value   : stats.frozenAccounts ?? 0,
      },
      {
        label   : "Transactions today",
        value   : stats.todayTransactions ?? 0,
      },
      {
        label   : 'Flagged transactions',
        value   : stats.flaggedTransactions ?? 0,
      },
      {
        label   : 'Open tickets',
        value   : stats.pendingTickets ?? 0,
      },
      {
        label   : 'Total volume (USD)',
        value   : (() => {
          return new Intl.NumberFormat('en-US', {
            style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
          }).format(Number(stats.totalVolume || 0));
        })(),
      },
    ];
  }, [stats]);

  // ─── Render ─────────────────────────────────────────────────────────────
  return (
    <div className="space-y-0">

      {selectedTx && <TransactionDetailModal tx={selectedTx} onClose={() => setSelectedTx(null)} />}
      <AdminTopBar
        onRefresh={refresh}
        refreshing={loading}
      />

      {/* ── Page body ───────────────────────────────────────────────────── */}
      <div className="space-y-4 sm:space-y-6 pb-6">

        {/* Error banner */}
        {error && (
          <div className="flex items-center gap-3 p-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
            <RiAlertLine className="text-red-400 text-lg flex-shrink-0" />
            <span>{error}</span>
            <button
              type="button"
              onClick={refresh}
              className="ml-auto text-xs text-red-400 hover:text-red-300 underline"
            >
              Retry
            </button>
          </div>
        )}

        {/* ── KPI stat cards 4×2 grid ─────────────────────────────────── */}
        {loading && !stats ? (
          <div className="admin-card-grid">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="admin-stat-card h-20 skeleton" />
            ))}
          </div>
        ) : (
          <div className="admin-card-grid">
            {kpiCards.map(card => <StatCard key={card.label} {...card} />)}
          </div>
        )}

        {/* ── Monthly volume chart ─────────────────────────────────────── */}
        <div className="glass-card p-5">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <RiBarChartLine className="text-brand-400 text-lg" />
              <p className="text-white font-semibold text-sm">
                Monthly volume
              </p>
            </div>
            <span className="text-dark-400 text-xs">Last 6 months</span>
          </div>

          {loading ? (
            <div className="flex items-center justify-center h-44">
              <div className="spinner" style={{ width: 32, height: 32, borderWidth: 3 }} />
            </div>
          ) : (
            <MonthlyBarChart points={chartPoints} />
          )}
        </div>

        {/* ── Two-column lower grid ────────────────────────────────────── */}
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 sm:gap-6">

          {/* Recent user registrations */}
          <div className="glass-card min-w-0 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.05]">
              <div className="flex items-center gap-2">
                <RiUserLine className="text-brand-400 text-lg" />
                <p className="text-white font-semibold text-sm">
                  Recent registrations
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/admin/users')}
                className="text-brand-400 hover:text-brand-300 text-xs flex items-center gap-1 transition-colors"
              >
                View all <RiArrowRightLine />
              </button>
            </div>

            {/* Column headers */}
            <div className="hidden sm:grid grid-cols-12 gap-2 px-5 py-2 border-b border-white/[0.04] text-dark-400 text-xs uppercase tracking-wide">
              <div className="col-span-4">Customer</div>
              <div className="col-span-3">ID</div>
              <div className="col-span-3">KYC</div>
              <div className="col-span-2 text-right">Joined</div>
            </div>

            {/* Rows */}
            {loading ? (
              <div className="flex items-center justify-center py-10">
                <div className="spinner" style={{ width: 28, height: 28, borderWidth: 3 }} />
              </div>
            ) : recentUsers.length === 0 ? (
              <div className="text-center py-10">
                <RiGroupLine className="text-dark-400 text-4xl mx-auto mb-2" />
                <p className="text-dark-400 text-sm">No users registered yet</p>
              </div>
            ) : (
              <div className="px-5">
                {recentUsers.map((u, idx) => (
                  <UserRow
                    key={u.id || idx}
                    user={u}
                    index={idx}
                    onView={(id) => navigate(`/admin/users/${id}`)}
                  />
                ))}
              </div>
            )}

            {/* Footer */}
            <div className="px-5 py-3 border-t border-white/[0.04]">
              <button
                type="button"
                onClick={() => navigate('/admin/users?kycStatus=under_review')}
                className="text-yellow-400 hover:text-yellow-300 text-xs flex items-center gap-1 transition-colors"
              >
                <RiTimeLine />
                Review pending KYC applications
                <RiArrowRightLine />
              </button>
            </div>
          </div>

          {/* Recent transactions */}
          <div className="glass-card min-w-0 overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.05]">
              <div className="flex items-center gap-2">
                <RiExchangeLine className="text-brand-400 text-lg" />
                <p className="text-white font-semibold text-sm">
                  Recent transactions
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/admin/transactions')}
                className="text-brand-400 hover:text-brand-300 text-xs flex items-center gap-1 transition-colors"
              >
                View all <RiArrowRightLine />
              </button>
            </div>

            {/* Column headers */}
            <div className="hidden sm:grid grid-cols-12 gap-2 px-5 py-2 border-b border-white/[0.04] text-dark-400 text-xs uppercase tracking-wide">
              <div className="col-span-1" />
              <div className="col-span-4">Reference</div>
              <div className="col-span-2">Mode</div>
              <div className="col-span-3">Date</div>
              <div className="col-span-2 text-right">Amount</div>
            </div>

            {/* Rows */}
            {loading ? (
              <div className="flex items-center justify-center py-10">
                <div className="spinner" style={{ width: 28, height: 28, borderWidth: 3 }} />
              </div>
            ) : recentTxns.length === 0 ? (
              <div className="text-center py-10">
                <RiExchangeLine className="text-dark-400 text-4xl mx-auto mb-2" />
                <p className="text-dark-400 text-sm">No transactions yet</p>
              </div>
            ) : (
              <div className="px-5">
                {recentTxns.map((tx, idx) => (
                  <AdminTxRow key={tx.id || idx} tx={tx} onOpen={setSelectedTx} />
                ))}
              </div>
            )}

            {/* Footer — link to flagged view */}
            <div className="px-5 py-3 border-t border-white/[0.04]">
              <button
                type="button"
                onClick={() => navigate('/admin/transactions?flagged=true')}
                className="text-orange-400 hover:text-orange-300 text-xs flex items-center gap-1 transition-colors"
              >
                <RiFlagLine />
                View flagged transactions
                <RiArrowRightLine />
              </button>
            </div>
          </div>
        </div>

        {/* ── Service Requests management (Debit Card / Cheque Book) ────── */}
        <ServiceRequestsPanel />

        {/* ── Quick-access action grid ─────────────────────────────────── */}
        <div className="glass-card p-5">
          <p className="text-white font-semibold text-sm mb-4">Quick actions</p>
          <div className="admin-quick-actions">
            {[
              {
                label   : 'Manage Users',
                icon    : RiGroupLine,
                onClick : () => navigate('/admin/users'),
              },
              {
                label   : 'Transactions',
                icon    : RiExchangeLine,
                onClick : () => navigate('/admin/transactions'),
              },
              {
                label   : 'Support Tickets',
                icon    : RiCustomerService2Line,
                onClick : () => navigate('/admin/tickets'),
              },
              {
                label   : 'Audit Logs',
                icon    : RiFileShield2Line,
                onClick : () => navigate('/admin/audit'),
              },
              {
                label   : 'Pending KYC',
                icon    : RiTimeLine,
                onClick : () => navigate('/admin/users?kycStatus=under_review'),
              },
            ].map((action) => (
              <button
                key={action.label}
                type="button"
                onClick={action.onClick}
                className="flex items-center gap-3 w-full text-left"
              >
                <div
                  className="grid place-items-center"
                >
                  <action.icon className="text-xl text-white" />
                </div>
                <p className="text-dark-200 text-xs font-medium leading-tight">
                  {action.label}
                </p>
              </button>
            ))}
          </div>
        </div>

      </div>
    </div>
  );
}
