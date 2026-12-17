const express = require("express");
const path = require("node:path");
const { db, getSettingsMap } = require("./db");
const {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  verifyToken,
  parseCookies,
  setSessionCookie,
  clearSessionCookie,
  parseYouTubeId,
} = require("./auth");

const app = express();
const PORT = Number(process.env.PORT || 3050);

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "..", "public")));

/* --------------------------------------------------------------------------
   Session Middleware
   -------------------------------------------------------------------------- */
// Hydrate req.user from signed HttpOnly cookie on every incoming request
app.use((req, _res, next) => {
  const cookies = parseCookies(req);
  const payload = verifyToken(cookies[COOKIE_NAME]);
  if (payload && payload.uid) {
    const user = db
      .prepare(
        "SELECT id, name, phone, email, username, role, is_restricted, restriction_note FROM users WHERE id = ?"
      )
      .get(payload.uid); // Parameterized lookup prevents SQL injection
    req.user = user || null;
  } else {
    req.user = null;
  }
  next();
});

// Route guard: ensures caller is authenticated
function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Please sign in to continue." });
  }
  next();
}

// Role-based access control guard for Cashier and Admin portals
function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Please sign in to continue." });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: "Insufficient permissions." });
    }
    next();
  };
}

/* --------------------------------------------------------------------------
   Authentication Endpoints
   -------------------------------------------------------------------------- */
app.get("/api/auth/me", (req, res) => {
  res.json({ user: req.user });
});

app.post("/api/auth/register", (req, res) => {
  const { name, phone, email, username, password } = req.body || {};
  if (!name || !phone || !username || !password) {
    return res
      .status(400)
      .json({ error: "Name, phone, username, and password are required." });
  }
  if (String(password).length < 6) {
    return res
      .status(400)
      .json({ error: "Password must be at least 6 characters." });
  }

  const cleanUser = String(username).trim().toLowerCase();
  const cleanEmail = email ? String(email).trim().toLowerCase() : null;

  try {
    const result = db
      .prepare(
        `INSERT INTO users (name, phone, email, username, password_hash, role)
         VALUES (?, ?, ?, ?, ?, 'customer')`
      )
      .run(
        String(name).trim(),
        String(phone).trim(),
        cleanEmail,
        cleanUser,
        hashPassword(password)
      );

    const user = db
      .prepare(
        "SELECT id, name, phone, email, username, role, is_restricted, restriction_note FROM users WHERE id = ?"
      )
      .get(Number(result.lastInsertRowid));

    setSessionCookie(res, user);
    res.status(201).json({ user });
  } catch (err) {
    if (String(err.message).includes("UNIQUE")) {
      return res
        .status(409)
        .json({ error: "Username or email is already registered." });
    }
    res.status(500).json({ error: "Unable to create account." });
  }
});

app.post("/api/auth/login", (req, res) => {
  const { identifier, password } = req.body || {};
  if (!identifier || !password) {
    return res
      .status(400)
      .json({ error: "Username/email/phone and password are required." });
  }

  const clean = String(identifier).trim().toLowerCase();
  const row = db
    .prepare(
      `SELECT * FROM users
       WHERE lower(username) = ? OR lower(email) = ? OR phone = ?
       LIMIT 1`
    )
    .get(clean, clean, String(identifier).trim());

  if (!row || !verifyPassword(password, row.password_hash)) {
    return res.status(401).json({ error: "Invalid login credentials." });
  }

  const user = {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    username: row.username,
    role: row.role,
    is_restricted: row.is_restricted,
    restriction_note: row.restriction_note,
  };

  setSessionCookie(res, user);
  res.json({ user });
});

