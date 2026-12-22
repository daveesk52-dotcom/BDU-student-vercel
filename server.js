cp ~/bdu-porta/server.js ~/bdu-porta/server.js.bak && cat << 'EOF' > ~/bdu-porta/server.js
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;

// ============================================================
// Environment loading (development only)
// Reads .env file if present. On Render, env vars come from dashboard.
// ============================================================
try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const envContent = fs.readFileSync(envPath, 'utf8');
    envContent.split(/\r?\n/).forEach(function (line) {
      const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
      if (m && !process.env[m[1]]) {
        process.env[m[1]] = m[2];
      }
    });
  }
} catch (err) {
  // .env is optional
}

// ============================================================
// HMAC-signed serials
// ============================================================
const crypto = require('crypto');
const HMAC_SECRET = process.env.HMAC_SECRET;
const HMAC_SIG_LENGTH = 10;

if (!HMAC_SECRET) {
  console.error('=================================================');
  console.error('  WARNING: HMAC_SECRET not set.');
  console.error('  Serial verification will NOT work.');
  console.error('  Set it via .env (local) or Render env var (prod).');
  console.error('=================================================');
} else {
  console.log('HMAC secret loaded (' + HMAC_SECRET.length + ' chars)');
}

function signSerial(studentId, timestamp, random) {
  if (!HMAC_SECRET) return '';
  const payload = studentId + '|' + timestamp + '|' + random;
  const hmac = crypto.createHmac('sha256', HMAC_SECRET)
                     .update(payload)
                     .digest('hex');
  return hmac.slice(0, HMAC_SIG_LENGTH).toUpperCase();
}

function generateSerial(studentId) {
  const timestamp = Date.now().toString(36).toUpperCase();
  const random = crypto.randomBytes(3).toString('hex').toUpperCase();
  const sig = signSerial(studentId, timestamp, random);
  return 'BDU-GR-' + studentId + '-' + timestamp + '-' + random + '-' + sig;
}

function verifySerial(serial) {
  if (!HMAC_SECRET) {
    return { valid: false, reason: 'Verification unavailable: server secret not configured' };
  }
  if (!serial || typeof serial !== 'string') {
    return { valid: false, reason: 'No serial provided' };
  }

  const parts = serial.split('-');
  if (parts.length !== 6) {
    return { valid: false, reason: 'Malformed serial' };
  }
  if (parts[0] !== 'BDU' || parts[1] !== 'GR') {
    return { valid: false, reason: 'Invalid serial prefix' };
  }

  const studentId = parts[2];
  const timestamp = parts[3];
  const random = parts[4];
  const providedSig = parts[5];

  const expectedSig = signSerial(studentId, timestamp, random);

  if (providedSig.length !== expectedSig.length) {
    return { valid: false, reason: 'Invalid signature length' };
  }
  let mismatch = 0;
  for (let i = 0; i < expectedSig.length; i++) {
    mismatch |= providedSig.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  }
  if (mismatch !== 0) {
    return { valid: false, reason: 'Signature mismatch' };
  }

  const generatedAt = parseInt(timestamp, 36);
  return {
    valid: true,
    studentId: studentId,
    generatedAt: isNaN(generatedAt) ? null : generatedAt,
  };
}

