import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { UserDetail } from './UserDetail';

/**
 * /platform/users/:id: one user on a full page (the same body and actions as the drawer on
 * /platform/users). Deleting the user returns to the list.
 */
export const PlatformUserPage: React.FC = () => {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  return (
    <div className="space-y-4">
      <Link to="/platform/users" className="inline-flex items-center gap-1.5 text-xs text-muted hover:text-ink tf-label">
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden /> All users
      </Link>
      <UserDetail
        key={id}
        userId={id}
        variant="page"
        onChanged={row => {
          if (!row) navigate('/platform/users', { replace: true });
        }}
      />
    </div>
  );
};

export default PlatformUserPage;