app.post("/api/auth/logout", (_req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

/* --------------------------------------------------------------------------
   Public & Customer Storefront API
   -------------------------------------------------------------------------- */
app.get("/api/home", (_req, res) => {
  const movies = db
    .prepare("SELECT * FROM movies ORDER BY status ASC, id ASC")
    .all();
  const showtimes = db
    .prepare("SELECT * FROM showtimes ORDER BY show_time ASC")
    .all();

  const showtimeMap = {};
  for (const s of showtimes) {
    if (!showtimeMap[s.movie_id]) showtimeMap[s.movie_id] = [];
    showtimeMap[s.movie_id].push(s);
  }

  const enriched = movies.map((m) => ({
    ...m,
    showtimes: showtimeMap[m.id] || [],
  }));

  const menu = db
    .prepare("SELECT * FROM menu_items WHERE in_stock = 1 ORDER BY category, name")
    .all();
  const rules = db
    .prepare("SELECT * FROM rules WHERE is_active = 1 ORDER BY id ASC")
    .all();
  const ads = db
    .prepare("SELECT * FROM advertisements WHERE is_active = 1 ORDER BY id DESC")
    .all();
  const settings = getSettingsMap();

  res.json({
    nowShowing: enriched.filter((m) => m.status === "now_showing"),
    upcoming: enriched.filter((m) => m.status === "upcoming"),
    menu,
    rules,
    ads,
    settings,
  });
});

app.get("/api/showtimes/:id/seats", (req, res) => {
  const showtimeId = Number(req.params.id);
  const showtime = db
    .prepare(
      `SELECT s.*, m.title, m.ticket_price, m.duration, m.genre
       FROM showtimes s JOIN movies m ON m.id = s.movie_id
       WHERE s.id = ?`
    )
    .get(showtimeId);

  if (!showtime) {
    return res.status(404).json({ error: "Showtime not found." });
  }

  const booked = db
    .prepare("SELECT seat_code FROM booked_seats WHERE showtime_id = ?")
    .all(showtimeId)
    .map((r) => r.seat_code);

  res.json({ showtime, bookedSeats: booked });
});

app.post("/api/discounts/validate", (req, res) => {
  const code = String(req.body?.code || "")
    .trim()
    .toUpperCase();
  if (!code) return res.json({ valid: false, percent: 0 });

  const row = db
    .prepare("SELECT code, percent FROM discount_codes WHERE upper(code) = ? AND is_active = 1")
    .get(code);

  if (!row) return res.json({ valid: false, percent: 0 });
  res.json({ valid: true, code: row.code, percent: row.percent });
});

app.post("/api/bookings", (req, res) => {
  const settings = getSettingsMap();
  if (settings.booking_enabled === "false") {
    return res.status(403).json({
      error: "Self-service bookings are temporarily paused by the box office.",
    });
  }

  if (req.user && req.user.is_restricted) {
    return res.status(403).json({
      error:
        req.user.restriction_note ||
        "Your account is currently restricted from booking. Please contact the box office.",
    });
  }

  const {
    showtimeId,
    seats,
    snacks = [],
    discountCode = "",
    customerName,
    customerPhone,
    paymentMethod = "Card",
  } = req.body || {};

  const finalName = String(customerName || req.user?.name || "").trim();
  const finalPhone = String(customerPhone || req.user?.phone || "").trim();

  if (!showtimeId || !Array.isArray(seats) || seats.length === 0) {
    return res
      .status(400)
      .json({ error: "Select a showtime and at least one seat." });
  }
  if (!finalName || !finalPhone) {
    return res
      .status(400)
      .json({ error: "Customer name and phone number are required." });
  }

  const maxSeats = Number(settings.max_seats_per_booking || 6);
  const uniqueSeats = [...new Set(seats.map((s) => String(s).trim().toUpperCase()))];
  if (uniqueSeats.length > maxSeats) {
    return res
      .status(400)
      .json({ error: `Maximum ${maxSeats} seats allowed per booking.` });
  }

  const showtime = db
    .prepare(
      `SELECT s.id, s.hall_no, s.show_time, m.title, m.ticket_price
       FROM showtimes s JOIN movies m ON m.id = s.movie_id
       WHERE s.id = ?`
    )
    .get(Number(showtimeId));

  if (!showtime) {
    return res.status(404).json({ error: "Selected showtime does not exist." });
  }

  // Validate snacks from DB
  const cleanSnacks = [];
  let snacksSubtotal = 0;
  for (const item of snacks) {
    const qty = Math.max(0, Math.min(20, Number(item.qty || 0)));
    if (!qty) continue;
    const menuItem = db
      .prepare("SELECT id, name, price FROM menu_items WHERE id = ? AND in_stock = 1")
      .get(Number(item.id));
    if (menuItem) {
      cleanSnacks.push({
        id: menuItem.id,
        name: menuItem.name,
        qty,
        price: menuItem.price,
      });
      snacksSubtotal += menuItem.price * qty;
    }
  }

  // Validate discount code
  let appliedCode = "";
  let discountPercent = 0;
  if (discountCode && String(discountCode).trim()) {
    const dc = db
      .prepare(
        "SELECT code, percent FROM discount_codes WHERE upper(code) = ? AND is_active = 1"
      )
      .get(String(discountCode).trim().toUpperCase());
    if (!dc) {
      return res.status(400).json({ error: "Invalid discount code." });
    }
    appliedCode = dc.code;
    discountPercent = dc.percent;
  }

  // Server-side price calculation prevents client-side price tampering
  const rawTickets = showtime.ticket_price * uniqueSeats.length;
  const ticketsSubtotal = +(rawTickets * (1 - discountPercent / 100)).toFixed(2);
  const serviceFee = Number(settings.service_fee || 10);
  const total = +(ticketsSubtotal + snacksSubtotal + serviceFee).toFixed(2);
  const reference = `OVO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // Atomic SQLite transaction: inserts booking + locks all seats together or rolls back on conflict
  try {
    db.exec("BEGIN");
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
        reference,
        req.user ? req.user.id : null,
        finalName,
        finalPhone,
        showtime.id,
        showtime.title,
        showtime.hall_no,
        showtime.show_time,
        JSON.stringify(uniqueSeats),
        JSON.stringify(cleanSnacks),
        appliedCode,
        discountPercent,
        ticketsSubtotal,
        snacksSubtotal,
        serviceFee,
        total,
        String(paymentMethod)
      );

    const bookingId = Number(bRes.lastInsertRowid);
    const seatInsert = db.prepare(
      "INSERT INTO booked_seats (showtime_id, seat_code, booking_id) VALUES (?, ?, ?)"
    );
    for (const seat of uniqueSeats) {
      seatInsert.run(showtime.id, seat, bookingId); // Throws UNIQUE error if already booked
    }
    db.exec("COMMIT");

    const booking = db
      .prepare("SELECT * FROM bookings WHERE id = ?")
      .get(bookingId);
    res.status(201).json({
      booking: {
        ...booking,
        seats: uniqueSeats,
        snacks: cleanSnacks,
      },
    });
  } catch (err) {
    db.exec("ROLLBACK");
    if (String(err.message).includes("UNIQUE")) {
      return res.status(409).json({
        error: "One or more selected seats were just booked. Please pick different seats.",
      });
    }
    res.status(500).json({ error: "Could not complete booking." });
  }
});

app.get("/api/my-bookings", requireAuth, (req, res) => {
  const rows = db
    .prepare(
      "SELECT * FROM bookings WHERE user_id = ? OR customer_phone = ? ORDER BY id DESC"
    )
    .all(req.user.id, req.user.phone || "__none__");

  res.json({
    bookings: rows.map((b) => ({
      ...b,
      seats: JSON.parse(b.seats_json || "[]"),
      snacks: JSON.parse(b.snacks_json || "[]"),
    })),
  });
});

/* --------------------------------------------------------------------------
   Cashier API (Accessible by Cashier & Admin)
   -------------------------------------------------------------------------- */
app.get("/api/cashier/overview", requireRole("cashier", "admin"), (_req, res) => {
  const menu = db.prepare("SELECT * FROM menu_items ORDER BY id DESC").all();
  const rules = db.prepare("SELECT * FROM rules ORDER BY id DESC").all();
  const ads = db.prepare("SELECT * FROM advertisements ORDER BY id DESC").all();
  const customers = db
    .prepare(
      "SELECT id, name, phone, email, username, is_restricted, restriction_note, created_at FROM users WHERE role = 'customer' ORDER BY id DESC"
    )
    .all();
  const movies = db.prepare("SELECT * FROM movies ORDER BY id DESC").all();
  const bills = db.prepare("SELECT * FROM bookings ORDER BY id DESC LIMIT 100").all();
  const settings = getSettingsMap();

  res.json({
    menu,
    rules,
    ads,
    customers,
    movies,
    bills: bills.map((b) => ({
      ...b,
      seats: JSON.parse(b.seats_json || "[]"),
      snacks: JSON.parse(b.snacks_json || "[]"),
    })),
    settings,
  });
});

app.post("/api/cashier/menu", requireRole("cashier", "admin"), (req, res) => {
  const { code, name, category = "Food", price } = req.body || {};
  if (!name || price === undefined || Number(price) < 0) {
    return res.status(400).json({ error: "Valid product name and price required." });
  }
  const prodCode =
    String(code || `PROD${Math.floor(100 + Math.random() * 900)}`).trim().toUpperCase();
  try {
    const r = db
      .prepare("INSERT INTO menu_items (code, name, category, price, in_stock) VALUES (?, ?, ?, ?, 1)")
      .run(prodCode, String(name).trim(), String(category), Number(price));
    res.status(201).json({
      item: db.prepare("SELECT * FROM menu_items WHERE id = ?").get(Number(r.lastInsertRowid)),
    });
  } catch {
    res.status(409).json({ error: "Product code already exists." });
  }
});

app.patch("/api/cashier/menu/:id", requireRole("cashier", "admin"), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM menu_items WHERE id = ?").get(id);
  if (!existing) return res.status(404).json({ error: "Item not found." });

  const nextStock =
    req.body?.in_stock !== undefined ? (req.body.in_stock ? 1 : 0) : existing.in_stock;
  const nextPrice =
    req.body?.price !== undefined ? Number(req.body.price) : existing.price;

  db.prepare("UPDATE menu_items SET in_stock = ?, price = ? WHERE id = ?").run(
    nextStock,
    nextPrice,
    id
  );
  res.json({ item: db.prepare("SELECT * FROM menu_items WHERE id = ?").get(id) });
});

app.delete("/api/cashier/menu/:id", requireRole("cashier", "admin"), (req, res) => {
  db.prepare("DELETE FROM menu_items WHERE id = ?").run(Number(req.params.id));
  res.json({ ok: true });
});

app.patch("/api/cashier/customers/:id/restrict", requireRole("cashier", "admin"), (req, res) => {
  const id = Number(req.params.id);
  const { is_restricted, restriction_note = "" } = req.body || {};
  db.prepare(
    "UPDATE users SET is_restricted = ?, restriction_note = ? WHERE id = ? AND role = 'customer'"
  ).run(is_restricted ? 1 : 0, String(restriction_note).trim(), id);
  res.json({ ok: true });
});

app.put("/api/cashier/settings", requireRole("cashier", "admin"), (req, res) => {
  const allowed = [
    "booking_enabled",
    "max_seats_per_booking",
    "service_fee",
    "cinema_notice",
  ];
  const stmt = db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  );
  for (const key of allowed) {
    if (req.body?.[key] !== undefined) {
      stmt.run(key, String(req.body[key]));
    }
  }
  res.json({ settings: getSettingsMap() });
});

app.post("/api/cashier/rules", requireRole("cashier", "admin"), (req, res) => {
  const { title, body } = req.body || {};
  if (!title || !body) {
    return res.status(400).json({ error: "Rule title and description required." });
  }
  const r = db
    .prepare("INSERT INTO rules (title, body, is_active) VALUES (?, ?, 1)")
    .run(String(title).trim(), String(body).trim());
  res.status(201).json({
    rule: db.prepare("SELECT * FROM rules WHERE id = ?").get(Number(r.lastInsertRowid)),
  });
});

app.delete("/api/cashier/rules/:id", requireRole("cashier", "admin"), (req, res) => {
  db.prepare("DELETE FROM rules WHERE id = ?").run(Number(req.params.id));
  res.json({ ok: true });
});

app.post("/api/cashier/ads", requireRole("cashier", "admin"), (req, res) => {
  const {
    title,
    tagline,
    badge = "FEATURED",
    cta_text = "Book Now",
    accent = "#2997ff",
  } = req.body || {};
  if (!title || !tagline) {
    return res.status(400).json({ error: "Ad title and tagline required." });
  }
  const r = db
    .prepare(
      "INSERT INTO advertisements (title, tagline, badge, cta_text, accent, is_active) VALUES (?, ?, ?, ?, ?, 1)"
    )
    .run(
      String(title).trim(),
      String(tagline).trim(),
      String(badge).trim(),
      String(cta_text).trim(),
      String(accent).trim()
    );
  res.status(201).json({
    ad: db.prepare("SELECT * FROM advertisements WHERE id = ?").get(Number(r.lastInsertRowid)),
  });
});

app.delete("/api/cashier/ads/:id", requireRole("cashier", "admin"), (req, res) => {
  db.prepare("DELETE FROM advertisements WHERE id = ?").run(Number(req.params.id));
  res.json({ ok: true });
});

app.patch("/api/cashier/movies/:id/status", requireRole("cashier", "admin"), (req, res) => {
  const status = req.body?.status === "upcoming" ? "upcoming" : "now_showing";
  db.prepare("UPDATE movies SET status = ? WHERE id = ?").run(
    status,
    Number(req.params.id)
  );
  res.json({ ok: true });
});

/* --------------------------------------------------------------------------
   Admin API (Admin Only)
   -------------------------------------------------------------------------- */
app.get("/api/admin/overview", requireRole("admin"), (_req, res) => {
  const movies = db.prepare("SELECT * FROM movies ORDER BY id DESC").all();
  const staff = db
    .prepare(
      "SELECT id, name, phone, email, username, role, created_at FROM users WHERE role IN ('admin', 'cashier') ORDER BY id DESC"
    )
    .all();
  const customers = db
    .prepare(
      "SELECT id, name, phone, email, username, is_restricted, restriction_note, created_at FROM users WHERE role = 'customer' ORDER BY id DESC"
    )
    .all();
  const totals = db
    .prepare(
      "SELECT COUNT(*) AS bookingCount, COALESCE(SUM(total), 0) AS revenue FROM bookings"
    )
    .get();
  const seatsCount = db
    .prepare("SELECT COUNT(*) AS c FROM booked_seats")
    .get().c;
  // Include full bookings list so Admin can inspect & manage every customer reservation directly
  const bookings = db
    .prepare("SELECT * FROM bookings ORDER BY id DESC LIMIT 200")
    .all()
    .map((b) => ({
      ...b,
      seats: JSON.parse(b.seats_json || "[]"),
      snacks: JSON.parse(b.snacks_json || "[]"),
    }));

  res.json({
    stats: {
      movies: movies.length,
      staff: staff.length,
      customers: customers.length,
      bookings: totals.bookingCount,
      ticketsSold: seatsCount,
      revenue: totals.revenue,
    },
    movies,
    staff,
    customers,
    bookings,
  });
});

// Cancel a booking and release its locked seats via ON DELETE CASCADE on booked_seats
app.delete("/api/admin/bookings/:id", requireRole("admin"), (req, res) => {
  db.prepare("DELETE FROM bookings WHERE id = ?").run(Number(req.params.id));
  res.json({ ok: true });
});

app.post("/api/admin/movies", requireRole("admin"), (req, res) => {
  const {
    code,
    title,
    synopsis = "",
    director = "",
    cast = "",
    duration = "2h 05m",
    genre = "Drama",
    release_date = "",
    trailer = "",
    poster_accent = "#2997ff",
    status = "now_showing",
    hall_no = 1,
    ticket_price = 140,
    showtimes = "11:00, 14:30, 18:00, 21:00",
  } = req.body || {};

  if (!title) {
    return res.status(400).json({ error: "Movie title is required." });
  }

  const movieCode = String(code || `M${Math.floor(10 + Math.random() * 89)}`)
    .trim()
    .toUpperCase();
  const trailerId = parseYouTubeId(trailer);

  try {
    const r = db
      .prepare(
        `INSERT INTO movies (code, title, synopsis, director, cast, duration, genre, release_date, trailer_id, poster_accent, status, hall_no, ticket_price)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        movieCode,
        String(title).trim(),
        String(synopsis).trim(),
        String(director).trim(),
        String(cast).trim(),
        String(duration).trim(),
        String(genre).trim(),
        String(release_date).trim(),
        trailerId,
        String(poster_accent).trim(),
        status === "upcoming" ? "upcoming" : "now_showing",
        Number(hall_no) || 1,
        Number(ticket_price) || 140
      );

    const movieId = Number(r.lastInsertRowid);
    const times = String(showtimes)
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const stStmt = db.prepare(
      "INSERT OR IGNORE INTO showtimes (movie_id, hall_no, show_time) VALUES (?, ?, ?)"
    );
    (times.length ? times : ["14:00", "18:00", "21:00"]).forEach((t) =>
      stStmt.run(movieId, Number(hall_no) || 1, t)
    );

    res.status(201).json({
      movie: db.prepare("SELECT * FROM movies WHERE id = ?").get(movieId),
    });
  } catch {
    res.status(409).json({ error: "Movie code already exists." });
  }
});

