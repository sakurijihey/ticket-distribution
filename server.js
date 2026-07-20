const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const app = express();
const port = Number(process.env.PORT || 3000);
const dataDir = path.join(__dirname, 'data');
const dataFile = path.join(dataDir, 'event.json');
const backupDir = path.join(dataDir, 'backups');
const adminSessions = new Map();
const requiredColumns = ['이름', '전화번호', '생년월일', '예매번호'];
const optionalColumns = ['회차', '좌석구역', '좌석열', '좌석번호', '티켓 구분', '특이사항'];
const upload = multer({ dest: path.join(os.tmpdir(), 'ticket-distribution-upload') });

fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(backupDir, { recursive: true });
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
app.get('/styles.css', (_, res) => res.sendFile(path.join(__dirname, 'styles.css')));

function loadEvent() {
  if (!fs.existsSync(dataFile)) return null;
  try {
    const event = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    event.people?.forEach(person => {
      person.name = normalizeName(person.name);
      if (person.original?.이름 !== undefined) person.original.이름 = normalizeName(person.original.이름);
      person.notes = normalizeNotes(person.notes);
      if (person.original?.['특이사항'] !== undefined) person.original['특이사항'] = normalizeNotes(person.original['특이사항']);
    });
    return event;
  } catch { return null; }
}
function saveEvent(event, makeBackup = true) {
  const temp = `${dataFile}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(event, null, 2), 'utf8');
  fs.renameSync(temp, dataFile);
  if (makeBackup) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(dataFile, path.join(backupDir, `event-${stamp}.json`));
    const oldBackups = fs.readdirSync(backupDir).filter(name => name.endsWith('.json')).sort();
    oldBackups.slice(0, Math.max(0, oldBackups.length - 20)).forEach(name => fs.rmSync(path.join(backupDir, name)));
  }
}
function clean(value) { return String(value ?? '').trim(); }
function normalizeName(value) { return clean(value).replace(/(?<=[가-힣])\d+$/, ''); }
function normalizeNotes(value) { return clean(value).replace(/\s*\/?\s*여권\s*확인/g, '').trim(); }
function digits(value) { return clean(value).replace(/\D/g, ''); }
function formatPhone(value) { const valueDigits = digits(value); return valueDigits.length === 11 && valueDigits.startsWith('01') ? `${valueDigits.slice(0, 3)}-${valueDigits.slice(3, 7)}-${valueDigits.slice(7)}` : clean(value); }
function formatBirthDate(value) { const valueDigits = digits(value); return valueDigits.length === 8 ? `${valueDigits.slice(0, 4)}.${valueDigits.slice(4, 6)}.${valueDigits.slice(6)}` : clean(value); }
function publicPerson(person, includeFullPhone = false) {
  const { phone, ...safe } = person;
  return { ...safe, birthDate: formatBirthDate(person.birthDate), phoneLast4: digits(phone).slice(-4), ...(includeFullPhone ? { phone: formatPhone(phone) } : {}) };
}
function summary(event, round = '') {
  const people = round ? event.people.filter(person => person.round === round) : event.people;
  const received = people.filter(p => p.status === '수령 완료').length;
  const now = Date.now();
  const connectedDesks = Object.entries(event.connections || {}).filter(([, lastSeen]) => now - lastSeen < 3500).map(([desk]) => desk);
  return { total: people.length, received, pending: people.length - received, connectedDesks, updatedAt: event.updatedAt };
}
function localAddresses() {
  const addresses = [];
  for (const entries of Object.values(os.networkInterfaces())) for (const net of entries || []) {
    if (net.family === 'IPv4' && !net.internal) addresses.push(`http://${net.address}:${port}`);
  }
  return addresses;
}
function nowKst() { return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).replace('T', ' '); }
function pinHash(pin) { return crypto.createHash('sha256').update(String(pin)).digest('hex'); }
function getAdminToken(req) { return clean(req.get('x-admin-token')); }
function isAdmin(req) { const session = adminSessions.get(getAdminToken(req)); return session && session.expiresAt > Date.now(); }
function requireAdmin(req, res) { if (!isAdmin(req)) { res.status(401).json({ message: '관리자 PIN 인증이 필요합니다.' }); return false; } return true; }
function addAudit(event, type, person, details = {}) { event.audit = [{ id: crypto.randomUUID(), type, personId: person?.id || '', name: person?.name || '', at: nowKst(), ...details }, ...(event.audit || [])].slice(0, 500); }

