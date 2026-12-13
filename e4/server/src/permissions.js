// E4 role-permission matrix (NFR-04): every endpoint lists the roles allowed to call it.
// An endpoint that is not in this table is denied for everyone.
const ROLES = ['admin', 'coordinator', 'judge', 'student'];

const MATRIX = {
  'GET /auth/me':               ['admin', 'coordinator', 'judge', 'student'],
  'POST /auth/change-password': ['admin', 'coordinator', 'judge', 'student'],
  'POST /auth/logout':          ['admin', 'coordinator', 'judge', 'student'],
  'GET /admin/overview':        ['admin'],
  'GET /events':                ['admin', 'coordinator', 'student', 'judge'],
  'POST /events':               ['coordinator'],
  'PUT /events/:id':            ['coordinator'],
  'PATCH /events/:id/status':   ['admin'],
  'PATCH /events/:id/timing':   ['admin'],
  'POST /events/:id/cancel':    ['admin', 'coordinator'],
  'DELETE /events/:id':         ['admin', 'coordinator'],
  'POST /events/:id/register':  ['student'],
  'DELETE /events/:id/register':['student'],
  'GET /timetable':             ['admin', 'coordinator', 'judge', 'student'],
  'POST /timetable/generate':   ['admin'],
  'POST /timetable/publish':    ['admin'],
  'GET /schedule/me':           ['judge'],
  'GET /audit':                 ['admin'],
  'GET /notifications':         ['admin', 'coordinator'],
  'POST /notifications/read':   ['admin', 'coordinator'],
};

module.exports = { ROLES, MATRIX };
