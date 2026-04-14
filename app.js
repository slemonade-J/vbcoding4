// app.js - 點餐系統主程式邏輯

// ==========================================
// 1. 全域狀態與 Google API 初始化
// ==========================================
let tokenClient;
let gapiInited = false;
let gisInited = false;
let accessToken = null;

let currentUser = {
    email: null,
    nickname: null,
    role: "Member" // Member, Launcher, Admin
};

// DOM 元素快取宣告
const DOM = {
    loader: null,
    toast: null,
    navbar: null,
    userNickname: null,
    pages: null,
    navLinks: null,
};

// ==========================================
// 2. 生命週期與事件綁定
// ==========================================
window.onload = function () {
    DOM.loader = document.getElementById('global-loader');
    DOM.toast = document.getElementById('toast');
    DOM.navbar = document.getElementById('navbar');
    DOM.userNickname = document.getElementById('user-nickname');
    DOM.pages = document.querySelectorAll('.page');
    DOM.navLinks = document.querySelectorAll('.nav-links a');

    initPages();
    bindEvents();
    // 檢查 Google Scripts 是否已載入完成
    if (typeof gapi !== 'undefined') gapiLoaded();
    if (typeof google !== 'undefined') gisLoaded();
};

function pageSwitch(pageId) {
    DOM.pages.forEach(p => p.classList.add('hidden'));
    document.getElementById(pageId).classList.remove('hidden');

    // 導覽列狀態
    DOM.navLinks.forEach(link => link.classList.remove('active'));
    if (pageId === 'page-home') document.getElementById('nav-home').classList.add('active');
    if (pageId === 'page-launcher') {
        document.getElementById('nav-launcher').classList.add('active');
        if (gapiInited && gisInited) loadLauncherOrders();
    }
    if (pageId === 'page-admin') {
        document.getElementById('nav-admin').classList.add('active');
        if (gapiInited && gisInited) loadAdminRestaurants();
    }
}

function initPages() {
    pageSwitch('page-login');
}

function bindEvents() {
    document.getElementById('btn-authorize').addEventListener('click', handleAuthClick);
    document.getElementById('btn-logout').addEventListener('click', handleSignoutClick);
    document.getElementById('btn-save-nickname').addEventListener('click', saveNickname);

    // Navbar Navigations
    document.getElementById('nav-home').addEventListener('click', () => pageSwitch('page-home'));
    document.getElementById('nav-launcher').addEventListener('click', () => pageSwitch('page-launcher'));
    document.getElementById('nav-admin').addEventListener('click', () => pageSwitch('page-admin'));

    // Modal
    document.getElementById('btn-close-modal').addEventListener('click', () => {
        document.getElementById('order-modal').classList.add('hidden');
    });

    bindLauncherEvents();
    bindAdminEvents();
}

function showToast(msg) {
    DOM.toast.innerText = msg;
    DOM.toast.classList.remove('hidden');
    setTimeout(() => DOM.toast.classList.add('hidden'), 3000);
}

function showLoader() { DOM.loader.classList.remove('hidden'); }
function hideLoader() { DOM.loader.classList.add('hidden'); }

// ==========================================
// 3. Google API 認證流程 (OAuth 2.0 Implicit)
// ==========================================
function gapiLoaded() {
    gapi.load('client', initializeGapiClient);
}

async function initializeGapiClient() {
    await gapi.client.init({
        discoveryDocs: ['https://sheets.googleapis.com/$discovery/rest?version=v4'],
    });
    gapiInited = true;
    checkIfReady();
}

function gisLoaded() {
    tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CONFIG.GOOGLE_CLIENT_ID,
        scope: "https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/userinfo.email",
        callback: (tokenResponse) => {
            if (tokenResponse.error !== undefined) {
                throw (tokenResponse);
            }
            accessToken = tokenResponse.access_token;
            // 寫入快取
            const expiresIn = tokenResponse.expires_in || 3599;
            localStorage.setItem('vb_access_token', accessToken);
            localStorage.setItem('vb_token_expire', Date.now() + expiresIn * 1000);
            
            handlePostLogin();
        },
    });
    gisInited = true;
    checkIfReady();
}

function checkIfReady() {
    if (gapiInited && gisInited) {
        // Init ok, 檢查快取
        const savedToken = localStorage.getItem('vb_access_token');
        const expireTime = localStorage.getItem('vb_token_expire');

        if (savedToken && expireTime) {
            if (Date.now() < parseInt(expireTime)) {
                accessToken = savedToken;
                gapi.client.setToken({ access_token: accessToken });
                handlePostLogin(); // 快取有效，直接走登入後流程
            } else {
                // 快取已過期，清空
                localStorage.removeItem('vb_access_token');
                localStorage.removeItem('vb_token_expire');
            }
        }
    }
}

function handleAuthClick() {
    // 呼叫 Google 彈出授權視窗
    tokenClient.requestAccessToken({ prompt: 'consent' });
}

function handleSignoutClick() {
    // 清空快取
    localStorage.removeItem('vb_access_token');
    localStorage.removeItem('vb_token_expire');

    if (accessToken) {
        google.accounts.oauth2.revoke(accessToken, () => {
            location.reload(); // 註銷完成後重整
        });
    } else {
        location.reload();
    }
}