app.get('/api/event', (req, res) => {
  const event = loadEvent();
  if (!event) return res.json({ configured: false, addresses: localAddresses() });
  const desk = clean(req.query.desk);
  const round = clean(req.query.round);
  if (desk && event.desks.includes(desk)) { event.connections = { ...(event.connections || {}), [desk]: Date.now() }; saveEvent(event, false); }
  const peopleForRound = round ? event.people.filter(person => person.round === round) : event.people;
  const seats = peopleForRound.filter(p => p.seatArea && p.seatRow && p.seatNumber).map(p => ({ id: p.id, area: p.seatArea, row: p.seatRow, number: p.seatNumber, status: p.status }));
  const recent = (event.recent || []).map(item => {
    if (item.personId) return item;
    const matches = event.people.filter(person => person.name === item.name && person.receivedAt === item.at && person.receivedDesk === item.desk);
    return matches.length === 1 ? { ...item, personId: matches[0].id, type: item.type || '수령 완료' } : { ...item, type: item.type || '수령 완료' };
  });
  const peopleById = new Map(event.people.map(person => [person.id, person]));
  const handledPeople = new Set();
  const recentWithActions = recent.map(item => {
    const person = peopleById.get(item.personId);
    const canCancel = item.type === '수령 완료' && !handledPeople.has(item.personId) && person?.status === '수령 완료';
    if (item.personId) handledPeople.add(item.personId);
    return { ...item, canCancel };
  });
  const visibleRecent = round ? recentWithActions.filter(item => peopleById.get(item.personId)?.round === round) : recentWithActions;
  const rounds = [...new Set(event.people.map(person => person.round).filter(Boolean))];
  res.json({ configured: true, event: { name: event.name, round: event.round, desks: event.desks, seatMode: event.seatMode || 'preassigned', freeSeatCount: event.freeSeatCount || 0, seatInventory: event.seatInventory || [], hasAdminPin: Boolean(event.adminPinHash), isAdmin: Boolean(isAdmin(req)) }, rounds, summary: summary(event, round), recent: visibleRecent, seats, lastChangedPersonId: event.lastChangedPersonId || '', addresses: localAddresses() });
});

app.get('/api/search', (req, res) => {
  const event = loadEvent();
  if (!event) return res.status(409).json({ message: '먼저 관리 화면에서 명단을 업로드해 주세요.' });
  const q = clean(req.query.q).toLowerCase();
  const round = clean(req.query.round);
  const includeReceived = clean(req.query.includeReceived) === '1';
  if (!q) return res.json([]);
  const qDigits = digits(q);
  const matches = event.people.filter(p =>
    (includeReceived || p.status !== '수령 완료') && (!round || p.round === round) && (
      p.name.toLowerCase().includes(q) || p.bookingNumber.toLowerCase().includes(q) ||
      p.ticketType.toLowerCase().includes(q) || p.notes.toLowerCase().includes(q) ||
      (qDigits && digits(p.phone).includes(qDigits))
    )
  ).sort((a, b) => Number(a.status === '수령 완료') - Number(b.status === '수령 완료')).slice(0, 30).map(publicPerson);
  res.json(matches);
});

app.get('/api/people/:id', (req, res) => {
  const event = loadEvent();
  const person = event?.people.find(p => p.id === req.params.id);
  if (!person) return res.status(404).json({ message: '명단에서 찾을 수 없습니다.' });
  const bookingCompanions = event.people
    .filter(p => p.id !== person.id && p.bookingNumber === person.bookingNumber)
    .map(p => publicPerson(p));
  res.json({ ...publicPerson(person, true), bookingCompanions });
});

