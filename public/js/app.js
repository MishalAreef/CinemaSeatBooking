(() => {
  "use strict";

  const state = {
    user: null,
    home: { nowShowing: [], upcoming: [], menu: [], rules: [], ads: [], settings: {} },
    activeView: "discover",
    cashierTab: "menu",
    adminTab: "bookings",
    cashierData: null,
    adminData: null,
    booking: {
      movie: null,
      showtime: null,
      bookedSeats: [],
      selectedSeats: [],
      snacks: {},
      discountCode: "",
      discountPercent: 0,
    },
  };

  const ROWS = ["A", "B", "C", "D", "E", "F"];
  const COLS = [1, 2, 3, 4, 5, 6, 7, 8];
  const prefersReduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ------------------------------------------------------------------------
     Helpers
     ------------------------------------------------------------------------ */
  // Escape HTML special characters before injecting API data into DOM templates (XSS protection)
  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // Centralized JSON fetch helper that surfaces backend error messages cleanly
  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || "Request failed");
    }
    return data;
  }

  function toast(message, type = "success") {
    const stack = document.getElementById("toast-stack");
    const el = document.createElement("div");
    el.className = `toast-item ${type}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, 3000);
  }

  // Mount Bodymovin Lottie vector animations once per container while respecting prefers-reduced-motion
  function initLotties(scope = document) {
    if (typeof window.lottie === "undefined") return;
    scope.querySelectorAll("[data-lottie]").forEach((el) => {
      if (el.dataset.mounted === "1") return; // Avoid double-mounting on view switches
      el.dataset.mounted = "1";
      const loop = el.dataset.lottieLoop !== "false" && !prefersReduced;
      window.lottie.loadAnimation({
        container: el,
        renderer: "svg",
        loop,
        autoplay: !prefersReduced,
        path: el.dataset.lottie,
      });
    });
  }

  /* ------------------------------------------------------------------------
     Navigation & Auth UI
     ------------------------------------------------------------------------ */
  function renderAuthBar() {
    const bar = document.getElementById("auth-bar");
    const navTickets = document.getElementById("nav-tickets");
    const navCashier = document.getElementById("nav-cashier");
    const navAdmin = document.getElementById("nav-admin");

    if (!state.user) {
      navTickets.hidden = true;
      navCashier.hidden = true;
      navAdmin.hidden = true;
      bar.innerHTML =
        '<button type="button" class="pill-btn pill-primary pill-sm" id="btn-open-auth">Sign In</button>';
      document
        .getElementById("btn-open-auth")
        .addEventListener("click", () => openModal("auth-modal"));
      return;
    }

    navTickets.hidden = false;
    navCashier.hidden = !["cashier", "admin"].includes(state.user.role);
    navAdmin.hidden = state.user.role !== "admin";

    bar.innerHTML = `
      <span class="user-pill">
        <span>${esc(state.user.name)}</span>
        <span class="role-tag">${esc(state.user.role)}</span>
      </span>
      <button type="button" class="pill-btn pill-ghost pill-sm" id="btn-logout">Sign Out</button>
    `;
    document.getElementById("btn-logout").addEventListener("click", async () => {
      await api("/api/auth/logout", { method: "POST" });
      state.user = null;
      renderAuthBar();
      switchView("discover");
      toast("Signed out.");
    });
  }

  async function switchView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll(".view-pane").forEach((pane) => {
      pane.classList.toggle("active", pane.id === `view-${viewName}`);
    });
    document.querySelectorAll(".ovo-nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === viewName);
    });
    window.scrollTo({ top: 0, behavior: "smooth" });

    if (viewName === "tickets") await loadMyTickets();
    if (viewName === "cashier") await loadCashierPortal();
    if (viewName === "admin") await loadAdminPortal();
    initLotties();
  }

  /* ------------------------------------------------------------------------
     Discover / Storefront Rendering
     ------------------------------------------------------------------------ */
  function movieCardHtml(movie, allowBook) {
    const showChips = (movie.showtimes || [])
      .map(
        (s) =>
          `<button type="button" class="time-chip" data-book-movie="${movie.id}" data-showtime="${s.id}">${esc(s.show_time)}</button>`
      )
      .join("");

    return `
      <article class="movie-card">
        <div class="movie-banner" style="background: linear-gradient(135deg, ${esc(movie.poster_accent)}44 0%, #141416 78%)">
          <div class="movie-top-meta">
            <span>${esc(movie.code)} · HALL ${movie.hall_no}</span>
            <span>${esc(movie.duration)} · ${esc(movie.genre)}</span>
          </div>
          <div>
            <h3>${esc(movie.title)}</h3>
            <div class="movie-banner-sub">${allowBook ? "Playing Today" : "Releases " + esc(movie.release_date || "Soon")}</div>
          </div>
        </div>
        <div class="movie-body">
          <p class="movie-synopsis">${esc(movie.synopsis)}</p>
          <div class="movie-credits">
            <strong>Director:</strong> ${esc(movie.director || "TBA")}<br/>
            <strong>Cast:</strong> ${esc(movie.cast || "TBA")}
          </div>
          ${allowBook && showChips ? `<div class="showtime-row">${showChips}</div>` : ""}
          <div class="movie-actions">
            <span class="price-tag">MVR ${Number(movie.ticket_price).toFixed(2)}</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              ${
                movie.trailer_id
                  ? `<button type="button" class="pill-btn pill-ghost pill-sm" data-watch-trailer="${movie.id}">Watch Trailer</button>`
                  : ""
              }
              ${
                allowBook
                  ? `<button type="button" class="pill-btn pill-primary pill-sm" data-book-movie="${movie.id}">Book Seats</button>`
                  : ""
              }
            </div>
          </div>
        </div>
      </article>`;
  }

  async function loadHome() {
    const data = await api("/api/home");
    state.home = data;

    document.getElementById("stat-showing").textContent = String(
      data.nowShowing.length
    );
    document.getElementById("stat-upcoming").textContent = String(
      data.upcoming.length
    );

    const noticeBar = document.getElementById("notice-bar");
    const noticeText = document.getElementById("notice-text");
    if (data.settings?.cinema_notice) {
      noticeText.textContent = data.settings.cinema_notice;
      noticeBar.hidden = false;
    } else {
      noticeBar.hidden = true;
    }

    const adsSection = document.getElementById("ads-section");
    const adsGrid = document.getElementById("ads-grid");
    if (data.ads.length) {
      adsSection.hidden = false;
      adsGrid.innerHTML = data.ads
        .map(
          (ad) => `
        <div class="ad-card" style="border-left: 3px solid ${esc(ad.accent)}">
          <div>
            <span class="ad-badge" style="color:${esc(ad.accent)}">${esc(ad.badge)}</span>
            <h3>${esc(ad.title)}</h3>
            <p>${esc(ad.tagline)}</p>
          </div>
          <a href="#now-showing-anchor" class="pill-btn pill-ghost pill-sm">${esc(ad.cta_text)}</a>
        </div>`
        )
        .join("");
    } else {
      adsSection.hidden = true;
    }

    document.getElementById("now-showing-grid").innerHTML = data.nowShowing.length
      ? data.nowShowing.map((m) => movieCardHtml(m, true)).join("")
      : '<p class="section-sub">No movies currently scheduled.</p>';

    document.getElementById("upcoming-grid").innerHTML = data.upcoming.length
      ? data.upcoming.map((m) => movieCardHtml(m, false)).join("")
      : '<p class="section-sub">No upcoming releases listed yet.</p>';

    document.getElementById("rules-grid").innerHTML = data.rules
      .map(
        (r) => `
      <div class="info-tile">
        <h3>${esc(r.title)}</h3>
        <p>${esc(r.body)}</p>
      </div>`
      )
      .join("");

    document.getElementById("public-menu-grid").innerHTML = data.menu
      .map(
        (item) => `
      <div class="info-tile">
        <span class="eyebrow">${esc(item.category)} · ${esc(item.code)}</span>
        <h3>${esc(item.name)}</h3>
        <p style="margin-top:8px;color:#fff;font-family:var(--font-mono);font-weight:600">MVR ${Number(item.price).toFixed(2)}</p>
      </div>`
      )
      .join("");
  }

  /* ------------------------------------------------------------------------
     Trailer Modal (Embedded YouTube — No Flash!)
     ------------------------------------------------------------------------ */
  function openTrailer(movieId) {
    const all = [...state.home.nowShowing, ...state.home.upcoming];
    const movie = all.find((m) => m.id === Number(movieId));
    if (!movie || !movie.trailer_id) return;

    document.getElementById("trailer-title").textContent = movie.title;
    document.getElementById("trailer-meta").textContent =
      `${movie.genre} · ${movie.duration} · Directed by ${movie.director}`;
    document.getElementById("trailer-frame-wrap").innerHTML = `
      <iframe
        src="https://www.youtube.com/embed/${encodeURIComponent(movie.trailer_id)}?rel=0"
        title="${esc(movie.title)} trailer"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowfullscreen
      ></iframe>`;
    openModal("trailer-modal");
  }

  /* ------------------------------------------------------------------------
     Interactive Seat-Map Booking Modal
     ------------------------------------------------------------------------ */
  async function openBooking(movieId, preferredShowtimeId = null) {
    const movie = state.home.nowShowing.find((m) => m.id === Number(movieId));
    if (!movie || !movie.showtimes.length) {
      toast("No showtimes available for this movie.", "error");
      return;
    }

    const chosen =
      movie.showtimes.find((s) => s.id === Number(preferredShowtimeId)) ||
      movie.showtimes[0];

    state.booking = {
      movie,
      showtime: chosen,
      bookedSeats: [],
      selectedSeats: [],
      snacks: {},
      discountCode: "",
      discountPercent: 0,
    };

    document.getElementById("booking-stage-body").hidden = false;
    document.getElementById("booking-success-body").hidden = true;
    document.getElementById("booking-movie-title").textContent = movie.title;
    document.getElementById("booking-hall-label").textContent =
      `Hall ${movie.hall_no} · MVR ${Number(movie.ticket_price).toFixed(2)} / Seat`;
    document.getElementById("discount-input").value = "";
    document.getElementById("discount-status").textContent = "";

    if (state.user) {
      document.getElementById("book-name").value = state.user.name || "";
      document.getElementById("book-phone").value = state.user.phone || "";
    }

    renderBookingShowtimes();
    renderBookingSnacks();
    openModal("booking-modal");
    await loadShowtimeSeats(chosen.id);
  }

  function renderBookingShowtimes() {
    const wrap = document.getElementById("booking-showtimes");
    wrap.innerHTML = state.booking.movie.showtimes
      .map(
        (s) => `
      <button type="button" class="time-chip ${s.id === state.booking.showtime.id ? "active" : ""}" data-pick-showtime="${s.id}">
        ${esc(s.show_time)}
      </button>`
      )
      .join("");
  }

  async function loadShowtimeSeats(showtimeId) {
    const data = await api(`/api/showtimes/${showtimeId}/seats`);
    state.booking.bookedSeats = data.bookedSeats || [];
    state.booking.selectedSeats = [];
    renderSeatGrid();
    renderPriceBreakdown();
  }

  // Minimal TGV-style contoured cinema armchair SVG icon (supports available, selected, and sold states)
  function seatButtonHtml(code, isTaken, isSel) {
    const stateLabel = isTaken ? "Sold" : isSel ? "Selected" : "Available";
    return `
      <button
        type="button"
        class="seat-btn ${isTaken ? "booked" : isSel ? "selected" : ""}"
        data-seat="${code}"
        aria-label="Seat ${code} — ${stateLabel}"
        aria-pressed="${isSel ? "true" : "false"}"
        title="Seat ${code} (${stateLabel})"
        ${isTaken ? "disabled" : ""}
      >
        <svg viewBox="0 0 32 30" fill="none" aria-hidden="true">
          <path class="seat-fill" d="M7 10.5C7 7.5 9.5 5 12.5 5H19.5C22.5 5 25 7.5 25 10.5V19H7V10.5Z" stroke="currentColor" stroke-width="1.65"/>
          <path class="seat-fill" d="M4.5 14C4.5 12.6 5.6 11.5 7 11.5V21H25V11.5C26.4 11.5 27.5 12.6 27.5 14V21.5C27.5 23.4 25.9 25 24 25H8C6.1 25 4.5 23.4 4.5 21.5V14Z" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/>
          ${isTaken ? '<path d="M13 10.5L19 16.5M19 10.5L13 16.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>' : ""}
        </svg>
        ${isTaken ? "" : `<span class="seat-num">${code}</span>`}
      </button>`;
  }

  // Render TGV-inspired auditorium rows (Row Letter | 2 Seats | Aisle | 4 Center Seats | Aisle | 2 Seats | Row Letter)
  function renderSeatGrid() {
    const grid = document.getElementById("seat-grid");
    const booked = new Set(state.booking.bookedSeats); // Locked seats from DB
    const selected = new Set(state.booking.selectedSeats); // User's current selection

    const availableCount = ROWS.length * COLS.length - booked.size;
    const meta = document.getElementById("auditorium-meta");
    if (meta) {
      meta.textContent = `${availableCount} of ${ROWS.length * COLS.length} seats available`;
    }

    let html = "";
    for (const r of ROWS) {
      const leftSeats = [1, 2]
        .map((c) => seatButtonHtml(`${r}${c}`, booked.has(`${r}${c}`), selected.has(`${r}${c}`)))
        .join("");
      const centerSeats = [3, 4, 5, 6]
        .map((c) => seatButtonHtml(`${r}${c}`, booked.has(`${r}${c}`), selected.has(`${r}${c}`)))
        .join("");
      const rightSeats = [7, 8]
        .map((c) => seatButtonHtml(`${r}${c}`, booked.has(`${r}${c}`), selected.has(`${r}${c}`)))
        .join("");

      html += `
        <div class="seat-row">
          <span class="row-label" aria-hidden="true">${r}</span>
          ${leftSeats}
          <span class="seat-aisle" aria-hidden="true"></span>
          ${centerSeats}
          <span class="seat-aisle" aria-hidden="true"></span>
          ${rightSeats}
          <span class="row-label" aria-hidden="true">${r}</span>
        </div>`;
    }
    grid.innerHTML = html;

    const readout = document.getElementById("selected-seats-readout");
    if (state.booking.selectedSeats.length) {
      readout.innerHTML = `<div class="seat-chip-list">${state.booking.selectedSeats
        .map(
          (code) =>
            `<button type="button" class="seat-chip" data-seat="${code}" title="Remove seat ${code}">${code} ×</button>`
        )
        .join("")}</div>`;
    } else {
      readout.textContent = "Tap seats on the auditorium map";
    }
  }

  function renderBookingSnacks() {
    const wrap = document.getElementById("booking-snacks");
    wrap.innerHTML = state.home.menu
      .map((item) => {
        const qty = state.booking.snacks[item.id] || 0;
        return `
        <div class="snack-row">
          <div>
            <strong>${esc(item.name)}</strong>
            <div style="font-size:11.5px;color:var(--text-muted)">MVR ${Number(item.price).toFixed(2)}</div>
          </div>
          <div class="qty-ctrl">
            <button type="button" data-snack-delta="-1" data-snack-id="${item.id}" aria-label="Decrease">−</button>
            <span>${qty}</span>
            <button type="button" data-snack-delta="1" data-snack-id="${item.id}" aria-label="Increase">+</button>
          </div>
        </div>`;
      })
      .join("");
  }

  function renderPriceBreakdown() {
    const b = state.booking;
    const seatCount = b.selectedSeats.length;
    const rawTickets = seatCount * Number(b.movie.ticket_price);
    const discountedTickets = rawTickets * (1 - b.discountPercent / 100);
    let snacksTotal = 0;
    for (const [idStr, qty] of Object.entries(b.snacks)) {
      const item = state.home.menu.find((m) => m.id === Number(idStr));
      if (item && qty > 0) snacksTotal += item.price * qty;
    }
    const fee = seatCount > 0 ? Number(state.home.settings?.service_fee || 10) : 0;
    const total = discountedTickets + snacksTotal + fee;

    document.getElementById("price-breakdown").innerHTML = `
      <div class="price-line"><span>Tickets (${seatCount})</span><span>MVR ${rawTickets.toFixed(2)}</span></div>
      ${
        b.discountPercent > 0
          ? `<div class="price-line" style="color:var(--green)"><span>Discount (${esc(b.discountCode)} -${b.discountPercent}%)</span><span>-MVR ${(rawTickets - discountedTickets).toFixed(2)}</span></div>`
          : ""
      }
      <div class="price-line"><span>Concessions</span><span>MVR ${snacksTotal.toFixed(2)}</span></div>
      <div class="price-line"><span>Service Fee</span><span>MVR ${fee.toFixed(2)}</span></div>
      <div class="price-line total"><span>Total</span><span>MVR ${total.toFixed(2)}</span></div>
    `;
  }

  /* ------------------------------------------------------------------------
     My Tickets View
     ------------------------------------------------------------------------ */
  async function loadMyTickets() {
    const container = document.getElementById("my-tickets-list");
    try {
      const { bookings } = await api("/api/my-bookings");
      if (!bookings.length) {
        container.innerHTML =
          '<div class="info-tile"><p>You have no bookings yet. Pick a movie from Discover to book seats.</p></div>';
        return;
      }
      container.innerHTML = `<div class="movie-grid">${bookings
        .map(
          (b) => `
        <div class="ticket-pass" style="max-width:none;text-align:left">
          <span class="ticket-ref">${esc(b.reference)}</span>
          <h3 style="margin:0 0 4px">${esc(b.movie_title)}</h3>
          <div style="font-size:13px;color:var(--text-secondary)">Hall ${b.hall_no} · Showtime ${esc(b.show_time)}</div>
          <div class="ticket-grid">
            <div><span>Seats</span><strong>${esc(b.seats.join(", "))}</strong></div>
            <div><span>Payment</span><strong>${esc(b.payment_method)}</strong></div>
            <div><span>Customer</span><strong>${esc(b.customer_name)}</strong></div>
            <div><span>Total Paid</span><strong>MVR ${Number(b.total).toFixed(2)}</strong></div>
          </div>
        </div>`
        )
        .join("")}</div>`;
    } catch (err) {
      container.innerHTML = `<p class="section-sub">${esc(err.message)}</p>`;
    }
  }

  /* ------------------------------------------------------------------------
     Cashier Portal
     ------------------------------------------------------------------------ */
  async function loadCashierPortal() {
    try {
      state.cashierData = await api("/api/cashier/overview");
      renderCashierTab();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function renderCashierTab() {
    const d = state.cashierData;
    const host = document.getElementById("cashier-content");
    if (!d) return;

    if (state.cashierTab === "menu") {
      host.innerHTML = `
        <div class="portal-grid">
          <form class="panel-card form-stack" id="form-add-menu">
            <h3>Add Concession Item</h3>
            <div><label class="field-label">Product Code</label><input class="ovo-input" name="code" placeholder="PROD7" /></div>
            <div><label class="field-label">Item Name *</label><input class="ovo-input" name="name" required placeholder="Spicy Nachos" /></div>
            <div><label class="field-label">Category</label>
              <select class="ovo-input" name="category"><option>Food</option><option>Beverage</option><option>Combo</option></select>
            </div>
            <div><label class="field-label">Price (MVR) *</label><input class="ovo-input" type="number" step="0.5" name="price" required placeholder="75" /></div>
            <button class="pill-btn pill-primary pill-full" type="submit">Add to Menu</button>
          </form>
          <div class="panel-card data-table-wrap">
            <h3>Active Concessions Menu</h3>
            <table class="data-table">
              <thead><tr><th>Code</th><th>Name</th><th>Category</th><th>Price</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${d.menu
                  .map(
                    (m) => `<tr>
                  <td>${esc(m.code)}</td><td><strong>${esc(m.name)}</strong></td><td>${esc(m.category)}</td>
                  <td>MVR ${Number(m.price).toFixed(2)}</td>
                  <td><button class="pill-btn pill-ghost pill-sm" data-toggle-menu="${m.id}" data-stock="${m.in_stock ? 0 : 1}">${m.in_stock ? "In Stock" : "Out of Stock"}</button></td>
                  <td><button class="pill-btn pill-danger pill-sm" data-del-menu="${m.id}">Delete</button></td>
                </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (state.cashierTab === "settings") {
      host.innerHTML = `
        <div class="portal-grid">
          <form class="panel-card form-stack" id="form-cashier-settings">
            <h3>Box Office Settings</h3>
            <div><label class="field-label">Self-Service Booking</label>
              <select class="ovo-input" name="booking_enabled">
                <option value="true" ${d.settings.booking_enabled !== "false" ? "selected" : ""}>Enabled</option>
                <option value="false" ${d.settings.booking_enabled === "false" ? "selected" : ""}>Paused</option>
              </select>
            </div>
            <div><label class="field-label">Max Seats per Booking</label><input class="ovo-input" type="number" min="1" max="20" name="max_seats_per_booking" value="${esc(d.settings.max_seats_per_booking || 6)}" /></div>
            <div><label class="field-label">Service Fee (MVR)</label><input class="ovo-input" type="number" step="0.5" name="service_fee" value="${esc(d.settings.service_fee || 10)}" /></div>
            <div><label class="field-label">Top Banner Notice</label><input class="ovo-input" name="cinema_notice" value="${esc(d.settings.cinema_notice || "")}" /></div>
            <button class="pill-btn pill-primary pill-full" type="submit">Save Settings</button>
          </form>
          <div class="panel-card data-table-wrap">
            <h3>Customer Booking Restrictions</h3>
            <table class="data-table">
              <thead><tr><th>Customer</th><th>Phone</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                ${d.customers
                  .map(
                    (c) => `<tr>
                  <td><strong>${esc(c.name)}</strong><div style="font-size:11px;color:var(--text-muted)">@${esc(c.username)}</div></td>
                  <td>${esc(c.phone)}</td>
                  <td>${c.is_restricted ? `<span style="color:#ff6b72">Restricted</span>` : `<span style="color:var(--green)">Active</span>`}</td>
                  <td><button class="pill-btn ${c.is_restricted ? "pill-ghost" : "pill-danger"} pill-sm" data-restrict-user="${c.id}" data-next="${c.is_restricted ? 0 : 1}">${c.is_restricted ? "Unrestrict" : "Restrict"}</button></td>
                </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (state.cashierTab === "rules") {
      host.innerHTML = `
        <div class="portal-grid">
          <form class="panel-card form-stack" id="form-add-rule">
            <h3>Add Rule / Regulation</h3>
            <div><label class="field-label">Title *</label><input class="ovo-input" name="title" required placeholder="e.g. No Flash Photography" /></div>
            <div><label class="field-label">Description *</label><textarea class="ovo-input" name="body" rows="3" required></textarea></div>
            <button class="pill-btn pill-primary pill-full" type="submit">Publish Rule</button>
          </form>
          <div class="panel-card data-table-wrap">
            <h3>Published Rules</h3>
            <table class="data-table">
              <thead><tr><th>Title</th><th>Details</th><th></th></tr></thead>
              <tbody>
                ${d.rules
                  .map(
                    (r) => `<tr><td><strong>${esc(r.title)}</strong></td><td>${esc(r.body)}</td><td><button class="pill-btn pill-danger pill-sm" data-del-rule="${r.id}">Delete</button></td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (state.cashierTab === "ads") {
      host.innerHTML = `
        <div class="portal-grid">
          <form class="panel-card form-stack" id="form-add-ad">
            <h3>Add Advertisement</h3>
            <div><label class="field-label">Headline *</label><input class="ovo-input" name="title" required placeholder="Weekend Combo Offer" /></div>
            <div><label class="field-label">Tagline *</label><input class="ovo-input" name="tagline" required placeholder="Save 20% with code OVO20" /></div>
            <div><label class="field-label">Badge</label><input class="ovo-input" name="badge" value="PROMO" /></div>
            <div><label class="field-label">Accent Color</label><input class="ovo-input" type="color" name="accent" value="#2997ff" style="height:40px;padding:4px" /></div>
            <button class="pill-btn pill-primary pill-full" type="submit">Publish Ad</button>
          </form>
          <div class="panel-card data-table-wrap">
            <h3>Active Advertisements</h3>
            <table class="data-table">
              <thead><tr><th>Badge</th><th>Title</th><th>Tagline</th><th></th></tr></thead>
              <tbody>
                ${d.ads
                  .map(
                    (a) => `<tr><td>${esc(a.badge)}</td><td><strong>${esc(a.title)}</strong></td><td>${esc(a.tagline)}</td><td><button class="pill-btn pill-danger pill-sm" data-del-ad="${a.id}">Delete</button></td></tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (state.cashierTab === "showing") {
      host.innerHTML = `
        <div class="panel-card data-table-wrap">
          <h3>Now Showing Schedule Switcher</h3>
          <table class="data-table">
            <thead><tr><th>Code</th><th>Movie</th><th>Hall</th><th>Status</th><th>Switch</th></tr></thead>
            <tbody>
              ${d.movies
                .map(
                  (m) => `<tr>
                <td>${esc(m.code)}</td><td><strong>${esc(m.title)}</strong></td><td>Hall ${m.hall_no}</td>
                <td>${m.status === "now_showing" ? '<span style="color:var(--green)">Now Showing</span>' : '<span style="color:var(--amber)">Upcoming</span>'}</td>
                <td><button class="pill-btn pill-ghost pill-sm" data-flip-movie="${m.id}" data-status="${m.status === "now_showing" ? "upcoming" : "now_showing"}">Move to ${m.status === "now_showing" ? "Upcoming" : "Now Showing"}</button></td>
              </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
    } else if (state.cashierTab === "bills") {
      host.innerHTML = `
        <div class="panel-card data-table-wrap">
          <h3>Customer Bills &amp; Bookings</h3>
          <table class="data-table">
            <thead><tr><th>Ref</th><th>Customer</th><th>Movie</th><th>Seats</th><th>Payment</th><th>Total</th></tr></thead>
            <tbody>
              ${d.bills
                .map(
                  (b) => `<tr>
                <td><code>${esc(b.reference)}</code></td>
                <td>${esc(b.customer_name)}<div style="font-size:11px;color:var(--text-muted)">${esc(b.customer_phone)}</div></td>
                <td>${esc(b.movie_title)} (${esc(b.show_time)})</td>
                <td>${esc(b.seats.join(", "))}</td>
                <td>${esc(b.payment_method)}</td>
                <td><strong>MVR ${Number(b.total).toFixed(2)}</strong></td>
              </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
    }
  }

  /* ------------------------------------------------------------------------
     Admin Portal
     ------------------------------------------------------------------------ */
  async function loadAdminPortal() {
    try {
      state.adminData = await api("/api/admin/overview");
      const s = state.adminData.stats;
      document.getElementById("admin-kpis").innerHTML = `
        <div class="kpi-card"><span>Total Revenue</span><strong>MVR ${Number(s.revenue).toFixed(0)}</strong></div>
        <div class="kpi-card"><span>Tickets Sold</span><strong>${s.ticketsSold}</strong></div>
        <div class="kpi-card"><span>Bookings</span><strong>${s.bookings}</strong></div>
        <div class="kpi-card"><span>Movies</span><strong>${s.movies}</strong></div>
        <div class="kpi-card"><span>Staff</span><strong>${s.staff}</strong></div>
        <div class="kpi-card"><span>Customers</span><strong>${s.customers}</strong></div>
      `;
      renderAdminTab();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function renderAdminTab() {
    const d = state.adminData;
    const host = document.getElementById("admin-content");
    if (!d) return;

    if (state.adminTab === "bookings") {
      // Show all customer bookings directly in Admin Portal with seats, snacks, promo, and cancel/release control
      host.innerHTML = `
        <div class="panel-card data-table-wrap">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:16px">
            <h3 style="margin:0">All Customer Bookings</h3>
            <button type="button" class="pill-btn pill-ghost pill-sm" id="btn-refresh-admin">Refresh</button>
          </div>
          ${
            d.bookings.length
              ? `<table class="data-table">
              <thead><tr><th>Ref</th><th>Customer</th><th>Movie &amp; Hall</th><th>Seats</th><th>Snacks</th><th>Payment</th><th>Total</th><th></th></tr></thead>
              <tbody>
                ${d.bookings
                  .map(
                    (b) => `<tr>
                  <td><code>${esc(b.reference)}</code></td>
                  <td><strong>${esc(b.customer_name)}</strong><div style="font-size:11px;color:var(--text-muted)">${esc(b.customer_phone)}</div></td>
                  <td><strong>${esc(b.movie_title)}</strong><div style="font-size:11px;color:var(--text-muted)">Hall ${b.hall_no} · ${esc(b.show_time)}</div></td>
                  <td><code>${esc(b.seats.join(", "))}</code></td>
                  <td style="font-size:12px;color:var(--text-secondary)">${b.snacks.length ? b.snacks.map((s) => `${s.qty}× ${esc(s.name)}`).join(", ") : "—"}</td>
                  <td>${esc(b.payment_method)}${b.discount_code ? `<div style="font-size:11px;color:var(--green)">${esc(b.discount_code)} (-${b.discount_percent}%)</div>` : ""}</td>
                  <td><strong>MVR ${Number(b.total).toFixed(2)}</strong></td>
                  <td><button class="pill-btn pill-danger pill-sm" data-cancel-booking="${b.id}">Cancel</button></td>
                </tr>`
                  )
                  .join("")}
              </tbody>
            </table>`
              : '<p class="section-sub">No bookings recorded yet.</p>'
          }
        </div>`;
    } else if (state.adminTab === "movies") {
      host.innerHTML = `
        <div class="portal-grid">
          <form class="panel-card form-stack" id="form-admin-movie">
            <h3>Add Movie &amp; Trailer</h3>
            <div class="two-col">
              <div><label class="field-label">Code</label><input class="ovo-input" name="code" placeholder="M7" /></div>
              <div><label class="field-label">Hall #</label><input class="ovo-input" type="number" min="1" max="8" name="hall_no" value="1" /></div>
            </div>
            <div><label class="field-label">Movie Title *</label><input class="ovo-input" name="title" required placeholder="Movie title" /></div>
            <div class="two-col">
              <div><label class="field-label">Director</label><input class="ovo-input" name="director" placeholder="Director" /></div>
              <div><label class="field-label">Genre</label><input class="ovo-input" name="genre" value="Action" /></div>
            </div>
            <div class="two-col">
              <div><label class="field-label">Duration</label><input class="ovo-input" name="duration" value="2h 10m" /></div>
              <div><label class="field-label">Price (MVR)</label><input class="ovo-input" type="number" name="ticket_price" value="145" /></div>
            </div>
            <div><label class="field-label">YouTube Trailer URL or ID</label><input class="ovo-input" name="trailer" placeholder="https://youtu.be/..." /></div>
            <div><label class="field-label">Showtimes (comma-separated)</label><input class="ovo-input" name="showtimes" value="11:30, 15:00, 18:30, 21:30" /></div>
            <div><label class="field-label">Status</label>
              <select class="ovo-input" name="status"><option value="now_showing">Now Showing</option><option value="upcoming">Upcoming</option></select>
            </div>
            <div><label class="field-label">Synopsis</label><textarea class="ovo-input" name="synopsis" rows="2"></textarea></div>
            <button class="pill-btn pill-primary pill-full" type="submit">Add Movie</button>
          </form>
          <div class="panel-card data-table-wrap">
            <h3>Movie Catalogue</h3>
            <table class="data-table">
              <thead><tr><th>Code</th><th>Title</th><th>Hall</th><th>Price</th><th>Status</th><th></th></tr></thead>
              <tbody>
                ${d.movies
                  .map(
                    (m) => `<tr>
                  <td>${esc(m.code)}</td>
                  <td><strong>${esc(m.title)}</strong><div style="font-size:11px;color:var(--text-muted)">${esc(m.genre)} · ${esc(m.duration)}</div></td>
                  <td>Hall ${m.hall_no}</td>
                  <td>MVR ${Number(m.ticket_price).toFixed(0)}</td>
                  <td>${m.status === "now_showing" ? "Showing" : "Upcoming"}</td>
                  <td><button class="pill-btn pill-danger pill-sm" data-del-movie="${m.id}">Delete</button></td>
                </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`;
    } else if (state.adminTab === "staff") {
      host.innerHTML = `
        <div class="portal-grid">
          <form class="panel-card form-stack" id="form-admin-staff">
            <h3>Add Staff Account</h3>
            <div><label class="field-label">Full Name *</label><input class="ovo-input" name="name" required /></div>
            <div class="two-col">
              <div><label class="field-label">Username *</label><input class="ovo-input" name="username" required /></div>
              <div><label class="field-label">Phone</label><input class="ovo-input" name="phone" /></div>
            </div>
            <div><label class="field-label">Role *</label>
              <select class="ovo-input" name="role"><option value="cashier">Cashier</option><option value="admin">Admin</option></select>
            </div>
            <div><label class="field-label">Password (min 6) *</label><input class="ovo-input" type="password" name="password" minlength="6" required /></div>
            <button class="pill-btn pill-primary pill-full" type="submit">Create Staff</button>
          </form>
          <div class="panel-card data-table-wrap">
            <h3>Staff Directory</h3>
            <table class="data-table">
              <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Phone</th><th>Actions</th></tr></thead>
              <tbody>
                ${d.staff
                  .map(
                    (u) => `<tr>
                  <td><strong>${esc(u.name)}</strong></td>
                  <td>@${esc(u.username)}</td>
                  <td><span class="role-tag">${esc(u.role)}</span></td>
                  <td>${esc(u.phone)}</td>
                  <td style="display:flex;gap:6px">
                    <button class="pill-btn pill-ghost pill-sm" data-swap-role="${u.id}" data-role="${u.role === "admin" ? "cashier" : "admin"}">Make ${u.role === "admin" ? "Cashier" : "Admin"}</button>
                    <button class="pill-btn pill-danger pill-sm" data-del-staff="${u.id}">Remove</button>
                  </td>
                </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>`;
    } else {
      host.innerHTML = `
        <div class="panel-card data-table-wrap">
          <h3>Registered Customers</h3>
          <table class="data-table">
            <thead><tr><th>Name</th><th>Username</th><th>Email</th><th>Phone</th><th>Status</th></tr></thead>
            <tbody>
              ${d.customers
                .map(
                  (c) => `<tr>
                <td><strong>${esc(c.name)}</strong></td>
                <td>@${esc(c.username)}</td>
                <td>${esc(c.email || "—")}</td>
                <td>${esc(c.phone)}</td>
                <td>${c.is_restricted ? '<span style="color:#ff6b72">Restricted</span>' : '<span style="color:var(--green)">Active</span>'}</td>
              </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>`;
    }
  }

  /* ------------------------------------------------------------------------
     Modal Controls
     ------------------------------------------------------------------------ */
  function openModal(id) {
    document.getElementById(id).hidden = false;
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = true;
    if (id === "trailer-modal") {
      document.getElementById("trailer-frame-wrap").innerHTML = "";
    }
  }

  /* ------------------------------------------------------------------------
     Global Event Delegation
     ------------------------------------------------------------------------ */
  document.addEventListener("click", async (e) => {
    const viewBtn = e.target.closest("[data-view], [data-view-link]");
    if (viewBtn) {
      e.preventDefault();
      switchView(viewBtn.dataset.view || viewBtn.dataset.viewLink);
      return;
    }

    const closeBtn = e.target.closest("[data-close-modal]");
    if (closeBtn) {
      closeModal(closeBtn.dataset.closeModal);
      return;
    }

    if (e.target.classList.contains("modal-backdrop")) {
      closeModal(e.target.id);
      return;
    }

    const trailerBtn = e.target.closest("[data-watch-trailer]");
    if (trailerBtn) {
      openTrailer(trailerBtn.dataset.watchTrailer);
      return;
    }

    const bookBtn = e.target.closest("[data-book-movie]");
    if (bookBtn) {
      openBooking(bookBtn.dataset.bookMovie, bookBtn.dataset.showtime || null);
      return;
    }

    const showtimePick = e.target.closest("[data-pick-showtime]");
    if (showtimePick) {
      const id = Number(showtimePick.dataset.pickShowtime);
      state.booking.showtime = state.booking.movie.showtimes.find((s) => s.id === id);
      renderBookingShowtimes();
      await loadShowtimeSeats(id);
      return;
    }

    const seatBtn = e.target.closest("[data-seat]");
    if (seatBtn && !seatBtn.disabled) {
      const code = seatBtn.dataset.seat;
      const idx = state.booking.selectedSeats.indexOf(code);
      const maxSeats = Number(state.home.settings?.max_seats_per_booking || 6);
      if (idx >= 0) {
        state.booking.selectedSeats.splice(idx, 1);
      } else {
        if (state.booking.selectedSeats.length >= maxSeats) {
          toast(`Maximum ${maxSeats} seats per booking.`, "error");
          return;
        }
        state.booking.selectedSeats.push(code);
      }
      renderSeatGrid();
      renderPriceBreakdown();
      return;
    }

    const snackBtn = e.target.closest("[data-snack-delta]");
    if (snackBtn) {
      const id = Number(snackBtn.dataset.snackId);
      const delta = Number(snackBtn.dataset.snackDelta);
      const next = Math.max(0, Math.min(10, (state.booking.snacks[id] || 0) + delta));
      state.booking.snacks[id] = next;
      renderBookingSnacks();
      renderPriceBreakdown();
      return;
    }

    const authTab = e.target.closest("[data-authmode]");
    if (authTab) {
      const mode = authTab.dataset.authmode;
      document
        .querySelectorAll("#auth-mode-tabs .seg-btn")
        .forEach((b) => b.classList.toggle("active", b === authTab));
      document.getElementById("login-form").hidden = mode !== "login";
      document.getElementById("register-form").hidden = mode !== "register";
      return;
    }

    const demoBtn = e.target.closest("[data-demo]");
    if (demoBtn) {
      const creds = {
        admin: ["admin", "Admin@2026"],
        cashier: ["cashier", "Cashier@2026"],
        customer: ["customer", "Customer@2026"],
      }[demoBtn.dataset.demo];
      document.getElementById("login-id").value = creds[0];
      document.getElementById("login-pw").value = creds[1];
      return;
    }

    const cTab = e.target.closest("[data-ctab]");
    if (cTab) {
      state.cashierTab = cTab.dataset.ctab;
      document
        .querySelectorAll("#cashier-tabs .seg-btn")
        .forEach((b) => b.classList.toggle("active", b === cTab));
      renderCashierTab();
      return;
    }

    const aTab = e.target.closest("[data-atab]");
    if (aTab) {
      state.adminTab = aTab.dataset.atab;
      document
        .querySelectorAll("#admin-tabs .seg-btn")
        .forEach((b) => b.classList.toggle("active", b === aTab));
      renderAdminTab();
      return;
    }

    // Cashier & Admin table actions
    try {
      if (e.target.closest("[data-toggle-menu]")) {
        const b = e.target.closest("[data-toggle-menu]");
        await api(`/api/cashier/menu/${b.dataset.toggleMenu}`, {
          method: "PATCH",
          body: JSON.stringify({ in_stock: b.dataset.stock === "1" }),
        });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Menu stock updated.");
      } else if (e.target.closest("[data-del-menu]")) {
        await api(`/api/cashier/menu/${e.target.closest("[data-del-menu]").dataset.delMenu}`, {
          method: "DELETE",
        });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Menu item removed.");
      } else if (e.target.closest("[data-restrict-user]")) {
        const b = e.target.closest("[data-restrict-user]");
        await api(`/api/cashier/customers/${b.dataset.restrictUser}/restrict`, {
          method: "PATCH",
          body: JSON.stringify({
            is_restricted: b.dataset.next === "1",
            restriction_note:
              b.dataset.next === "1" ? "Booking restricted by cashier." : "",
          }),
        });
        await loadCashierPortal();
        toast("Customer restriction updated.");
      } else if (e.target.closest("[data-del-rule]")) {
        await api(`/api/cashier/rules/${e.target.closest("[data-del-rule]").dataset.delRule}`, {
          method: "DELETE",
        });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Rule removed.");
      } else if (e.target.closest("[data-del-ad]")) {
        await api(`/api/cashier/ads/${e.target.closest("[data-del-ad]").dataset.delAd}`, {
          method: "DELETE",
        });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Advertisement removed.");
      } else if (e.target.closest("[data-flip-movie]")) {
        const b = e.target.closest("[data-flip-movie]");
        await api(`/api/cashier/movies/${b.dataset.flipMovie}/status`, {
          method: "PATCH",
          body: JSON.stringify({ status: b.dataset.status }),
        });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Movie schedule updated.");
      } else if (e.target.closest("[data-del-movie]")) {
        await api(`/api/admin/movies/${e.target.closest("[data-del-movie]").dataset.delMovie}`, {
          method: "DELETE",
        });
        await Promise.all([loadAdminPortal(), loadHome()]);
        toast("Movie deleted.");
      } else if (e.target.closest("[data-swap-role]")) {
        const b = e.target.closest("[data-swap-role]");
        await api(`/api/admin/staff/${b.dataset.swapRole}`, {
          method: "PUT",
          body: JSON.stringify({ role: b.dataset.role }),
        });
        await loadAdminPortal();
        toast("Staff role updated.");
      } else if (e.target.closest("#btn-refresh-admin")) {
        await loadAdminPortal();
        toast("Bookings refreshed.");
      } else if (e.target.closest("[data-cancel-booking]")) {
        await api(`/api/admin/bookings/${e.target.closest("[data-cancel-booking]").dataset.cancelBooking}`, {
          method: "DELETE",
        });
        await loadAdminPortal();
        toast("Booking cancelled and seats released.");
      } else if (e.target.closest("[data-del-staff]")) {
        await api(`/api/admin/staff/${e.target.closest("[data-del-staff]").dataset.delStaff}`, {
          method: "DELETE",
        });
        await loadAdminPortal();
        toast("Staff member removed.");
      }
    } catch (err) {
      toast(err.message, "error");
    }
  });

  /* ------------------------------------------------------------------------
     Form Submissions
     ------------------------------------------------------------------------ */
  document.getElementById("btn-apply-discount").addEventListener("click", async () => {
    const code = document.getElementById("discount-input").value.trim();
    const out = document.getElementById("discount-status");
    const res = await api("/api/discounts/validate", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
    if (res.valid) {
      state.booking.discountCode = res.code;
      state.booking.discountPercent = res.percent;
      out.style.color = "var(--green)";
      out.textContent = `Applied ${res.code} (${res.percent}% off tickets)`;
    } else {
      state.booking.discountCode = "";
      state.booking.discountPercent = 0;
      out.style.color = "#ff6b72";
      out.textContent = "Invalid promo code";
    }
    renderPriceBreakdown();
  });

  document.getElementById("booking-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.booking.selectedSeats.length) {
      toast("Please select at least one seat.", "error");
      return;
    }

    const snacks = Object.entries(state.booking.snacks)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => ({ id: Number(id), qty }));

    try {
      const { booking } = await api("/api/bookings", {
        method: "POST",
        body: JSON.stringify({
          showtimeId: state.booking.showtime.id,
          seats: state.booking.selectedSeats,
          snacks,
          discountCode: state.booking.discountCode,
          customerName: document.getElementById("book-name").value.trim(),
          customerPhone: document.getElementById("book-phone").value.trim(),
          paymentMethod: document.getElementById("book-payment").value,
        }),
      });

      document.getElementById("booking-stage-body").hidden = true;
      const successEl = document.getElementById("booking-success-body");
      successEl.hidden = false;
      successEl.innerHTML = `
        <div class="ticket-pass">
          <div class="lottie-slot lottie-check" data-lottie="/animations/ticket-confirmed.json" data-lottie-loop="false"></div>
          <span class="ticket-ref">${esc(booking.reference)}</span>
          <h3 style="margin:0 0 6px;font-size:24px">${esc(booking.movie_title)}</h3>
          <p style="margin:0;color:var(--text-secondary)">Hall ${booking.hall_no} · Showtime ${esc(booking.show_time)}</p>
          <div class="ticket-grid">
            <div><span>Seats</span><strong>${esc(booking.seats.join(", "))}</strong></div>
            <div><span>Guest</span><strong>${esc(booking.customer_name)}</strong></div>
            <div><span>Payment</span><strong>${esc(booking.payment_method)}</strong></div>
            <div><span>Total</span><strong>MVR ${Number(booking.total).toFixed(2)}</strong></div>
          </div>
          <button type="button" class="pill-btn pill-primary pill-full" data-close-modal="booking-modal">Done</button>
        </div>`;
      initLotties(successEl);
      toast(`Booking confirmed: ${booking.reference}`);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { user } = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({
          identifier: document.getElementById("login-id").value,
          password: document.getElementById("login-pw").value,
        }),
      });
      state.user = user;
      renderAuthBar();
      closeModal("auth-modal");
      toast(`Welcome back, ${user.name}!`);
      if (user.role === "admin") switchView("admin");
      else if (user.role === "cashier") switchView("cashier");
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.getElementById("register-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const { user } = await api("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({
          name: document.getElementById("reg-name").value,
          phone: document.getElementById("reg-phone").value,
          username: document.getElementById("reg-username").value,
          email: document.getElementById("reg-email").value,
          password: document.getElementById("reg-pw").value,
        }),
      });
      state.user = user;
      renderAuthBar();
      closeModal("auth-modal");
      toast(`Account created! Welcome, ${user.name}.`);
    } catch (err) {
      toast(err.message, "error");
    }
  });

  // Dynamic portal forms delegation
  document.addEventListener("submit", async (e) => {
    const id = e.target.id;
    if (
      ![
        "form-add-menu",
        "form-cashier-settings",
        "form-add-rule",
        "form-add-ad",
        "form-admin-movie",
        "form-admin-staff",
      ].includes(id)
    ) {
      return;
    }
    e.preventDefault();
    const payload = Object.fromEntries(new FormData(e.target));

    try {
      if (id === "form-add-menu") {
        await api("/api/cashier/menu", { method: "POST", body: JSON.stringify(payload) });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Concession item added.");
      } else if (id === "form-cashier-settings") {
        await api("/api/cashier/settings", { method: "PUT", body: JSON.stringify(payload) });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Cinema settings saved.");
      } else if (id === "form-add-rule") {
        await api("/api/cashier/rules", { method: "POST", body: JSON.stringify(payload) });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Rule published.");
      } else if (id === "form-add-ad") {
        await api("/api/cashier/ads", { method: "POST", body: JSON.stringify(payload) });
        await Promise.all([loadCashierPortal(), loadHome()]);
        toast("Advertisement published.");
      } else if (id === "form-admin-movie") {
        await api("/api/admin/movies", { method: "POST", body: JSON.stringify(payload) });
        await Promise.all([loadAdminPortal(), loadHome()]);
        toast("Movie & showtimes added.");
      } else if (id === "form-admin-staff") {
        await api("/api/admin/staff", { method: "POST", body: JSON.stringify(payload) });
        await loadAdminPortal();
        toast("Staff account created.");
      }
    } catch (err) {
      toast(err.message, "error");
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      ["booking-modal", "trailer-modal", "auth-modal"].forEach(closeModal);
    }
  });

  /* ------------------------------------------------------------------------
     Boot
     ------------------------------------------------------------------------ */
  (async function boot() {
    const me = await api("/api/auth/me").catch(() => ({ user: null }));
    state.user = me.user;
    renderAuthBar();
    await loadHome();
    initLotties();
  })();
})();