// ==========================================
// 4. 使用者與資料載入邏輯
// ==========================================
async function handlePostLogin() {
    showLoader();
    try {
        // 取得使用者 Email (需呼叫 People API 或 UserInfo API)
        const userInfo = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${accessToken}` }
        }).then(res => res.json());

        currentUser.email = userInfo.email;

        // 檢查試算表中是否已經有該使用者
        const userFound = await checkUserInSheet(currentUser.email);
        hideLoader();

        if (userFound) {
            loginSuccess();
        } else {
            // 首次登入
            pageSwitch('page-nickname');
        }
    } catch (err) {
        hideLoader();
        console.error(err);
        showToast('登入時發生錯誤！請檢查開發者憑證。');
    }
}

async function checkUserInSheet(email) {
    try {
        const response = await gapi.client.sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Users!A:C',
        });
        const rows = response.result.values;
        if (!rows || rows.length === 0) return false;

        // rows[0] is header: email, nickname, role
        for (let i = 1; i < rows.length; i++) {
            if (rows[i][0] === email) {
                currentUser.nickname = rows[i][1];
                currentUser.role = rows[i][2];
                return true;
            }
        }
    } catch (err) {
        console.error("查無 Users 表或資料表 ID 錯誤", err);
    }
    return false;
}

// 儲存暱稱
async function saveNickname() {
    const inputName = document.getElementById('input-nickname').value.trim();
    if (!inputName) return showToast('請填寫暱稱！');

    showLoader();
    try {
        // 寫入 Users 表單 (A: email, B: nickname, C: role)
        const values = [
            [currentUser.email, inputName, 'Member']
        ];
        const body = { values: values };

        await gapi.client.sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Users!A:C',
            valueInputOption: 'USER_ENTERED',
            resource: body,
        });

        currentUser.nickname = inputName;
        currentUser.role = 'Member';
        loginSuccess();
        showToast('暱稱儲存成功！');
    } catch (err) {
        console.error(err);
        showToast('儲存失敗，請確認試算表設定！');
    } finally {
        hideLoader();
    }
}

function loginSuccess() {
    DOM.navbar.classList.remove('hidden');
    DOM.userNickname.innerText = currentUser.nickname;

    // 依據角色設定權限
    if (currentUser.role === 'Launcher' || currentUser.role === 'Admin') {
        document.getElementById('nav-launcher').classList.remove('hidden');
    }
    if (currentUser.role === 'Admin') {
        document.getElementById('nav-admin').classList.remove('hidden');
    }

    pageSwitch('page-home');
    loadGroupOrders(); // 載入今日開團單
}

// ==========================================
// 5. 抓取開團單 / 渲染頁面
// ==========================================
async function loadGroupOrders() {
    showLoader();
    try {
        const [repRes, repGroups] = await Promise.all([
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Restaurants!A:B' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Group_Orders!A:E' })
        ]);

        const restMap = {};
        if (repRes.result.values) {
            for(let i=1; i<repRes.result.values.length; i++) restMap[repRes.result.values[i][0]] = repRes.result.values[i][1];
        }

        const groups = repGroups.result.values || [];
        const container = document.getElementById('group-orders-list');
        container.innerHTML = '';
        let hasData = false;

        for (let i = 1; i < groups.length; i++) {
            if (groups[i][4] === 'Open') {
                hasData = true;
                const orderId = groups[i][0];
                const restId = groups[i][1];
                const creator = groups[i][2]; // email or name (we could fetch Users but email is fine)
                const deadline = groups[i][3];
                const displayResName = restMap[restId] || '未知餐廳';

                container.innerHTML += `
                    <div class="card order-card" onclick="openOrderDetail('${orderId}', '${restId}', '${displayResName}', '${deadline}')">
                        <h3 style="color: var(--primary-dark)">${displayResName}</h3>
                        <p>截止時間：<span style="color:var(--danger-color); font-weight:bold;">${deadline}</span></p>
                        <p>主揪：${creator}</p>
                        <button class="btn btn-primary" style="margin-top: 10px;">我要點餐</button>
                    </div>
                `;
            }
        }
        if(!hasData) container.innerHTML = '<div class="admin-list-item" style="grid-column: span 3;"><p>目前沒有進行中的團單可以點餐，或許等一下再來看看！</p></div>';
    } catch(err) {
        console.error(err);
        showToast('載入開團單失敗');
    }
    hideLoader();
}

let currentOrderSession = { orderId: null, restId: null };

async function openOrderDetail(orderId, restId, resName, deadline) {
    pageSwitch('page-order-detail');
    document.getElementById('order-detail-header').innerHTML = `
        <h2>${resName} <span style="font-size: 1rem; color: #fff; opacity:0.8;">(收單: ${deadline})</span></h2>
    `;
    currentOrderSession.orderId = orderId;
    currentOrderSession.restId = restId;
    
    // 綁定返回按鈕事件
    document.getElementById('btn-back-home').onclick = () => pageSwitch('page-home');

    showLoader();
    try {
        const response = await gapi.client.sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Menus!A:F',
        });
        const rows = response.result.values || [];
        const container = document.getElementById('menu-items-list');
        container.innerHTML = '';
        let hasMenu = false;
        
        for (let i = 1; i < rows.length; i++) {
            if (rows[i][1] === restId) {
                hasMenu = true;
                const mId = rows[i][0];
                const mName = rows[i][2];
                const mPrice = parseInt(rows[i][3] || 0);
                const mCus = rows[i][4] || '';
                const mAdd = rows[i][5] || '';
                
                const itemData = encodeURIComponent(JSON.stringify({ id: mId, name: mName, price: mPrice, cus: mCus, add: mAdd }));

                container.innerHTML += `
                    <div class="menu-item-card" onclick="openOrderModal('${itemData}')">
                        <p><strong>${mName}</strong></p>
                        <p style="color:var(--primary-color); font-weight:bold;">$${mPrice}</p>
                    </div>
                `;
            }
        }
        if(!hasMenu) container.innerHTML = '<p>這間餐廳沒有餐點供選擇</p>';
    } catch(err) {
        console.error(err);
        showToast('讀取菜單失敗');
    }
    hideLoader();
}

let currentModalItem = null;
function openOrderModal(encodedItem) {
    const item = JSON.parse(decodeURIComponent(encodedItem));
    currentModalItem = item;
    
    document.getElementById('order-modal').classList.remove('hidden');
    document.getElementById('modal-item-name').innerText = item.name;
    document.getElementById('modal-item-price').innerText = '$' + item.price;
    document.getElementById('modal-quantity').value = 1;
    document.getElementById('modal-note').value = '';
    
    // Render custom options (Radio)
    const cusContainer = document.getElementById('modal-custom-options');
    cusContainer.innerHTML = '';
    if (item.cus && item.cus.trim() !== '' && item.cus !== '無') {
        const opts = item.cus.split(',');
        opts.forEach((opt, idx) => {
            const checked = idx === 0 ? 'checked' : '';
            cusContainer.innerHTML += `<label><input type="radio" name="cusType" value="${opt}" ${checked} onchange="calculateModalTotal()"> ${opt}</label>`;
        });
    } else {
        cusContainer.innerHTML = '<span style="color:#999;font-size:0.9rem;">無客製化選項</span>';
    }

    // Render addon options (Checkbox)
    const addContainer = document.getElementById('modal-addon-options');
    addContainer.innerHTML = '';
    if (item.add && item.add.trim() !== '' && item.add !== '無') {
        const addons = item.add.split(',');
        addons.forEach(add => {
            let addName = add;
            let addPrice = 0;
            if (add.includes('+')) {
                const parts = add.split('+');
                addName = parts[0];
                addPrice = parseInt(parts[1]) || 0;
            }
            addContainer.innerHTML += `<label><input type="checkbox" name="addonCb" value="${addName}" data-price="${addPrice}" onchange="calculateModalTotal()"> ${addName} ${addPrice > 0 ? '(+$'+addPrice+')' : ''}</label>`;
        });
    } else {
        addContainer.innerHTML = '<span style="color:#999;font-size:0.9rem;">無額外加料</span>';
    }

    // 綁定輸入數量變動
    document.getElementById('modal-quantity').onchange = calculateModalTotal;
    document.getElementById('modal-quantity').onkeyup = calculateModalTotal;
    
    calculateModalTotal();
    document.getElementById('btn-confirm-order').onclick = submitOrder;
}

function calculateModalTotal() {
    if(!currentModalItem) return;
    let base = currentModalItem.price;
    
    const checkboxes = document.querySelectorAll('input[name="addonCb"]:checked');
    checkboxes.forEach(cb => {
        base += parseInt(cb.getAttribute('data-price') || 0);
    });

    let qty = parseInt(document.getElementById('modal-quantity').value) || 1;
    if (qty < 1) { qty = 1; document.getElementById('modal-quantity').value = 1; }
    
    const total = base * qty;
    document.getElementById('modal-total-price').innerText = total;
}

async function submitOrder() {
    const qty = parseInt(document.getElementById('modal-quantity').value);
    const total = parseInt(document.getElementById('modal-total-price').innerText);
    const note = document.getElementById('modal-note').value.trim();
    
    const cusRadios = document.querySelectorAll('input[name="cusType"]:checked');
    let cusText = cusRadios.length > 0 ? cusRadios[0].value : '';

    const addCbs = document.querySelectorAll('input[name="addonCb"]:checked');
    let addTexts = [];
    addCbs.forEach(cb => addTexts.push(cb.value));

    let finalCustomString = cusText;
    if (addTexts.length > 0) finalCustomString += (finalCustomString ? ' | ' : '') + addTexts.join(', ');
    if (note) finalCustomString += (finalCustomString ? ' | 備註: ' : '備註: ') + note;

    showLoader();
    try {
        const recordId = 'REC' + Date.now();
        const values = [ [recordId, currentOrderSession.orderId, currentUser.email, currentModalItem.id, finalCustomString, qty, total] ];
        
        await gapi.client.sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Order_Records!A:G',
            valueInputOption: 'USER_ENTERED',
            resource: { values },
        });

        document.getElementById('order-modal').classList.add('hidden');
        showToast('點餐成功送出！');
    } catch(err) {
        console.error(err);
        showToast('送出失敗，請檢查網路連線或權限');
    }
    hideLoader();
}

// ==========================================
// 6. 系統後台 (管理者) 真實資料 API 實作
// ==========================================

function bindAdminEvents() {
    // Tabs 切換
    document.querySelectorAll('.admin-tabs .admin-tab').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.admin-tabs .admin-tab').forEach(b => b.classList.remove('active'));
            e.target.classList.add('active');
            
            document.querySelectorAll('.admin-tab-content').forEach(c => c.classList.add('hidden'));
            const targetId = e.target.getAttribute('data-tab');
            document.getElementById(targetId).classList.remove('hidden');

            if (targetId === 'admin-tab-restaurants') loadAdminRestaurants();
            if (targetId === 'admin-tab-menus') loadAdminRestaurantsForMenus();
            if (targetId === 'admin-tab-history') loadAdminHistory();
        });
    });

    // 模態框操作
    document.getElementById('btn-close-restaurant-modal').addEventListener('click', () => {
        document.getElementById('admin-restaurant-modal').classList.add('hidden');
    });
    document.getElementById('btn-close-menu-modal').addEventListener('click', () => {
        document.getElementById('admin-menu-modal').classList.add('hidden');
    });
    document.getElementById('btn-admin-back-history').addEventListener('click', () => {
        document.getElementById('admin-history-detail').classList.add('hidden');
        document.getElementById('admin-tab-history').classList.remove('hidden');
    });
}

// ------------------------------
// 餐廳管理 (Restaurants 表)
// ------------------------------
async function loadAdminRestaurants() {
    showLoader();
    try {
        const response = await gapi.client.sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Restaurants!A:C',
        });
        const rows = response.result.values;
        const container = document.getElementById('admin-restaurants-list');
        container.innerHTML = '';
        
        if (!rows || rows.length <= 1) {
            container.innerHTML = '<div class="admin-list-item"><p>目前沒有任何餐廳</p></div>';
        } else {
            // rows[0] is header, starts from i=1
            for (let i = 1; i < rows.length; i++) {
                const restId = rows[i][0] || '';
                const name = rows[i][1] || '';
                const desc = rows[i][2] || '';
                container.innerHTML += `
                    <div class="admin-list-item">
                        <div>
                            <h4>${name}</h4>
                            <p>${desc}</p>
                        </div>
                    </div>
                `;
            }
        }
    } catch (err) {
        console.error(err);
        showToast('讀取餐廳失敗，請確定表單名稱為 Restaurants。');
    }
    hideLoader();

    // 綁定儲存按鈕
    document.getElementById('btn-admin-add-restaurant').onclick = () => {
        document.getElementById('admin-rest-name').value = '';
        document.getElementById('admin-rest-note').value = '';
        document.getElementById('admin-restaurant-modal').classList.remove('hidden');
    };
    document.getElementById('btn-save-restaurant').onclick = saveAdminRestaurant;
}

async function saveAdminRestaurant() {
    const name = document.getElementById('admin-rest-name').value.trim();
    const desc = document.getElementById('admin-rest-note').value.trim();
    if (!name) return showToast('餐廳名稱必填');

    showLoader();
    try {
        const restId = 'R' + Date.now();
        const values = [ [restId, name, desc] ];
        const body = { values: values };

        await gapi.client.sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Restaurants!A:C',
            valueInputOption: 'USER_ENTERED',
            resource: body,
        });

        document.getElementById('admin-restaurant-modal').classList.add('hidden');
        showToast('新增餐廳成功');
        loadAdminRestaurants();
    } catch (err) {
        console.error(err);
        hideLoader();
        showToast('儲存失敗');
    }
}

// ------------------------------
// 餐點管理 (Menus 表)
// ------------------------------
let _adminRestaurantsCache = [];
async function loadAdminRestaurantsForMenus() {
    showLoader();
    const select = document.getElementById('admin-menu-rest-select');
    select.innerHTML = '<option value="">請選擇餐廳</option>';
    
    try {
        const response = await gapi.client.sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Restaurants!A:B',
        });
        const rows = response.result.values;
        if (rows && rows.length > 1) {
            _adminRestaurantsCache = [];
            for (let i = 1; i < rows.length; i++) {
                _adminRestaurantsCache.push({ id: rows[i][0], name: rows[i][1] });
                select.innerHTML += `<option value="${rows[i][0]}">${rows[i][1]}</option>`;
            }
        }
    } catch (err) { console.error(err); }
    hideLoader();

    select.onchange = (e) => {
        const btnAddMenu = document.getElementById('btn-admin-add-menu');
        if (e.target.value) {
            btnAddMenu.disabled = false;
            btnAddMenu.classList.remove('hidden');
            loadAdminMenus(e.target.value);
        } else {
            btnAddMenu.disabled = true;
            btnAddMenu.classList.add('hidden');
            document.getElementById('admin-menus-list').innerHTML = '';
        }
    };

    document.getElementById('btn-admin-add-menu').onclick = () => {
        document.getElementById('admin-menu-name').value = '';
        document.getElementById('admin-menu-price').value = '0';
        document.getElementById('admin-menu-custom').value = '';
        document.getElementById('admin-menu-add').value = '';
        document.getElementById('admin-menu-modal').classList.remove('hidden');
    };
    document.getElementById('btn-save-menu').onclick = saveAdminMenu;
}

async function loadAdminMenus(restaurantId) {
    showLoader();
    try {
        const response = await gapi.client.sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Menus!A:F',
        });
        const rows = response.result.values || [];
        const container = document.getElementById('admin-menus-list');
        container.innerHTML = '';
        let hasMenu = false;
        
        for (let i = 1; i < rows.length; i++) {
            if (rows[i][1] === restaurantId) {
                hasMenu = true;
                const mName = rows[i][2];
                const mPrice = rows[i][3];
                const mCus = rows[i][4] || '無';
                const mAdd = rows[i][5] || '無';
                container.innerHTML += `
                    <div class="admin-list-item">
                        <div>
                            <h4>${mName} <span style="color:var(--primary-color)">$${mPrice}</span></h4>
                            <p>客製化：${mCus} | 加料：${mAdd}</p>
                        </div>
                    </div>
                `;
            }
        }
        if(!hasMenu) container.innerHTML = '<div class="admin-list-item"><p>暫無餐點資料</p></div>';
    } catch(err) {
        console.error(err);
        showToast('讀取餐點失敗，請檢查 Menus 表單。');
    }
    hideLoader();
}

async function saveAdminMenu() {
    const restaurantId = document.getElementById('admin-menu-rest-select').value;
    const name = document.getElementById('admin-menu-name').value.trim();
    const price = document.getElementById('admin-menu-price').value.trim();
    const cus = document.getElementById('admin-menu-custom').value.trim();
    const add = document.getElementById('admin-menu-add').value.trim();

    if(!name || !price) return showToast('餐點名稱與價格必填');

    showLoader();
    try {
        const menuId = 'M' + Date.now();
        const values = [ [menuId, restaurantId, name, price, cus, add] ];
        const body = { values: values };

        await gapi.client.sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Menus!A:F',
            valueInputOption: 'USER_ENTERED',
            resource: body,
        });

        document.getElementById('admin-menu-modal').classList.add('hidden');
        showToast('新增餐點成功');
        loadAdminMenus(restaurantId);
    } catch(err) {
        console.error(err);
        hideLoader();
        showToast('儲存失敗');
    }
}

// ------------------------------
// 歷史團單 (Group_Orders & Order_Records 表)
// ------------------------------
let _groupOrdersCache = []; // 用於記錄行列號以便封存
async function loadAdminHistory() {
    showLoader();
    try {
        const [repRes, repUsers, repGroups] = await Promise.all([
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Restaurants!A:B' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Users!A:B' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Group_Orders!A:E' })
        ]);

        const restMap = {};
        const userMap = {};
        
        if (repRes.result.values) {
            for(let i=1; i<repRes.result.values.length; i++) restMap[repRes.result.values[i][0]] = repRes.result.values[i][1];
        }
        if (repUsers.result.values) {
            for(let i=1; i<repUsers.result.values.length; i++) userMap[repUsers.result.values[i][0]] = repUsers.result.values[i][1];
        }

        const groups = repGroups.result.values || [];
        const container = document.getElementById('admin-history-list');
        container.innerHTML = '';
        _groupOrdersCache = [];
        let hasData = false;

        for (let i = 1; i < groups.length; i++) {
            const status = groups[i][4] || '';
            // 過濾並非 Open 的項目，歷史包含 Archived 也可以選擇顯示，或直接不顯示。（這裡先顯示 Closed 的，隱藏 Archived）
            if (status !== 'Open' && status !== 'Archived') {
                hasData = true;
                const orderId = groups[i][0];
                const restId = groups[i][1];
                const creator = groups[i][2];
                const deadline = groups[i][3];
                const displayResName = restMap[restId] || '未知餐廳';
                const creatorName = userMap[creator] || creator;
                
                // 紀錄行號以便後續封存 (Google Sheets 從行 1 開始，行 1 為 header，所以是 i + 1)
                _groupOrdersCache.push({ rowIdx: i + 1, id: orderId });

                container.innerHTML += `
                    <div class="admin-list-item" style="cursor:pointer;" onclick="openAdminHistoryDetail('${orderId}', '${displayResName}', '${deadline}')">
                        <div>
                            <h4>${displayResName} <span style="font-size:0.9em; color:#757575;">(${deadline})</span></h4>
                            <p>主揪：${creatorName} | 狀態：${status}</p>
                        </div>
                        <span class="material-icons">chevron_right</span>
                    </div>
                `;
            }
        }
        if(!hasData) container.innerHTML = '<div class="admin-list-item"><p>尚無可供檢視的歷史紀錄</p></div>';

    } catch(err) {
        console.error(err);
        showToast('讀取歷史團單失敗');
    }
    hideLoader();
}

let currentHistoryData = [];
let currentHistoryOrderId = null;
async function openAdminHistoryDetail(orderId, resName, dateStr) {
    document.getElementById('admin-tab-history').classList.add('hidden');
    document.getElementById('admin-history-detail').classList.remove('hidden');
    document.getElementById('admin-history-title').innerText = `${resName} 團單明細 (${dateStr})`;
    currentHistoryOrderId = orderId;
    
    showLoader();
    try {
        const [repUsers, repRecords, repMenus] = await Promise.all([
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Users!A:B' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Order_Records!A:G' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Menus!A:C' })
        ]);

        const userMap = {};
        const menuMap = {};
        if(repUsers.result.values) {
            for(let i=1; i<repUsers.result.values.length; i++) userMap[repUsers.result.values[i][0]] = repUsers.result.values[i][1];
        }
        if(repMenus.result.values) {
            for(let i=1; i<repMenus.result.values.length; i++) menuMap[repMenus.result.values[i][0]] = repMenus.result.values[i][2];
        }

        const records = repRecords.result.values || [];
        const container = document.getElementById('admin-history-detail-list');
        
        currentHistoryData = [];
        let htmlStr = '';
        let total = 0;

        for (let i = 1; i < records.length; i++) {
            if (records[i][1] === orderId) {
                const uEmail = records[i][2];
                const itemId = records[i][3];
                const cust = records[i][4] || '';
                const qty = parseInt(records[i][5] || 1);
                const price = parseInt(records[i][6] || 0);

                const uName = userMap[uEmail] || uEmail;
                const mName = menuMap[itemId] || '未知餐點';

                currentHistoryData.push({ user: uName, item: mName, options: cust, quantity: qty, price: price });
                
                htmlStr += `
                    <div class="admin-list-item">
                        <div>
                            <h4 style="color:var(--primary-dark)">${uName}</h4>
                            <p>${mName} (x${qty}) ${cust ? '- '+cust : ''}</p>
                        </div>
                        <strong>$${price}</strong>
                    </div>
                `;
                total += price;
            }
        }

        if(currentHistoryData.length === 0) {
            htmlStr = '<div class="admin-list-item"><p>這筆團單沒有任何下單紀錄</p></div>';
        } else {
            htmlStr += `
                <div class="admin-list-item" style="background:var(--primary-light); color:white; border:none;">
                    <h4>總額計</h4>
                    <h4 style="font-size:1.2rem;">$${total}</h4>
                </div>
            `;
        }
        container.innerHTML = htmlStr;

    } catch(err) {
        console.error(err);
        showToast('載入單一團單明細發生錯誤');
    }
    hideLoader();

    // 綁定複製明細
    document.getElementById('btn-admin-copy-order').onclick = () => {
        let copyText = `【${resName}】 對帳明細 (${dateStr})\n------------------------\n`;
        let sum = 0;
        currentHistoryData.forEach(d => {
            copyText += `${d.user}: ${d.item} x${d.quantity} ${d.options ? '('+d.options+')' : ''} -> $${d.price}\n`;
            sum += d.price;
        });
        copyText += `------------------------\n總計: $${sum}`;
        
        navigator.clipboard.writeText(copyText).then(() => {
            showToast('明細已複製到剪貼簿');
        }).catch(err => {
            console.error(err);
            showToast('複製失敗，請手動圈選複製');
        });
    };
    
    // 綁定封存此單
    document.getElementById('btn-admin-delete-order').onclick = async () => {
        const found = _groupOrdersCache.find(x => x.id === currentHistoryOrderId);
        if (!found) return showToast('找不到該單在哪一行，無法封存');

        if(confirm('確定要封存此團單嗎？\n(將變更表單中狀態為 Archived，並退出此畫面)')) {
            showLoader();
            try {
                // Group_Orders: E 是第 5 個欄位
                await gapi.client.sheets.spreadsheets.values.update({
                    spreadsheetId: CONFIG.SPREADSHEET_ID,
                    range: `Group_Orders!E${found.rowIdx}`,
                    valueInputOption: 'USER_ENTERED',
                    resource: { values: [ ['Archived'] ] }
                });
                
                showToast('團單已封存');
                document.getElementById('admin-history-detail').classList.add('hidden');
                document.getElementById('admin-tab-history').classList.remove('hidden');
                loadAdminHistory();
            } catch(err) {
                console.error(err);
                showToast('封存失敗，請確認權限或表格架構');
            }
            hideLoader();
        }
    };
}

// ==========================================
// 7. 開團管理 (Launcher) 真實資料 API 實作
// ==========================================

function bindLauncherEvents() {
    // 開起新開團視窗
    document.getElementById('btn-new-group-order').addEventListener('click', () => {
        openLauncherNewOrderModal();
    });

    // 關閉新增團單視窗
    document.getElementById('btn-close-launcher-modal').addEventListener('click', () => {
        document.getElementById('launcher-order-modal').classList.add('hidden');
    });

    // 返回列表
    document.getElementById('btn-launcher-back').addEventListener('click', () => {
        document.getElementById('launcher-order-detail').classList.add('hidden');
        document.getElementById('launcher-main-view').classList.remove('hidden');
        loadLauncherOrders();
    });

    // 建立團單
    document.getElementById('btn-save-launcher-order').addEventListener('click', saveLauncherOrder);
}

// 載入主揪團單列表
let _launcherOrdersCache = [];
async function loadLauncherOrders() {
    showLoader();
    try {
        const [repRes, repGroups] = await Promise.all([
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Restaurants!A:B' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Group_Orders!A:E' })
        ]);

        const restMap = {};
        if (repRes.result.values) {
            for(let i=1; i<repRes.result.values.length; i++) restMap[repRes.result.values[i][0]] = repRes.result.values[i][1];
        }

        const groups = repGroups.result.values || [];
        const container = document.getElementById('launcher-orders-list');
        container.innerHTML = '';
        _launcherOrdersCache = [];
        let hasData = false;

        for (let i = 1; i < groups.length; i++) {
            const creator = groups[i][2];
            // 僅顯示自己開的團單，且不顯示被系統管理員 Archived 的單
            if (creator === currentUser.email && groups[i][4] !== 'Archived') {
                hasData = true;
                const orderId = groups[i][0];
                const restId = groups[i][1];
                const deadline = groups[i][3];
                const status = groups[i][4];
                const displayResName = restMap[restId] || '未知餐廳';
                
                _launcherOrdersCache.push({ rowIdx: i + 1, id: orderId, name: displayResName, deadline, status, restId });

                let badge = status === 'Open' 
                    ? `<span style="background:var(--primary-color);color:white;padding:2px 8px;border-radius:12px;font-size:0.8rem;">進行中</span>`
                    : (status === 'Closed' ? `<span style="background:#757575;color:white;padding:2px 8px;border-radius:12px;font-size:0.8rem;">已結單</span>` 
                        : `<span style="background:#f44336;color:white;padding:2px 8px;border-radius:12px;font-size:0.8rem;">已取消</span>`);

                container.innerHTML += `
                    <div class="admin-list-item" style="cursor:pointer;" onclick="openLauncherOrderDetail('${orderId}')">
                        <div>
                            <h4>${displayResName} <span style="font-size:0.9em; color:#757575;">(${deadline})</span></h4>
                            <p>${badge}</p>
                        </div>
                        <span class="material-icons">chevron_right</span>
                    </div>
                `;
            }
        }
        if(!hasData) container.innerHTML = '<div class="admin-list-item"><p>尚無發起的團單紀錄</p></div>';

    } catch(err) {
        console.error(err);
        showToast('讀取開團紀錄失敗');
    }
    hideLoader();
}

// 發起新團單 Modal 初始化
async function openLauncherNewOrderModal() {
    showLoader();
    try {
        const response = await gapi.client.sheets.spreadsheets.values.get({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Restaurants!A:B',
        });
        const rows = response.result.values;
        const select = document.getElementById('launcher-rest-select');
        select.innerHTML = '<option value="">請選擇要點的餐廳</option>';
        
        if (rows && rows.length > 1) {
            for (let i = 1; i < rows.length; i++) {
                select.innerHTML += `<option value="${rows[i][0]}">${rows[i][1]}</option>`;
            }
        }
        
        // 設定預設時間為下一個整點
        let now = new Date();
        now.setHours(now.getHours() + 1);
        now.setMinutes(0);
        document.getElementById('launcher-deadline').value = now.toTimeString().substring(0, 5);
        
        document.getElementById('launcher-order-modal').classList.remove('hidden');
    } catch(err) {
        console.error(err);
        showToast('載入餐廳清單失敗');
    }
    hideLoader();
}

async function saveLauncherOrder() {
    const restId = document.getElementById('launcher-rest-select').value;
    const deadline = document.getElementById('launcher-deadline').value;

    if(!restId || !deadline) return showToast('請選擇餐廳與截止時間');

    showLoader();
    try {
        const orderId = 'G' + Date.now();
        const values = [ [orderId, restId, currentUser.email, deadline, 'Open'] ];
        const body = { values: values };

        await gapi.client.sheets.spreadsheets.values.append({
            spreadsheetId: CONFIG.SPREADSHEET_ID,
            range: 'Group_Orders!A:E',
            valueInputOption: 'USER_ENTERED',
            resource: body,
        });

        document.getElementById('launcher-order-modal').classList.add('hidden');
        showToast('團單發起成功！');
        loadLauncherOrders();
    } catch(err) {
        console.error(err);
        hideLoader();
        showToast('儲存失敗');
    }
}

// 打開主揪的團單明細
let currentLauncherOrderId = null;
async function openLauncherOrderDetail(orderId) {
    document.getElementById('launcher-main-view').classList.add('hidden');
    document.getElementById('launcher-order-detail').classList.remove('hidden');
    currentLauncherOrderId = orderId;

    const foundOrder = _launcherOrdersCache.find(x => x.id === orderId);
    if(!foundOrder) return;

    document.getElementById('launcher-detail-title').innerText = `${foundOrder.name} 團單明細 (${foundOrder.deadline})`;
    
    // 按鈕狀態控制
    const btnClose = document.getElementById('btn-launcher-close-order');
    const btnCancel = document.getElementById('btn-launcher-cancel-order');
    if (foundOrder.status === 'Open') {
        btnClose.classList.remove('hidden');
        btnCancel.classList.remove('hidden');
    } else {
        btnClose.classList.add('hidden');
        btnCancel.classList.add('hidden');
    }

    showLoader();
    try {
        const [repUsers, repRecords, repMenus] = await Promise.all([
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Users!A:B' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Order_Records!A:G' }),
            gapi.client.sheets.spreadsheets.values.get({ spreadsheetId: CONFIG.SPREADSHEET_ID, range: 'Menus!A:C' })
        ]);

        const userMap = {};
        const menuMap = {};
        if(repUsers.result.values) {
            for(let i=1; i<repUsers.result.values.length; i++) userMap[repUsers.result.values[i][0]] = repUsers.result.values[i][1];
        }
        if(repMenus.result.values) {
            for(let i=1; i<repMenus.result.values.length; i++) menuMap[repMenus.result.values[i][0]] = repMenus.result.values[i][2];
        }

        const records = repRecords.result.values || [];
        const containerUsers = document.getElementById('launcher-users-list');
        const containerStats = document.getElementById('launcher-stats-list');
        
        let usersHtmlStr = '';
        let total = 0;
        let statsObj = {}; // 統計餐點數量與客製選項

        for (let i = 1; i < records.length; i++) {
            if (records[i][1] === orderId) {
                const uEmail = records[i][2];
                const itemId = records[i][3];
                const cust = records[i][4] || '';
                const qty = parseInt(records[i][5] || 1);
                const price = parseInt(records[i][6] || 0);

                const uName = userMap[uEmail] || uEmail;
                const mName = menuMap[itemId] || '未知餐點';

                // 個人明細
                usersHtmlStr += `
                    <div class="admin-list-item">
                        <div>
                            <h4 style="color:var(--primary-dark)">${uName}</h4>
                            <p>${mName} (x${qty}) ${cust ? '- '+cust : ''}</p>
                        </div>
                        <strong>$${price}</strong>
                    </div>
                `;
                total += price;

                // 統計計算: 依據 名稱 + 客製化 組合當作 key
                const statKey = `${mName} ${cust ? '('+cust+')' : ''}`;
                if (!statsObj[statKey]) {
                    statsObj[statKey] = 0;
                }
                statsObj[statKey] += qty;
            }
        }

        // 渲染個人明細與總結
        if(Object.keys(statsObj).length === 0) {
            usersHtmlStr = '<div class="admin-list-item"><p>這筆團單目前尚未有人點餐</p></div>';
            containerStats.innerHTML = '<div class="admin-list-item"><p>無訂講數據</p></div>';
        } else {
            usersHtmlStr += `
                <div class="admin-list-item" style="background:var(--bg-color); border:none;">
                    <h4>預計總收</h4>
                    <h4 style="font-size:1.2rem; color:var(--primary-color)">$${total}</h4>
                </div>
            `;
            
            // 渲染統計明細
            let statsHtmlStr = '';
            for (let k in statsObj) {
                statsHtmlStr += `
                    <div class="admin-list-item" style="padding:10px 16px;">
                        <h4 style="margin:0">${k}</h4>
                        <strong style="font-size:1.1rem"> x ${statsObj[k]}</strong>
                    </div>
                `;
            }
            containerStats.innerHTML = statsHtmlStr;
        }
        containerUsers.innerHTML = usersHtmlStr;

    } catch(err) {
        console.error(err);
        showToast('載入單一團單明細發生錯誤');
    }
    hideLoader();

    // 綁定提前結單
    btnClose.onclick = () => updateLauncherOrderStatus('Closed', '確定要提前結單嗎？\n結單後大家就不能點餐了！', '已結單');
    // 綁定取消此團
    btnCancel.onclick = () => updateLauncherOrderStatus('Canceled', '確定要取消這筆團單嗎？', '已取消');
}

async function updateLauncherOrderStatus(newStatus, confirmMsg, successMsg) {
    const found = _launcherOrdersCache.find(x => x.id === currentLauncherOrderId);
    if (!found) return showToast('操作失敗，找不到原始資料');

    if(confirm(confirmMsg)) {
        showLoader();
        try {
            await gapi.client.sheets.spreadsheets.values.update({
                spreadsheetId: CONFIG.SPREADSHEET_ID,
                range: `Group_Orders!E${found.rowIdx}`,
                valueInputOption: 'USER_ENTERED',
                resource: { values: [ [newStatus] ] }
            });
            
            showToast(successMsg);
            document.getElementById('launcher-order-detail').classList.add('hidden');
            document.getElementById('launcher-main-view').classList.remove('hidden');
            loadLauncherOrders();
        } catch(err) {
            console.error(err);
            showToast('狀態更新失敗');
        }
        hideLoader();
    }
}
