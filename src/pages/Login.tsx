import { EnhancedLogin } from '@/components/auth/EnhancedLogin';
import { useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useNavigate } from 'react-router-dom';
import { useSEO } from '@/hooks/useSEO';

/**
 * Login Page - Displays the login form
 * Redirects authenticated users to the dashboard
 */
export default function Login() {
  const { isAuthenticated, loading } = useAuth();
  const navigate = useNavigate();

  useSEO({
    title: 'Login',
    description: 'Sign in to your Allure Organics account to manage raw materials, production, inventory, invoices and customers.',
    keywords: 'Allure Organics login, sign in, inventory management, production, invoicing',
    type: 'website',
  });

  useEffect(() => {
    // If user is already authenticated, redirect to dashboard
    if (isAuthenticated && !loading) {
      navigate('/app', { replace: true });
    }
  }, [isAuthenticated, loading, navigate]);

  return <EnhancedLogin />;
}
