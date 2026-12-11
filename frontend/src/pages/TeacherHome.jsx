// Teacher screens: their own dashboard, daily attendance, past reports, examinations, students,
// messages with the parents of their students, the class diary and the gallery.
// Teachers only ever see their own assigned classes (the backend filters them).

import { useEffect, useState } from 'react';
import { getClasses, getNewFeedbackReplyCount, getUnreadMessageCount } from '../api';
import Layout from '../components/Layout.jsx';
import TeacherDashboard from '../components/TeacherDashboard.jsx';
import AttendanceForm from '../components/AttendanceForm.jsx';
import Reports from '../components/Reports.jsx';
import StudentsManager from '../components/StudentsManager.jsx';
import TeacherExams from '../components/TeacherExams.jsx';
import Messages from '../components/Messages.jsx';
import Diary from '../components/Diary.jsx';
import Gallery from '../components/Gallery.jsx';
import Feedback from '../components/Feedback.jsx';
import useUnreadCount from '../useUnreadCount';

const MENU = [
  { id: 'dashboard', label: 'Dashboard', icon: 'dashboard' },
  { id: 'attendance', label: 'Daily attendance', icon: 'attendance' },
  { id: 'reports', label: 'My reports', icon: 'reports' },
  { id: 'exams', label: 'Examinations', icon: 'exams' },
  { id: 'students', label: 'My students', icon: 'students' },
  { id: 'messages', label: 'Messages', icon: 'messages' },
  { id: 'diary', label: 'Diary', icon: 'diary' },
  { id: 'feedback', label: 'Complaints & suggestions', icon: 'feedback', badgeLabel: 'new replies' },
  { id: 'gallery', label: 'Gallery', icon: 'gallery' },
];

export default function TeacherHome({ user, onLogout }) {
  const [page, setPage] = useState('dashboard');
  const [classes, setClasses] = useState(null); // null = still loading
  const [error, setError] = useState('');
  const [unread, refreshUnread] = useUnreadCount(getUnreadMessageCount, 'messages');
  const [newReplies, refreshReplies] = useUnreadCount(getNewFeedbackReplyCount, 'feedback');
  const badges = { messages: unread, feedback: newReplies };
  const items = MENU.map((item) => ({ ...item, badge: badges[item.id] }));

  useEffect(() => {
    getClasses()
      .then(setClasses)
      .catch((err) => setError(err.message));
  }, []);

  return (
    <Layout user={user} items={items} current={page} onNavigate={setPage} onLogout={onLogout}>
      {error && <p className="error">{error}</p>}

      {page === 'dashboard' && (
        <TeacherDashboard
          user={user}
          onTakeAttendance={() => setPage('attendance')}
          onMessages={() => setPage('messages')}
        />
      )}

      {page === 'attendance' && (
        <>
          <div className="page-title">
            <div>
              <h1>Daily attendance</h1>
              {classes && (
                <p className="subtitle">
                  My classes: {classes.length ? classes.map((c) => c.name).join(', ') : 'none'}
                </p>
              )}
            </div>
          </div>
          {classes && classes.length === 0 && (
            <p className="card">No classes are assigned to you yet. Please ask the admin.</p>
          )}
          {classes && classes.length > 0 && <AttendanceForm classes={classes} />}
        </>
      )}

      {page === 'reports' && <Reports user={user} />}
      {page === 'exams' && <TeacherExams />}
      {page === 'students' && <StudentsManager />}
      {page === 'messages' && <Messages onRead={refreshUnread} />}
      {page === 'diary' && <Diary user={user} />}
      {page === 'feedback' && <Feedback user={user} onChange={refreshReplies} />}
      {page === 'gallery' && <Gallery user={user} />}
    </Layout>
  );
}
