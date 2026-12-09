const rateLimit = require('express-rate-limit');
const helmet = require('helmet');
const hpp = require('hpp');
const { tooManyRequests } = require('../utils/apiResponse');

/**
 * Rate limiter — general API
 */
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => tooManyRequests(res, 'Too many requests. Please try again after 15 minutes.'),
});

/**
 * Rate limiter — auth endpoints
 */
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  handler: (req, res) => tooManyRequests(res, 'Too many login attempts. Please try again after 15 minutes.'),
});

/**
 * Rate limiter — LOGIN brute-force defense (strict).
 * Window: exactly 15 minutes. Threshold: max 5 attempts per IP.
 * On breach, rejects with HTTP 429 BEFORE the request reaches the controller
 * (and therefore before any database lookup), using the exact JSON contract
 * expected by the client: { status: false, message: "..." }.
 */
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,                    // 5 attempts per IP per window
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    status: false,
    message: 'Too many login attempts from this device. Please try again after 15 minutes.',
  }),
});

/**
 * Rate limiter — OTP endpoints
 */
const otpLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  handler: (req, res) => tooManyRequests(res, 'Too many OTP requests. Please wait 10 minutes.'),
});

/**
 * Rate limiter — KYC identity validation (PAN verify) endpoints.
 *
 * Separate from otpLimiter so onboarding PAN lookups get an appropriate,
 * relaxed ceiling (correcting typos / moving between steps must not lock a
 * user out) AND a correct, identity-flavoured message — the OTP wording was
 * leaking onto PAN entry. Still throttled because the endpoint proxies a
 * metered third-party (Cashfree) and is reachable before auth.
 */
const panVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 30,                   // ~30 attempts/window — generous for typo retries
  handler: (req, res) => tooManyRequests(res, 'Too many validation attempts. Please slow down and try again shortly.'),
});

/**
 * Rate limiter — account opening (public, unauthenticated).
 *
 * The /api/account/open endpoint creates real User rows and accepts file
 * uploads with NO auth, so without a ceiling a bot could mass-register fake
 * applicants and fill the disk with junk KYC uploads. 5 submissions per hour
 * per IP is generous for a real household (retries after a validation error
 * are typically same-payload fixes within minutes) while making bulk fake
 * account creation impractical. Runs BEFORE multer so a throttled request is
 * rejected before any file is written to disk.
 */
const openAccountLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => tooManyRequests(res, 'Too many account applications from this device. Please try again after 1 hour.'),
});

/**
 * Rate limiter — public SWIFT email self-approval endpoints.
 *
 * These are reachable WITHOUT auth (token-gated links from email), so they
 * get a strict per-IP ceiling: enough for a legitimate customer to review,
 * resend an OTP once or twice, and verify — but far too low for token or
 * OTP guessing.
 */
const swiftApprovalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => tooManyRequests(res, 'Too many attempts. Please try again in 15 minutes.'),
});

/**
 * Rate limiter — transfer endpoints
 */
const transferLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  handler: (req, res) => tooManyRequests(res, 'Too many transfer attempts. Please wait 1 minute.'),
});

/**
 * Rate limiter — transaction receipt downloads.
 * Generous enough for a real customer saving a few receipts, but low enough
 * to stop bulk scraping / transaction-ID enumeration attempts.
 */
const receiptLimiter = rateLimit({
  windowMs: 5 * 60 * 1000, // 5 minutes
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => tooManyRequests(res, 'Too many receipt downloads. Please try again in a few minutes.'),
});

/**
 * Rate limiter — "email my statement" requests (anti-bot / anti-spam).
 *
 * Statement emails carry a PDF attachment generated server-side and sent via
 * the SMTP relay, so an abuser hammering the endpoint could (a) spam the
 * customer's inbox, (b) burn our SMTP quota, and (c) tie up CPU generating
 * PDFs. A real customer needs at most a couple of these per session, so the
 * ceiling is deliberately strict: 3 requests per 15 minutes per IP. A second,
 * per-USER cooldown + daily cap is enforced in the controller (an IP limiter
 * alone can be dodged by rotating IPs / botnets).
 */
const statementEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => tooManyRequests(res, 'Too many statement email requests. Please try again in 15 minutes.'),
});

/**
 * Helmet security headers
 */
const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      // api.qrserver.com renders the deposit-page UPI QR image.
      imgSrc: ["'self'", 'data:', 'blob:', 'https://api.qrserver.com'],
      // checkout.razorpay.com serves the Razorpay Checkout widget script.
      scriptSrc: ["'self'", 'https://checkout.razorpay.com', 'https://sdk.cashfree.com'],
      // Razorpay Checkout makes XHR/fetch calls to its API + analytics hosts.
      // The split frontend (alisterbank.online) calls the API on its own
      // subdomain (api.alisterbank.online), so that origin must be allowed
      // here or the browser blocks every API request with (blocked:csp).
      connectSrc: [
        "'self'",
        ...(process.env.API_PUBLIC_URL ? [process.env.API_PUBLIC_URL] : ['https://api.alisterbank.online']),
        'https://api.razorpay.com',
        'https://checkout.razorpay.com',
        'https://rzp.io',
        'https://api.cashfree.com',
        'https://payments.cashfree.com',
        'https://sandbox.cashfree.com',
      ],
      // Razorpay Checkout renders its payment UI inside an iframe.
      frameSrc: ["'self'", 'https://api.razorpay.com', 'https://checkout.razorpay.com', 'https://rzp.io'],
      mediaSrc: ["'self'", 'blob:'],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: [],
    },
  },
  crossOriginEmbedderPolicy: false,
});

/**
 * Request sanitization middleware
 */
const sanitizeRequest = (req, res, next) => {
  // Strip MongoDB-like operators from query params (protection layer)
  const sanitize = (obj) => {
    if (typeof obj !== 'object' || obj === null) return obj;
    for (const key in obj) {
      if (key.startsWith('$') || key.startsWith('{')) {
        delete obj[key];
      } else if (typeof obj[key] === 'object') {
        sanitize(obj[key]);
      } else if (typeof obj[key] === 'string') {
        // Basic XSS stripping
        obj[key] = obj[key].replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
      }
    }
    return obj;
  };
  req.body = sanitize(req.body);
  req.query = sanitize(req.query);
  next();
};

/**
 * Add security-related response headers
 */
const securityResponseHeaders = (req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  next();
};

module.exports = {
  apiLimiter,
  authLimiter,
  loginLimiter,
  otpLimiter,
  panVerifyLimiter,
  openAccountLimiter,
  transferLimiter,
  swiftApprovalLimiter,
  receiptLimiter,
  statementEmailLimiter,
  securityHeaders,
  sanitizeRequest,
  securityResponseHeaders,
  hpp,
};