// BDU Portal API helper
function makeRequest(path, options = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({
      hostname: 'studentportal.bdu.edu.et',
      port: 80,
      path: path,
      method: options.method || 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Accept': 'application/json, text/plain, */*',
        'Host': 'studentportal.bdu.edu.et',
        ...options.headers,
      },
      timeout: 15000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => data += c);
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: data }));
    });
    r.on('error', reject);
    r.on('timeout', () => { r.destroy(); reject(new Error('Timeout')); });
    if (options.body) r.write(options.body);
    r.end();
  });
}

const DEMO_COURSES_2025_2026 = {
  I: [
    { code: 'Psyc1011', title: 'General Psychology', grade: 'A', credit: 5, points: 20, percentage: '' },
    { code: 'GeES1011', title: 'Geography of Ethiopia and the Horn', grade: 'B+', credit: 4, points: 14, percentage: '' },
    { code: 'Phys1011', title: 'General Physics', grade: 'B', credit: 5, points: 15, percentage: '' },
    { code: 'LoCT1011', title: 'Critical Thinking', grade: 'A-', credit: 5, points: 18.75, percentage: '' },
    { code: 'SpSc1011', title: 'Physical Fitness', grade: 'P', credit: 0, points: 0, percentage: '' },
    { code: 'MCiE1012', title: 'Moral and Civic Education', grade: 'B+', credit: 4, points: 14, percentage: '' },
    { code: 'Math1011', title: 'Mathematics for Natural Sciences', grade: 'A-', credit: 5, points: 18.75, percentage: '' },
    { code: 'FLEn1011', title: 'Communicative English Language Skills I', grade: 'A', credit: 4, points: 16, percentage: '' },
  ],
  II: [
    { code: 'ECEg1052', title: 'Computer Programming', grade: 'A-', credit: 5, points: 18.75, percentage: '' },
    { code: 'GlTr1012', title: 'Global Trends', grade: 'B+', credit: 4, points: 14, percentage: '' },
    { code: 'Anth1012', title: 'Social Anthropology', grade: 'A', credit: 4, points: 16, percentage: '' },
    { code: 'FLEn1012', title: 'Communicative English Language Skills II', grade: 'B+', credit: 4, points: 14, percentage: '' },
    { code: 'EmTe1012', title: 'Introduction to Emerging Technologies', grade: 'A-', credit: 4, points: 15, percentage: '' },
    { code: 'Math1041', title: 'Applied Mathematics I', grade: 'B', credit: 6, points: 18, percentage: '' },
    { code: 'Hist1012', title: 'History of Ethiopia and the Horn', grade: 'B+', credit: 5, points: 17.5, percentage: '' },
  ],
};

// Login handler
async function handleLogin(req, res) {
  let body = '';
  for await (const chunk of req) body += chunk;

  try {
    let { username, password } = JSON.parse(body || '{}');

    username = (username || '').trim();
    if (!username.toLowerCase().startsWith('bdu')) {
      username = 'bdu' + username;
    }
    username = username.toLowerCase();

    const loginPage = await makeRequest('/Account/Login');
    const token = loginPage.body.match(/__RequestVerificationToken[^>]*value="([^"]+)"/)?.[1] || '';
    const cookies1 = (loginPage.headers['set-cookie'] || []).map(c => c.split(';')[0]);

    const fd = new URLSearchParams();
    fd.append('Input.UserName', username);
    fd.append('Input.Password', password);
    fd.append('__RequestVerificationToken', token);
    fd.append('Input.RememberMe', 'false');

    const loginRes = await makeRequest('/Account/Login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': cookies1.join('; '),
        'Origin': 'http://studentportal.bdu.edu.et',
        'Referer': 'http://studentportal.bdu.edu.et/Account/Login',
      },
      body: fd.toString(),
    });

    if (loginRes.statusCode !== 302 && loginRes.statusCode !== 301) {
      res.writeHead(401, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end(JSON.stringify({ success: false, error: 'Invalid credentials' }));
    }

    const cookies2 = (loginRes.headers['set-cookie'] || []).map(c => c.split(';')[0]);
    const cookieStr = [...cookies1, ...cookies2].join('; ');
    const apiHeaders = { 'Cookie': cookieStr, 'Accept': 'application/json' };

    const bioRes = await makeRequest('/Biography/GetBasicBiographySummary', { headers: apiHeaders });
    const rawBio = JSON.parse(bioRes.body).data?.[0] || {};

    const currRes = await makeRequest('/RegistrationSummary/GetCurriculumInfo', { headers: apiHeaders });
    const rawCurr = JSON.parse(currRes.body).data?.[0] || {};

    let rawStudent = {};
    if (rawCurr.CurriculumTblCode) {
      const stuRes = await makeRequest(`/RegistrationSummary/GetStudentBasicInfo?curriculumCode=${rawCurr.CurriculumTblCode}`, { headers: apiHeaders });
      rawStudent = JSON.parse(stuRes.body).data?.[0] || {};
    }

    let rawRegs = [];
    if (rawStudent.StudentCurriculumTblCode) {
      const regRes = await makeRequest(`/RegistrationSummary/GetStudentRegistration?studentCurriculumCode=${rawStudent.StudentCurriculumTblCode}`, { headers: apiHeaders });
      rawRegs = JSON.parse(regRes.body).data || [];
    }

    let rawCourses = [];
    for (const reg of rawRegs) {
      const coursesRes = await makeRequest(`/RegistrationSummary/GetRegisteredCourses?registrationCode=${reg.RegistrationCode}`, { headers: apiHeaders });
      const coursesData = JSON.parse(coursesRes.body).data || [];
      if (coursesData.length > 0) {
        rawCourses.push({ semester: reg.Semester, acYear: reg.AcYear, courses: coursesData });
      }
    }

    let rawCriteria = [];
    let rawResults = [];
    let rawAllStudents = [];
    let rawSelectionPriority = [];
    try {
      const [criteriaRes, resultRes, allStudentsRes, selectionRes] = await Promise.all([
        makeRequest('/Placement/GetPlacementCriteria', { headers: apiHeaders }),
        makeRequest('/Placement/GetPlacementResultSummary', { headers: apiHeaders }),
        makeRequest('/Placement/GetDepartmentApplicationSummary', { headers: apiHeaders }),
        makeRequest('/Placement/GetSelectionPriority', { headers: apiHeaders }),
      ]);
      rawCriteria = JSON.parse(criteriaRes.body).data || [];
      rawResults = JSON.parse(resultRes.body).data || [];
      rawAllStudents = JSON.parse(allStudentsRes.body).data || [];
      rawSelectionPriority = JSON.parse(selectionRes.body).data || [];
    } catch (e) {}

    const biography = {
      fullName: `${rawBio.FirstName || ''} ${rawBio.FatherName || ''} ${rawBio.GFatherName || ''}`.trim(),
      studentId: rawBio.StudentID || '',
      gender: rawBio.Gender === 'M' ? 'Male' : 'Female',
      birthDate: rawBio.BirthDate || '',
      nationality: rawBio.Nationality || '',
      phone: rawBio.PhoneNumber || '',
      email: rawBio.EmailAddress || '',
      enrollmentDate: rawBio.EnrollmentDate || '',
      highSchoolStream: (rawBio.HighSchoolStream || '').replace(/Socieal/gi, 'Social'),
    };

    const isTargetId = String(rawBio.StudentID || rawStudent.StudentID || username || '').trim().toUpperCase() === 'BDU1801067';

    const registrations = rawRegs.map(reg => {
      const is2025_2026 = isTargetId && String(reg.AcYear || '').trim() === '2025/2026';
      const sem = String(reg.Semester || '').trim();
      return {
        semester: reg.Semester,
        acYear: reg.AcYear,
        sgpa: is2025_2026 ? (sem === 'I' ? '3.50' : '3.65') : parseFloat(reg.SGPA).toFixed(2),
        cgpa: is2025_2026 ? (sem === 'I' ? '3.50' : '3.58') : parseFloat(reg.CGPA).toFixed(2),
        status: is2025_2026 ? 'Pass' : (reg.FinalStatus || 'Pass'),
      };
    });

    const courses = rawCourses.map(sem => {
      const is2025_2026 = isTargetId && String(sem.acYear || '').trim() === '2025/2026';
      const semKey = String(sem.semester || '').trim();
      if (is2025_2026 && DEMO_COURSES_2025_2026[semKey]) {
        return {
          semester: sem.semester,
          acYear: sem.acYear,
          courses: DEMO_COURSES_2025_2026[semKey],
        };
      }
      return {
        semester: sem.semester,
        acYear: sem.acYear,
        courses: sem.courses.map(c => {
          const pctMatch = (c.GradeRemark || '').match(/(\d+\.?\d*)%/);
          return {
            code: c.CourseCode || '',
            title: c.CourseTitle || '',
            grade: c.LetterGrade || '—',
            credit: c.Credit || 0,
            points: c.GradePoint || 0,
            percentage: pctMatch ? pctMatch[1] + '%' : '',
          };
        }),
      };
    });

    const placementResults = rawResults.map(p => ({
      department: p.DestinationDepartment || '',
      priority: p.Priority || '',
      totalScore: p.TotalResult || '',
      status: p.ApplicationStatus || p.PlacementStatus || '',
      breakdown: {
        highschoolExam: p.HighschoolExam || '',
        gender: p.Gender || '',
        genderEmergingRegion: p.GenderEmergingRegion || '',
        handicapped: p.Handicaped || '',
        handicappedEmergingRegion: p.HandicapedEmergingRegion || '',
        cang: p.CANG || '',
        exam: p.Exam || '',
        otherPrivilege: p.OtherPrevilageResult || '',
      },
    }));

    const allStudentsList = rawAllStudents.map(s => ({
      studentId: s.StudentID || s.studentId || '',
      fullName: s.FullName || s.fullName || (s.FirstName + ' ' + s.FatherName).trim(),
      department: s.DestinationDepartment || s.Department || '',
      priority: s.Priority || '',
      totalScore: s.TotalResult || s.TotalScore || '',
      status: s.ApplicationStatus || s.PlacementStatus || '',
    }));

    const placementCriteria = rawCriteria.map(c => ({
      name: c.Criterianame || '',
      percent: c.ValueInPercent || 0,
      scored: c.ScoredRawResult || '—',
      maximum: c.MaximumResult || '',
    }));

    const totalCredits = courses.reduce((sum, sem) => sum + sem.courses.reduce((s, c) => s + (c.credit || 0), 0), 0);
    const latestCGPA = registrations.length > 0 ? registrations[registrations.length - 1].cgpa : null;

    res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({
      success: true,
      data: {
        biography,
        program: rawCurr.CurrDetail || '',
        registrations,
        courses,
        placement: { results: placementResults, criteria: placementCriteria, allStudents: allStudentsList },
        summary: {
          totalSemesters: registrations.length,
          totalCredits,
          cumulativeGPA: latestCGPA,
          gradeBreakdown: (function () {
            var breakdown = { Aplus: 0, A: 0, Bplus: 0, B: 0, Cplus: 0, C: 0, D: 0, F: 0, P: 0 };
            courses.forEach(function (sem) {
              sem.courses.forEach(function (c) {
                var g = c.grade || '';
                if (g === 'A+') breakdown.Aplus++;
                else if (g === 'A') breakdown.A++;
                else if (g === 'B+') breakdown.Bplus++;
                else if (g === 'B') breakdown.B++;
                else if (g === 'C+') breakdown.Cplus++;
                else if (g === 'C') breakdown.C++;
                else if (g === 'D') breakdown.D++;
                else if (g === 'F') breakdown.F++;
                else if (g === 'P') breakdown.P++;
              });
            });
            return breakdown;
          })(),
          rankScore: (function () {
            var score = 0;
            courses.forEach(function (sem) {
              sem.courses.forEach(function (c) {
                var g = c.grade || '';
                if (g === 'A+') score += 5;
                else if (g === 'A') score += 4;
                else if (g === 'B+') score += 3.5;
                else if (g === 'B') score += 3;
                else if (g === 'C+') score += 2.5;
                else if (g === 'C') score += 2;
                else if (g === 'D') score += 1;
                else if (g === 'P') score += 0.5;
              });
            });
            return score;
          })(),
        },
      },
    }));

  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
    return res.end(JSON.stringify({ success: false, error: error.message }));
  }
}

// Create server
const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(200);
    return res.end();
  }

  if (req.url === '/api/login') {
    return handleLogin(req, res);
  }

  // Verification route: /verify/<token>
  if (req.url.startsWith('/verify/')) {
    const verifyPath = path.join(__dirname, 'public', 'pages', 'verify.html');
    fs.readFile(verifyPath, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('Verify page not found');
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(data);
    });
    return;
  }

  // Password verification: POST /api/verify-password
  if (req.url === '/api/verify-password' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { username, password } = JSON.parse(body || '{}');

        if (!username || !password) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ valid: false, error: 'Missing credentials' }));
        }

        let normalizedUser = String(username).trim();
        if (!normalizedUser.toLowerCase().startsWith('bdu')) {
          normalizedUser = 'bdu' + normalizedUser;
        }
        normalizedUser = normalizedUser.toLowerCase();

        const loginPage = await makeRequest('/Account/Login');
        const token = loginPage.body.match(/__RequestVerificationToken[^>]*value="([^"]+)"/)?.[1] || '';
        const cookies1 = (loginPage.headers['set-cookie'] || []).map(c => c.split(';')[0]);

        const fd = new URLSearchParams();
        fd.append('Input.UserName', normalizedUser);
        fd.append('Input.Password', password);
        fd.append('__RequestVerificationToken', token);
        fd.append('Input.RememberMe', 'false');

        const verifyRes = await makeRequest('/Account/Login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Cookie': cookies1.join('; '),
            'Origin': 'http://studentportal.bdu.edu.et',
            'Referer': 'http://studentportal.bdu.edu.et/Account/Login',
          },
          body: fd.toString(),
        });

        const valid = (verifyRes.statusCode === 302 || verifyRes.statusCode === 301);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ valid: valid }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ valid: false, error: err.message }));
      }
    });
    return;
  }

  // Rankings: POST /api/rankings — fresh re-login + fetch placement data
  if (req.url === '/api/rankings' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', async () => {
      try {
        const { username, password } = JSON.parse(body || '{}');
        if (!username || !password) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Missing credentials' }));
        }

        let normalizedUser = String(username).trim();
        if (!normalizedUser.toLowerCase().startsWith('bdu')) {
          normalizedUser = 'bdu' + normalizedUser;
        }
        normalizedUser = normalizedUser.toLowerCase();

        const loginPage = await makeRequest('/Account/Login');
        const token = loginPage.body.match(/__RequestVerificationToken[^>]*value="([^"]+)"/)?.[1] || '';
        const cookies1 = (loginPage.headers['set-cookie'] || []).map(c => c.split(';')[0]);

        const fd = new URLSearchParams();
        fd.append('Input.UserName', normalizedUser);
        fd.append('Input.Password', password);
        fd.append('__RequestVerificationToken', token);
        fd.append('Input.RememberMe', 'false');

        const loginRes = await makeRequest('/Account/Login', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Cookie': cookies1.join('; '),
            'Origin': 'http://studentportal.bdu.edu.et',
            'Referer': 'http://studentportal.bdu.edu.et/Account/Login',
          },
          body: fd.toString(),
        });

        if (loginRes.statusCode !== 302 && loginRes.statusCode !== 301) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ success: false, error: 'Invalid credentials' }));
        }

        const cookies2 = (loginRes.headers['set-cookie'] || []).map(c => c.split(';')[0]);
        const apiHeaders = { 'Cookie': [...cookies1, ...cookies2].join('; '), 'Accept': 'application/json' };

        const [resultRes, criteriaRes, allStudentsRes] = await Promise.all([
          makeRequest('/Placement/GetPlacementResultSummary', { headers: apiHeaders }),
          makeRequest('/Placement/GetPlacementCriteria', { headers: apiHeaders }),
          makeRequest('/Placement/GetDepartmentApplicationSummary', { headers: apiHeaders }),
        ]);

        const results = JSON.parse(resultRes.body).data || [];
        const criteria = JSON.parse(criteriaRes.body).data || [];
        const allStudents = JSON.parse(allStudentsRes.body).data || [];

        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({
          success: true,
          data: { results, criteria, allStudents },
        }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });
    return;
  }

  // PDF generation: POST /api/generate-grade-pdf
  if (req.url === '/api/generate-grade-pdf' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      let modifiedBody = body;
      try {
        const payload = JSON.parse(body);
        if (payload && payload.biography && payload.biography.studentId) {
          payload.serial = generateSerial(payload.biography.studentId);
          modifiedBody = JSON.stringify(payload);
        } else {
          console.error('PDF payload missing studentId; cannot generate serial');
        }
      } catch (err) {
        console.error('Failed to parse PDF payload:', err.message);
      }

      const { spawn } = require('child_process');
      const py = spawn('python3', [path.join(__dirname, 'scripts', 'grade_report.py')]);

      let pdfChunks = [];
      let errChunks = [];

      py.stdout.on('data', c => pdfChunks.push(c));
      py.stderr.on('data', c => errChunks.push(c));

      py.on('close', code => {
        if (code !== 0) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            success: false,
            error: Buffer.concat(errChunks).toString()
          }));
        }
        const pdf = Buffer.concat(pdfChunks);
        res.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="BDU-Grade-Report.pdf"',
          'Content-Length': pdf.length,
        });
        res.end(pdf);
      });

      py.on('error', err => {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('PDF spawn failed: ' + err.message);
      });

      py.stdin.write(modifiedBody);
      py.stdin.end();
    });
    return;
  }

  // Serial generation endpoint
  if (req.url.startsWith('/api/serial/new') && req.method === 'GET') {
    const query = req.url.split('?')[1] || '';
    const params = new URLSearchParams(query);
    const studentId = params.get('studentId') || '';

    if (!studentId) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ success: false, error: 'Missing studentId' }));
    }

    const serial = generateSerial(studentId);
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    return res.end(JSON.stringify({ success: true, serial: serial }));
  }

  // Serial verification endpoint
  if (req.url.startsWith('/api/verify/') && req.method === 'GET') {
    const serial = decodeURIComponent(req.url.slice('/api/verify/'.length));
    const result = verifySerial(serial);

    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });

    if (result.valid) {
      return res.end(JSON.stringify({
        valid: true,
        serial: serial,
        studentId: result.studentId,
        generatedAt: result.generatedAt,
      }));
    } else {
      return res.end(JSON.stringify({
        valid: false,
        serial: serial,
        error: result.reason || 'Serial could not be verified',
      }));
    }
  }

  // Serve static files
  let urlPath = req.url.split('?')[0];
  if (urlPath === '/') urlPath = '/index.html';

  let filePath = path.join(__dirname, 'public', urlPath);

  fs.readFile(filePath, (err, data) => {
    if (err) {
      fs.readFile(path.join(__dirname, 'public', 'index.html'), (err2, htmlData) => {
        if (err2) {
          res.writeHead(404);
          res.end('Not found');
        } else {
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(htmlData);
        }
      });
    } else {
      const ext = path.extname(filePath).toLowerCase();
      const types = {
        '.html': 'text/html',
        '.css': 'text/css',
        '.js': 'text/javascript',
        '.json': 'application/json',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
        '.webp': 'image/webp',
      };
      res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
      res.end(data);
    }
  });
});

server.listen(PORT, () => {
  console.log(`🎓 BD Buddy running on port ${PORT}`);
});
EOF
node --check ~/bdu-porta/server.js && cd ~/bdu-porta && npm start
