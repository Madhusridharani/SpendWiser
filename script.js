/**
 * ============================================================================
 * SpendWise — Personal Expense Tracker
 * Vanilla JavaScript + SQL.js (SQLite in the Browser) + Chart.js
 *
 * All data (transactions, categories, monthly budgets) is stored and queried
 * using real SQL statements inside an in-browser SQLite database, persisted
 * across page refreshes via browser localStorage.
 * ============================================================================
 */

'use strict';

// ============================================================================
// 1. APPLICATION CONSTANTS & GLOBAL STATE
// ============================================================================

const DB_STORAGE_KEY = 'spendwise_sqlite_db_v1';
const PREFS_STORAGE_KEY = 'spendwise_user_prefs_v1';

const CURRENCY_CONFIG = {
    USD: { symbol: '$', locale: 'en-US' },
    INR: { symbol: '₹', locale: 'en-IN' },
    EUR: { symbol: '€', locale: 'de-DE' },
    GBP: { symbol: '£', locale: 'en-GB' }
};

const DEFAULT_PREFS = {
    userName: 'Alex Morgan',
    userRole: 'Personal Pro',
    currency: 'USD'
};

// Palette used across category badges and Chart.js visualizations
const CHART_COLORS = [
    '#635bff', '#3b82f6', '#10b981', '#f59e0b',
    '#ec4899', '#8b5cf6', '#14b8a6', '#f97316',
    '#64748b', '#06b6d4'
];

const VIEW_METADATA = {
    dashboard: { title: 'Dashboard', subtitle: 'Financial overview & cash flow' },
    transactions: { title: 'Transactions', subtitle: 'Search, filter, and manage records' },
    categories: { title: 'Categories', subtitle: 'Category-wise totals and labels' },
    budgets: { title: 'Budgets', subtitle: 'Monthly limits and spending alerts' },
    reports: { title: 'Reports', subtitle: 'Analytics, trends, and CSV export' },
    settings: { title: 'Settings', subtitle: 'Profile, currency, and SQLite storage' }
};

// Runtime state
let db = null;
let currentView = 'dashboard';
let activeTxTypeInModal = 'expense';
let confirmCallback = null;
let userPrefs = loadUserPrefs();

// Chart.js instances (destroyed before re-rendering to avoid canvas reuse errors)
const charts = {
    monthlyCashflow: null,
    expenseDoughnut: null,
    categoryBreakdown: null,
    reportsTrend: null,
    paymentMethod: null
};

// ============================================================================
// 2. INITIALIZATION & SQL.JS DATABASE SETUP
// ============================================================================

document.addEventListener('DOMContentLoaded', async () => {
    setTopbarDate();
    applyUserPrefsToUI();
    bindNavigationEvents();
    bindModalAndFormEvents();
    bindFilterAndActionEvents();

    await initializeDatabase();
    initBudgetPeriodSelectors();
    refreshAllViews();
});

/**
 * Initializes SQL.js WebAssembly engine and loads or seeds the SQLite DB.
 */
