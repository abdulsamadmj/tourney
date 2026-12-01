import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import type { UserRole } from '@/types/database.types';

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRole?: UserRole;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, allowedRole }) => {
  const { user, profile, role, isLoading, isConfigured, isDemoMode } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-16 h-16 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-sm tracking-wider uppercase">Authenticating...</p>
      </div>
    );
  }

  // In live Supabase mode, require both a real auth user AND a loaded profile.
  // In demo mode (DEV + VITE_DEMO_MODE=true), only profile is needed.
  const hasValidSession = isDemoMode ? !!profile : (!!user && !!profile);

  if (!hasValidSession) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRole && role !== allowedRole) {
    // Logged in but wrong role — redirect to public home
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};
