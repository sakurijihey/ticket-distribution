const app = document.querySelector('#app');
let selected = null;
let pendingSeat = null;
let desk = localStorage.ticketDesk || '';
let activeRound = localStorage.ticketActiveRound || '';
let eventInfo = null;
let isOnline = true;
let searchTimer;
let toolsTopTimer;
let adminToken = sessionStorage.ticketAdminToken || '';
let showAllRecent = false;
let adminPanelOpen = false;
let adminControlsVisible = false;

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inventoryStartControl = (name, value) => {
  const start = String(value || '1');
  const isDefault = start === '1';
  return `<select class="inventory-start-choice" aria-label="${name === 'rowStart' ? '열 시작 방식' : '번호 시작 방식'}" data-inventory-start="${name}"><option value="1" ${isDefault ? 'selected' : ''}>1</option><option value="custom" ${isDefault ? '' : 'selected'}>직접 기재</option></select><input class="inventory-start-custom" name="${name}" type="number" min="1" inputmode="numeric" value="${esc(start)}" ${isDefault ? 'hidden' : ''} aria-label="${name === 'rowStart' ? '직접 입력할 열 시작 번호' : '직접 입력할 번호 시작 값'}"></input>`;
};
const inventoryRow = (seat = {}) => `<tr><td><input name="area" value="${esc(seat.area || '')}" placeholder="A"></td><td>${inventoryStartControl('rowStart', seat.row)}</td><td><input name="rowEnd" type="number" min="1" inputmode="numeric" value="${esc(seat.row || '')}" placeholder="10"></td><td>${inventoryStartControl('numberStart', seat.number)}</td><td><input name="numberEnd" type="number" min="1" inputmode="numeric" value="${esc(seat.number || '')}" placeholder="20"></td><td><button type="button" class="remove-inventory-row" aria-label="좌석 행 삭제">삭제</button></td></tr>`;
const nextAreaLabel = area => {
  const value = String(area || '').trim();
  if (/^[A-Y]$/.test(value)) return String.fromCharCode(value.charCodeAt(0) + 1);
  if (value === 'Z') return 'AA';
  const koreanAreas = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '차', '카', '타', '파', '하'];
  const index = koreanAreas.indexOf(value);
  return index >= 0 && index < koreanAreas.length - 1 ? koreanAreas[index + 1] : '';
};
async function api(url, options) {
  const request = { ...(options || {}) };
  request.headers = { ...(options?.headers || {}), ...(adminToken ? { 'x-admin-token': adminToken } : {}) };
  const response = await fetch(url, request);
  const body = response.headers.get('content-type')?.includes('json') ? await response.json() : null;
  if (!response.ok) { const error = new Error(body?.message || '요청을 처리하지 못했습니다.'); Object.assign(error, body); throw error; }
  return body;
}
function toast(message, kind = 'success') { const el = document.createElement('div'); el.className = `toast toast--${kind}`; el.textContent = message; document.body.append(el); setTimeout(() => el.remove(), 3500); }

async function refreshInfo() {
  eventInfo = await api('/api/event');
  if (!eventInfo.configured) return setupPage();
  if (!eventInfo.event.desks.includes(desk)) desk = eventInfo.event.desks[0];
  if (activeRound && !eventInfo.rounds.includes(activeRound)) activeRound = '';
  localStorage.ticketDesk = desk;
  localStorage.ticketActiveRound = activeRound;
  eventInfo = await api('/api/event?desk=' + encodeURIComponent(desk) + (activeRound ? '&round=' + encodeURIComponent(activeRound) : ''));
  fieldPage();
}