async function initializeDatabase() {
    const dbStatusEl = document.getElementById('sidebarDbStatus');

    try {
        if (typeof initSqlJs !== 'function') {
            throw new Error('SQL.js library failed to load. Check internet connection.');
        }

        const SQL = await initSqlJs({
            locateFile: (file) => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/${file}`
        });

        const savedBase64 = localStorage.getItem(DB_STORAGE_KEY);

        if (savedBase64) {
            // Restore existing SQLite binary from localStorage
            const bytes = base64ToUint8Array(savedBase64);
            db = new SQL.Database(bytes);
            ensureSchemaExists();
            dbStatusEl.textContent = 'Synced locally';
        } else {
            // Create brand new SQLite database with schema + realistic sample data
            db = new SQL.Database();
            createSchemaAndSeedDemo();
            saveDatabase();
            dbStatusEl.textContent = 'Ready • Demo loaded';
        }
    } catch (err) {
        console.error('SQLite initialization error:', err);
        dbStatusEl.textContent = 'Engine error';
        showToast('Could not initialize SQLite engine: ' + err.message, 'error');
    }
}

/**
 * Creates the 3 core tables using SQL CREATE TABLE if they do not exist.
 */
function ensureSchemaExists() {
    db.run(`
        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            amount REAL NOT NULL CHECK (amount > 0),
            type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
            category TEXT NOT NULL,
            description TEXT DEFAULT '',
            payment_method TEXT NOT NULL,
            transaction_date TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
            UNIQUE(name, type)
        );

        CREATE TABLE IF NOT EXISTS budgets (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            category TEXT NOT NULL,
            monthly_limit REAL NOT NULL CHECK (monthly_limit >= 0),
            month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
            year INTEGER NOT NULL,
            UNIQUE(category, month, year)
        );
    `);
}

/**
 * Drops existing tables (if any), creates schema, and seeds default categories,
 * realistic multi-month sample transactions, and current-month budgets.
 */
function createSchemaAndSeedDemo() {
    db.run(`
        DROP TABLE IF EXISTS transactions;
        DROP TABLE IF EXISTS categories;
        DROP TABLE IF EXISTS budgets;
    `);
    ensureSchemaExists();

    // 1. Insert default Expense & Income categories
    const defaultCategories = [
        ['Food', 'expense'],
        ['Shopping', 'expense'],
        ['Travel', 'expense'],
        ['Education', 'expense'],
        ['Entertainment', 'expense'],
        ['Bills', 'expense'],
        ['Healthcare', 'expense'],
        ['Others', 'expense'],
        ['Salary', 'income'],
        ['Freelancing', 'income'],
        ['Business', 'income'],
        ['Investments', 'income'],
        ['Other Income', 'income']
    ];

    const catStmt = db.prepare('INSERT OR IGNORE INTO categories (name, type) VALUES (?, ?)');
    try {
        defaultCategories.forEach(([name, type]) => {
            catStmt.run([name, type]);
        });
    } finally {
        catStmt.free();
    }

    // 2. Build sample transactions relative to the current date so charts &
    //    month-over-month metrics always reflect realistic current activity
    const now = new Date();
    const curY = now.getFullYear();
    const curM = now.getMonth() + 1;

    const prev1 = shiftMonth(curY, curM, -1);
    const prev2 = shiftMonth(curY, curM, -2);
    const prev3 = shiftMonth(curY, curM, -3);

    const fmtDate = (y, m, d) => {
        const maxDay = new Date(y, m, 0).getDate();
        const safeDay = Math.min(d, maxDay);
        return `${y}-${String(m).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
    };

    const sampleTransactions = [
        // Current month transactions
        ['Monthly Tech Salary', 5400.00, 'income', 'Salary', 'Primary software engineering paycheck', 'Bank Transfer', fmtDate(curY, curM, 1)],
        ['Product Design Retainer', 1250.00, 'income', 'Freelancing', 'SaaS UI/UX audit & prototype', 'Bank Transfer', fmtDate(curY, curM, 4)],
        ['Dividend Payout', 320.00, 'income', 'Investments', 'Quarterly index ETF distribution', 'Bank Transfer', fmtDate(curY, curM, 6)],
        ['Apartment Rent & Utilities', 1480.00, 'expense', 'Bills', 'Monthly rent, fiber internet, and electricity', 'Bank Transfer', fmtDate(curY, curM, 2)],
        ['Fresh Market Groceries', 176.40, 'expense', 'Food', 'Weekly produce, dairy, and pantry staples', 'Card', fmtDate(curY, curM, 3)],
        ['Cloud Architecture Course', 189.00, 'expense', 'Education', 'Annual developer learning subscription', 'Card', fmtDate(curY, curM, 5)],
        ['City Metro & Airport Cab', 92.50, 'expense', 'Travel', 'Monthly transit pass and rideshare', 'UPI / Digital Wallet', fmtDate(curY, curM, 7)],
        ['Winter Apparel & Desk Gear', 245.00, 'expense', 'Shopping', 'Ergonomic keyboard and jacket', 'Card', fmtDate(curY, curM, 8)],
        ['Dental & Wellness Visit', 135.00, 'expense', 'Healthcare', 'Routine checkup and pharmacy', 'Card', fmtDate(curY, curM, 9)],
        ['Cinema & Coffee Meetup', 58.20, 'expense', 'Entertainment', 'Weekend movie tickets and cafe', 'UPI / Digital Wallet', fmtDate(curY, curM, 10)],

        // 1 month ago
        ['Monthly Tech Salary', 5400.00, 'income', 'Salary', 'Primary software engineering paycheck', 'Bank Transfer', fmtDate(prev1.year, prev1.month, 1)],
        ['Consulting Workshop', 850.00, 'income', 'Business', 'Frontend performance workshop', 'Bank Transfer', fmtDate(prev1.year, prev1.month, 14)],
        ['Apartment Rent & Utilities', 1465.00, 'expense', 'Bills', 'Rent and utility bills', 'Bank Transfer', fmtDate(prev1.year, prev1.month, 2)],
        ['Supermarket & Dining', 410.80, 'expense', 'Food', 'Groceries and team lunches', 'Card', fmtDate(prev1.year, prev1.month, 11)],
        ['Flight Booking', 340.00, 'expense', 'Travel', 'Weekend domestic trip', 'Card', fmtDate(prev1.year, prev1.month, 16)],
        ['Streaming & Concerts', 115.00, 'expense', 'Entertainment', 'Music festival & subscriptions', 'UPI / Digital Wallet', fmtDate(prev1.year, prev1.month, 21)],
        ['Books & Stationery', 78.00, 'expense', 'Education', 'System design handbook', 'Card', fmtDate(prev1.year, prev1.month, 24)],

        // 2 months ago
        ['Monthly Tech Salary', 5100.00, 'income', 'Salary', 'Monthly salary deposit', 'Bank Transfer', fmtDate(prev2.year, prev2.month, 1)],
        ['Freelance Landing Page', 950.00, 'income', 'Freelancing', 'Startup marketing site build', 'Bank Transfer', fmtDate(prev2.year, prev2.month, 18)],
        ['Apartment Rent & Utilities', 1450.00, 'expense', 'Bills', 'Monthly rent and internet', 'Bank Transfer', fmtDate(prev2.year, prev2.month, 2)],
        ['Groceries & Meal Prep', 385.00, 'expense', 'Food', 'Weekly grocery runs', 'Card', fmtDate(prev2.year, prev2.month, 12)],
        ['Running Shoes & Backpack', 210.00, 'expense', 'Shopping', 'Sports gear upgrade', 'Card', fmtDate(prev2.year, prev2.month, 19)],
        ['Miscellaneous Supplies', 65.00, 'expense', 'Others', 'Home repair tools', 'Cash', fmtDate(prev2.year, prev2.month, 25)],

        // 3 months ago
        ['Monthly Tech Salary', 5100.00, 'income', 'Salary', 'Monthly salary deposit', 'Bank Transfer', fmtDate(prev3.year, prev3.month, 1)],
        ['Apartment Rent & Utilities', 1450.00, 'expense', 'Bills', 'Monthly rent and utilities', 'Bank Transfer', fmtDate(prev3.year, prev3.month, 2)],
        ['Groceries & Restaurants', 360.00, 'expense', 'Food', 'Food and weekend dining', 'Card', fmtDate(prev3.year, prev3.month, 15)],
        ['Health Insurance Copay', 140.00, 'expense', 'Healthcare', 'Optometrist appointment', 'Card', fmtDate(prev3.year, prev3.month, 20)]
    ];

    const txStmt = db.prepare(`
        INSERT INTO transactions
            (title, amount, type, category, description, payment_method, transaction_date, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    try {
        sampleTransactions.forEach(([title, amount, type, category, desc, method, dateStr]) => {
            txStmt.run([title, amount, type, category, desc, method, dateStr, `${dateStr} 10:00:00`]);
        });
    } finally {
        txStmt.free();
    }

    // 3. Seed realistic monthly budgets for the current month/year
    //    Includes one category above 80% (Education: 189 / 220 = 85.9%) and
    //    one near/above limit (Bills: 1480 / 1500 = 98.7%) so alerts shine!
    const defaultBudgets = [
        ['Overall', 3000.00],
        ['Bills', 1500.00],
        ['Food', 450.00],
        ['Shopping', 300.00],
        ['Education', 220.00],
        ['Travel', 200.00],
        ['Healthcare', 180.00],
        ['Entertainment', 150.00]
    ];

    const budgetStmt = db.prepare(`
        INSERT OR IGNORE INTO budgets (category, monthly_limit, month, year)
        VALUES (?, ?, ?, ?)
    `);
    try {
        defaultBudgets.forEach(([cat, limit]) => {
            budgetStmt.run([cat, limit, curM, curY]);
        });
    } finally {
        budgetStmt.free();
    }
}

/**
 * Exports the SQLite binary database and persists it to localStorage.
 */
function saveDatabase() {
    if (!db) return;
    const binaryArray = db.export();
    const base64 = uint8ArrayToBase64(binaryArray);
    localStorage.setItem(DB_STORAGE_KEY, base64);
    const statusEl = document.getElementById('sidebarDbStatus');
    if (statusEl) {
        statusEl.textContent = 'Saved locally';
    }
}

// ============================================================================
// 3. REUSABLE PARAMETERIZED SQL HELPERS
// ============================================================================

/**
 * Executes a SELECT query and returns an array of plain objects.
 */
function queryAll(sql, params = []) {
    if (!db) return [];
    const stmt = db.prepare(sql);
    const rows = [];
    try {
        stmt.bind(params);
        while (stmt.step()) {
            rows.push(stmt.getAsObject());
        }
    } finally {
        stmt.free();
    }
    return rows;
}

/**
 * Executes a SELECT query and returns the first matching row object or null.
 */
function queryOne(sql, params = []) {
    const rows = queryAll(sql, params);
    return rows.length > 0 ? rows[0] : null;
}

/**
 * Executes a parameterized INSERT, UPDATE, or DELETE statement and persists DB.
 */
function executeWrite(sql, params = []) {
    if (!db) return;
    const stmt = db.prepare(sql);
    try {
        stmt.run(params);
    } finally {
        stmt.free();
    }
    saveDatabase();
}

// ============================================================================
// 4. NAVIGATION, SIDEBAR & GLOBAL EVENTS
// ============================================================================

function bindNavigationEvents() {
    const appShell = document.getElementById('appShell');
    const collapseBtn = document.getElementById('sidebarCollapseBtn');
    const mobileMenuBtn = document.getElementById('mobileMenuBtn');
    const backdrop = document.getElementById('sidebarBackdrop');

    // Desktop sidebar collapse toggle
    collapseBtn.addEventListener('click', () => {
        appShell.classList.toggle('sidebar-collapsed');
    });

    // Mobile drawer toggle
    mobileMenuBtn.addEventListener('click', () => {
        appShell.classList.add('mobile-sidebar-open');
    });

    backdrop.addEventListener('click', () => {
        appShell.classList.remove('mobile-sidebar-open');
    });

    // Sidebar navigation items
    document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
            switchView(btn.dataset.view);
            appShell.classList.remove('mobile-sidebar-open');
        });
    });

    // Quick inline navigation links (e.g., "View all ->", brand logos)
    document.querySelectorAll('[data-nav]').forEach((el) => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            switchView(el.dataset.nav);
            appShell.classList.remove('mobile-sidebar-open');
        });
    });

    // Topbar profile chip opens Settings
    document.getElementById('profileTrigger').addEventListener('click', () => {
        switchView('settings');
    });

    // Notification dropdown toggle
    const notifBtn = document.getElementById('notificationBtn');
    const notifDropdown = document.getElementById('notificationDropdown');

    notifBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = notifDropdown.classList.toggle('hidden');
        notifBtn.setAttribute('aria-expanded', String(!isHidden));
    });

    document.addEventListener('click', (e) => {
        if (!notifDropdown.contains(e.target) && !notifBtn.contains(e.target)) {
            notifDropdown.classList.add('hidden');
            notifBtn.setAttribute('aria-expanded', 'false');
        }
    });
}

function switchView(viewName) {
    if (!VIEW_METADATA[viewName]) return;
    currentView = viewName;

    // Update sidebar active state
    document.querySelectorAll('.nav-item').forEach((item) => {
        item.classList.toggle('active', item.dataset.view === viewName);
    });

    // Show target section
    document.querySelectorAll('.view-section').forEach((sec) => {
        sec.classList.toggle('active', sec.id === `view-${viewName}`);
    });

    // Update topbar page title
    document.getElementById('pageTitle').textContent = VIEW_METADATA[viewName].title;
    document.getElementById('pageSubtitle').textContent = VIEW_METADATA[viewName].subtitle;

    // Render view-specific content
    renderCurrentView();
}

function refreshAllViews() {
    populateCategoryFilterDropdown();
    updateNotifications();
    renderCurrentView();
}

function renderCurrentView() {
    switch (currentView) {
        case 'dashboard':
            renderDashboard();
            break;
        case 'transactions':
            renderTransactionsTable();
            break;
        case 'categories':
            renderCategoriesView();
            break;
        case 'budgets':
            renderBudgetsView();
            break;
        case 'reports':
            renderReportsView();
            break;
        case 'settings':
            renderSettingsView();
            break;
    }
}

// ============================================================================
// 5. DASHBOARD RENDERING (KPIs, CHARTS, BUDGET WIDGET, RECENT LIST)
// ============================================================================

function renderDashboard() {
    const now = new Date();
    const curMonthPrefix = getMonthPrefix(now.getFullYear(), now.getMonth() + 1);
    const prev = shiftMonth(now.getFullYear(), now.getMonth() + 1, -1);
    const prevMonthPrefix = getMonthPrefix(prev.year, prev.month);

    // 1. All-time Balance (SQL SUM)
    const balanceRow = queryOne(`
        SELECT COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) AS net_balance
        FROM transactions
    `);

    // 2. Current month Income & Expenses (SQL SUM + WHERE)
    const curTotals = queryOne(`
        SELECT
            COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expense
        FROM transactions
        WHERE substr(transaction_date, 1, 7) = ?
    `, [curMonthPrefix]);

    // 3. Previous month Income & Expenses for comparison
    const prevTotals = queryOne(`
        SELECT
            COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expense
        FROM transactions
        WHERE substr(transaction_date, 1, 7) = ?
    `, [prevMonthPrefix]);

    // Update KPI Cards
    const totalBalance = balanceRow ? Number(balanceRow.net_balance) : 0;
    const curIncome = curTotals ? Number(curTotals.income) : 0;
    const curExpense = curTotals ? Number(curTotals.expense) : 0;
    const curSavings = curIncome - curExpense;
    const savingsRate = curIncome > 0 ? Math.round((curSavings / curIncome) * 100) : 0;

    document.getElementById('kpiBalance').textContent = formatCurrency(totalBalance);
    document.getElementById('kpiIncome').textContent = formatCurrency(curIncome);
    document.getElementById('kpiExpenses').textContent = formatCurrency(curExpense);
    document.getElementById('kpiSavings').textContent = formatCurrency(curSavings);

    // Percentage change pills
    updateChangePill('kpiIncomeTrend', curIncome, prevTotals ? prevTotals.income : 0, true);
    updateChangePill('kpiExpensesTrend', curExpense, prevTotals ? prevTotals.expense : 0, false);

    const savingsTrendEl = document.getElementById('kpiSavingsTrend');
    savingsTrendEl.textContent = `${savingsRate}% saved`;
    savingsTrendEl.className = `trend-pill ${curSavings >= 0 ? 'positive' : 'negative'}`;

    // Render Dashboard Charts & Widgets
    renderMonthlyCashflowChart();
    renderExpenseDoughnutChart();
    renderDashboardBudgetWidget(now.getFullYear(), now.getMonth() + 1);
    renderRecentTransactions();
}

function updateChangePill(elementId, current, previous, higherIsGood) {
    const el = document.getElementById(elementId);
    if (!previous || previous === 0) {
        el.textContent = current > 0 ? '+100% new' : '0.0%';
        el.className = `trend-pill ${current > 0 ? (higherIsGood ? 'positive' : 'negative') : 'positive'}`;
        return;
    }

    const pct = ((current - previous) / previous) * 100;
    const sign = pct >= 0 ? '+' : '';
    el.textContent = `${sign}${pct.toFixed(1)}%`;

    const isPositiveOutcome = higherIsGood ? pct >= 0 : pct <= 0;
    el.className = `trend-pill ${isPositiveOutcome ? 'positive' : 'negative'}`;
}

function renderMonthlyCashflowChart() {
    const canvas = document.getElementById('monthlyCashflowChart');
    if (!canvas || typeof Chart === 'undefined') return;

    const rows = queryAll(`
        SELECT
            substr(transaction_date, 1, 7) AS month_key,
            SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END) AS income,
            SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS expense
        FROM transactions
        GROUP BY month_key
        ORDER BY month_key ASC
        LIMIT 6
    `);

    const labels = rows.map((r) => formatMonthLabel(r.month_key));
    const incomeData = rows.map((r) => Number(r.income));
    const expenseData = rows.map((r) => Number(r.expense));

    destroyChart('monthlyCashflow');
    charts.monthlyCashflow = new Chart(canvas, {
        type: 'bar',
        data: {
            labels: labels.length ? labels : ['No Data'],
            datasets: [
                {
                    label: 'Income',
                    data: incomeData.length ? incomeData : [0],
                    backgroundColor: '#10b981',
                    borderRadius: 6,
                    barPercentage: 0.65
                },
                {
                    label: 'Expense',
                    data: expenseData.length ? expenseData : [0],
                    backgroundColor: '#635bff',
                    borderRadius: 6,
                    barPercentage: 0.65
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'top', align: 'end', labels: { boxWidth: 10, usePointStyle: true } },
                tooltip: {
                    callbacks: {
                        label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}`
                    }
                }
            },
            scales: {
                x: { grid: { display: false } },
                y: {
                    beginAtZero: true,
                    grid: { color: '#f1f5f9' },
                    ticks: { callback: (val) => formatCompactCurrency(val) }
                }
            }
        }
    });
}