app.post('/api/walkins', (req, res) => {
  const event = loadEvent(); const desk = clean(req.body?.desk); const name = clean(req.body?.name); const phone = formatPhone(req.body?.phone); const birthDate = formatBirthDate(req.body?.birthDate); const round = clean(req.body?.round);
  if (!event) return res.status(409).json({ message: '행사를 먼저 등록해 주세요.' });
  if (!desk || !event.desks.includes(desk)) return res.status(400).json({ message: '배부 데스크를 선택해 주세요.' });
  if (!name || !phone || !birthDate) return res.status(400).json({ message: '이름, 전화번호, 생년월일을 모두 입력해 주세요.' });
  const walkinNumber = String(event.people.filter(person => person.ticketType === '워크인').length + 1).padStart(3, '0');
  const person = { id: crypto.randomUUID(), name, phone, birthDate, bookingNumber: `WALKIN-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${walkinNumber}`, round: round || event.round, seatArea: '', seatRow: '', seatNumber: '', ticketType: '워크인', notes: '', status: '미수령', receivedAt: '', receivedDesk: '', original: { 이름: name, 전화번호: phone, 생년월일: birthDate, 예매번호: `WALKIN-${new Date().toISOString().slice(0, 10).replaceAll('-', '')}-${walkinNumber}`, 회차: round || event.round, 좌석구역: '', 좌석열: '', 좌석번호: '', '티켓 구분': '워크인', 특이사항: '' } };
  event.people.push(person); addAudit(event, '워크인 등록', person, { desk }); event.updatedAt = new Date().toISOString(); saveEvent(event);
  res.json({ message: '워크인 등록을 완료했습니다.', person: publicPerson(person, true), summary: summary(event, round) });
});

app.post('/api/people/:id/receive', (req, res) => {
  // Synchronous read-check-write keeps this operation atomic in this single Node host process.
  const event = loadEvent();
  const person = event?.people.find(p => p.id === req.params.id);
  const desk = clean(req.body?.desk);
  if (!person) return res.status(404).json({ message: '명단에서 찾을 수 없습니다.' });
  if (!desk || !event.desks.includes(desk)) return res.status(400).json({ message: '배부 데스크를 선택해 주세요.' });
  if (person.status === '수령 완료') return res.status(409).json({ message: `${person.receivedDesk}에서 ${person.receivedAt}에 이미 수령 처리되었습니다.`, person: publicPerson(person) });
  const requestedSeat = req.body?.seat;
  if (requestedSeat) {
    const seat = { round: clean(requestedSeat.round) || person.round, area: clean(requestedSeat.area).toUpperCase(), row: clean(requestedSeat.row), number: clean(requestedSeat.number) };
    const allowed = (event.seatInventory || []).some(item => item.round === seat.round && item.area === seat.area && item.row === seat.row && item.number === seat.number);
    const occupied = event.people.some(item => item.id !== person.id && item.round === seat.round && item.seatArea === seat.area && item.seatRow === seat.row && item.seatNumber === seat.number);
    if (!allowed) return res.status(400).json({ message: '좌석 재고에 없는 좌석입니다.' });
    if (occupied) return res.status(409).json({ message: '다른 데스크에서 이미 배정한 좌석입니다.' });
    person.seatArea = seat.area; person.seatRow = seat.row; person.seatNumber = seat.number;
    if (person.original) { person.original['좌석구역'] = seat.area; person.original['좌석열'] = seat.row; person.original['좌석번호'] = seat.number; }
  }
  person.status = '수령 완료'; person.receivedAt = nowKst(); person.receivedDesk = desk;
  event.recent = [{ id: crypto.randomUUID(), personId: person.id, name: person.name, desk, at: person.receivedAt, type: '수령 완료' }, ...(event.recent || [])].slice(0, 100);
  addAudit(event, '수령 완료', person, { desk });
  event.lastChangedPersonId = person.id; event.updatedAt = new Date().toISOString(); saveEvent(event);
  res.json({ message: '수령 완료되었습니다.', person: publicPerson(person), summary: summary(event, clean(req.body?.round)) });
});

