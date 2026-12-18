# OVO Cinema Booking System (v2 — Modernized Full-Stack)

![OVO Cinema Seat Selection](Images/seat-selection.png)

A modernized self-service cinema seat booking platform rebuilt with **Node.js (Express)**, **built-in SQLite**, **salted `scrypt` authentication**, **custom 60fps Lottie animations**, and an **Apple-inspired dark cinema UI**.

*(The original 2020 C# / .NET Framework 4.6.1 WinForms project remains archived in `WindowsFormsApp2/`.)*

## Features

### Customer
- Register & Sign In (secure `scrypt` password hashing & HTTP-only signed sessions)
- Browse **Now Showing** & **Upcoming Movies**
- Watch official HD **YouTube Trailers** directly inside the app (no Adobe Flash or IE required)
- Interactive 48-seat hall map with **real persistent SQLite seat locking**
- Pre-order concessions, apply promo/discount codes (`OVO5`, `OVO15`, `OVO20`), and receive an instant **Digital Ticket Pass** with Lottie confirmation
- View **My Tickets**, Concessions Menu, Active Promotions, and House Rules

### Cashier Portal
- Add, toggle stock, and delete Concession **Menu Items**
- Manage **Customer Restrictions** and global box-office **Settings** (booking toggle, max seats, service fee, announcement notice)
- Publish & manage **Rules and Regulations**
- Publish & manage **Advertisements**
- Switch movies between **Now Showing** and **Upcoming**
- View live **Customer Bills & Bookings**

### Admin Portal
- Live KPI Dashboard (Revenue, Tickets Sold, Bookings, Movies, Staff, Customers)
- Add & manage **Movie Details, Showtimes, and YouTube Trailers**
- Add, update roles, and manage **Staff accounts (Admin / Cashier)**
- View registered **Customers**

## Quick Start

Requires **Node.js 22+**.

```bash
npm install
npm start
```

Open http://127.0.0.1:3050

### Seeded Demo Accounts
| Role | Username | Password |
| :--- | :--- | :--- |
| **Admin** | `admin` | `Admin@2026` |
| **Cashier** | `cashier` | `Cashier@2026` |
| **Customer** | `customer` | `Customer@2026` |