app.put("/api/admin/movies/:id", requireRole("admin"), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare("SELECT * FROM movies WHERE id = ?").get(id);
  if (!existing) return res.status(404).json({ error: "Movie not found." });

  const b = req.body || {};
  const trailerId =
    b.trailer !== undefined ? parseYouTubeId(b.trailer) : existing.trailer_id;

  db.prepare(
    `UPDATE movies SET
      title = ?, synopsis = ?, director = ?, cast = ?, duration = ?, genre = ?,
      release_date = ?, trailer_id = ?, status = ?, hall_no = ?, ticket_price = ?
     WHERE id = ?`
  ).run(
    b.title ? String(b.title).trim() : existing.title,
    b.synopsis !== undefined ? String(b.synopsis).trim() : existing.synopsis,
    b.director !== undefined ? String(b.director).trim() : existing.director,
    b.cast !== undefined ? String(b.cast).trim() : existing.cast,
    b.duration !== undefined ? String(b.duration).trim() : existing.duration,
    b.genre !== undefined ? String(b.genre).trim() : existing.genre,
    b.release_date !== undefined ? String(b.release_date).trim() : existing.release_date,
    trailerId,
    b.status === "upcoming" ? "upcoming" : "now_showing",
    Number(b.hall_no || existing.hall_no),
    Number(b.ticket_price || existing.ticket_price),
    id
  );

  res.json({ movie: db.prepare("SELECT * FROM movies WHERE id = ?").get(id) });
});