app.post('/api/setup', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ message: 'Excel 또는 CSV 파일을 선택해 주세요.' });
  try {
    const workbook = XLSX.readFile(req.file.path, { raw: false });
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[workbook.SheetNames[0]], { defval: '' });
    if (!rows.length) throw new Error('첫 번째 시트에 데이터 행이 없습니다.');
    const headers = Object.keys(rows[0]).map(clean);
    const missing = requiredColumns.filter(col => !headers.includes(col));
    if (missing.length) throw new Error(`필수 열이 없습니다: ${missing.join(', ')}`);
    const errors = [];
    const seenSeats = new Map();
    const people = rows.map((row, index) => {
      const at = col => clean(row[col]);
      const missingValues = requiredColumns.filter(col => !at(col));
      if (missingValues.length) errors.push(`${index + 2}행: ${missingValues.join(', ')} 값이 비어 있습니다.`);
      const seatValues = ['좌석구역', '좌석열', '좌석번호'].map(at);
      if ((seatValues[1] || seatValues[2]) && seatValues.some(value => !value)) errors.push(`${index + 2}행: 지정석은 좌석구역·좌석열·좌석번호를 모두 입력해야 합니다.`);
      if (seatValues.every(Boolean)) {
        const seatKey = `${at('회차')}|${seatValues.map(value => value.toUpperCase()).join('|')}`;
        const previous = seenSeats.get(seatKey);
        if (previous) errors.push(`${index + 2}행: ${seatValues.join(' ')} 좌석이 ${previous}행과 중복됩니다.`);
        else seenSeats.set(seatKey, index + 2);
      }
      return { id: crypto.randomUUID(), name: at('이름'), phone: at('전화번호'), birthDate: at('생년월일'), bookingNumber: at('예매번호'), round: at('회차'), seatArea: at('좌석구역'), seatRow: at('좌석열'), seatNumber: at('좌석번호'), ticketType: at('티켓 구분'), notes: at('특이사항'), status: '미수령', receivedAt: '', receivedDesk: '', original: Object.fromEntries(headers.map(h => [h, at(h)])) };
    });
    if (errors.length) return res.status(422).json({ message: '업로드를 완료할 수 없습니다.', errors: errors.slice(0, 20) });
    const desks = clean(req.body.desks).split(',').map(clean).filter(Boolean);
    if (!desks.length) throw new Error('최소 한 개의 배부 데스크 이름을 입력해 주세요.');
    const adminPin = clean(req.body.adminPin);
    const seatMode = clean(req.body.seatMode) || 'preassigned'; const freeSeatCount = Number(req.body.freeSeatCount || 0);
    let seatInventory = [];
    try { seatInventory = req.body.seatInventory ? JSON.parse(req.body.seatInventory) : []; } catch { throw new Error('좌석 재고 형식을 읽지 못했습니다.'); }
    if (!['preassigned', 'free', 'physical', 'random'].includes(seatMode)) throw new Error('좌석 운영 방식을 선택해 주세요.');
    const seatKeys = new Set();
    seatInventory = (Array.isArray(seatInventory) ? seatInventory : []).filter(seat => Object.values(seat || {}).some(value => clean(value))).map(seat => {
      const normalized = { round: clean(seat.round), area: clean(seat.area).toUpperCase(), row: clean(seat.row), number: clean(seat.number) };
      if (Object.values(normalized).some(value => !value)) throw new Error('좌석 재고는 회차·구역·열·번호를 모두 입력해야 합니다.');
      const key = `${normalized.round}|${normalized.area}|${normalized.row}|${normalized.number}`;
      if (seatKeys.has(key)) throw new Error(`${normalized.round} ${normalized.area}구역 ${normalized.row}열 ${normalized.number}번 좌석이 중복되었습니다.`);
      seatKeys.add(key); return normalized;
    });
    if (seatMode === 'free' && (!Number.isInteger(freeSeatCount) || freeSeatCount < 1)) throw new Error('자유석 총 좌석 수를 1 이상 입력해 주세요.');
    if ((seatMode === 'physical' || seatMode === 'random') && !seatInventory.length) throw new Error('실물 기록 또는 랜덤 배정 방식에는 좌석 재고를 한 개 이상 등록해 주세요.');
    if (adminPin && !/^\d{4,12}$/.test(adminPin)) throw new Error('관리자 PIN은 숫자 4~12자리로 입력해 주세요.');
    const event = { name: clean(req.body.name) || '공연 티켓 배부', round: clean(req.body.round) || '담당 회차', desks: [...new Set(desks)], people, recent: [], audit: [], connections: {}, seatMode, freeSeatCount, seatInventory, adminPinHash: adminPin ? pinHash(adminPin) : '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), sourceHeaders: headers };
    adminSessions.clear(); saveEvent(event); res.json({ message: `${people.length}명을 등록했습니다.`, summary: summary(event), addresses: localAddresses() });
  } catch (error) { res.status(400).json({ message: error.message || '파일을 읽지 못했습니다.' });
  } finally { if (req.file?.path) fs.rmSync(req.file.path, { force: true }); }
});