function renderExpenseDoughnutChart() {
    const canvas = document.getElementById('expenseDoughnutChart');
    const legendEl = document.getElementById('doughnutLegend');
    if (!canvas || typeof Chart === 'undefined') return;

    const rows = queryAll(`
        SELECT category, SUM(amount) AS total
        FROM transactions
        WHERE type = 'expense'
        GROUP BY category
        ORDER BY total DESC
    `);

    const totalExpense = rows.reduce((sum, r) => sum + Number(r.total), 0);

    destroyChart('expenseDoughnut');

    if (rows.length === 0) {
        legendEl.innerHTML = '<p class="muted-text">No expense records yet.</p>';
        charts.expenseDoughnut = new Chart(canvas, {
            type: 'doughnut',
            data: {
                labels: ['No Expenses'],
                datasets: [{ data: [1], backgroundColor: ['#e2e8f0'], borderWidth: 0 }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                cutout: '70%',
                plugins: { legend: { display: false }, tooltip: { enabled: false } }
            }
        });
        return;
    }

    const labels = rows.map((r) => r.category);
    const values = rows.map((r) => Number(r.total));
    const colors = rows.map((_, i) => CHART_COLORS[i % CHART_COLORS.length]);

    charts.expenseDoughnut = new Chart(canvas, {
        type: 'doughnut',
        data: {
            labels,
            datasets: [{
                data: values,
                backgroundColor: colors,
                borderWidth: 2,
                borderColor: '#ffffff'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '68%',
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => {
                            const pct = totalExpense > 0 ? ((ctx.parsed / totalExpense) * 100).toFixed(1) : 0;
                            return `${ctx.label}: ${formatCurrency(ctx.parsed)} (${pct}%)`;
                        }
                    }
                }
            }
        }
    });

    // Render crisp custom legend showing top 6 categories
    legendEl.innerHTML = rows.slice(0, 6).map((row, idx) => {
        const pct = totalExpense > 0 ? Math.round((Number(row.total) / totalExpense) * 100) : 0;
        const color = colors[idx];
        return `
            <div class="legend-row">
                <div class="legend-left">
                    <span class="legend-dot" style="background:${color}"></span>
                    <span class="legend-name">${escapeHtml(row.category)}</span>
                </div>
                <span class="legend-val">${formatCurrency(row.total)} (${pct}%)</span>
            </div>
        `;
    }).join('');
}