app.delete("/api/admin/movies/:id", requireRole("admin"), (req, res) => {
  db.prepare("DELETE FROM movies WHERE id = ?").run(Number(req.params.id));
  res.json({ ok: true });
});

app.post("/api/admin/staff", requireRole("admin"), (req, res) => {
  const { name, phone = "", email = null, username, password, role } = req.body || {};
  if (!name || !username || !password || !["admin", "cashier"].includes(role)) {
    return res
      .status(400)
      .json({ error: "Name, username, password, and role (admin/cashier) are required." });
  }
  try {
    const r = db
      .prepare(
        `INSERT INTO users (name, phone, email, username, password_hash, role)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(name).trim(),
        String(phone).trim(),
        email ? String(email).trim().toLowerCase() : null,
        String(username).trim().toLowerCase(),
        hashPassword(password),
        role
      );
    res.status(201).json({
      staff: db
        .prepare("SELECT id, name, phone, email, username, role, created_at FROM users WHERE id = ?")
        .get(Number(r.lastInsertRowid)),
    });
  } catch {
    res.status(409).json({ error: "Username or email already exists." });
  }
});

app.put("/api/admin/staff/:id", requireRole("admin"), (req, res) => {
  const id = Number(req.params.id);
  const existing = db
    .prepare("SELECT * FROM users WHERE id = ? AND role IN ('admin', 'cashier')")
    .get(id);
  if (!existing) return res.status(404).json({ error: "Staff member not found." });

  const { name, phone, role, password } = req.body || {};
  const nextRole = ["admin", "cashier"].includes(role) ? role : existing.role;
  const nextHash =
    password && String(password).length >= 6
      ? hashPassword(password)
      : existing.password_hash;

  db.prepare(
    "UPDATE users SET name = ?, phone = ?, role = ?, password_hash = ? WHERE id = ?"
  ).run(
    name ? String(name).trim() : existing.name,
    phone !== undefined ? String(phone).trim() : existing.phone,
    nextRole,
    nextHash,
    id
  );

  res.json({
    staff: db
      .prepare("SELECT id, name, phone, email, username, role, created_at FROM users WHERE id = ?")
      .get(id),
  });
});

app.delete("/api/admin/staff/:id", requireRole("admin"), (req, res) => {
  const id = Number(req.params.id);
  if (id === req.user.id) {
    return res.status(400).json({ error: "You cannot delete your own admin account." });
  }
  db.prepare("DELETE FROM users WHERE id = ? AND role IN ('admin', 'cashier')").run(id);
  res.json({ ok: true });
});

app.listen(PORT, "127.0.0.1", () => {
  console.log(`OVO Cinema Booking System running at http://127.0.0.1:${PORT}`);
});