function setupPage(keepCurrent = false) {
  const currentEvent = keepCurrent && eventInfo?.configured ? eventInfo : null;
  const savedRound = currentEvent?.event.round || '1회차';
  const savedDesks = currentEvent?.event.desks.join(', ') || '데스크 1, 데스크 2';
  const savedName = currentEvent?.event.name || '';
  const isPresetRound = ['1회차', '2회차', '3회차', '4회차'].includes(savedRound);
  app.innerHTML = `<main class="app-content manager-page"><section class="manager-card"><h1>공연 티켓 배부 — 행사 준비</h1>${currentEvent ? `<div class="current-event-note"><b>현재 등록 명단과 수령 기록은 유지됩니다.</b><span>새 파일을 업로드할 때만 기존 명단과 기록이 새 명단으로 교체됩니다.</span></div><button type="button" id="setup-back" class="button-secondary">← 검색 화면으로</button>` : ''}<p>고정 양식의 Excel/CSV 명단을 업로드하면, 같은 공유기에 연결된 데스크가 브라우저로 접속해 함께 처리할 수 있습니다.</p><p><a href="/api/template">Excel 템플릿 내려받기</a></p><form id="setup-form"><label>행사명 <input name="name" value="${esc(savedName)}" placeholder="예: 여름 음악회"></label><label>담당 회차 <select id="round-choice"><option value="1회차" ${savedRound === '1회차' ? 'selected' : ''}>1회차</option><option value="2회차" ${savedRound === '2회차' ? 'selected' : ''}>2회차</option><option value="3회차" ${savedRound === '3회차' ? 'selected' : ''}>3회차</option><option value="4회차" ${savedRound === '4회차' ? 'selected' : ''}>4회차</option><option value="custom" ${isPresetRound ? '' : 'selected'}>직접 입력</option></select><input id="round-custom" name="round" value="${esc(savedRound)}" ${isPresetRound ? 'hidden' : ''} aria-label="직접 입력할 담당 회차" placeholder="예: 오후 7시 공연"></label><label>배부 데스크 <input name="desks" value="${esc(savedDesks)}" required><small>쉼표로 구분해 입력합니다.</small></label><label>명단 파일 <input name="file" type="file" accept=".xlsx,.xls,.csv" required></label><button class="primary-button" type="submit">명단 업로드 및 행사 시작</button></form><div id="setup-message"></div></section></main>`;
  document.querySelector('#setup-form').insertAdjacentHTML('beforeend', '<label>관리자 PIN <input name="adminPin" type="password" inputmode="numeric" pattern="[0-9]{4,12}" minlength="4" maxlength="12" required><small>숫자 4~12자리. 관리자 메뉴와 결과 저장을 보호합니다.</small></label>');
  const setupInventory = currentEvent?.event.seatInventory || [];
  const savedSeatMode = currentEvent?.event.seatMode || 'preassigned';
  const savedFreeSeatCount = currentEvent?.event.freeSeatCount || '';
  document.querySelector('#setup-form button[type="submit"]').insertAdjacentHTML('beforebegin', `<section class="setup-seat-settings"><h2>좌석 설정</h2><p>위에서 선택한 담당 회차에 적용됩니다.</p><label>좌석 방식 <select id="setup-seat-mode"><option value="preassigned" ${(currentEvent?.event.seatMode || 'preassigned') === 'preassigned' ? 'selected' : ''}>사전 지정석</option><option value="free">자유석</option><option value="physical" ${(currentEvent?.event.seatMode || '') === 'physical' ? 'selected' : ''}>실물 티켓 확인 후 기록</option><option value="random" ${(currentEvent?.event.seatMode || '') === 'random' ? 'selected' : ''}>시스템 랜덤 배정</option></select></label><label id="free-seat-count" hidden>총 좌석 수 <input id="setup-free-seat-count" type="number" min="1" value="" placeholder="좌석 수 입력"></label><div class="inventory-editor"><b>좌석 틀</b><small>열과 번호의 시작~끝 범위를 입력하면 좌석이 자동 생성됩니다.</small><div class="inventory-table-wrap"><table class="inventory-table"><thead><tr><th>구역</th><th>열 시작</th><th>열 끝</th><th>번호 시작</th><th>번호 끝</th><th></th></tr></thead><tbody id="setup-inventory-body">${setupInventory.length ? setupInventory.map(inventoryRow).join('') : inventoryRow()}</tbody></table></div><button type="button" id="setup-add-inventory-row" class="button-secondary">+ 구역 추가</button></div></section>`);
  const seatModeControl = document.querySelector('#setup-seat-mode');
  const freeSeatCountControl = document.querySelector('#setup-free-seat-count');
  seatModeControl.value = savedSeatMode;
  freeSeatCountControl.value = savedFreeSeatCount;
  const roundChoice = document.querySelector('#round-choice'); const roundCustom = document.querySelector('#round-custom'); roundCustom.required = !isPresetRound;
  roundChoice.onchange = () => { const custom = roundChoice.value === 'custom'; roundCustom.hidden = !custom; roundCustom.required = custom; roundCustom.value = custom ? '' : roundChoice.value; if (custom) roundCustom.focus(); };
  const bindSetupInventoryRows = () => {
    document.querySelectorAll('#setup-inventory-body .remove-inventory-row').forEach(button => button.onclick = () => button.closest('tr').remove());
    document.querySelectorAll('#setup-inventory-body input[name="area"]').forEach(input => input.oninput = () => { input.value = input.value.toUpperCase(); });
    document.querySelectorAll('#setup-inventory-body .inventory-start-choice').forEach(choice => choice.onchange = () => {
      const input = choice.parentElement.querySelector(`[name="${choice.dataset.inventoryStart}"]`);
      const isCustom = choice.value === 'custom';
      input.hidden = !isCustom;
      if (!isCustom) input.value = '1';
      if (isCustom) input.focus();
    });
  };
  bindSetupInventoryRows();
  document.querySelector('#setup-add-inventory-row').onclick = () => {
    const areas = [...document.querySelectorAll('#setup-inventory-body input[name="area"]')];
    const nextArea = nextAreaLabel(areas.at(-1)?.value.toUpperCase());
    document.querySelector('#setup-inventory-body').insertAdjacentHTML('beforeend', inventoryRow({ area: nextArea }));
    bindSetupInventoryRows();
  };
  const syncSeatModeControls = () => {
    const mode = seatModeControl.value;
    document.querySelector('#free-seat-count').hidden = mode !== 'free';
    document.querySelector('.inventory-editor').hidden = !['physical', 'random'].includes(mode);
  };
  seatModeControl.onchange = syncSeatModeControls;
  syncSeatModeControls();
  document.querySelector('#setup-back')?.addEventListener('click', () => history.back());
  document.querySelector('#setup-form').onsubmit = async event => {
    event.preventDefault(); const message = document.querySelector('#setup-message'); message.textContent = '파일을 확인하고 있습니다…';
    if (currentEvent && !confirm('새 파일을 업로드하면 현재 명단과 수령 기록이 새 명단으로 교체됩니다. 계속할까요?')) { message.textContent = ''; return; }
    try {
      const form = new FormData(event.target); const setupRound = String(form.get('round') || '').trim(); const selectedSeatMode = seatModeControl.value;
      const ranges = ['physical', 'random'].includes(selectedSeatMode) ? [...document.querySelectorAll('#setup-inventory-body tr')].map(row => Object.fromEntries([...row.querySelectorAll('input')].map(input => [input.name, input.value.trim()]))).filter(item => Object.values(item).some(Boolean)) : [];
      const seatInventory = [];
      for (const item of ranges) { const rowStart = Number(item.rowStart), rowEnd = Number(item.rowEnd), numberStart = Number(item.numberStart), numberEnd = Number(item.numberEnd); if (!setupRound || !item.area || !Number.isInteger(rowStart) || !Number.isInteger(rowEnd) || !Number.isInteger(numberStart) || !Number.isInteger(numberEnd) || rowStart > rowEnd || numberStart > numberEnd) throw new Error('좌석 틀의 구역과 열/번호 시작~끝 값을 확인해 주세요.'); for (let row = rowStart; row <= rowEnd; row += 1) for (let number = numberStart; number <= numberEnd; number += 1) seatInventory.push({ round: setupRound, area: item.area, row: String(row), number: String(number) }); }
      form.set('seatMode', selectedSeatMode); form.set('freeSeatCount', freeSeatCountControl.value); form.set('seatInventory', JSON.stringify(seatInventory));
      const result = await api('/api/setup', { method: 'POST', body: form }); adminToken = ''; sessionStorage.removeItem('ticketAdminToken'); adminPanelOpen = false; adminControlsVisible = false; activeRound = setupRound; localStorage.ticketActiveRound = activeRound; toast(result.message); await refreshInfo();
    }
    catch (error) { message.innerHTML = `<p class="error-message">${esc(error.message)}</p>${error.errors ? `<ul>${error.errors.map(esc).map(item => `<li>${item}</li>`).join('')}</ul>` : ''}`; }
  };
}