function renderDashboardBudgetWidget(year, month) {
    const container = document.getElementById('dashboardBudgetContent');
    const monthLabelEl = document.getElementById('dashboardBudgetMonthLabel');
    const monthName = new Date(year, month - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
    monthLabelEl.textContent = `Spending progress for ${monthName}`;

    const monthPrefix = getMonthPrefix(year, month);
    const overallBudget = queryOne(`
        SELECT monthly_limit FROM budgets
        WHERE category = 'Overall' AND month = ? AND year = ?
    `, [month, year]);

    const spendRow = queryOne(`
        SELECT COALESCE(SUM(amount), 0) AS total_spent
        FROM transactions
        WHERE type = 'expense' AND substr(transaction_date, 1, 7) = ?
    `, [monthPrefix]);

    const spent = spendRow ? Number(spendRow.total_spent) : 0;
    const limit = overallBudget ? Number(overallBudget.monthly_limit) : 0;

    let alertHtml = '';
    let progressHtml = '';

    if (limit > 0) {
        const pct = (spent / limit) * 100;
        const barWidth = Math.min(pct, 100);
        const statusClass = pct > 100 ? 'danger' : pct >= 80 ? 'warning' : '';
        const remaining = limit - spent;

        if (pct > 100) {
            alertHtml = `<div class="budget-alert danger">Exceeded monthly budget by ${formatCurrency(Math.abs(remaining))} (${pct.toFixed(0)}%)</div>`;
        } else if (pct >= 80) {
            alertHtml = `<div class="budget-alert warning">Warning: You have reached ${pct.toFixed(0)}% of your monthly budget.</div>`;
        }

        progressHtml = `
            <div class="budget-summary-numbers">
                <div>
                    <div class="budget-spent-big">${formatCurrency(spent)}</div>
                    <span class="muted-text">${remaining >= 0 ? `${formatCurrency(remaining)} remaining` : `${formatCurrency(Math.abs(remaining))} over limit`}</span>
                </div>
                <span class="budget-limit-muted">of ${formatCurrency(limit)} (${pct.toFixed(0)}%)</span>
            </div>
            <div class="progress-track">
                <div class="progress-fill ${statusClass}" style="width: ${barWidth}%"></div>
            </div>
        `;
    } else {
        progressHtml = `
            <div class="budget-alert warning">No overall budget limit set for ${monthName}. Set one in Budgets.</div>
        `;
    }

    // Top 3 category budgets for quick visibility
    const catBudgets = queryAll(`
        SELECT b.category, b.monthly_limit,
               COALESCE(SUM(t.amount), 0) AS spent
        FROM budgets b
        LEFT JOIN transactions t
            ON t.category = b.category
            AND t.type = 'expense'
            AND substr(t.transaction_date, 1, 7) = ?
        WHERE b.month = ? AND b.year = ? AND b.category != 'Overall' AND b.monthly_limit > 0
        GROUP BY b.id, b.category, b.monthly_limit
        ORDER BY (COALESCE(SUM(t.amount), 0) / b.monthly_limit) DESC
        LIMIT 3
    `, [monthPrefix, month, year]);

    const miniBarsHtml = catBudgets.length
        ? `<div class="mini-budget-list">` + catBudgets.map((cb) => {
            const pct = (Number(cb.spent) / Number(cb.monthly_limit)) * 100;
            const cls = pct > 100 ? 'danger' : pct >= 80 ? 'warning' : '';
            return `
                <div class="mini-budget-row">
                    <div class="mini-budget-meta">
                        <span>${escapeHtml(cb.category)}</span>
                        <span>${formatCurrency(cb.spent)} / ${formatCurrency(cb.monthly_limit)}</span>
                    </div>
                    <div class="progress-track">
                        <div class="progress-fill ${cls}" style="width: ${Math.min(pct, 100)}%"></div>
                    </div>
                </div>
            `;
        }).join('') + `</div>`
        : '';

    container.innerHTML = `${alertHtml}${progressHtml}${miniBarsHtml}`;
}

function renderRecentTransactions() {
    const container = document.getElementById('recentTransactionsList');
    const rows = queryAll(`
        SELECT * FROM transactions
        ORDER BY transaction_date DESC, id DESC
        LIMIT 5
    `);

    if (rows.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="padding: 28px 12px;">
                <p>No transactions recorded yet. Click <strong>+ Add Transaction</strong> to begin.</p>
            </div>
        `;
        return;
    }

    container.innerHTML = rows.map((tx) => {
        const initials = escapeHtml(tx.category.slice(0, 2).toUpperCase());
        const sign = tx.type === 'income' ? '+' : '-';
        return `
            <div class="recent-tx-row">
                <div class="recent-tx-left">
                    <span class="tx-avatar-badge ${tx.type}">${initials}</span>
                    <div class="recent-tx-info">
                        <div class="recent-tx-title">${escapeHtml(tx.title)}</div>
                        <div class="recent-tx-meta">${escapeHtml(tx.category)} • ${formatDisplayDate(tx.transaction_date)} • ${escapeHtml(tx.payment_method)}</div>
                    </div>
                </div>
                <span class="tx-amount ${tx.type}">${sign}${formatCurrency(tx.amount)}</span>
            </div>
        `;
    }).join('');
}

// ============================================================================
// 6. TRANSACTIONS VIEW (SEARCH, FILTER, SORT, EDIT, DELETE)
// ============================================================================

function populateCategoryFilterDropdown() {
    const select = document.getElementById('txCategoryFilter');
    const previousVal = select.value;
    const categories = queryAll('SELECT DISTINCT name FROM categories ORDER BY name ASC');

    select.innerHTML = '<option value="all">All Categories</option>' +
        categories.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join('');

    if ([...select.options].some((opt) => opt.value === previousVal)) {
        select.value = previousVal;
    }
}

function renderTransactionsTable() {
    const search = document.getElementById('txSearchInput').value.trim();
    const typeFilter = document.getElementById('txTypeFilter').value;
    const categoryFilter = document.getElementById('txCategoryFilter').value;
    const dateFrom = document.getElementById('txDateFrom').value;
    const dateTo = document.getElementById('txDateTo').value;
    const sortOrder = document.getElementById('txSortOrder').value;

    // Dynamically construct parameterized SQL WHERE clause
    const conditions = [];
    const params = [];

    if (search) {
        const likePattern = `%${search}%`;
        conditions.push('(title LIKE ? OR description LIKE ? OR category LIKE ? OR payment_method LIKE ?)');
        params.push(likePattern, likePattern, likePattern, likePattern);
    }

    if (typeFilter !== 'all') {
        conditions.push('type = ?');
        params.push(typeFilter);
    }

    if (categoryFilter !== 'all') {
        conditions.push('category = ?');
        params.push(categoryFilter);
    }

    if (dateFrom) {
        conditions.push('transaction_date >= ?');
        params.push(dateFrom);
    }

    if (dateTo) {
        conditions.push('transaction_date <= ?');
        params.push(dateTo);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    // Safe allowlist mapping for SQL ORDER BY
    const orderMap = {
        newest: 'transaction_date DESC, id DESC',
        oldest: 'transaction_date ASC, id ASC',
        highest: 'amount DESC, id DESC',
        lowest: 'amount ASC, id ASC'
    };
    const orderClause = orderMap[sortOrder] || orderMap.newest;

    const rows = queryAll(`SELECT * FROM transactions ${whereClause} ORDER BY ${orderClause}`, params);

    document.getElementById('txResultCount').textContent =
        `Showing ${rows.length} transaction${rows.length === 1 ? '' : 's'}`;

    const tbody = document.getElementById('txTableBody');
    const emptyState = document.getElementById('txEmptyState');

    if (rows.length === 0) {
        tbody.innerHTML = '';
        emptyState.classList.remove('hidden');
        return;
    }

    emptyState.classList.add('hidden');
    tbody.innerHTML = rows.map((tx) => {
        const sign = tx.type === 'income' ? '+' : '-';
        const descText = tx.description ? escapeHtml(tx.description) : 'No description';
        return `
            <tr>
                <td>
                    <div class="tx-name-cell">
                        <strong>${escapeHtml(tx.title)}</strong>
                        <span>${descText}</span>
                    </div>
                </td>
                <td><span class="cat-pill">${escapeHtml(tx.category)}</span></td>
                <td>${formatDisplayDate(tx.transaction_date)}</td>
                <td><span class="type-pill ${tx.type}">${tx.type}</span></td>
                <td>${escapeHtml(tx.payment_method)}</td>
                <td class="text-right"><span class="tx-amount ${tx.type}">${sign}${formatCurrency(tx.amount)}</span></td>
                <td class="text-right">
                    <div class="table-actions">
                        <button type="button" class="action-icon-btn" data-edit-tx="${tx.id}" title="Edit transaction" aria-label="Edit ${escapeHtml(tx.title)}">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path>
                                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path>
                            </svg>
                        </button>
                        <button type="button" class="action-icon-btn delete" data-delete-tx="${tx.id}" title="Delete transaction" aria-label="Delete ${escapeHtml(tx.title)}">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <polyline points="3 6 5 6 21 6"></polyline>
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                                <path d="M10 11v6"></path>
                                <path d="M14 11v6"></path>
                            </svg>
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }).join('');
}

// ============================================================================
// 7. CATEGORIES VIEW
// ============================================================================

function renderCategoriesView() {
    // SQL JOIN + SUM + GROUP BY for all categories
    const rows = queryAll(`
        SELECT
            c.id,
            c.name,
            c.type,
            COUNT(t.id) AS tx_count,
            COALESCE(SUM(t.amount), 0) AS total_amount
        FROM categories c
        LEFT JOIN transactions t
            ON t.category = c.name AND t.type = c.type
        GROUP BY c.id, c.name, c.type
        ORDER BY total_amount DESC, c.name ASC
    `);

    const expenses = rows.filter((r) => r.type === 'expense');
    const incomes = rows.filter((r) => r.type === 'income');

    document.getElementById('expenseCatCount').textContent = expenses.length;
    document.getElementById('incomeCatCount').textContent = incomes.length;

    renderCategoryList('expenseCategoriesList', expenses);
    renderCategoryList('incomeCategoriesList', incomes);
    renderCategoryBreakdownChart(expenses);
}

function renderCategoryList(containerId, items) {
    const container = document.getElementById(containerId);
    if (items.length === 0) {
        container.innerHTML = '<p class="muted-text">No categories available.</p>';
        return;
    }

    container.innerHTML = items.map((item, idx) => {
        const color = CHART_COLORS[idx % CHART_COLORS.length];
        return `
            <div class="category-row-card">
                <div class="category-row-left">
                    <span class="category-color-dot" style="background:${color}"></span>
                    <div>
                        <strong>${escapeHtml(item.name)}</strong>
                        <div class="category-row-meta">${item.tx_count} transaction${item.tx_count === 1 ? '' : 's'}</div>
                    </div>
                </div>
                <div class="category-row-right">
                    <strong class="tx-amount ${item.type}">${formatCurrency(item.total_amount)}</strong>
                    <button type="button" class="action-icon-btn delete" data-delete-cat="${item.id}" data-cat-name="${escapeHtml(item.name)}" data-cat-count="${item.tx_count}" title="Delete category">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="3 6 5 6 21 6"></polyline>
                            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                        </svg>
                    </button>
                </div>
            </div>
        `;
    }).join('');
}