app.get('/api/export', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const event = loadEvent(); if (!event) return res.status(409).json({ message: '내보낼 명단이 없습니다.' });
  const rows = event.people.map(p => ({ ...p.original, '내부 ID': p.id, '배부 상태': p.status, '수령 시각': p.receivedAt, '처리 데스크': p.receivedDesk }));
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), '배부 결과');
  const buffer = XLSX.write(book, { bookType: 'xlsx', type: 'buffer' });
  res.setHeader('Content-Disposition', 'attachment; filename="ticket-distribution-result.xlsx"'); res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
});

app.post('/api/people/undo', (req, res) => {
  const event = loadEvent(); const desk = clean(req.body?.desk);
  if (!event || !event.desks.includes(desk)) return res.status(400).json({ message: '배부 데스크를 선택해 주세요.' });
  const last = (event.audit || []).find(item => item.type === '수령 완료' && item.desk === desk && event.people.find(person => person.id === item.personId)?.status === '수령 완료');
  if (!last) return res.status(409).json({ message: '되돌릴 수 있는 직전 수령 처리가 없습니다.' });
  const person = event.people.find(item => item.id === last.personId);
  person.status = '미수령'; person.receivedAt = ''; person.receivedDesk = '';
  addAudit(event, '직전 처리 되돌리기', person, { desk }); event.lastChangedPersonId = person.id; event.updatedAt = new Date().toISOString(); saveEvent(event);
  res.json({ message: `${person.name}님의 수령 처리를 되돌렸습니다.`, summary: summary(event) });
});