function fieldPage() {
  const { event, summary, addresses, recent, rounds } = eventInfo;
  app.innerHTML = `<div class="app-shell"><header class="field-header"><strong class="field-header__event">${esc(event.name)}</strong><span class="field-header__meta">${esc(event.round)}</span><label class="round-select">조회 회차 <select id="round-filter"><option value="">전체 회차</option>${rounds.map(item => `<option value="${esc(item)}" ${item === activeRound ? 'selected' : ''}>${esc(item)}</option>`).join('')}</select></label><label class="desk-select">데스크 <select id="desk">${event.desks.map(item => `<option ${item === desk ? 'selected' : ''}>${esc(item)}</option>`).join('')}</select></label><span class="field-header__connection" id="connection">호스트 연결됨</span></header><main class="app-content"><section class="stats"><b id="receipt-summary">수령 ${summary.received} / ${summary.total}</b><span id="pending-summary">미수령 ${summary.pending}</span><span id="connected-desks">연결 데스크 ${summary.connectedDesks.length}개</span><a href="/api/export">결과 Excel 저장</a><button type="button" id="undo-receive" class="button-secondary">직전 수령 되돌리기</button><span class="address">접속 주소: ${addresses.map(esc).join(' · ') || '네트워크 연결을 확인하세요'}</span></section><div class="field-layout"><section class="field-panel search-panel"><div class="search-panel__body"><div class="search-box"><input id="search" class="search-input" autofocus placeholder="이름, 전화번호 뒷자리, 예매번호, 초청·VIP 검색"><button type="button" id="clear-search" class="clear-search" aria-label="검색어 지우기" hidden>×</button></div><div class="search-options"><label><input id="include-received" type="checkbox"> 수령 완료 포함</label><button type="button" id="walkin" class="button-secondary">워크인 등록</button></div><p class="search-help">이름, 번호, 티켓 구분 또는 특이사항으로 검색한 뒤 본인 정보를 확인하세요.</p><div id="results" class="search-results"><div class="empty-result">검색어를 입력해 주세요.</div></div></div></section><section class="field-panel person-panel" id="detail"><div class="person-panel__placeholder">왼쪽 검색 결과에서 예매자를 선택해 주세요.</div></section></div>${seatMap()}${recentLog(recent)}</main></div>`;
  document.querySelector('#desk').onchange = async input => { desk = input.target.value; localStorage.ticketDesk = desk; await refreshInfo(); };
  document.querySelector('#round-filter').onchange = async input => { activeRound = input.target.value; localStorage.ticketActiveRound = activeRound; selected = null; await refreshInfo(); };
  document.querySelector('#undo-receive').onclick = undoReceive;
  applyAdminControls();
  document.querySelector('a[href="/api/export"]').onclick = downloadExport;
  document.querySelector('.stats').insertAdjacentHTML('beforeend', '<div id="admin-menu-wrap" class="admin-menu-wrap"><button type="button" id="admin-access" class="button-secondary">관리자 메뉴</button><div id="admin-quick-menu" class="admin-quick-menu" hidden><button type="button" id="setup-access">행사 준비 화면</button><button type="button" id="reset-access">새 명단 업로드</button><button type="button" id="tools-access">시스템 관리</button><button type="button" id="recent-access">최근 처리 내역</button><button type="button" id="admin-close-access" class="admin-quick-menu__close">관리자 메뉴 닫기</button></div></div>');
  document.querySelector('#admin-access').onclick = adminAccess;
  document.querySelector('#setup-access').onclick = openSetupPage;
  document.querySelector('#reset-access').onclick = resetEvent;
  document.querySelector('#tools-access').onclick = openAdminToolsPage;
  document.querySelector('#recent-access').onclick = showRecentModal;
  document.querySelector('#admin-close-access').onclick = closeAdminPanel;
  document.querySelector('#admin-menu-wrap').addEventListener('mouseleave', event => event.currentTarget.classList.remove('admin-menu-wrap--open'));
  const address = document.querySelector('.address'); address?.remove(); document.querySelector('#connection').insertAdjacentHTML('beforebegin', `<span class="header-address">${addresses.map(esc).join(' · ') || '네트워크 연결을 확인하세요'}</span>`);
  document.querySelector('#search').oninput = event => { document.querySelector('#clear-search').hidden = !event.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(search, 150); };
  document.querySelector('#include-received').onchange = search;
  document.querySelector('#walkin').onclick = showWalkinModal;
  document.querySelector('#clear-search').onclick = clearSearch;
  document.querySelector('#search').onkeydown = keyboard;
  document.querySelectorAll('.seat-cell').forEach(button => button.onclick = () => select(button.dataset.id));
  document.querySelector('#recent-toggle')?.addEventListener('click', () => { showAllRecent = !showAllRecent; fieldPage(); });
  updateConnection(true, summary);
}

