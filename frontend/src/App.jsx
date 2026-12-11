// Decides which screen to show:
//   not logged in -> LoginPage
//   superadmin    -> SuperAdminHome (examinations, teachers, admins, settings)
//   admin         -> AdminHome (its menu follows the admin permissions)
//   teacher       -> TeacherHome
//   parent        -> ParentHome (their own children only)
//   owner         -> OwnerHome (the platform owner: academies and their super admins)
//
// It also loads the settings (theme and admin permissions) and shares them.
// Each academy has its own, so they are loaded again when someone logs in. The
// login page and the platform owner, who belong to no academy, always have
// EducationHub's own look (PLATFORM_SETTINGS).
//
// NOTE: this only controls which screens are visible. It is NOT real security.

import { useEffect, useState } from 'react';
import LoginPage from './pages/LoginPage.jsx';
import AdminHome from './pages/AdminHome.jsx';
import SuperAdminHome from './pages/SuperAdminHome.jsx';
import TeacherHome from './pages/TeacherHome.jsx';
import ParentHome from './pages/ParentHome.jsx';
import OwnerHome from './pages/OwnerHome.jsx';
import { getSavedUser, saveUser, clearUser } from './session';
import { getSettings } from './api';
import { applyTheme, DEFAULT_SETTINGS, PLATFORM_SETTINGS, SettingsContext } from './theme';
import { startLive, stopLive } from './live';
import LiveAlerts from './components/LiveAlerts.jsx';

export default function App() {
  const [user, setUser] = useState(getSavedUser);
  const [settings, setSettings] = useState(null); // null = still loading

  useEffect(() => {
    if (!user || user.role === 'owner') {
      handleSettingsChange(PLATFORM_SETTINGS);
      return;
    }
    let current = true; // false once someone else logs in, or this user logs out
    getSettings()
      .catch(() => DEFAULT_SETTINGS) // backend unreachable: the screens show the error
      .then((loaded) => {
        if (current) handleSettingsChange(loaded);
      });
    return () => {
      current = false;
    };
  }, [user?.id]);

  // Live updates from the academy while someone is logged in (live.js).
  useEffect(() => {
    if (user && user.role !== 'owner') startLive(user.id);
    else stopLive();
  }, [user?.id, user?.role]);

  function handleSettingsChange(newSettings) {
    applyTheme(newSettings.theme, newSettings.academyId);
    setSettings(newSettings);
  }

  function handleLogin(loggedInUser) {
    saveUser(loggedInUser);
    setSettings(null); // wait for this academy's settings (loaded again for the new user)
    setUser(loggedInUser);
  }

  function handleLogout() {
    clearUser();
    setSettings(null);
    setUser(null);
  }

  // Wait for the settings so the first screen already has the right look and menu.
  if (!settings) return null;

  let screen;
  if (!user) {
    screen = <LoginPage onLogin={handleLogin} />;
  } else if (user.role === 'superadmin') {
    screen = <SuperAdminHome user={user} onLogout={handleLogout} onSettingsSaved={handleSettingsChange} />;
  } else if (user.role === 'admin') {
    screen = <AdminHome user={user} onLogout={handleLogout} />;
  } else if (user.role === 'teacher') {
    screen = <TeacherHome user={user} onLogout={handleLogout} />;
  } else if (user.role === 'parent') {
    screen = <ParentHome user={user} onLogout={handleLogout} />;
  } else if (user.role === 'owner') {
    screen = <OwnerHome user={user} onLogout={handleLogout} />;
  } else {
    screen = <p className="error">Unknown role: {user.role}</p>;
  }

  return (
    <SettingsContext.Provider value={settings}>
      {screen}
      {user && user.role !== 'owner' && <LiveAlerts key={user.id} />}
    </SettingsContext.Provider>
  );
}