function renderCategoryBreakdownChart(expenseCategories) {
    const canvas = document.getElementById('categoryBreakdownChart');
    if (!canvas || typeof Chart === 'undefined') return;

    destroyChart('categoryBreakdown');
    const labels = expenseCategories.map((c) => c.name);
    const values = expenseCategories.map((c) => Number(c.total_amount));
    const colors = expenseCategories.map((_, idx) => CHART_COLORS[idx % CHART_COLORS.length]);

    charts.categoryBreakdown = new Chart(canvas, {
        type: 'bar',
        data: {
            labels,
            datasets: [{
                label: 'Total Spent',
                data: values,
                backgroundColor: colors,
                borderRadius: 7,
                barPercentage: 0.6
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: (ctx) => `Spent: ${formatCurrency(ctx.parsed.y)}`
                    }
                }
            },
            scales: {
                x: { grid: { display: false } },
                y: {
                    beginAtZero: true,
                    grid: { color: '#f1f5f9' },
                    ticks: { callback: (v) => formatCompactCurrency(v) }
                }
            }
        }
    });
}

// ============================================================================
// 8. BUDGETS VIEW (MONTHLY & CATEGORY-WISE LIMITS + 80%/100% WARNINGS)
// ============================================================================

function initBudgetPeriodSelectors() {
    const monthSelect = document.getElementById('budgetMonthSelect');
    const yearSelect = document.getElementById('budgetYearSelect');
    const now = new Date();

    const months = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December'
    ];

    monthSelect.innerHTML = months.map((m, idx) =>
        `<option value="${idx + 1}">${m}</option>`
    ).join('');
    monthSelect.value = String(now.getMonth() + 1);

    const curYear = now.getFullYear();
    const years = [curYear - 1, curYear, curYear + 1];
    yearSelect.innerHTML = years.map((y) => `<option value="${y}">${y}</option>`).join('');
    yearSelect.value = String(curYear);
}

function renderBudgetsView() {
    const month = Number(document.getElementById('budgetMonthSelect').value);
    const year = Number(document.getElementById('budgetYearSelect').value);
    const monthPrefix = getMonthPrefix(year, month);
    const monthName = new Date(year, month - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });

    document.getElementById('overallBudgetSubtitle').textContent = `Total monthly spending cap for ${monthName}`;

    // Overall budget & total spent
    const overallRow = queryOne(`
        SELECT monthly_limit FROM budgets
        WHERE category = 'Overall' AND month = ? AND year = ?
    `, [month, year]);

    const spentRow = queryOne(`
        SELECT COALESCE(SUM(amount), 0) AS total_spent
        FROM transactions
        WHERE type = 'expense' AND substr(transaction_date, 1, 7) = ?
    `, [monthPrefix]);

    const overallLimit = overallRow ? Number(overallRow.monthly_limit) : 0;
    const totalSpent = spentRow ? Number(spentRow.total_spent) : 0;
    document.getElementById('overallBudgetInput').value = overallLimit > 0 ? overallLimit : '';

    const alertEl = document.getElementById('overallBudgetAlert');
    const statsEl = document.getElementById('overallBudgetStats');

    if (overallLimit > 0) {
        const pct = (totalSpent / overallLimit) * 100;
        const remaining = overallLimit - totalSpent;
        const fillClass = pct > 100 ? 'danger' : pct >= 80 ? 'warning' : '';

        if (pct > 100) {
            alertEl.className = 'budget-alert danger';
            alertEl.textContent = `Budget Exceeded! You spent ${formatCurrency(Math.abs(remaining))} above your ${monthName} limit.`;
        } else if (pct >= 80) {
            alertEl.className = 'budget-alert warning';
            alertEl.textContent = `Approaching Limit: You have used ${pct.toFixed(1)}% of your ${monthName} budget.`;
        } else {
            alertEl.className = 'budget-alert hidden';
        }

        statsEl.innerHTML = `
            <div class="budget-metrics-row">
                <div class="budget-metric-box"><span>Monthly Limit</span><strong>${formatCurrency(overallLimit)}</strong></div>
                <div class="budget-metric-box"><span>Total Spent</span><strong>${formatCurrency(totalSpent)}</strong></div>
                <div class="budget-metric-box"><span>${remaining >= 0 ? 'Remaining' : 'Over Budget'}</span><strong>${formatCurrency(Math.abs(remaining))}</strong></div>
                <div class="budget-metric-box"><span>Usage</span><strong>${pct.toFixed(1)}%</strong></div>
            </div>
            <div class="progress-track">
                <div class="progress-fill ${fillClass}" style="width: ${Math.min(pct, 100)}%"></div>
            </div>
        `;
    } else {
        alertEl.className = 'budget-alert hidden';
        statsEl.innerHTML = `<p class="muted-text">Spent so far in ${monthName}: <strong>${formatCurrency(totalSpent)}</strong>. Enter a monthly limit above to track progress.</p>`;
    }

    // Category-wise budgets joined with expense categories and monthly transactions
    const catRows = queryAll(`
        SELECT
            c.name AS category,
            COALESCE(b.monthly_limit, 0) AS monthly_limit,
            COALESCE((
                SELECT SUM(t.amount)
                FROM transactions t
                WHERE t.type = 'expense'
                  AND t.category = c.name
                  AND substr(t.transaction_date, 1, 7) = ?
            ), 0) AS spent
        FROM categories c
        LEFT JOIN budgets b
            ON b.category = c.name AND b.month = ? AND b.year = ?
        WHERE c.type = 'expense'
        ORDER BY spent DESC, c.name ASC
    `, [monthPrefix, month, year]);

    const grid = document.getElementById('categoryBudgetsGrid');
    grid.innerHTML = catRows.map((row) => {
        const limit = Number(row.monthly_limit);
        const spent = Number(row.spent);
        const hasLimit = limit > 0;
        const pct = hasLimit ? (spent / limit) * 100 : 0;
        const remaining = limit - spent;

        let badgeClass = 'unset';
        let badgeText = 'No Limit';
        let fillClass = '';

        if (hasLimit) {
            if (pct > 100) {
                badgeClass = 'danger';
                badgeText = `Exceeded (${pct.toFixed(0)}%)`;
                fillClass = 'danger';
            } else if (pct >= 80) {
                badgeClass = 'warning';
                badgeText = `Warning (${pct.toFixed(0)}%)`;
                fillClass = 'warning';
            } else {
                badgeClass = 'ok';
                badgeText = `${pct.toFixed(0)}% used`;
            }
        }

        return `
            <article class="cat-budget-card">
                <div class="cat-budget-header">
                    <h4>${escapeHtml(row.category)}</h4>
                    <span class="status-badge ${badgeClass}">${badgeText}</span>
                </div>
                <div class="cat-budget-amounts">
                    <span>Spent: <strong>${formatCurrency(spent)}</strong></span>
                    <span>${hasLimit ? (remaining >= 0 ? `Left: ${formatCurrency(remaining)}` : `Over: ${formatCurrency(Math.abs(remaining))}`) : 'Set monthly cap'}</span>
                </div>
                <div class="progress-track">
                    <div class="progress-fill ${fillClass}" style="width: ${hasLimit ? Math.min(pct, 100) : 0}%"></div>
                </div>
                <form class="cat-budget-form" data-cat-budget-form="${escapeHtml(row.category)}">
                    <input type="number" min="0" step="0.01" placeholder="Limit (${getCurrencySymbol()})" value="${hasLimit ? limit : ''}" aria-label="Budget limit for ${escapeHtml(row.category)}" />
                    <button type="submit" class="btn btn-ghost btn-sm">Save</button>
                </form>
            </article>
        `;
    }).join('');
}

function upsertMonthlyBudget(category, limit, month, year) {
    executeWrite(`
        INSERT INTO budgets (category, monthly_limit, month, year)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(category, month, year)
        DO UPDATE SET monthly_limit = excluded.monthly_limit
    `, [category, limit, month, year]);
}

// ============================================================================
// 9. REPORTS VIEW & CSV EXPORT
// ============================================================================

function getReportDateCutoff(period) {
    const now = new Date();
    if (period === 'this_month') {
        return `${getMonthPrefix(now.getFullYear(), now.getMonth() + 1)}-01`;
    }
    if (period === 'last_3_months') {
        const shifted = shiftMonth(now.getFullYear(), now.getMonth() + 1, -2);
        return `${getMonthPrefix(shifted.year, shifted.month)}-01`;
    }
    if (period === 'this_year') {
        return `${now.getFullYear()}-01-01`;
    }
    return null;
}

