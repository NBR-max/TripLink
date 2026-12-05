// App.jsx
// Router shell. The actual screens live in src/pages/.
// This file only decides WHO may see WHICH page.

import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { RealtimeProvider } from './lib/realtime';
import Layout from './components/Layout';
import Login from './pages/Login';
import ForgotPassword from './pages/ForgotPassword';
import AgencyDashboard from './pages/agency/Dashboard';
import DriverReview from './pages/agency/DriverReview';
import AgencyPayments from './pages/agency/Payments';
import RideDetail from './pages/agency/RideDetail';
import DriverDashboard from './pages/driver/Dashboard';
import DriverPreferences from './pages/driver/Preferences';
import DriverVerification from './pages/driver/Verification';
import DriverPayments from './pages/driver/Payments';
import Messages from './pages/Messages';

function RequireRole({ role, children }) {
  const { session } = useAuth();

  if (!session?.token) {
    return <Navigate to="/" replace />;
  }

  if (role && session.user?.role !== role) {
    return <Navigate to={session.user?.role === 'driver' ? '/driver' : '/agency'} replace />;
  }

  return <Layout>{children}</Layout>;
}

function Home() {
  const { session } = useAuth();
  if (!session?.token) return <Login />;
  return <Navigate to={session.user?.role === 'driver' ? '/driver' : '/agency'} replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <RealtimeProvider>
        <BrowserRouter>
          <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />

          {/* Agency pages */}
          <Route path="/agency" element={<RequireRole role="agency"><AgencyDashboard /></RequireRole>} />
          <Route path="/agency/drivers" element={<RequireRole role="agency"><DriverReview /></RequireRole>} />
          <Route path="/agency/payments" element={<RequireRole role="agency"><AgencyPayments /></RequireRole>} />
          <Route path="/agency/rides/:id" element={<RequireRole role="agency"><RideDetail /></RequireRole>} />

          {/* Driver pages */}
          <Route path="/driver" element={<RequireRole role="driver"><DriverDashboard /></RequireRole>} />
          <Route path="/driver/preferences" element={<RequireRole role="driver"><DriverPreferences /></RequireRole>} />
          <Route path="/driver/verification" element={<RequireRole role="driver"><DriverVerification /></RequireRole>} />
          <Route path="/driver/payments" element={<RequireRole role="driver"><DriverPayments /></RequireRole>} />

          {/* Shared, ride-scoped messaging */}
          <Route path="/messages" element={<RequireRole><Messages /></RequireRole>} />
          <Route path="/messages/:rideId" element={<RequireRole><Messages /></RequireRole>} />

          <Route path="*" element={<Home />} />
          </Routes>
        </BrowserRouter>
      </RealtimeProvider>
    </AuthProvider>
  );
}
