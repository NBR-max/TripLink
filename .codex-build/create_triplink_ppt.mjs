import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Presentation, PresentationFile } from '@oai/artifact-tool';

const workspaceDir = '/Users/macbookair/Documents/triplink';
const skillDir = '/Users/macbookair/.codex/plugins/cache/openai-primary-runtime/presentations/26.1112.11217/skills/presentations';
const outDir = path.join(workspaceDir, 'deliverables');
const stagingDir = path.join(workspaceDir, '.codex-finalizer');
const finalPath = path.join(outDir, 'TripLink-Project-Presentation.pptx');
const runtimePython = '/Users/macbookair/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3';
await fs.mkdir(outDir, { recursive: true });
await fs.mkdir(stagingDir, { recursive: true });

const deck = Presentation.create({ slideSize: { width: 1280, height: 720 } });
const C = { navy: '#102A43', teal: '#0F766E', mint: '#CCFBF1', sky: '#E0F2FE', slate: '#475569', pale: '#F8FAFC', line: '#CBD5E1', white: '#FFFFFF', green: '#047857', amber: '#B45309' };
const page = { left: 64, top: 50, width: 1152, height: 620 };

function box(slide, text, left, top, width, height, { size = 18, color = C.navy, bold = false, fill = 'none', line = 'none', align = 'left' } = {}) {
  const shape = slide.shapes.add({ geometry: 'textbox', position: { left, top, width, height }, fill, line: { style: 'solid', fill: line, width: line === 'none' ? 0 : 1 } });
  shape.text = text;
  shape.text.style = { fontFamily: 'Aptos', fontSize: size, color, bold, textAlign: align, verticalAlignment: 'middle', marginLeft: 8, marginRight: 8, marginTop: 6, marginBottom: 6 };
  return shape;
}
function rect(slide, left, top, width, height, fill, radius = 'rounded-xl') {
  return slide.shapes.add({ geometry: 'roundRect', position: { left, top, width, height }, fill, line: { style: 'solid', fill, width: 0 }, borderRadius: radius });
}
function heading(slide, title, subtitle = '') {
  box(slide, title, page.left, 42, 920, 56, { size: 30, bold: true });
  if (subtitle) box(slide, subtitle, page.left, 98, 1050, 30, { size: 14, color: C.slate });
  rect(slide, page.left, 134, 74, 5, C.teal, 'rounded');
}
function footer(slide, number) { box(slide, `TripLink  |  College Project  |  ${number}`, 960, 680, 250, 20, { size: 10, color: C.slate, align: 'right' }); }
function card(slide, title, body, left, top, width, height, accent = C.teal) {
  rect(slide, left, top, width, height, C.white);
  const border = slide.shapes.add({ geometry: 'roundRect', position: { left, top, width, height }, fill: 'none', line: { style: 'solid', fill: C.line, width: 1 }, borderRadius: 'rounded-xl' });
  rect(slide, left, top, 7, height, accent, 'rounded');
  box(slide, title, left + 20, top + 16, width - 32, 30, { size: 17, bold: true });
  box(slide, body, left + 20, top + 52, width - 34, height - 66, { size: 13, color: C.slate });
  return border;
}

// 1 Cover
{
  const s = deck.slides.add(); s.background.fill = C.pale;
  rect(s, 0, 0, 440, 720, C.teal, 'none');
  box(s, 'TRIPLINK', 72, 86, 270, 36, { size: 16, color: '#99F6E4', bold: true });
  box(s, 'Smart travel-agency and cab-driver coordination', 72, 152, 300, 205, { size: 40, color: C.white, bold: true });
  box(s, 'System architecture, algorithm analysis, and technology stack', 72, 390, 280, 80, { size: 18, color: '#CCFBF1' });
  box(s, 'College project presentation', 72, 610, 260, 30, { size: 14, color: '#99F6E4' });
  box(s, 'TripLink connects agencies with verified drivers, publishes rides, matches eligible vehicles, and supports demand forecasting.', 505, 165, 610, 100, { size: 27, bold: true });
  card(s, 'Agency workspace', 'Publish requirements\nReview driver documents\nTrack allocations and payments', 505, 336, 205, 190, C.teal);
  card(s, 'Driver workspace', 'Upload documents\nSet availability\nAccept matching rides', 745, 336, 205, 190, '#0284C7');
  card(s, 'AI service', 'Compatibility scoring\nDemand forecasting\nOperational planning', 985, 336, 205, 190, '#7C3AED');
}

