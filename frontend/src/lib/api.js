const BASE_URL = import.meta.env.VITE_API_URL || '';

const request = async (path, { method = 'GET', body, token } = {}) => {
  let response;
  try {
    response = await fetch(`${BASE_URL}/api${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
  } catch {
    throw new Error('Cannot reach the TripLink backend. Start it and verify the frontend proxy port.');
  }

  const payload = await response.json().catch(() => ({}));
  if (response.status === 401) {
    // The token is expired or the account no longer exists (for example after
    // the demo database was re-seeded). Clear the stale session so the user is
    // sent back to the login page instead of seeing an error on every page.
    window.dispatchEvent(new Event('triplink:session-expired'));
  }
  if (!response.ok || payload.success === false) {
    const error = new Error(payload.message || `Request failed (${response.status}). Check that the backend is running.`);
    // Some flows need to react to a specific reason (for example a first-time
    // Google sign-in that still needs the registration form).
    if (payload.code) error.code = payload.code;
    if (payload.google) error.google = payload.google;
    throw error;
  }
  return payload.data;
};

export const api = {
  login: (email, password) => request('/auth/login', { method: 'POST', body: { email, password } }),
  loginWithGoogle: (credential, registration) => request('/auth/google', { method: 'POST', body: { credential, registration } }),
  forgotPassword: (identifier) => request('/auth/password/forgot', { method: 'POST', body: { identifier } }),
  verifyPasswordReset: (identifier, code) => request('/auth/password/verify', { method: 'POST', body: { identifier, code } }),
  resetPassword: (reset_token, password) => request('/auth/password/reset', { method: 'POST', body: { reset_token, password } }),
  registerAgency: (agency) => request('/auth/register/agency', { method: 'POST', body: agency }),
  registerDriver: (driver) => request('/auth/register/driver', { method: 'POST', body: driver }),
  getMe: (token) => request('/auth/me', { token }),
  getAgencyRides: (token, status) =>
    request(`/rides/agency${status ? `?status=${encodeURIComponent(status)}` : ''}`, { token }),
  publishRide: (token, ride) => request('/rides', { method: 'POST', token, body: ride }),
  getAgencyPayments: (token) => request('/payments/agency', { token }),
  forecastDemand: (token, target) => request('/ai/demand/forecast', { method: 'POST', token, body: target }),
  getDriverProfile: (token) => request('/drivers/profile', { token }),
  setDriverAvailability: (token, is_available) => request('/drivers/availability', { method: 'PATCH', token, body: { is_available } }),
  saveVehicle: (token, vehicle) => request('/drivers/vehicle', { method: 'POST', token, body: vehicle }),
  addDriverPreference: (token, preference) => request('/drivers/preferences', { method: 'POST', token, body: preference }),
  geocodeDriverPreferences: (token, force = false) =>
    request('/drivers/preferences/geocode', { method: 'POST', token, body: { force } }),
  uploadDriverDocument: (token, document) => request('/drivers/documents', { method: 'POST', token, body: document }),
  reprocessDocumentOcr: (token, documentId) =>
    request(`/drivers/documents/${documentId}/ocr`, { method: 'POST', token }),
  confirmDocumentOcr: (token, documentId, details) =>
    request(`/drivers/documents/${documentId}/ocr`, { method: 'PATCH', token, body: details }),
  getDriversForReview: (token, status) =>
    request(`/drivers/review${status ? `?status=${encodeURIComponent(status)}` : ''}`, { token }),
  getDriverForReview: (token, driverId) => request(`/drivers/review/${driverId}`, { token }),
  reviewDriver: (token, driverId, status, notes) => request(`/drivers/review/${driverId}`, { method: 'POST', token, body: { status, notes } }),
  getMatchingRides: (token) => request('/rides/matching', { token }),
  getOpenOpportunities: (token) => request('/rides/opportunities', { token }),
  respondToRide: (token, rideId, response) => request(`/rides/${rideId}/respond`, { method: 'POST', token, body: { response } }),
  getRideCompatibility: (token, rideId) => request(`/ai/rides/${rideId}/compatibility`, { token }),
  getRideEta: (token, rideId) => request(`/ai/rides/${rideId}/eta`, { token }),
  getDriverPayments: (token) => request('/payments/driver', { token }),
  getRideById: (token, rideId) => request(`/rides/${rideId}`, { token }),
  getRideAssignments: (token, rideId) => request(`/rides/${rideId}/assignments`, { token }),
  completeTrip: (token, rideId, data) => request(`/payments/complete/${rideId}`, { method: 'POST', token, body: data }),
  requestTripCompletion: (token, rideId, data) =>
    request(`/payments/request/${rideId}`, { method: 'POST', token, body: data }),
  getRidePayment: (token, rideId) => request(`/payments/ride/${rideId}`, { token }),
  updatePaymentStatus: (token, paymentId, status) => request(`/payments/${paymentId}/status`, { method: 'PATCH', token, body: { status } }),

  // Live GPS tracking
  getRideTracking: (token, rideId) => request(`/rides/${rideId}/tracking`, { token }),
  sendRideLocation: (token, rideId, location) =>
    request(`/rides/${rideId}/location`, { method: 'POST', token, body: location }),
  geocodeRide: (token, rideId) => request(`/rides/${rideId}/geocode`, { method: 'POST', token }),
  getLastMinuteRides: (token) => request('/rides/last-minute', { token }),
  claimLastMinuteRide: (token, rideId) => request(`/rides/${rideId}/claim-last-minute`, { method: 'POST', token }),
  cancelRide: (token, rideId, reason) => request(`/rides/${rideId}/cancel`, { method: 'POST', token, body: { reason } }),
  deleteDriverPreference: (token, preferenceId) => request(`/drivers/preferences/${preferenceId}`, { method: 'DELETE', token }),

  // Notifications
  getNotifications: (token, unreadOnly = false) =>
    request(`/notifications${unreadOnly ? '?unread=true' : ''}`, { token }),
  getNotificationUnread: (token) => request('/notifications/unread-count', { token }),
  markNotificationRead: (token, id) =>
    request(`/notifications/${id}/read`, { method: 'PATCH', token }),
  markAllNotificationsRead: (token) =>
    request('/notifications/read-all', { method: 'POST', token }),

  // Ride-scoped messages (REST + 10-second polling)
  getMessageThreads: (token) => request('/messages/threads', { token }),
  getMessageUnread: (token) => request('/messages/unread-count', { token }),
  getConversation: (token, rideId, counterpartUserId) =>
    request(
      `/messages/ride/${rideId}${counterpartUserId ? `?counterpart_user_id=${counterpartUserId}` : ''}`,
      { token }
    ),
  sendMessage: (token, rideId, content, counterpartUserId) =>
    request(`/messages/ride/${rideId}`, {
      method: 'POST',
      token,
      body: { content, counterpart_user_id: counterpartUserId },
    }),

  // Private document download: fetch with the JWT, then open a local blob URL.
  downloadDocument: async (token, documentId) => {
    let response;
    try {
      response = await fetch(`${BASE_URL}/api/drivers/documents/${documentId}/file`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      throw new Error('Cannot reach the TripLink backend.');
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.message || `Document download failed (${response.status}).`);
    }
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  },
};
