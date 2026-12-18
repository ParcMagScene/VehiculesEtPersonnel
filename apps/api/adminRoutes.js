// ═══════════════════════════════════════════════════════════════
// Module Administration — Routeur principal
// Extrait de adminRoutes.js — Phase 3
// ═══════════════════════════════════════════════════════════════

import { setupAdminAccessRoutes } from './adminAccessRoutes.js';
import { setupAdminAccountRoutes } from './adminAccountRoutes.js';
import { setupAdminSystemRoutes } from './adminSystemRoutes.js';
import { setupAdminUsersRoutes } from './adminUsersRoutes.js';

export function setupAdminRoutes(
  app,
  authenticateToken,
  requireAdmin,
  { JWT_SECRET, JWT_EXPIRY_DAYS },
) {
  // Nom du cookie JWT — paramétrable via COOKIE_NAME (défaut: auth_token).
  const COOKIE_NAME = process.env.COOKIE_NAME || 'auth_token';
  // Options cookie httpOnly pour les tokens JWT
  const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && !process.env.ALLOW_HTTP,
    path: '/',
    maxAge: JWT_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
  };

  setupAdminAccountRoutes(app, authenticateToken, requireAdmin);
  setupAdminAccessRoutes(app, authenticateToken, requireAdmin);
  setupAdminUsersRoutes(app, authenticateToken, requireAdmin, {
    JWT_SECRET,
    JWT_EXPIRY_DAYS,
    COOKIE_NAME,
    cookieOptions,
  });
  setupAdminSystemRoutes(app, authenticateToken, requireAdmin);
}