async function downloadExport(event) {
  event.preventDefault();
  try {
    const response = await fetch('/api/export', { headers: adminToken ? { 'x-admin-token': adminToken } : {} });
    if (!response.ok) throw new Error('결과 Excel 저장은 관리자 PIN 인증 후 사용할 수 있습니다.');
    const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = url; link.download = 'ticket-distribution-result.xlsx'; link.click(); URL.revokeObjectURL(url);
  } catch (error) { toast(error.message, 'danger'); }
}
async function adminAccess() {
  try {
    if (adminPanelOpen) {
      adminControlsVisible = true;
      applyAdminControls();
      document.querySelector('#admin-menu-wrap')?.classList.add('admin-menu-wrap--open');
      return;
    }
    let pin;
    if (!eventInfo.event.hasAdminPin) {
      const newPin = prompt('새 관리자 PIN(숫자 4~12자리)을 설정해 주세요.');
      if (newPin === null) return;
      await api('/api/admin/pin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: newPin }) });
      pin = newPin;
    }
    if (pin === undefined) pin = prompt('관리자 PIN을 입력해 주세요.');
    if (pin === null) return;
    const result = await api('/api/admin/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) });
    adminToken = result.token; sessionStorage.ticketAdminToken = adminToken; adminControlsVisible = true; await refreshInfo();
    await showAdminPanel();
  } catch (error) { toast(error.message, 'danger'); }
}
async function showAdminPanel() {
  adminPanelOpen = true; adminControlsVisible = true; applyAdminControls(); document.querySelector('#admin-menu-wrap')?.classList.add('admin-menu-wrap--open');
}
function openSetupPage() { history.pushState({ ticketView: 'setup' }, '', '#setup'); setupPage(true); }
function closeAdminPanel() { document.querySelector('#admin-panel')?.remove(); document.querySelector('#admin-menu-wrap')?.classList.remove('admin-menu-wrap--open'); adminPanelOpen = false; adminControlsVisible = false; applyAdminControls(); }
function applyAdminControls() {
  const enabled = eventInfo.event.isAdmin && adminControlsVisible;
  const quickMenu = document.querySelector('#admin-quick-menu'); if (quickMenu) quickMenu.hidden = !enabled;
}
async function undoReceive() { if (!confirm('직전 수령 처리를 되돌리시겠습니까?')) return; try { const result = await api('/api/people/undo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ desk }) }); toast(result.message); await refreshInfo(); } catch (error) { toast(error.message, 'danger'); } }

function seatMap() {
  const seats = eventInfo.seats || [];
  if (eventInfo.event.seatMode === 'free' && eventInfo.event.freeSeatCount) {
    const count = eventInfo.event.freeSeatCount; const received = Math.min(eventInfo.summary.received, count);
    return `<section class="seat-map field-panel free-seat-map"><h2>자유석 수령 현황</h2><p>수령 완료 ${received}석 / 전체 ${count}석입니다.</p><div class="free-seat-cells">${Array.from({ length: count }, (_, index) => `<span class="free-seat-cell ${index < received ? 'free-seat-cell--received' : ''}">${index + 1}</span>`).join('')}</div></section>`;
  }
  const inventory = (eventInfo.event.seatInventory || []).filter(seat => !activeRound || seat.round === activeRound);
  const occupied = new Map(seats.map(seat => [`${seat.area}|${seat.row}|${seat.number}`, seat]));
  const mapSeats = inventory.length ? inventory.map(seat => occupied.get(`${seat.area}|${seat.row}|${seat.number}`) || { ...seat, status: '배정 대기', id: '' }) : seats;
  if (!mapSeats.length) return '';
  const byArea = Object.groupBy(mapSeats, seat => seat.area);
  const title = eventInfo.event.seatMode === 'preassigned' ? '지정석 수령 현황' : '좌석 배정 현황';
  const guide = eventInfo.event.seatMode === 'preassigned' ? '색 채움은 수령 완료, 빈 칸은 미수령입니다.' : '색 채움은 수령 완료, 테두리 칸은 아직 배정되지 않은 좌석입니다.';
  return `<section class="seat-map field-panel"><h2>${title}</h2><p>${guide}</p><div class="seat-areas">${Object.entries(byArea).sort(([a], [b]) => a.localeCompare(b)).map(([area, items]) => { const byRow = Object.groupBy(items, seat => seat.row); return `<div class="seat-area"><b>${esc(area)}구역</b><div class="seat-rows">${Object.entries(byRow).sort(([a], [b]) => Number(a) - Number(b)).map(([row, rowSeats]) => `<div class="seat-row"><span>${esc(row)}열</span><div class="seat-cells">${rowSeats.sort((a, b) => Number(a.number) - Number(b.number)).map(seat => seat.id ? `<button class="seat-cell ${seat.status === '수령 완료' ? 'seat-cell--received' : ''}" data-id="${seat.id}">${esc(seat.number)}번</button>` : `<span class="seat-cell seat-cell--available">${esc(seat.number)}번</span>`).join('')}</div></div>`).join('')}</div></div>`; }).join('')}</div></section>`;
}
function recentLog(recent) {
  return '';
}
function showRecentModal() {
  document.querySelector('#recent-modal')?.remove();
  const recent = eventInfo.recent || [];
  const canCancel = Boolean(eventInfo.event.isAdmin);
  document.body.insertAdjacentHTML('beforeend', `<div id="recent-modal" class="modal-backdrop"><section class="modal-card" role="dialog" aria-modal="true"><div class="admin-panel__heading"><h2>최근 처리 내역</h2><button type="button" id="recent-close" class="button-secondary">닫기</button></div><label class="recent-search">이름 검색 <input id="recent-search" type="search" placeholder="이름을 입력하세요" autocomplete="off"></label><ul class="recent-modal__list" id="recent-list"></ul>${canCancel ? '<p class="recent-modal__help">현재 수령 완료 상태인 가장 최근 기록만 취소할 수 있습니다. 취소 사실도 이 목록에 기록됩니다.</p>' : '<p class="recent-modal__help">취소 처리는 관리자 PIN 인증 후 사용할 수 있습니다.</p>'}</section></div>`);
  const input = document.querySelector('#recent-search');
  const renderRecent = () => {
    const keyword = input.value.trim().toLowerCase();
    const visible = recent.filter(item => item.name.toLowerCase().includes(keyword));
    document.querySelector('#recent-list').innerHTML = visible.map(item => `<li><span><b>${esc(item.name)}</b> · ${esc(item.type || '수령 완료')} · ${esc(item.desk)} · ${esc(item.at)}${item.reason ? ` · ${esc(item.reason)}` : ''}</span>${canCancel && item.canCancel && item.personId ? `<button type="button" class="button-secondary recent-cancel" data-id="${esc(item.personId)}" data-name="${esc(item.name)}">취소 처리</button>` : ''}</li>`).join('') || '<li>일치하는 처리 내역이 없습니다.</li>';
    document.querySelectorAll('.recent-cancel').forEach(button => button.onclick = () => cancelRecentPerson(button.dataset.id, button.dataset.name));
  };
  const modal = document.querySelector('#recent-modal');
  document.querySelector('#recent-close').onclick = () => modal.remove();
  modal.onclick = event => { if (event.target === modal) modal.remove(); };
  input.oninput = renderRecent;
  renderRecent();
}

async function showAuditModal() {
  try {
    const audit = await api('/api/admin/audit');
    document.querySelector('#audit-modal')?.remove();
    document.body.insertAdjacentHTML('beforeend', `<div id="audit-modal" class="modal-backdrop"><section class="modal-card" role="dialog" aria-modal="true"><div class="admin-panel__heading"><h2>운영자 로그 기록</h2><button type="button" id="audit-close" class="button-secondary">닫기</button></div><ul class="recent-modal__list">${audit.map(item => `<li><span><b>${esc(item.type)}</b> · ${esc(item.name || '-')} · ${esc(item.at)}${item.desk ? ` · ${esc(item.desk)}` : ''}${item.reason ? ` · ${esc(item.reason)}` : ''}</span></li>`).join('') || '<li>기록이 없습니다.</li>'}</ul></section></div>`);
    const modal = document.querySelector('#audit-modal');
    document.querySelector('#audit-close').onclick = () => modal.remove();
    modal.onclick = event => { if (event.target === modal) modal.remove(); };
  } catch (error) { toast(error.message, 'danger'); }
}

async function openAdminToolsPage() {
  try {
    const backups = await api('/api/admin/backups');
    const audit = await api('/api/admin/audit');
    history.pushState({ ticketView: 'admin-tools' }, '', '#admin-tools');
    app.innerHTML = `<div class="app-shell"><header class="field-header"><strong class="field-header__event">시스템 관리</strong><span class="field-header__meta">운영 기록과 자동 백업을 확인합니다.</span></header><main class="app-content manager-page admin-tools-page"><div class="admin-tools-nav"><button type="button" id="tools-back" class="button-secondary">← 검색 화면으로</button><button type="button" class="button-secondary tools-anchor" data-target="audit-log">운영자 로그 기록</button><button type="button" class="button-secondary tools-anchor" data-target="backup-recovery">자동 백업 및 복구</button></div><section class="manager-card admin-tools-card"><section id="audit-log"><h1>운영자 로그 기록</h1><ul class="recent-modal__list">${audit.map(item => `<li><span><b>${esc(item.type)}</b> · ${esc(item.name || '-')} · ${esc(item.at)}${item.desk ? ` · ${esc(item.desk)}` : ''}${item.reason ? ` · ${esc(item.reason)}` : ''}</span></li>`).join('') || '<li>기록이 없습니다.</li>'}</ul></section><section id="backup-recovery"><h2>자동 백업 및 복구</h2><ul class="recent-modal__list">${backups.slice(0, 10).map(name => `<li><span>${esc(name)}</span><button type="button" class="restore-backup button-secondary" data-name="${esc(name)}">복구</button><button type="button" class="delete-backup button-secondary" data-name="${esc(name)}">삭제</button></li>`).join('') || '<li>백업이 없습니다.</li>'}</ul></section></section></main><button type="button" id="tools-top" class="button-secondary tools-top" aria-label="최상단으로 이동">↑</button></div>`;
    document.querySelector('#tools-back').onclick = () => history.back();
    document.querySelector('#tools-top').onclick = event => { const button = event.currentTarget; button.classList.add('tools-top--active'); clearTimeout(toolsTopTimer); toolsTopTimer = setTimeout(() => button.classList.remove('tools-top--active'), 400); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    document.querySelectorAll('.tools-anchor').forEach(button => button.onclick = () => document.querySelector('#' + button.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    document.querySelectorAll('.restore-backup').forEach(button => button.onclick = async () => {
      if (!confirm('현재 명단을 선택한 백업으로 되돌릴까요?')) return;
      try { const result = await api('/api/admin/backups/' + encodeURIComponent(button.dataset.name) + '/restore', { method: 'POST' }); toast(result.message); await refreshInfo(); }
      catch (error) { toast(error.message, 'danger'); }
    });
    document.querySelectorAll('.delete-backup').forEach(button => button.onclick = async () => {
      if (!confirm(`자동 백업 ${button.dataset.name}을(를) 삭제하시겠습니까?\n삭제한 백업은 복구할 수 없습니다.`)) return;
      try { const result = await api('/api/admin/backups/' + encodeURIComponent(button.dataset.name), { method: 'DELETE' }); button.closest('li')?.remove(); toast(result.message); }
      catch (error) { toast(error.message, 'danger'); }
    });
  } catch (error) { toast(error.message, 'danger'); }
}

async function search() {
  const query = document.querySelector('#search').value.trim(); const results = document.querySelector('#results'); selected = null; detail();
  if (!query) return results.innerHTML = '<div class="empty-result">검색어를 입력해 주세요.</div>';
  try {
    const includeReceived = document.querySelector('#include-received').checked;
    const people = await api('/api/search?q=' + encodeURIComponent(query) + (activeRound ? '&round=' + encodeURIComponent(activeRound) : '') + (includeReceived ? '&includeReceived=1' : ''));
    results.innerHTML = people.length ? people.map(person => `<button class="search-result ${person.status === '수령 완료' ? 'search-result--received' : ''}" data-id="${person.id}"><span><span class="search-result__name">${esc(person.name)}</span><br><span class="search-result__meta">전화번호 끝 ${esc(person.phoneLast4)} · 생년월일 ${esc(person.birthDate)} · ${esc(person.bookingNumber)}</span>${person.ticketType ? `<span class="result-badge">${esc(person.ticketType)}</span>` : ''}${person.notes ? `<span class="result-badge result-badge--note">${esc(person.notes)}</span>` : ''}</span><span>${person.status === '수령 완료' ? '수령 완료' : '미수령'}</span></button>`).join('') : '<div class="empty-result">명단에 없습니다.</div>';
    results.querySelectorAll('button').forEach(button => button.onclick = () => select(button.dataset.id));
  } catch (error) { toast(error.message, 'danger'); }
}
function clearSearch() { const input = document.querySelector('#search'); input.value = ''; document.querySelector('#clear-search').hidden = true; selected = null; detail(); document.querySelector('#results').innerHTML = '<div class="empty-result">검색어를 입력해 주세요.</div>'; input.focus(); }
function showWalkinModal() {
  document.body.insertAdjacentHTML('beforeend', `<div id="walkin-modal" class="modal-backdrop"><section class="modal-card"><div class="admin-panel__heading"><h2>워크인 등록</h2><button id="walkin-close" class="button-secondary">닫기</button></div><form id="walkin-form" class="walkin-form"><label>이름 <input name="name" required></label><label>전화번호 <input name="phone" inputmode="tel" placeholder="01012345678" required></label><label>생년월일 <input name="birthDate" inputmode="numeric" placeholder="19900101" required></label><button class="primary-button">등록 후 본인 확인</button></form></section></div>`);
  const modal = document.querySelector('#walkin-modal'); document.querySelector('#walkin-close').onclick = () => modal.remove(); modal.onclick = event => { if (event.target === modal) modal.remove(); };
  document.querySelector('#walkin-form').onsubmit = async event => { event.preventDefault(); try { const form = new FormData(event.target); const result = await api('/api/walkins', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: form.get('name'), phone: form.get('phone'), birthDate: form.get('birthDate'), desk, round: activeRound || eventInfo.event.round }) }); modal.remove(); toast(result.message); await select(result.person.id); } catch (error) { toast(error.message, 'danger'); } };
}
function keyboard(event) { if (event.key === 'ArrowDown') { event.preventDefault(); document.querySelector('#results button')?.focus(); } }
async function select(id) { try { pendingSeat = null; selected = await api('/api/people/' + id); detail(); } catch (error) { toast(error.message, 'danger'); } }

function detail() {
  const element = document.querySelector('#detail');
  if (!selected) return element.innerHTML = '<div class="person-panel__placeholder">왼쪽 검색 결과에서 예매자를 선택해 주세요.</div>';
  const seat = [selected.seatArea, selected.seatRow && selected.seatRow + '열', selected.seatNumber && selected.seatNumber + '번'].filter(Boolean).join(' ');
  const pendingSeatLabel = pendingSeat ? `${pendingSeat.area} ${pendingSeat.row}열 ${pendingSeat.number}번` : '';
  const companions = selected.bookingCompanions?.length ? `<section class="companions"><h2>같은 예매번호 동반자 (${selected.bookingCompanions.length}명)</h2>${selected.bookingCompanions.map(person => `<button type="button" class="companion" data-id="${person.id}"><span><b>${esc(person.name)}</b> · 전화번호 끝 ${esc(person.phoneLast4)} · ${esc(person.birthDate)}</span><span class="companion__action">동반자 본인 확인 →<br><span class="companion__status">${esc(person.status)}</span></span></button>`).join('')}<p class="companion-guide">안내: 동반자도 각각 본인 확인 후 수령 처리해 주세요.</p></section>` : '';
  const displayNotes = selected.notes === '동반예매' ? '' : selected.notes;
  const roundLabel = !activeRound && selected.round ? `<span class="person-round">${esc(selected.round)}</span>` : '';
  const mode = eventInfo.event.seatMode || 'preassigned';
  const seatAction = !seat && !pendingSeat && mode === 'physical' ? '<button type="button" id="choose-seat" class="button-secondary seat-action">실물 티켓 좌석 선택</button>' : !seat && mode === 'random' ? '<button type="button" id="random-seat" class="button-secondary seat-action">랜덤 좌석 배정 후 수령</button>' : '';
  element.innerHTML = `<div class="person-panel__body"><p class="person-panel__label">본인 확인</p><div class="person-title-row"><h1>${esc(selected.name)}</h1>${roundLabel}</div><dl><dt>전화번호</dt><dd>${esc(selected.phone)}</dd><dt>생년월일</dt><dd>${esc(selected.birthDate)}</dd><dt>예매번호</dt><dd>${esc(selected.bookingNumber)}</dd>${seat || pendingSeatLabel ? `<dt>좌석</dt><dd>${esc(seat || pendingSeatLabel)}${pendingSeatLabel ? ' · 수령 완료 시 확정' : ''}</dd>` : ''}${selected.ticketType ? `<dt>티켓 구분</dt><dd>${esc(selected.ticketType)}</dd>` : ''}${displayNotes ? `<dt>특이사항</dt><dd class="notice">${esc(displayNotes)}</dd>` : ''}</dl>${companions}</div>${seatAction}<button id="receive" class="receive-button" ${selected.status === '수령 완료' || !isOnline || (!seat && !pendingSeat && mode === 'physical') ? 'disabled' : ''}>${selected.status === '수령 완료' ? '이미 수령 완료' : isOnline ? '수령 완료' : '호스트 재연결 중'}</button>`;
  document.querySelector('#receive')?.addEventListener('click', receive);
  document.querySelector('#choose-seat')?.addEventListener('click', choosePhysicalSeat);
  document.querySelector('#random-seat')?.addEventListener('click', chooseRandomSeat);
  element.querySelectorAll('.companion').forEach(button => button.onclick = () => select(button.dataset.id));
}
function availableSeats() { const used = new Set((eventInfo.seats || []).map(seat => `${selected.round}|${seat.area}|${seat.row}|${seat.number}`)); return (eventInfo.event.seatInventory || []).filter(seat => seat.round === selected.round && !used.has(`${seat.round}|${seat.area}|${seat.row}|${seat.number}`)); }
function choosePhysicalSeat() {
  const selectable = availableSeats(); if (!selectable.length) return toast('배정 가능한 좌석이 없습니다.', 'danger');
  const allSeats = (eventInfo.event.seatInventory || []).filter(seat => seat.round === selected.round);
  const taken = new Set((eventInfo.seats || []).map(seat => `${seat.area}|${seat.row}|${seat.number}`));
  const seats = allSeats.length ? allSeats : selectable;
  const byArea = Object.groupBy(seats, seat => seat.area);
  const areas = Object.entries(byArea).sort(([a], [b]) => a.localeCompare(b));
  const collapsibleAreas = areas.length >= 6;
  document.body.insertAdjacentHTML('beforeend', `<div id="seat-modal" class="modal-backdrop"><section class="modal-card seat-picker-modal"><div class="admin-panel__heading"><h2>실물 티켓 좌석 선택</h2><button id="seat-close" class="button-secondary">닫기</button></div><p class="seat-picker-guide">구역을 선택해 좌석 번호를 확인하세요.</p><nav class="seat-picker-tabs" aria-label="좌석 구역">${areas.map(([area], index) => `<button type="button" class="button-secondary seat-picker-area-link" data-area="seat-area-${index}">${esc(area)}구역</button>`).join('')}</nav><div class="seat-picker">${areas.map(([area, areaSeats], index) => { const byRow = Object.groupBy(areaSeats, seat => seat.row); const contentId = `seat-area-content-${index}`; const content = `<div class="seat-picker-area-content" id="${contentId}" ${collapsibleAreas && index ? 'hidden' : ''}>${Object.entries(byRow).sort(([a], [b]) => Number(a) - Number(b)).map(([row, rowSeats]) => `<div class="seat-picker-row"><b class="seat-picker-row-label">${esc(row)}열</b><div class="seat-picker-numbers">${rowSeats.sort((a, b) => Number(a.number) - Number(b.number)).map(seat => { const isTaken = taken.has(`${seat.area}|${seat.row}|${seat.number}`); return isTaken ? `<span class="pick-seat pick-seat--taken">${esc(seat.number)}번</span>` : `<button type="button" class="pick-seat" data-seat="${esc(JSON.stringify(seat))}">${esc(seat.number)}번</button>`; }).join('')}</div></div>`).join('')}</div>`; return `<section class="seat-picker-area" id="seat-area-${index}">${collapsibleAreas ? `<button type="button" class="seat-picker-area-toggle" aria-expanded="${index === 0}" aria-controls="${contentId}">${esc(area)}구역</button>` : `<h3>${esc(area)}구역</h3>`}${content}</section>`; }).join('')}</div></section></div>`);
  const modal = document.querySelector('#seat-modal'); document.querySelector('#seat-close').onclick = () => modal.remove(); modal.onclick = event => { if (event.target === modal) modal.remove(); };
  const openArea = area => { const content = area.querySelector('.seat-picker-area-content'); const toggle = area.querySelector('.seat-picker-area-toggle'); if (content) content.hidden = false; if (toggle) toggle.setAttribute('aria-expanded', 'true'); };
  modal.querySelectorAll('.seat-picker-area-link').forEach(button => button.onclick = () => { const area = modal.querySelector('#' + button.dataset.area); if (area) { openArea(area); area.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  modal.querySelectorAll('.seat-picker-area-toggle').forEach(button => button.onclick = () => { const content = modal.querySelector('#' + button.getAttribute('aria-controls')); const open = content.hidden; content.hidden = !open; button.setAttribute('aria-expanded', String(open)); });
  modal.querySelectorAll('.pick-seat[data-seat]').forEach(button => button.onclick = () => { pendingSeat = JSON.parse(button.dataset.seat); modal.remove(); detail(); });
}
function companionAdjacentSeat(seats) {
  const companions = (selected.bookingCompanions || []).filter(person => person.round === selected.round && person.seatArea && person.seatRow && person.seatNumber);
  for (const companion of companions) {
    const nearby = seats.filter(seat => seat.area === companion.seatArea && seat.row === companion.seatRow && Math.abs(Number(seat.number) - Number(companion.seatNumber)) === 1)
      .sort((a, b) => Number(a.number) - Number(b.number));
    if (nearby.length) return nearby[0];
  }
  return null;
}
function chooseRandomSeat() {
  const seats = availableSeats(); if (!seats.length) return toast('배정 가능한 좌석이 없습니다.', 'danger');
  const adjacent = companionAdjacentSeat(seats);
  pendingSeat = adjacent || seats[Math.floor(Math.random() * seats.length)];
  if (selected.bookingCompanions?.length) toast(adjacent ? `동반자 옆 ${pendingSeat.area} ${pendingSeat.row}열 ${pendingSeat.number}번으로 배정합니다.` : '동반자 옆자리가 없어 남은 좌석으로 배정합니다.');
  receive();
}
async function cancelRecentPerson(id, name) {
  if (!confirm(`${name}님의 수령을 취소하시겠습니까?\n실물 티켓이 회수된 것으로 처리합니다.`)) return;
  try {
    const result = await api(`/api/admin/people/${id}/cancel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ reason: '최근 처리 내역에서 취소', ticketRecovered: true, desk }) });
    document.querySelector('#recent-modal')?.remove(); toast(result.message); await refreshInfo();
  } catch (error) { toast(error.message, 'danger'); }
}
async function receive() {
  if (!selected || !isOnline) return toast('호스트와 연결이 끊겼습니다. 재연결 후 다시 시도해 주세요.', 'danger');
  const button = document.querySelector('#receive'); button.disabled = true;
  const nextCompanion = selected.bookingCompanions?.find(person => person.status !== '수령 완료');
  try {
    const assignedSeat = pendingSeat;
    const result = await api(`/api/people/${selected.id}/receive`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ desk, round: activeRound, seat: assignedSeat }) });
    pendingSeat = null;
    eventInfo.summary = result.summary;
    const seat = eventInfo.seats?.find(item => item.id === selected.id); if (seat) seat.status = '수령 완료';
    else if (assignedSeat) eventInfo.seats = [...(eventInfo.seats || []), { id: selected.id, ...assignedSeat, status: '수령 완료' }];
    if (nextCompanion) { toast(`${result.message} 다음 동반자를 확인해 주세요.`); await select(nextCompanion.id); }
    else { toast(result.message); selected = null; document.querySelector('#search').value = ''; await refreshInfo(); document.querySelector('#search').focus(); }
  }
  catch (error) { toast(error.message, 'danger'); selected = error.person || selected; detail(); }
}
async function resetEvent() { if (!confirm('기존 명단과 수령 기록이 모두 삭제됩니다. 결과 Excel을 저장했는지 확인한 뒤 계속할까요?')) return; try { const result = await api('/api/reset', { method: 'POST' }); eventInfo = null; setupPage(); toast(result.message); } catch (error) { toast(error.message, 'danger'); } }
function updateConnection(online, summary = eventInfo?.summary) {
  isOnline = online;
  const connection = document.querySelector('#connection');
  if (connection) { connection.textContent = online ? '호스트 연결됨' : '호스트 연결 끊김'; connection.classList.toggle('field-header__connection--offline', !online); }
  if (summary) { const connected = document.querySelector('#connected-desks'); if (connected) connected.textContent = `연결 데스크 ${summary.connectedDesks.length}개`; const received = document.querySelector('#receipt-summary'); if (received) received.textContent = `수령 ${summary.received} / ${summary.total}`; const pending = document.querySelector('#pending-summary'); if (pending) pending.textContent = `미수령 ${summary.pending}`; }
}
setInterval(async () => {
  if (!eventInfo?.configured) return;
  try {
    const latest = await api('/api/event?desk=' + encodeURIComponent(desk) + (activeRound ? '&round=' + encodeURIComponent(activeRound) : ''));
    updateConnection(true, latest.summary);
    if (latest.summary.updatedAt !== eventInfo.summary.updatedAt) {
      const selectedId = selected?.id; eventInfo = latest;
      const map = document.querySelector('.seat-map'); if (map) { map.outerHTML = seatMap(); document.querySelectorAll('.seat-cell').forEach(button => button.onclick = () => select(button.dataset.id)); }
      if (selectedId && latest.lastChangedPersonId === selectedId) await select(selectedId);
    }
  } catch { updateConnection(false); }
}, 900);
window.addEventListener('popstate', async () => {
  if (!eventInfo?.configured) return;
  try {
    await refreshInfo();
    const restoredAdmin = Boolean(adminToken && eventInfo.event.isAdmin);
    adminPanelOpen = restoredAdmin; adminControlsVisible = restoredAdmin; applyAdminControls();
  } catch (error) { toast(error.message, 'danger'); }
});
refreshInfo().catch(error => toast(error.message, 'danger'));
