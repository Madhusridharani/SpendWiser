-- ============================================================================
-- SpendWise - Personal Expense Tracker
-- SQLite Database Schema & Sample Analytical Queries
-- Compatible with SQL.js (SQLite compiled to WebAssembly)
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. TABLE DEFINITIONS (CREATE TABLE)
-- ----------------------------------------------------------------------------

-- Transactions table: stores all income and expense entries
CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount > 0),
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    category TEXT NOT NULL,
    description TEXT DEFAULT '',
    payment_method TEXT NOT NULL,
    transaction_date TEXT NOT NULL, -- Format: YYYY-MM-DD
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Categories table: stores default and custom income/expense categories
CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('income', 'expense')),
    UNIQUE(name, type)
);

-- Budgets table: stores overall and category-wise monthly spending limits
CREATE TABLE IF NOT EXISTS budgets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL, -- 'Overall' for total monthly budget, or expense category name
    monthly_limit REAL NOT NULL CHECK (monthly_limit >= 0),
    month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
    year INTEGER NOT NULL,
    UNIQUE(category, month, year)
);

-- ----------------------------------------------------------------------------
-- 2. DEFAULT SEED DATA (INSERT)
-- ----------------------------------------------------------------------------

-- Default Expense Categories
INSERT OR IGNORE INTO categories (name, type) VALUES
    ('Food', 'expense'),
    ('Shopping', 'expense'),
    ('Travel', 'expense'),
    ('Education', 'expense'),
    ('Entertainment', 'expense'),
    ('Bills', 'expense'),
    ('Healthcare', 'expense'),
    ('Others', 'expense');

-- Default Income Categories
INSERT OR IGNORE INTO categories (name, type) VALUES
    ('Salary', 'income'),
    ('Freelancing', 'income'),
    ('Business', 'income'),
    ('Investments', 'income'),
    ('Other Income', 'income');

-- Sample Transactions
INSERT INTO transactions (title, amount, type, category, description, payment_method, transaction_date, created_at) VALUES
    ('Monthly Tech Salary', 5200.00, 'income', 'Salary', 'Primary software engineering paycheck', 'Bank Transfer', '2026-12-01', '2026-12-01 09:00:00'),
    ('UI/UX Design Retainer', 1150.00, 'income', 'Freelancing', 'Client dashboard design sprint', 'Bank Transfer', '2026-12-05', '2026-12-05 14:30:00'),
    ('Whole Foods Groceries', 148.60, 'expense', 'Food', 'Weekly organic groceries and produce', 'Card', '2026-12-02', '2026-12-02 18:15:00'),
    ('Apartment Rent & Utilities', 1450.00, 'expense', 'Bills', 'Monthly rent, water, and electricity', 'Bank Transfer', '2026-12-03', '2026-12-03 10:00:00'),
    ('Online Cloud Certification', 199.00, 'expense', 'Education', 'Annual developer course subscription', 'Card', '2026-12-04', '2026-12-04 16:45:00'),
    ('City Metro & Ride Share', 64.50, 'expense', 'Travel', 'Commute passes and airport ride', 'UPI / Digital Wallet', '2026-12-06', '2026-12-06 20:10:00'),
    ('Winter Jacket & Essentials', 185.00, 'expense', 'Shopping', 'Apparel seasonal purchase', 'Card', '2026-12-07', '2026-12-07 13:20:00'),
    ('Dental Checkup', 120.00, 'expense', 'Healthcare', 'Routine annual cleaning', 'Card', '2026-12-08', '2026-12-08 11:00:00'),
    ('Streaming & Cinema Night', 42.90, 'expense', 'Entertainment', 'Weekend movie tickets and snacks', 'UPI / Digital Wallet', '2026-12-09', '2026-12-09 21:00:00');

-- Sample Monthly Budgets
INSERT OR IGNORE INTO budgets (category, monthly_limit, month, year) VALUES
    ('Overall', 3200.00, 12, 2026),
    ('Food', 500.00, 12, 2026),
    ('Bills', 1500.00, 12, 2026),
    ('Shopping', 300.00, 12, 2026),
    ('Travel', 250.00, 12, 2026),
    ('Education', 220.00, 12, 2026),
    ('Entertainment', 150.00, 12, 2026),
    ('Healthcare', 200.00, 12, 2026);

-- ----------------------------------------------------------------------------
-- 3. SAMPLE ANALYTICAL QUERIES (SELECT, WHERE, SUM, GROUP BY, ORDER BY)
-- ----------------------------------------------------------------------------

-- A. Total Income, Total Expenses, and Net Balance
SELECT
    COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END), 0) AS total_income,
    COALESCE(SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END), 0) AS total_expenses,
    COALESCE(SUM(CASE WHEN type = 'income' THEN amount ELSE -amount END), 0) AS total_balance
FROM transactions;

-- B. Category-wise Expense Totals (Sorted Highest First)
SELECT
    category,
    COUNT(*) AS transaction_count,
    SUM(amount) AS total_spent
FROM transactions
WHERE type = 'expense'
GROUP BY category
ORDER BY total_spent DESC;

-- C. Monthly Income vs Expense Trend (Grouped by YYYY-MM)
SELECT
    substr(transaction_date, 1, 7) AS month_key,
    SUM(CASE WHEN type = 'income' THEN amount ELSE 0 END) AS income,
    SUM(CASE WHEN type = 'expense' THEN amount ELSE 0 END) AS expense
FROM transactions
GROUP BY month_key
ORDER BY month_key ASC;

-- D. Monthly Budget Progress per Category (Joining Budgets with Monthly Spend)
SELECT
    b.category,
    b.monthly_limit,
    COALESCE(SUM(t.amount), 0) AS spent,
    (b.monthly_limit - COALESCE(SUM(t.amount), 0)) AS remaining
FROM budgets b
LEFT JOIN transactions t
    ON t.category = b.category
    AND t.type = 'expense'
    AND strftime('%m', t.transaction_date) = printf('%02d', b.month)
    AND strftime('%Y', t.transaction_date) = CAST(b.year AS TEXT)
WHERE b.month = 12 AND b.year = 2026 AND b.category != 'Overall'
GROUP BY b.id, b.category, b.monthly_limit
ORDER BY spent DESC;

-- E. Update an Existing Transaction (UPDATE)
UPDATE transactions
SET amount = 155.00, description = 'Updated grocery receipt'
WHERE id = 3;

-- F. Delete a Transaction by ID (DELETE)
DELETE FROM transactions
WHERE id = 9;
