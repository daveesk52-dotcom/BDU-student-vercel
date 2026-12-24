// Results Logic with Semester Toggle, Percentages, Print Button
document.addEventListener('DOMContentLoaded', async function() {
  const container = document.getElementById('results-content');
  const toggleContainer = document.getElementById('semester-toggle');
  if (!container) return;

  const existing = Auth.isLoggedIn() ? Auth.getStudentData() : null;
  let data = existing;

  try {
    const res = await fetch('/api/profile', { cache: 'no-store' });
    const json = await res.json();
    if (json && json.success && json.data) {
      const api = json.data;
      if (existing) {
        data = {
          ...existing,
          registrations: api.registrations?.length ? api.registrations : existing.registrations,
          courses: api.courses?.length ? api.courses : existing.courses,
          summary: api.summary || existing.summary
        };
      } else {
        data = api;
      }
      sessionStorage.setItem('bdu_logged_in', 'true');
      sessionStorage.setItem('bdu_student_data', JSON.stringify(data));
    }
  } catch (_) {}

  if (!data) {
    window.location.href = '/';
    return;
  }

  const regs = data.registrations || [];
  const courses = data.courses || [];

  let currentSemester = 0;

  function gradeClass(grade) {
    if (!grade || grade === '—') return 'grade-dash';
    if (grade.startsWith('A')) return 'grade-A';
    if (grade.startsWith('B')) return 'grade-B';
    if (grade.startsWith('C')) return 'grade-C';
    if (grade.startsWith('D')) return 'grade-D';
    if (grade === 'P') return 'grade-P';
    return 'grade-F';
  }

  function renderToggle() {
    if (!toggleContainer) return;

    let toggleHtml = '';
    regs.forEach(function(reg, index) {
      toggleHtml += '<button class="toggle-btn ' + (index === currentSemester ? 'active' : '') + '" onclick="switchSemester(' + index + ')">' +
        'Semester ' + reg.semester + ' (' + reg.acYear + ')</button>';
    });
    toggleContainer.innerHTML = toggleHtml;
    // Auto-scroll so the active tab is visible
    const activeBtn = toggleContainer.querySelector('.active');
    if (activeBtn) activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }

  function renderSemester(index) {
    const reg = regs[index];
    if (!reg) return;

    const semCourses = courses.find(function(c) { return c.semester === reg.semester && c.acYear === reg.acYear; });

    const gpaHtml = reg.sgpa || '—';
    const cgpaHtml = reg.cgpa || '—';
    const gpaClass = reg.sgpa ? 'has-gpa' : 'no-gpa';

    const semCredits = semCourses?.courses?.reduce(function(sum, c) { return sum + (parseFloat(c.credit) || 0); }, 0) || 0;

    let coursesHtml = '';
    if (semCourses && semCourses.courses) {
      semCourses.courses.forEach(function(c) {
        coursesHtml += '<div class="course-card">' +
          '<div class="course-info">' +
          '<div class="course-meta"><span class="course-code">' + c.code + '</span>' +
          '<span class="course-credits">· ' + c.credit + ' cr</span></div>' +
          '<div class="course-name">' + c.title + '</div>' +
          '<div class="course-points">' + c.points + ' pts</div>' +
          '</div>' +
          '<div class="course-score-wrap">' +
          '<div class="course-percentage">' + (c.percentage || '—') + '</div>' +
          '<span class="grade-badge ' + gradeClass(c.grade) + '">' + (c.grade || '—') + '</span>' +
          '</div>' +
          '</div>';
      });
    } else {
      coursesHtml = '<div class="course-empty">No courses registered yet.</div>';
    }

    const html = '<div class="semester-block">' +
      '<div class="semester-label">Semester ' + reg.semester + ' (' + reg.acYear + ') ' +
      '<span class="badge-passed">' + (reg.status || 'Pass') + '</span></div>' +
      '<div class="gpa-grid">' +
      '<div class="gpa-card-primary ' + gpaClass + '">' +
      '<div class="gpa-label">Semester GPA</div>' +
      '<div class="gpa-value">' + gpaHtml + '</div>' +
      '<div class="gpa-status">' + (reg.status || 'Pass') + '</div>' +
      '</div>' +
      '<div class="gpa-card-secondary">' +
      '<div class="gpa-label">CGPA</div>' +
      '<div class="gpa-value">' + cgpaHtml + '</div>' +
      '<div class="gpa-credit-hours">' + semCredits + ' Credit Hours</div>' +
      '</div>' +
      '</div>' +
      '<div class="courses-title">Course Results</div>' +
      coursesHtml +
      '</div>' +
      '<button onclick="location.href=\'/pages/grade-report.html\'" class="btn-print-report">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg> Print Grade Report</button>';

    container.innerHTML = html;
  }

  window.switchSemester = function(index) {
    currentSemester = index;
    renderToggle();
    renderSemester(index);
  };

  renderToggle();
  renderSemester(0);
});
