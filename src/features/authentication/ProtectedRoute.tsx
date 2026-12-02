import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from './AuthContext';
import type { UserRole } from '@/types/database.types';
import { Loader } from '@/components/ui/Loader';

interface ProtectedRouteProps {
  children: React.ReactNode;
  allowedRole?: UserRole;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children, allowedRole }) => {
  const { user, profile, role, isLoading, isDemoMode } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="tf-shell flex items-center justify-center p-4">
        <Loader label="Checking session" />
      </div>
    );
  }

  // In live Supabase mode, require both a real auth user AND a loaded profile.
  // In demo mode (DEV + VITE_DEMO_MODE=true), only profile is needed.
  const hasValidSession = isDemoMode ? !!profile : !!user && !!profile;

  if (!hasValidSession) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  if (allowedRole && role !== allowedRole) {
    // Logged in but wrong role: redirect to public home
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};
