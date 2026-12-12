# SpendWiser — Personal Expense Tracker

**SpendWise** is a modern, responsive Personal Expense Tracker web application built with **HTML5, CSS3, Vanilla JavaScript, and SQL.js (SQLite in the browser)**. Designed with a clean fintech SaaS aesthetic, all financial records, categories, and monthly budgets are stored and queried using real SQL statements inside an in-browser SQLite WebAssembly database persisted via `localStorage`.

---

## Features

- **Executive Dashboard**: Displays Total Balance, Total Income, Total Expenses, Total Savings, Monthly Income vs. Expense bar chart, Expense Breakdown doughnut chart, Monthly Budget Progress, and Recent Transactions.
- **Income & Expense Management**: Add, edit, and delete transactions via a validated modal form with transaction type toggle, amount, category, date, payment method, and description.
- **Category-Wise Tracking**: Includes default Expense (`Food`, `Shopping`, `Travel`, `Education`, `Entertainment`, `Bills`, `Healthcare`, `Others`) and Income (`Salary`, `Freelancing`, `Business`, `Investments`, `Other Income`) categories, plus custom category creation and category totals chart.
- **Monthly Budget Management**: Set an overall monthly budget and category-wise limits with live progress bars, remaining balance, **80% warning alerts**, and **exceeded-budget alerts** synced to the topbar notification bell.
- **Transaction History**: Search across titles/notes/categories/payment methods, filter by type, category, and date range, and sort by newest, oldest, highest, or lowest amount.
- **Financial Reports & Export**: View savings rate, average expense, top spending category, cash flow trend chart, payment method breakdown, and export transactions to CSV or download the `.sqlite` database file.
- **Real SQLite Persistence**: Executes `CREATE TABLE`, `INSERT`, `SELECT`, `UPDATE`, `DELETE`, `SUM`, `GROUP BY`, `ORDER BY`, and `WHERE` queries through SQL.js and saves the SQLite binary in `localStorage`.

---

## Project Structure

```text
SpendWise/
├── index.html      # Semantic HTML5 layout, views, and modals
├── style.css       # Responsive fintech SaaS design system (CSS3)
├── script.js       # SQL.js engine, Chart.js rendering, validation, and state
├── database.sql    # SQLite schema, default seed data, and sample queries
└── README.md       # Project documentation and setup guide
```

---

## Database Schema

1. **`transactions`**: `id`, `title`, `amount`, `type`, `category`, `description`, `payment_method`, `transaction_date`, `created_at`
2. **`categories`**: `id`, `name`, `type`
3. **`budgets`**: `id`, `category`, `monthly_limit`, `month`, `year`

---

## How to Run in VS Code Using Live Server

Because **SQL.js** loads a WebAssembly (`.wasm`) binary and executes browser storage APIs reliably over HTTP, run the project using a local development server such as **Live Server**:

1. Open **Visual Studio Code**.
2. Install the **Live Server** extension by Ritwick Dey from the Extensions Marketplace (`Ctrl+Shift+X` -> search `Live Server`).
3. Click **File > Open Folder...** and select the `SpendWise` folder.
4. Open `index.html` in the editor.
5. Click **Go Live** in the bottom-right status bar of VS Code (or right-click `index.html` and select **Open with Live Server**).
6. Your browser will open at `http://127.0.0.1:5500/index.html` with SpendWise ready and pre-loaded with realistic sample data.

---

## Tech Stack

- **HTML5** (Semantic structure & accessible modals)
- **CSS3** (CSS Grid, Flexbox, Custom Properties, responsive breakpoints)
- **Vanilla JavaScript (ES6+)**
- **SQL.js (`1.10.3`)** (SQLite compiled to WebAssembly)
- **Chart.js (`4.4.4`)** (Interactive financial charts)