function renderReportsView() {
    const period = document.getElementById('reportPeriodFilter').value;
    const cutoff = getReportDateCutoff(period);
    const whereDate = cutoff ? 'WHERE transaction_date >= ?' : '';
    const whereDateAnd = cutoff ? 'AND transaction_date >= ?' : '';
    const params = cutoff ? [cutoff] : [];

    // Summary metrics via SQL
    const totals = queryOne(`
        SELECT
            COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS income,
            COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS expense,
            COALESCE(AVG(CASE WHEN type = 'expense' THEN amount END), 0) AS avg_expense
        FROM transactions ${whereDate}
    `, params);

    const income = totals ? Number(totals.income) : 0;
    const expense = totals ? Number(totals.expense) : 0;
    const savingsRate = income > 0 ? Math.round(((income - expense) / income) * 100) : 0;

    document.getElementById('reportSavingsRate').textContent = `${savingsRate}%`;
    document.getElementById('reportAvgExpense').textContent = formatCurrency(totals ? totals.avg_expense : 0);

    const topCat = queryOne(`
        SELECT category, SUM(amount) AS total
        FROM transactions
        WHERE type = 'expense' ${whereDateAnd}
        GROUP BY category
        ORDER BY total DESC
        LIMIT 1
    `, params);

    document.getElementById('reportTopCategory').textContent = topCat ? topCat.category : '--';
    document.getElementById('reportTopCategoryAmt').textContent = topCat ? formatCurrency(topCat.total) : 'No expenses yet';

    const largestTx = queryOne(`
        SELECT title, amount FROM transactions
        WHERE type = 'expense' ${whereDateAnd}
        ORDER BY amount DESC
        LIMIT 1
    `, params);

    document.getElementById('reportLargestTx').textContent = largestTx ? formatCurrency(largestTx.amount) : formatCurrency(0);
    document.getElementById('reportLargestTxName').textContent = largestTx ? largestTx.title : '--';

    // Trend Chart
    renderReportsTrendChart(whereDate, params);
    // Payment Method Chart
    renderPaymentMethodChart(whereDateAnd, params);

    // Category Performance Table
    const catPerf = queryAll(`
        SELECT
            category,
            type,
            COUNT(*) AS tx_count,
            SUM(amount) AS total_amount,
            AVG(amount) AS avg_amount
        FROM transactions
        ${whereDate}
        GROUP BY category, type
        ORDER BY total_amount DESC
    `, params);

    const tbody = document.getElementById('reportsCategoryTableBody');
    if (catPerf.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="muted-text" style="text-align:center;padding:28px;">No data for the selected period.</td></tr>';
        return;
    }

    tbody.innerHTML = catPerf.map((row) => `
        <tr>
            <td><strong>${escapeHtml(row.category)}</strong></td>
            <td><span class="type-pill ${row.type}">${row.type}</span></td>
            <td>${row.tx_count}</td>
            <td class="text-right"><strong class="tx-amount ${row.type}">${formatCurrency(row.total_amount)}</strong></td>
            <td class="text-right">${formatCurrency(row.avg_amount)}</td>
        </tr>
    `).join('');
}