// 2 Problem and solution
{
  const s = deck.slides.add(); s.background.fill = C.pale; heading(s, 'The coordination problem', 'Travel agencies need a trusted, shared way to find suitable cab drivers');
  card(s, 'Before TripLink', 'Driver documents move through links and messages. Agencies repeat verification. Ride requirements and driver responses stay fragmented.', 64, 180, 335, 305, '#DC2626');
  card(s, 'TripLink approach', 'One driver profile stores vehicle details and uploaded documents. Any agency can review it. One approval makes the verified profile reusable across agencies.', 472, 180, 335, 305, C.teal);
  card(s, 'Operational outcome', 'Agencies publish ride requirements and notify every eligible driver at the same time. Drivers choose whether to accept or decline.', 880, 180, 335, 305, '#0284C7');
  box(s, 'Shared verification reduces repeated document collection while retaining the agency that approved the profile in the audit trail.', 135, 555, 1010, 50, { size: 20, color: C.teal, bold: true, align: 'center' }); footer(s, 2);
}

// 3 architecture
{
  const s = deck.slides.add(); s.background.fill = C.white; heading(s, 'System architecture', 'A React client uses an Express API, MySQL data layer, and a separate Python AI service');
  card(s, 'Frontend', 'React + Vite\nAgency console\nDriver console\nGoogle Identity button', 65, 190, 210, 260, C.teal);
  card(s, 'Backend API', 'Express routes\nJWT authentication\nRole authorization\nDocument file handling', 370, 190, 210, 260, '#0284C7');
  card(s, 'MySQL database', 'Users and roles\nDrivers, vehicles, documents\nRides, allocations, payments\nVerification audit trail', 675, 190, 210, 260, '#7C3AED');
  card(s, 'AI microservice', 'FastAPI\nRide compatibility score\nDemand forecast\nJSON API response', 980, 190, 210, 260, '#D97706');
  box(s, 'HTTPS / JSON', 274, 294, 98, 32, { size: 12, color: C.slate, align: 'center' });
  box(s, 'SQL queries', 580, 294, 95, 32, { size: 12, color: C.slate, align: 'center' });
  box(s, 'HTTP request', 885, 294, 95, 32, { size: 12, color: C.slate, align: 'center' });
  box(s, 'Authentication and business rules stay in the backend. The database remains the source of truth for shared verification and ride operations.', 130, 535, 1020, 48, { size: 18, color: C.slate, align: 'center' }); footer(s, 3);
}

// 4 verification design
{
  const s = deck.slides.add(); s.background.fill = C.pale; heading(s, 'Shared driver verification design', 'Documents are uploaded as files, reviewed by agencies, and reused throughout TripLink');
  const labels = [
    ['1. Driver uploads', 'Licence and vehicle registration as PDF, JPG, or PNG'],
    ['2. System stores', 'Central document records with a pending status'],
    ['3. Agency reviews', 'Agency can view every required document and add a note'],
    ['4. Profile becomes reusable', 'Approval updates the driver status and audit record']
  ];
  labels.forEach(([title, body], i) => { const x = 70 + i * 290; rect(s, x, 230, 230, 155, i === 3 ? C.mint : C.white); box(s, title, x + 16, 252, 198, 35, { size: 17, bold: true, color: i === 3 ? C.green : C.navy }); box(s, body, x + 16, 305, 196, 58, { size: 13, color: C.slate }); if (i < 3) box(s, '›', x + 238, 280, 36, 36, { size: 34, color: C.teal, bold: true, align: 'center' }); });
  card(s, 'Audit and access rules', 'agency_driver_verifications records the reviewer, status, note, and timestamps. A new driver upload resets the profile to pending so an agency reviews the changed document.', 190, 470, 900, 110, C.teal); footer(s, 4);
}

// 5 algorithm
{
  const s = deck.slides.add(); s.background.fill = C.white; heading(s, 'Ride-matching algorithm', 'The matching engine checks eligibility before it sends a ride notification');
  card(s, 'Input', 'Ride details: vehicle type, seat count, pickup, destination, shift, and distance.', 65, 190, 210, 250, '#0284C7');
  card(s, 'Filter 1', 'Select drivers who are both verified and currently available.', 330, 190, 210, 250, C.teal);
  card(s, 'Filter 2', 'Keep active vehicles with the required type and enough seats.', 595, 190, 210, 250, '#7C3AED');
  card(s, 'Filter 3', 'Check optional route, shift, and maximum-distance preferences.', 860, 190, 210, 250, '#D97706');
  box(s, 'Every eligible driver receives the notification simultaneously. The first accepted response becomes the primary assignment and later accepted responses can become backups.', 150, 515, 980, 55, { size: 19, color: C.navy, bold: true, align: 'center' });
  box(s, 'Complexity: database filtering uses indexed queries. For m candidate driver-vehicle rows, the final eligibility scan is O(m); notification insertion is O(k) for k matching drivers.', 125, 600, 1030, 30, { size: 13, color: C.slate, align: 'center' }); footer(s, 5);
}

