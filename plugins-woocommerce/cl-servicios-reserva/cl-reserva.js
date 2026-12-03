jQuery(function ($) {
  if (typeof CLSR === "undefined") return;

  const daysAllowed = (CLSR.daysAllowed || "1,2,3,4,5,6,7")
    .split(",")
    .map((x) => parseInt(x.trim(), 10))
    .filter((n) => Number.isFinite(n));

  const allowSameDay = !!CLSR.allowSameDay;
  const minDays = Math.max(0, parseInt(CLSR.minDays || 0, 10));
  const roundTo = Math.max(1, parseInt(CLSR.roundTo || 1000, 10));

  const $date = $("#clsr_date");
  const $dateErr = $("#clsr_date_error");
  const $total = $("#clsr_total");
  const $payNow = $("#clsr_pay_now");
  const $slotStatus = $("#clsr_slot_status");

  // Min date rule
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const minDate = new Date(today.getTime());
  minDate.setDate(minDate.getDate() + minDays);

  // If same-day not allowed and minDays=0, push to tomorrow
  if (!allowSameDay && minDays === 0) {
    minDate.setDate(minDate.getDate() + 1);
  }

  $date.attr("min", toYMD(minDate));

  // Disable disallowed weekdays by validation (HTML date can't disable days, so we validate on change)
  $date.on("change", function () {
    const val = $(this).val();
    if (!val) return;

    const d = parseYMD(val);
    if (!d) return;

    const weekday = jsWeekdayToPhpN(d); // 1..7
    const okDay = daysAllowed.includes(weekday);

    if (!okDay) {
      $(this).val("");
      $dateErr.text("Ese día no está disponible. Elige otro.").show();
    } else {
      $dateErr.hide();
      checkAvailability();
    }
  });

  $('input[name="clsr_slot"]').on("change", checkAvailability);

  async function checkAvailability() {
    const date = $date.val();
    const slot = $('input[name="clsr_slot"]:checked').val();
    if (!date || !slot || !CLSR.availabilityUrl) return;
    $slotStatus.css("color", "#666").text("Consultando cupos…");
    try {
      const url = new URL(CLSR.availabilityUrl, window.location.origin);
      url.searchParams.set("date", date);
      url.searchParams.set("slot", slot);
      const response = await fetch(url.toString(), { headers: { Accept: "application/json" } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "No se pudo consultar la disponibilidad.");
      if (data.available) {
        $slotStatus.css("color", "#267326").text(`${data.remaining} cupo(s) disponible(s).`);
      } else {
        $slotStatus.css("color", "#b00").text("Este turno está lleno. Elige otro.");
      }
    } catch (error) {
      $slotStatus.css("color", "#b00").text(error.message || "No se pudo consultar la disponibilidad.");
    }
  }

  // Calculate live totals
  function roundUp(amount) {
    return Math.ceil(amount / roundTo) * roundTo;
  }

  function parseMoneyFromWooPrice(text) {
    // Very simple parser: keep digits
    const digits = (text || "").toString().replace(/[^\d]/g, "");
    return digits ? parseInt(digits, 10) : 0;
  }

  function calculateServiceTotal() {
    // Base price: take displayed price from product summary as fallback
    // We'll compute based on selected inputs prices (data-price). Base isn't available here reliably,
    // but Woo price is already shown in summary initially, so we read it.
    const localizedBase = parseFloat(CLSR.basePrice || 0);
    const base = Number.isFinite(localizedBase) && localizedBase > 0
      ? localizedBase
      : parseMoneyFromWooPrice($total.text());

    let addons = 0;
    $(".clsr-wrap input[type=radio]:checked, .clsr-wrap input[type=checkbox]:checked").each(function () {
      const p = parseFloat($(this).data("price") || 0);
      addons += isFinite(p) ? p : 0;
    });

    return base + addons;
  }

  function updateSummary() {
    const total = calculateServiceTotal();
    const payChoice = $('input[name="clsr_pay_choice"]:checked').val() || "deposit";
    const depositPct = Math.max(1, Math.min(100, parseInt(CLSR.depositPct || 50, 10)));

    let payNow = 0;
    if (payChoice === "full") {
      payNow = roundUp(total);
    } else {
      payNow = roundUp((total * depositPct) / 100.0);
    }

    $total.text(formatCOP(total));
    $payNow.text(formatCOP(payNow));
  }

  function formatCOP(n) {
    // Simple thousands format without depending on locales
    const s = Math.round(n).toString();
    return (CLSR.currencySymbol || "$") + s.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function toYMD(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function parseYMD(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) return null;
    const d = new Date(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10));
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function jsWeekdayToPhpN(d) {
    // JS: 0 Sun .. 6 Sat
    // PHP N: 1 Mon .. 7 Sun
    const js = d.getDay();
    return js === 0 ? 7 : js;
  }

  // Required group validation (client-side)
  function validateRequiredGroups() {
    let ok = true;
    $(".clsr-group").each(function () {
      const required = $(this).data("required") === 1 || $(this).data("required") === "1";
      if (!required) return;

      const hasChecked = $(this).find('input[type="radio"]:checked, input[type="checkbox"]:checked').length > 0;
      if (!hasChecked) {
        ok = false;
        $(this).find(".clsr-group-error").show();
      } else {
        $(this).find(".clsr-group-error").hide();
      }
    });
    return ok;
  }

  $(".clsr-wrap").on("change", "input", function () {
    // hide errors on interaction
    $(this).closest(".clsr-group").find(".clsr-group-error").hide();
    $dateErr.hide();
    updateSummary();
  });

  // Initial summary
  updateSummary();

  // Block add-to-cart if required missing
  $("form.cart").on("submit", function (e) {
    let ok = true;

    if (!$date.val()) {
      ok = false;
      $dateErr.text(CLSR.messages.chooseDate || "Debes seleccionar la fecha.").show();
    }

    if (!validateRequiredGroups()) ok = false;

    if (!ok) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  });
});