function renderReportsTrendChart(whereDate, params) {
    const canvas = document.getElementById('reportsTrendChart');
    if (!canvas || typeof Chart === 'undefined') return;

    const rows = queryAll(`
        SELECT
            substr(transaction_date, 1, 7) AS month_key,
            SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END) AS income,
            SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS expense,
            SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END) AS net
        FROM transactions
        ${whereDate}
        GROUP BY month_key
        ORDER BY month_key ASC
    `, params);

    destroyChart('reportsTrend');
    charts.reportsTrend = new Chart(canvas, {
        type: 'line',
        data: {
            labels: rows.length ? rows.map((r) => formatMonthLabel(r.month_key)) : ['No Data'],
            datasets: [
                {
                    label: 'Net Savings',
                    data: rows.length ? rows.map((r) => Number(r.net)) : [0],
                    borderColor: '#3b82f6',
                    backgroundColor: 'rgba(59, 130, 246, 0.12)',
                    fill: true,
                    tension: 0.35
                },
                {
                    label: 'Expenses',
                    data: rows.length ? rows.map((r) => Number(r.expense)) : [0],
                    borderColor: '#ef4444',
                    backgroundColor: 'transparent',
                    borderDash: [5, 5],
                    tension: 0.35
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'top', align: 'end' },
                tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}` } }
            },
            scales: {
                x: { grid: { display: false } },
                y: { grid: { color: '#f1f5f9' }, ticks: { callback: (v) => formatCompactCurrency(v) } }
            }
        }
    });
}

function renderPaymentMethodChart(whereDateAnd, params) {
    const canvas = document.getElementById('paymentMethodChart');
    if (!canvas || typeof Chart === 'undefined') return;

    const rows = queryAll(`
        SELECT payment_method, SUM(amount) AS total
        FROM transactions
        WHERE type = 'expense' ${whereDateAnd}
        GROUP BY payment_method
        ORDER BY total DESC
    `, params);

    destroyChart('paymentMethod');
    charts.paymentMethod = new Chart(canvas, {
        type: 'doughnut',
        data: {
            labels: rows.length ? rows.map((r) => r.payment_method) : ['No Data'],
            datasets: [{
                data: rows.length ? rows.map((r) => Number(r.total)) : [1],
                backgroundColor: rows.length ? rows.map((_, i) => CHART_COLORS[i % CHART_COLORS.length]) : ['#e2e8f0'],
                borderWidth: 2,
                borderColor: '#ffffff'
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '62%',
            plugins: {
                legend: { position: 'bottom' },
                tooltip: {
                    enabled: rows.length > 0,
                    callbacks: { label: (ctx) => `${ctx.label}: ${formatCurrency(ctx.parsed)}` }
                }
            }
        }
    });
}

function exportTransactionsCsv() {
    const rows = queryAll('SELECT id, title, type, category, amount, payment_method, transaction_date, description FROM transactions ORDER BY transaction_date DESC, id DESC');
    if (rows.length === 0) {
        showToast('No transactions to export.', 'warning');
        return;
    }

    const headers = ['ID', 'Title', 'Type', 'Category', 'Amount', 'Payment Method', 'Date', 'Description'];
    const escapeCsv = (val) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csvLines = [
        headers.join(','),
        ...rows.map((r) => [
            r.id,
            escapeCsv(r.title),
            r.type,
            escapeCsv(r.category),
            r.amount,
            escapeCsv(r.payment_method),
            r.transaction_date,
            escapeCsv(r.description)
        ].join(','))
    ];

    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    triggerDownload(blob, `spendwise-transactions-${new Date().toISOString().slice(0, 10)}.csv`);
    showToast('Transactions exported as CSV.', 'success');
}

// ============================================================================
// 10. SETTINGS & DATABASE MANAGEMENT
// ============================================================================

function renderSettingsView() {
    document.getElementById('settingUserName').value = userPrefs.userName;
    document.getElementById('settingUserRole').value = userPrefs.userRole;
    document.getElementById('settingCurrency').value = userPrefs.currency;

    const txCount = queryOne('SELECT COUNT(*) AS cnt FROM transactions')?.cnt ?? 0;
    const catCount = queryOne('SELECT COUNT(*) AS cnt FROM categories')?.cnt ?? 0;
    const budgetCount = queryOne('SELECT COUNT(*) AS cnt FROM budgets')?.cnt ?? 0;

    document.getElementById('dbStatsBox').innerHTML = `
        <div class="db-stat-box"><strong>${txCount}</strong><span>Transactions</span></div>
        <div class="db-stat-box"><strong>${catCount}</strong><span>Categories</span></div>
        <div class="db-stat-box"><strong>${budgetCount}</strong><span>Budgets</span></div>
    `;
}

// ============================================================================
// 11. MODALS, FORM VALIDATION & CRUD HANDLERS
// ============================================================================

function bindModalAndFormEvents() {
    // Open Add Transaction Modal buttons
    ['openAddModalBtn', 'txAddBtn', 'emptyAddTxBtn'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.addEventListener('click', () => openTransactionModal(null));
    });

    document.getElementById('closeTxModalBtn').addEventListener('click', closeTransactionModal);
    document.getElementById('cancelTxModalBtn').addEventListener('click', closeTransactionModal);

    // Transaction type switcher inside modal
    document.querySelectorAll('.type-toggle-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            setModalTxType(btn.dataset.txType);
        });
    });

    // Save Transaction Form Submit
    document.getElementById('transactionForm').addEventListener('submit', handleTransactionSubmit);

    // Category Modal
    document.getElementById('openAddCategoryBtn').addEventListener('click', openCategoryModal);
    document.getElementById('closeCatModalBtn').addEventListener('click', closeCategoryModal);
    document.getElementById('cancelCatModalBtn').addEventListener('click', closeCategoryModal);
    document.getElementById('categoryForm').addEventListener('submit', handleCategorySubmit);

    // Confirm Modal
    document.getElementById('closeConfirmModalBtn').addEventListener('click', closeConfirmModal);
    document.getElementById('cancelConfirmBtn').addEventListener('click', closeConfirmModal);
    document.getElementById('confirmActionBtn').addEventListener('click', () => {
        if (typeof confirmCallback === 'function') confirmCallback();
        closeConfirmModal();
    });

    // Close modals when clicking backdrop or pressing Escape
    ['transactionModal', 'categoryModal', 'confirmModal'].forEach((id) => {
        const overlay = document.getElementById(id);
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) overlay.classList.add('hidden');
        });
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeTransactionModal();
            closeCategoryModal();
            closeConfirmModal();
        }
    });
}

function bindFilterAndActionEvents() {
    // Global search in topbar syncs with Transactions filter
    const globalSearch = document.getElementById('globalSearchInput');
    const txSearch = document.getElementById('txSearchInput');

    globalSearch.addEventListener('input', () => {
        txSearch.value = globalSearch.value;
        if (currentView === 'transactions') renderTransactionsTable();
    });

    globalSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            txSearch.value = globalSearch.value;
            switchView('transactions');
        }
    });

    // Transactions view filters
    ['txSearchInput', 'txTypeFilter', 'txCategoryFilter', 'txDateFrom', 'txDateTo', 'txSortOrder'].forEach((id) => {
        const el = document.getElementById(id);
        const evt = el.tagName === 'INPUT' && el.type === 'search' ? 'input' : 'change';
        el.addEventListener(evt, () => {
            if (id === 'txSearchInput') globalSearch.value = el.value;
            renderTransactionsTable();
        });
    });

    document.getElementById('txResetFiltersBtn').addEventListener('click', () => {
        document.getElementById('txSearchInput').value = '';
        globalSearch.value = '';
        document.getElementById('txTypeFilter').value = 'all';
        document.getElementById('txCategoryFilter').value = 'all';
        document.getElementById('txDateFrom').value = '';
        document.getElementById('txDateTo').value = '';
        document.getElementById('txSortOrder').value = 'newest';
        renderTransactionsTable();
    });

    // Event delegation for Edit / Delete inside Transactions Table
    document.getElementById('txTableBody').addEventListener('click', (e) => {
        const editBtn = e.target.closest('[data-edit-tx]');
        if (editBtn) {
            const tx = queryOne('SELECT * FROM transactions WHERE id = ?', [Number(editBtn.dataset.editTx)]);
            if (tx) openTransactionModal(tx);
            return;
        }

        const delBtn = e.target.closest('[data-delete-tx]');
        if (delBtn) {
            const txId = Number(delBtn.dataset.deleteTx);
            openConfirmModal(
                'Delete Transaction',
                'Are you sure you want to permanently remove this transaction from SQLite?',
                () => {
                    executeWrite('DELETE FROM transactions WHERE id = ?', [txId]);
                    showToast('Transaction deleted.', 'success');
                    refreshAllViews();
                }
            );
        }
    });

    // Event delegation for Delete Category
    ['expenseCategoriesList', 'incomeCategoriesList'].forEach((listId) => {
        document.getElementById(listId).addEventListener('click', (e) => {
            const delBtn = e.target.closest('[data-delete-cat]');
            if (!delBtn) return;

            const catId = Number(delBtn.dataset.deleteCat);
            const catName = delBtn.dataset.catName;
            const txCount = Number(delBtn.dataset.catCount);

            if (txCount > 0) {
                showToast(`Cannot delete "${catName}" while ${txCount} transaction(s) use it.`, 'error');
                return;
            }

            openConfirmModal(
                'Delete Category',
                `Remove category "${catName}"?`,
                () => {
                    executeWrite('DELETE FROM categories WHERE id = ?', [catId]);
                    showToast(`Category "${catName}" deleted.`, 'success');
                    refreshAllViews();
                }
            );
        });
    });

    // Budget period selectors & Overall budget form
    document.getElementById('budgetMonthSelect').addEventListener('change', renderBudgetsView);
    document.getElementById('budgetYearSelect').addEventListener('change', renderBudgetsView);

    document.getElementById('overallBudgetForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const input = document.getElementById('overallBudgetInput');
        const val = parseFloat(input.value);
        if (Number.isNaN(val) || val < 0) {
            showToast('Please enter a valid non-negative budget amount.', 'error');
            return;
        }
        const month = Number(document.getElementById('budgetMonthSelect').value);
        const year = Number(document.getElementById('budgetYearSelect').value);
        upsertMonthlyBudget('Overall', val, month, year);
        showToast('Overall monthly budget updated.', 'success');
        refreshAllViews();
    });

    // Event delegation for Category-wise budget save forms
    document.getElementById('categoryBudgetsGrid').addEventListener('submit', (e) => {
        const form = e.target.closest('[data-cat-budget-form]');
        if (!form) return;
        e.preventDefault();

        const category = form.dataset.catBudgetForm;
        const input = form.querySelector('input');
        const val = input.value.trim() === '' ? 0 : parseFloat(input.value);

        if (Number.isNaN(val) || val < 0) {
            showToast('Budget limit must be a valid non-negative number.', 'error');
            return;
        }

        const month = Number(document.getElementById('budgetMonthSelect').value);
        const year = Number(document.getElementById('budgetYearSelect').value);
        upsertMonthlyBudget(category, val, month, year);
        showToast(`${category} budget saved.`, 'success');
        refreshAllViews();
    });

    // Reports period & CSV export
    document.getElementById('reportPeriodFilter').addEventListener('change', renderReportsView);
    document.getElementById('exportCsvBtn').addEventListener('click', exportTransactionsCsv);

    // Settings profile form & DB management buttons
    document.getElementById('settingsProfileForm').addEventListener('submit', (e) => {
        e.preventDefault();
        const name = document.getElementById('settingUserName').value.trim();
        const role = document.getElementById('settingUserRole').value.trim();
        const currency = document.getElementById('settingCurrency').value;

        if (!name || !role) {
            showToast('Display name and workspace label cannot be empty.', 'error');
            return;
        }

        userPrefs = { userName: name, userRole: role, currency };
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(userPrefs));
        applyUserPrefsToUI();
        refreshAllViews();
        showToast('Preferences saved.', 'success');
    });

    document.getElementById('exportDbBtn').addEventListener('click', () => {
        if (!db) return;
        const blob = new Blob([db.export()], { type: 'application/x-sqlite3' });
        triggerDownload(blob, `spendwise-backup-${new Date().toISOString().slice(0, 10)}.sqlite`);
        showToast('SQLite database file downloaded.', 'success');
    });

    document.getElementById('resetDemoDbBtn').addEventListener('click', () => {
        openConfirmModal(
            'Restore Demo Data',
            'This will replace your current transactions and budgets with the initial demo dataset.',
            () => {
                createSchemaAndSeedDemo();
                saveDatabase();
                refreshAllViews();
                showToast('Demo database restored.', 'success');
            }
        );
    });

    document.getElementById('clearAllDataBtn').addEventListener('click', () => {
        openConfirmModal(
            'Clear All Transactions',
            'This will delete every transaction from SQLite. Categories will be preserved.',
            () => {
                executeWrite('DELETE FROM transactions');
                refreshAllViews();
                showToast('All transactions cleared.', 'success');
            }
        );
    });
}

function openTransactionModal(tx) {
    clearTransactionErrors();
    const isEdit = Boolean(tx);

    document.getElementById('txModalTitle').textContent = isEdit ? 'Edit Transaction' : 'Add Transaction';
    document.getElementById('saveTxBtn').textContent = isEdit ? 'Update Transaction' : 'Save Transaction';
    document.getElementById('txIdInput').value = isEdit ? tx.id : '';

    setModalTxType(isEdit ? tx.type : 'expense');

    document.getElementById('txTitleInput').value = isEdit ? tx.title : '';
    document.getElementById('txAmountInput').value = isEdit ? tx.amount : '';
    if (isEdit) {
        document.getElementById('txCategoryInput').value = tx.category;
    }
    document.getElementById('txDateInput').value = isEdit ? tx.transaction_date : new Date().toISOString().slice(0, 10);
    document.getElementById('txPaymentInput').value = isEdit ? tx.payment_method : 'Card';
    document.getElementById('txDescriptionInput').value = isEdit ? (tx.description || '') : '';

    document.getElementById('transactionModal').classList.remove('hidden');
    document.getElementById('txTitleInput').focus();
}

function closeTransactionModal() {
    document.getElementById('transactionModal').classList.add('hidden');
}

function setModalTxType(type) {
    activeTxTypeInModal = type;
    document.querySelectorAll('.type-toggle-btn').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.txType === type);
    });

    // Load matching categories from SQLite
    const categories = queryAll('SELECT name FROM categories WHERE type = ? ORDER BY name ASC', [type]);
    const catSelect = document.getElementById('txCategoryInput');
    catSelect.innerHTML = categories.map((c) =>
        `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`
    ).join('');
}

function clearTransactionErrors() {
    ['Title', 'Amount', 'Category', 'Date', 'Payment', 'Description'].forEach((field) => {
        document.getElementById(`tx${field}Error`).textContent = '';
        document.getElementById(`tx${field}Input`).classList.remove('input-invalid');
    });
}

function setFieldError(inputId, errorId, message) {
    document.getElementById(inputId).classList.add('input-invalid');
    document.getElementById(errorId).textContent = message;
}

function handleTransactionSubmit(e) {
    e.preventDefault();
    clearTransactionErrors();

    const idVal = document.getElementById('txIdInput').value;
    const title = document.getElementById('txTitleInput').value.trim();
    const amountRaw = document.getElementById('txAmountInput').value.trim();
    const amount = parseFloat(amountRaw);
    const category = document.getElementById('txCategoryInput').value;
    const txDate = document.getElementById('txDateInput').value;
    const paymentMethod = document.getElementById('txPaymentInput').value;
    const description = document.getElementById('txDescriptionInput').value.trim();

    let hasError = false;

    if (title.length < 2) {
        setFieldError('txTitleInput', 'txTitleError', 'Enter a title (at least 2 characters).');
        hasError = true;
    }

    if (!amountRaw || Number.isNaN(amount) || amount <= 0) {
        setFieldError('txAmountInput', 'txAmountError', 'Enter a valid amount greater than 0.');
        hasError = true;
    }

    if (!category) {
        setFieldError('txCategoryInput', 'txCategoryError', 'Please select a category.');
        hasError = true;
    }

    if (!txDate) {
        setFieldError('txDateInput', 'txDateError', 'Please choose a transaction date.');
        hasError = true;
    }

    if (!paymentMethod) {
        setFieldError('txPaymentInput', 'txPaymentError', 'Select a payment method.');
        hasError = true;
    }

    if (description.length > 200) {
        setFieldError('txDescriptionInput', 'txDescriptionError', 'Description must be under 200 characters.');
        hasError = true;
    }

    if (hasError) {
        showToast('Please fix the highlighted form errors.', 'error');
        return;
    }

    if (idVal) {
        // UPDATE existing SQLite record
        executeWrite(`
            UPDATE transactions
            SET title = ?, amount = ?, type = ?, category = ?, description = ?, payment_method = ?, transaction_date = ?
            WHERE id = ?
        `, [title, amount, activeTxTypeInModal, category, description, paymentMethod, txDate, Number(idVal)]);
        showToast('Transaction updated successfully.', 'success');
    } else {
        // INSERT new SQLite record
        executeWrite(`
            INSERT INTO transactions (title, amount, type, category, description, payment_method, transaction_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `, [title, amount, activeTxTypeInModal, category, description, paymentMethod, txDate]);
        showToast('Transaction added successfully.', 'success');
    }

    closeTransactionModal();
    refreshAllViews();
}

function openCategoryModal() {
    document.getElementById('catNameError').textContent = '';
    document.getElementById('catNameInput').classList.remove('input-invalid');
    document.getElementById('catNameInput').value = '';
    document.getElementById('catTypeInput').value = 'expense';
    document.getElementById('categoryModal').classList.remove('hidden');
    document.getElementById('catNameInput').focus();
}

function closeCategoryModal() {
    document.getElementById('categoryModal').classList.add('hidden');
}

function handleCategorySubmit(e) {
    e.preventDefault();
    const nameInput = document.getElementById('catNameInput');
    const errorEl = document.getElementById('catNameError');
    const name = nameInput.value.trim();
    const type = document.getElementById('catTypeInput').value;

    errorEl.textContent = '';
    nameInput.classList.remove('input-invalid');

    if (name.length < 2) {
        nameInput.classList.add('input-invalid');
        errorEl.textContent = 'Category name must be at least 2 characters.';
        return;
    }

    const existing = queryOne(
        'SELECT id FROM categories WHERE LOWER(name) = LOWER(?) AND type = ?',
        [name, type]
    );

    if (existing) {
        nameInput.classList.add('input-invalid');
        errorEl.textContent = 'This category already exists.';
        return;
    }

    executeWrite('INSERT INTO categories (name, type) VALUES (?, ?)', [name, type]);
    closeCategoryModal();
    showToast(`Category "${name}" added.`, 'success');
    refreshAllViews();
}

function openConfirmModal(title, message, onConfirm) {
    document.getElementById('confirmModalTitle').textContent = title;
    document.getElementById('confirmModalMessage').textContent = message;
    confirmCallback = onConfirm;
    document.getElementById('confirmModal').classList.remove('hidden');
}

function closeConfirmModal() {
    document.getElementById('confirmModal').classList.add('hidden');
    confirmCallback = null;
}

// ============================================================================
// 12. NOTIFICATIONS & USER PREFERENCES
// ============================================================================

function updateNotifications() {
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    const monthPrefix = getMonthPrefix(year, month);
    const alerts = [];

    // Check overall budget
    const overallBudget = queryOne(`
        SELECT monthly_limit FROM budgets
        WHERE category = 'Overall' AND month = ? AND year = ?
    `, [month, year]);

    const totalSpent = queryOne(`
        SELECT COALESCE(SUM(amount), 0) AS spent
        FROM transactions
        WHERE type = 'expense' AND substr(transaction_date, 1, 7) = ?
    `, [monthPrefix])?.spent ?? 0;

    if (overallBudget && overallBudget.monthly_limit > 0) {
        const pct = (totalSpent / overallBudget.monthly_limit) * 100;
        if (pct > 100) {
            alerts.push({
                level: 'danger',
                title: 'Overall Budget Exceeded',
                detail: `Spent ${formatCurrency(totalSpent)} of ${formatCurrency(overallBudget.monthly_limit)} (${pct.toFixed(0)}%).`
            });
        } else if (pct >= 80) {
            alerts.push({
                level: 'warning',
                title: 'Overall Budget at 80%+',
                detail: `Used ${pct.toFixed(0)}% of your monthly cap.`
            });
        }
    }

    // Check category budgets
    const catAlerts = queryAll(`
        SELECT b.category, b.monthly_limit, COALESCE(SUM(t.amount), 0) AS spent
        FROM budgets b
        LEFT JOIN transactions t
            ON t.category = b.category
            AND t.type = 'expense'
            AND substr(t.transaction_date, 1, 7) = ?
        WHERE b.month = ? AND b.year = ? AND b.category != 'Overall' AND b.monthly_limit > 0
        GROUP BY b.id, b.category, b.monthly_limit
    `, [monthPrefix, month, year]);

    catAlerts.forEach((row) => {
        const pct = (Number(row.spent) / Number(row.monthly_limit)) * 100;
        if (pct > 100) {
            alerts.push({
                level: 'danger',
                title: `${row.category} Budget Exceeded`,
                detail: `${formatCurrency(row.spent)} spent vs ${formatCurrency(row.monthly_limit)} limit.`
            });
        } else if (pct >= 80) {
            alerts.push({
                level: 'warning',
                title: `${row.category} Near Limit (${pct.toFixed(0)}%)`,
                detail: `${formatCurrency(row.spent)} of ${formatCurrency(row.monthly_limit)} used.`
            });
        }
    });

    const badge = document.getElementById('notificationBadge');
    const countText = document.getElementById('notificationCountText');
    const list = document.getElementById('notificationList');

    if (alerts.length > 0) {
        badge.textContent = alerts.length;
        badge.classList.remove('hidden');
        countText.textContent = `${alerts.length} active`;
        list.innerHTML = alerts.map((a) => `
            <div class="notif-item ${a.level}">
                <strong>${escapeHtml(a.title)}</strong>
                <span>${escapeHtml(a.detail)}</span>
            </div>
        `).join('');
    } else {
        badge.classList.add('hidden');
        countText.textContent = 'All clear';
        list.innerHTML = `
            <div class="notif-item info">
                <strong>Budgets on track</strong>
                <span>No category has reached 80% of its monthly limit.</span>
            </div>
        `;
    }
}

function loadUserPrefs() {
    try {
        const raw = localStorage.getItem(PREFS_STORAGE_KEY);
        if (!raw) return { ...DEFAULT_PREFS };
        return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
    } catch {
        return { ...DEFAULT_PREFS };
    }
}

function applyUserPrefsToUI() {
    document.getElementById('topbarUserName').textContent = userPrefs.userName;
    document.getElementById('topbarUserRole').textContent = userPrefs.userRole;
    const initials = userPrefs.userName
        .split(' ')
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0].toUpperCase())
        .join('') || 'SW';
    document.getElementById('topbarAvatar').textContent = initials;
}

// ============================================================================
// 13. FORMATTING, TOASTS & UTILITY HELPERS
// ============================================================================

function setTopbarDate() {
    const formatted = new Date().toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    });
    document.getElementById('currentDateDisplay').textContent = formatted;
}

function getCurrencySymbol() {
    return (CURRENCY_CONFIG[userPrefs.currency] || CURRENCY_CONFIG.USD).symbol;
}

function formatCurrency(amount) {
    const cfg = CURRENCY_CONFIG[userPrefs.currency] || CURRENCY_CONFIG.USD;
    const num = Number(amount) || 0;
    return new Intl.NumberFormat(cfg.locale, {
        style: 'currency',
        currency: userPrefs.currency || 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(num);
}

function formatCompactCurrency(amount) {
    const sym = getCurrencySymbol();
    const num = Number(amount) || 0;
    if (Math.abs(num) >= 1000) {
        return `${sym}${(num / 1000).toFixed(1)}k`;
    }
    return `${sym}${num}`;
}

function formatDisplayDate(dateStr) {
    if (!dateStr) return '--';
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatMonthLabel(monthKey) {
    if (!monthKey || !monthKey.includes('-')) return monthKey;
    const [y, m] = monthKey.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
}

function getMonthPrefix(year, month) {
    return `${year}-${String(month).padStart(2, '0')}`;
}

function shiftMonth(year, month, offset) {
    const dt = new Date(year, month - 1 + offset, 1);
    return { year: dt.getFullYear(), month: dt.getMonth() + 1 };
}

function destroyChart(key) {
    if (charts[key]) {
        charts[key].destroy();
        charts[key] = null;
    }
}

function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.remove();
    }, 3400);
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

function uint8ArrayToBase64(uint8) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < uint8.length; i += chunkSize) {
        binary += String.fromCharCode.apply(null, uint8.subarray(i, i + chunkSize));
    }
    return btoa(binary);
}

function base64ToUint8Array(base64) {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
}