app.post('/api/admin/pin', (req, res) => {
  const event = loadEvent(); const pin = clean(req.body?.pin);
  if (!event) return res.status(409).json({ message: '먼저 행사를 준비해 주세요.' });
  if (!/^\d{4,12}$/.test(pin)) return res.status(400).json({ message: '관리자 PIN은 숫자 4~12자리로 입력해 주세요.' });
  if (event.adminPinHash && !isAdmin(req)) return res.status(401).json({ message: '기존 관리자 PIN 인증이 필요합니다.' });
  event.adminPinHash = pinHash(pin); event.updatedAt = new Date().toISOString(); saveEvent(event);
  res.json({ message: '관리자 PIN을 설정했습니다.' });
});
app.post('/api/admin/login', (req, res) => {
  const event = loadEvent(); const pin = clean(req.body?.pin);
  if (!event?.adminPinHash) return res.status(409).json({ message: '먼저 관리자 PIN을 설정해 주세요.' });
  if (pinHash(pin) !== event.adminPinHash) return res.status(401).json({ message: '관리자 PIN이 올바르지 않습니다.' });
  const token = crypto.randomUUID(); adminSessions.set(token, { expiresAt: Date.now() + 8 * 60 * 60 * 1000 });
  res.json({ token, message: '관리자 모드를 열었습니다.' });
});
app.get('/api/admin/audit', (req, res) => { if (!requireAdmin(req, res)) return; const event = loadEvent(); res.json(event?.audit || []); });
app.post('/api/admin/seats/config', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const event = loadEvent(); const mode = clean(req.body?.mode); const seats = Array.isArray(req.body?.seats) ? req.body.seats : [];
  if (!event) return res.status(409).json({ message: '행사를 먼저 등록해 주세요.' });
  if (!['preassigned', 'physical', 'random'].includes(mode)) return res.status(400).json({ message: '좌석 운영 방식을 선택해 주세요.' });
  const seen = new Set(); const inventory = [];
  for (const seat of seats) {
    const round = clean(seat.round); const area = clean(seat.area).toUpperCase(); const row = clean(seat.row); const number = clean(seat.number);
    if (!round || !area || !row || !number) return res.status(400).json({ message: '좌석 재고는 회차·구역·열·번호를 모두 입력해야 합니다.' });
    const key = `${round}|${area}|${row}|${number}`;
    if (seen.has(key)) return res.status(400).json({ message: `${round} ${area}구역 ${row}열 ${number}번 좌석이 중복되었습니다.` });
    seen.add(key); inventory.push({ round, area, row, number });
  }
  if (mode !== 'preassigned' && !inventory.length) return res.status(400).json({ message: '실물 기록 또는 랜덤 배정 방식에는 좌석 재고를 한 개 이상 등록해 주세요.' });
  event.seatMode = mode; event.seatInventory = inventory; addAudit(event, '좌석 운영 설정', null, { mode, seatCount: inventory.length }); event.updatedAt = new Date().toISOString(); saveEvent(event);
  res.json({ message: '좌석 운영 설정을 저장했습니다.', seatMode: mode, seatInventory: inventory });
});
app.post('/api/admin/people/:id/cancel', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const event = loadEvent(); const person = event?.people.find(item => item.id === req.params.id); const reason = clean(req.body?.reason) || '최근 처리 내역에서 취소'; const ticketRecovered = Boolean(req.body?.ticketRecovered);
  if (!person) return res.status(404).json({ message: '명단에서 찾을 수 없습니다.' });
  if (person.status !== '수령 완료') return res.status(409).json({ message: '이미 취소되었거나 수령 완료 상태가 아닙니다.' });
  person.status = ticketRecovered ? '미수령' : '미회수 잠금'; person.receivedAt = ''; person.receivedDesk = '';
  if (ticketRecovered && event.seatMode !== 'preassigned') { person.seatArea = ''; person.seatRow = ''; person.seatNumber = ''; if (person.original) { person.original['좌석구역'] = ''; person.original['좌석열'] = ''; person.original['좌석번호'] = ''; } }
  event.recent = [{ id: crypto.randomUUID(), personId: person.id, name: person.name, desk: clean(req.body?.desk) || '-', at: nowKst(), type: ticketRecovered ? '취소 처리' : '미회수 잠금', reason }, ...(event.recent || [])].slice(0, 100);
  addAudit(event, ticketRecovered ? '관리자 취소(티켓 회수)' : '관리자 취소(미회수 잠금)', person, { reason, ticketRecovered }); event.lastChangedPersonId = person.id; event.updatedAt = new Date().toISOString(); saveEvent(event);
  res.json({ message: ticketRecovered ? '취소 후 미수령 상태로 돌렸습니다.' : '미회수 잠금으로 처리했습니다.', summary: summary(event) });
});
app.get('/api/admin/backups', (req, res) => { if (!requireAdmin(req, res)) return; res.json(fs.readdirSync(backupDir).filter(name => name.endsWith('.json')).sort().reverse()); });
app.post('/api/admin/backups/:name/restore', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const name = path.basename(req.params.name); const backup = path.join(backupDir, name);
  if (!name.endsWith('.json') || !fs.existsSync(backup)) return res.status(404).json({ message: '백업 파일을 찾을 수 없습니다.' });
  const restored = JSON.parse(fs.readFileSync(backup, 'utf8')); restored.updatedAt = new Date().toISOString(); saveEvent(restored, false);
  res.json({ message: '선택한 백업으로 복구했습니다.' });
});
app.delete('/api/admin/backups/:name', (req, res) => {
  if (!requireAdmin(req, res)) return;
  const name = path.basename(req.params.name); const backup = path.join(backupDir, name);
  if (!name.endsWith('.json') || !fs.existsSync(backup)) return res.status(404).json({ message: '백업 파일을 찾을 수 없습니다.' });
  fs.rmSync(backup);
  res.json({ message: '자동 백업 기록을 삭제했습니다.' });
});

app.get('/api/template', (_, res) => {
  const row = { 이름: '홍길동', 전화번호: '010-1234-5678', 생년월일: '1990.01.01', 예매번호: 'R-1001', 회차: '1회차', 좌석구역: 'A', 좌석열: '3', 좌석번호: '12', '티켓 구분': '초청', 특이사항: 'VIP / 주차권' };
  const book = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet([row]), '명단');
  const buffer = XLSX.write(book, { bookType: 'xlsx', type: 'buffer' }); res.setHeader('Content-Disposition', 'attachment; filename="ticket-list-template.xlsx"'); res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(buffer);
});

app.post('/api/reset', (req, res) => {
  if (!requireAdmin(req, res)) return;
  if (fs.existsSync(dataFile)) fs.rmSync(dataFile);
  res.json({ message: '기존 명단을 비웠습니다. 새 명단을 업로드해 주세요.' });
});

app.listen(port, '0.0.0.0', () => console.log(`티켓 배부 프로그램: http://localhost:${port}`));
