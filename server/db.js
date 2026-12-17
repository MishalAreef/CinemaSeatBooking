const path = require("node:path");
const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const { hashPassword } = require("./auth");

const dataDir = path.join(__dirname, "..", "data");
fs.mkdirSync(dataDir, { recursive: true });

const dbPath = path.join(dataDir, "ovo-cinema.db");
const db = new DatabaseSync(dbPath);

// Enforce relational integrity + Write-Ahead Logging for safe concurrent reads/writes
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    email TEXT UNIQUE,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'cashier', 'customer')),
    is_restricted INTEGER NOT NULL DEFAULT 0,
    restriction_note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS movies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    synopsis TEXT NOT NULL DEFAULT '',
    director TEXT NOT NULL DEFAULT '',
    cast TEXT NOT NULL DEFAULT '',
    duration TEXT NOT NULL DEFAULT '2h 00m',
    genre TEXT NOT NULL DEFAULT 'Action',
    release_date TEXT NOT NULL DEFAULT '',
    trailer_id TEXT NOT NULL DEFAULT '',
    poster_accent TEXT NOT NULL DEFAULT '#2997ff',
    status TEXT NOT NULL DEFAULT 'now_showing' CHECK(status IN ('now_showing', 'upcoming')),
    hall_no INTEGER NOT NULL DEFAULT 1,
    ticket_price REAL NOT NULL DEFAULT 120.0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS showtimes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    movie_id INTEGER NOT NULL REFERENCES movies(id) ON DELETE CASCADE,
    hall_no INTEGER NOT NULL DEFAULT 1,
    show_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(movie_id, show_time)
  );

  CREATE TABLE IF NOT EXISTS menu_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Food',
    price REAL NOT NULL,
    in_stock INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    reference TEXT UNIQUE NOT NULL,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    -- ON DELETE SET NULL preserves historical billing receipts even if a movie/showtime is removed later
    showtime_id INTEGER REFERENCES showtimes(id) ON DELETE SET NULL,
    movie_title TEXT NOT NULL,
    hall_no INTEGER NOT NULL,
    show_time TEXT NOT NULL,
    seats_json TEXT NOT NULL,
    snacks_json TEXT NOT NULL DEFAULT '[]',
    discount_code TEXT NOT NULL DEFAULT '',
    discount_percent REAL NOT NULL DEFAULT 0,
    tickets_subtotal REAL NOT NULL,
    snacks_subtotal REAL NOT NULL DEFAULT 0,
    service_fee REAL NOT NULL DEFAULT 10.0,
    total REAL NOT NULL,
    payment_method TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- UNIQUE(showtime_id, seat_code) guarantees the same seat can never be double-booked
  CREATE TABLE IF NOT EXISTS booked_seats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    showtime_id INTEGER NOT NULL REFERENCES showtimes(id) ON DELETE CASCADE,
    seat_code TEXT NOT NULL,
    booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    UNIQUE(showtime_id, seat_code)
  );

  CREATE TABLE IF NOT EXISTS rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS advertisements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    tagline TEXT NOT NULL,
    badge TEXT NOT NULL DEFAULT 'FEATURED',
    cta_text TEXT NOT NULL DEFAULT 'Book Now',
    accent TEXT NOT NULL DEFAULT '#2997ff',
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS discount_codes (
    code TEXT PRIMARY KEY,
    percent REAL NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

function seedDatabase() {
  const userCount = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  if (userCount === 0) {
    const insertUser = db.prepare(`
      INSERT INTO users (name, phone, email, username, password_hash, role)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    insertUser.run(
      "OVO Administrator",
      "7770001",
      "admin@ovocinema.mv",
      "admin",
      hashPassword("Admin@2026"),
      "admin"
    );
    insertUser.run(
      "Box Office Cashier",
      "7770002",
      "cashier@ovocinema.mv",
      "cashier",
      hashPassword("Cashier@2026"),
      "cashier"
    );
    insertUser.run(
      "Areef Ahmed",
      "7771234",
      "customer@ovocinema.mv",
      "customer",
      hashPassword("Customer@2026"),
      "customer"
    );
  }

  const movieCount = db.prepare("SELECT COUNT(*) AS c FROM movies").get().c;
  if (movieCount === 0) {
    const insertMovie = db.prepare(`
      INSERT INTO movies (code, title, synopsis, director, cast, duration, genre, release_date, trailer_id, poster_accent, status, hall_no, ticket_price)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertShow = db.prepare(
      "INSERT INTO showtimes (movie_id, hall_no, show_time) VALUES (?, ?, ?)"
    );

    const seedMovies = [
      [
        "M1",
        "Dune: Part Two",
        "Paul Atreides unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family on the desert world of Arrakis.",
        "Denis Villeneuve",
        "Timothée Chalamet, Zendaya, Rebecca Ferguson, Javier Bardem",
        "2h 46m",
        "Sci-Fi / Epic",
        "2026-03-01",
        "Way9Dexny3w",
        "#d97736",
        "now_showing",
        1,
        150,
        ["10:30", "14:15", "18:00", "21:15"],
      ],
      [
        "M2",
        "Top Gun: Maverick",
        "After thirty years of service as one of the Navy's top aviators, Pete Mitchell pushes the envelope as a courageous test pilot training a new detachment of Top Gun graduates.",
        "Joseph Kosinski",
        "Tom Cruise, Miles Teller, Jennifer Connelly, Glen Powell",
        "2h 11m",
        "Action / Aviation",
        "2026-04-12",
        "giXco2jaZ_4",
        "#2997ff",
        "now_showing",
        2,
        140,
        ["11:00", "14:30", "17:45", "20:45"],
      ],
      [
        "M3",
        "Interstellar",
        "A team of explorers travel through a wormhole in space in an attempt to ensure humanity's survival across distant galaxies.",
        "Christopher Nolan",
        "Matthew McConaughey, Anne Hathaway, Jessica Chastain, Michael Caine",
        "2h 49m",
        "Sci-Fi / Drama",
        "2026-05-18",
        "zSWdZVtXT7E",
        "#5e81ac",
        "now_showing",
        3,
        145,
        ["12:00", "16:00", "19:30", "22:15"],
      ],
      [
        "M4",
        "F1: Apex Horizon",
        "A veteran driver returns to the Formula 1 grid to mentor a rising rookie in a high-stakes championship battle across iconic circuits.",
        "Joseph Kosinski",
        "Brad Pitt, Damson Idris, Kerry Condon, Javier Bardem",
        "2h 18m",
        "Action / Motorsport",
        "2026-06-25",
        "CT2_P2DZBR0",
        "#e50914",
        "now_showing",
        1,
        160,
        ["13:15", "16:45", "20:00"],
      ],
      [
        "M5",
        "The Batman: Part II",
        "Gotham faces an escalating shadow syndicate as Bruce Wayne tests the limits of detective work and vengeance in an unforgiving winter.",
        "Matt Reeves",
        "Robert Pattinson, Jeffrey Wright, Colin Farrell, Andy Serkis",
        "2h 50m",
        "Crime / Noir",
        "2027-01-15",
        "mqqft2x_Aa4",
        "#b91c1c",
        "upcoming",
        2,
        155,
        ["18:00", "21:00"],
      ],
      [
        "M6",
        "Project Hail Mary",
        "A lone astronaut wakes up light-years from Earth with no memory and must piece together an impossible scientific mission to save the sun.",
        "Phil Lord & Christopher Miller",
        "Ryan Gosling, Sandra Hüller",
        "2h 24m",
        "Sci-Fi / Thriller",
        "2027-02-20",
        "m08TxIsFTRI",
        "#10b981",
        "upcoming",
        3,
        150,
        ["17:00", "20:30"],
      ],
    ];

    let firstShowtimeId = null;
    for (const m of seedMovies) {
      const res = insertMovie.run(...m.slice(0, 13));
      const movieId = Number(res.lastInsertRowid);
      for (const t of m[13]) {
        const sRes = insertShow.run(movieId, m[11], t);
        if (!firstShowtimeId) firstShowtimeId = Number(sRes.lastInsertRowid);
      }
    }

    // Seed one sample booking so seat map & Cashier Bills have live realistic data
    if (firstShowtimeId) {
      const cust = db
        .prepare("SELECT id, name, phone FROM users WHERE username = 'customer'")
        .get();
      const bRes = db
        .prepare(
          `INSERT INTO bookings (
            reference, user_id, customer_name, customer_phone, showtime_id,
            movie_title, hall_no, show_time, seats_json, snacks_json,
            discount_code, discount_percent, tickets_subtotal, snacks_subtotal,
            service_fee, total, payment_method
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          "OVO-2026-1001",
          cust ? cust.id : null,
          cust ? cust.name : "Areef Ahmed",
          cust ? cust.phone : "7771234",
          firstShowtimeId,
          "Dune: Part Two",
          1,
          "10:30",
          JSON.stringify(["C4", "C5"]),
          JSON.stringify([{ name: "Caramel Popcorn", qty: 1, price: 65 }]),
          "",
          0,
          300,
          65,
          10,
          375,
          "Card"
        );
      const bookingId = Number(bRes.lastInsertRowid);
      const seatStmt = db.prepare(
        "INSERT INTO booked_seats (showtime_id, seat_code, booking_id) VALUES (?, ?, ?)"
      );
      seatStmt.run(firstShowtimeId, "C4", bookingId);
      seatStmt.run(firstShowtimeId, "C5", bookingId);
    }
  }

  const menuCount = db.prepare("SELECT COUNT(*) AS c FROM menu_items").get().c;
  if (menuCount === 0) {
    const stmt = db.prepare(
      "INSERT INTO menu_items (code, name, category, price, in_stock) VALUES (?, ?, ?, ?, 1)"
    );
    [
      ["PROD1", "Caramel Popcorn (Large)", "Food", 65],
      ["PROD2", "Salted Butter Popcorn", "Food", 55],
      ["PROD3", "Loaded Cheese Nachos", "Food", 85],
      ["PROD4", "Chilled Cola (500ml)", "Beverage", 35],
      ["PROD5", "Artisan Iced Latte", "Beverage", 55],
      ["PROD6", "OVO Duo Combo (2 Popcorns + 2 Drinks)", "Combo", 160],
    ].forEach((row) => stmt.run(...row));
  }

  const ruleCount = db.prepare("SELECT COUNT(*) AS c FROM rules").get().c;
  if (ruleCount === 0) {
    const stmt = db.prepare(
      "INSERT INTO rules (title, body, is_active) VALUES (?, ?, 1)"
    );
    [
      [
        "No Vaping or Smoking",
        "OVO Cinema is a strictly smoke-free and vape-free venue across all halls and lounges.",
      ],
      [
        "Silent Mode Inside Theatres",
        "Please switch mobile devices to silent and keep screen brightness dimmed during screenings.",
      ],
      [
        "No Outside Food or Drinks",
        "Fresh popcorn, nachos, and beverages can be pre-ordered during seat checkout.",
      ],
      [
        "Arrive 15 Minutes Early",
        "Doors open 15 minutes before showtime. Present your digital OVO booking reference at entry.",
      ],
    ].forEach((r) => stmt.run(...r));
  }

  const adCount = db.prepare("SELECT COUNT(*) AS c FROM advertisements").get().c;
  if (adCount === 0) {
    const stmt = db.prepare(
      "INSERT INTO advertisements (title, tagline, badge, cta_text, accent, is_active) VALUES (?, ?, ?, ?, ?, 1)"
    );
    stmt.run(
      "Dolby Atmos & 4K Laser Projection",
      "Experience Dune: Part Two and Top Gun: Maverick in crystal-clear Hall 1 & Hall 2.",
      "NOW IN HALL 1",
      "Book Seats",
      "#2997ff"
    );
    stmt.run(
      "Save 15% on Tickets Today",
      "Apply promo code OVO15 at checkout for 15% off your ticket subtotal.",
      "LIMITED PROMO",
      "Use OVO15",
      "#e50914"
    );
  }

  const codeCount = db.prepare("SELECT COUNT(*) AS c FROM discount_codes").get().c;
  if (codeCount === 0) {
    const stmt = db.prepare(
      "INSERT INTO discount_codes (code, percent, is_active) VALUES (?, ?, 1)"
    );
    [
      ["OVO5", 5],
      ["OVO15", 15],
      ["OVO20", 20],
      ["SCOTCH", 5],
      ["JACK", 15],
      ["HENNESSY", 20],
    ].forEach((c) => stmt.run(...c));
  }

  const settingsCount = db.prepare("SELECT COUNT(*) AS c FROM settings").get().c;
  if (settingsCount === 0) {
    const stmt = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
    [
      ["booking_enabled", "true"],
      ["max_seats_per_booking", "6"],
      ["service_fee", "10"],
      [
        "cinema_notice",
        "Self-service booking is open for all halls. Use code OVO15 for 15% off tickets.",
      ],
    ].forEach((s) => stmt.run(...s));
  }
}

seedDatabase();

function getSettingsMap() {
  const rows = db.prepare("SELECT key, value FROM settings").all();
  const map = {};
  for (const r of rows) map[r.key] = r.value;
  return map;
}

module.exports = { db, getSettingsMap };