// 6 other algorithms
{
  const s = deck.slides.add(); s.background.fill = C.pale; heading(s, 'Algorithm analysis', 'TripLink uses rule-based matching and lightweight AI scoring for explainable decisions');
  const table = s.tables.add({ position: { left: 80, top: 175, width: 1120, height: 325 }, rows: 5, columns: 4 });
  const rows = [
    ['Algorithm', 'Purpose', 'Main inputs', 'Time complexity'],
    ['Eligibility matching', 'Find drivers who can receive a ride', 'Availability, verification, vehicle, preferences', 'O(m + k) after indexed lookup'],
    ['Ride-response allocation', 'Store primary and backup drivers', 'Accepted responses ordered by time', 'O(a log a) for a accepted responses'],
    ['Compatibility score', 'Explain driver fit for one ride', 'Route, shift, distance, vehicle', 'O(1) per driver-ride pair'],
    ['Demand forecast', 'Estimate expected ride volume', 'Historical ride records and target date/time', 'O(h) for h historical records']
  ];
  rows.forEach((row, r) => row.forEach((value, c) => { const cell = table.cell(r, c); cell.text = value; cell.fill = r === 0 ? C.teal : r % 2 ? C.white : '#F1F5F9'; cell.text.style = { fontFamily: 'Aptos', fontSize: r === 0 ? 14 : 13, bold: r === 0, color: r === 0 ? C.white : C.navy, verticalAlignment: 'middle', marginLeft: 8, marginRight: 8 }; }));
  box(s, 'The project deliberately favors transparent rules for operational eligibility. AI outputs assist planning and do not replace agency approval.', 155, 560, 970, 48, { size: 18, color: C.teal, bold: true, align: 'center' }); footer(s, 6);
}

// 7 tech and security
{
  const s = deck.slides.add(); s.background.fill = C.white; heading(s, 'Technology stack and security', 'Each technology supports a clear part of the TripLink workflow');
  card(s, 'Client layer', 'React 19, Vite, Tailwind CSS\nResponsive agency and driver interfaces\nGoogle Identity Services for one-tap sign-in', 65, 175, 330, 245, C.teal);
  card(s, 'Server layer', 'Node.js, Express 5, bcryptjs, JSON Web Tokens\nRole-based route protection\nDirect document upload endpoint', 475, 175, 330, 245, '#0284C7');
  card(s, 'Data and AI', 'MySQL 8 with indexes and foreign keys\nPython FastAPI service\nScoring and forecasting modules', 885, 175, 330, 245, '#7C3AED');
  card(s, 'Key safeguards', 'Passwords use bcrypt hashes. JWT protects API routes. Google ID tokens are checked for their configured client ID. Uploaded documents accept PDF, JPG, and PNG files with a size limit.', 150, 505, 980, 105, C.green); footer(s, 7);
}

// 8 closing
{
  const s = deck.slides.add(); s.background.fill = C.teal;
  box(s, 'TripLink', 70, 82, 250, 40, { size: 18, color: '#99F6E4', bold: true });
  box(s, 'A shared platform for trusted transport coordination', 70, 170, 820, 100, { size: 40, color: C.white, bold: true });
  box(s, 'The project combines reusable driver verification, fair ride matching, operational dashboards, and AI-assisted planning in one system.', 70, 305, 760, 80, { size: 21, color: '#CCFBF1' });
  card(s, 'Project deliverables', 'System architecture\nAlgorithm analysis\nTechnology stack\nDriver verification improvement\nGoogle sign-in integration', 885, 165, 260, 290, '#99F6E4');
  box(s, 'Thank you', 70, 585, 300, 50, { size: 25, color: C.white, bold: true }); footer(s, 8);
}

const candidatePath = path.join(stagingDir, 'TripLink-Project-Presentation-candidate.pptx');
await (await PresentationFile.exportPptx(deck)).save(candidatePath);
const { finalizePresentation } = await import(pathToFileURL(path.join(skillDir, 'container_tools/artifact_tool_utils.mjs')).href);
await finalizePresentation({
  explicitTotalSlideCount: 8,
  requiredNativeTableOwnerSlides: [6],
  workspaceDir,
  candidatePath,
  finalPath,
  pythonExecutable: runtimePython,
  integrityValidatorPath: path.join(skillDir, 'container_tools/inspect_presentation_package_integrity.py'),
  layoutValidatorPath: path.join(skillDir, 'container_tools/inspect_presentation_layout_geometry.py'),
  layoutArgs: ['--expected-slide-size-emu', '12192000,6858000', '--validate-bullet-geometry', '--validate-heading-fit', '--require-native-table-slide', '6'],
  fontPolicy: { basis: 'design', families: ['Aptos'] },
  verifyArtifactToolImport: true,
  receiptPath: path.join(stagingDir, 'TripLink-Project-Presentation.validation.json')
});
console.log(finalPath);
