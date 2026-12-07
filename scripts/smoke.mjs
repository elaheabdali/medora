/**
 * Medora production smoke (Phase 8).
 *
 * Exercises the live production server end to end over HTTP: public
 * pages + security headers, OTP login for all four roles, booking
 * (including the 409 duplicate), mock payment + refund, reschedule
 * rules, tenant isolation, the visit room, admin billing, SSE
 * delivery and the OTP rate limit. Run against a memory-mode server
 * and again against a DATABASE_URL server (Neon) — the same script,
 * the same expectations.
 *
 * Usage:
 *   node scripts/smoke.mjs http://localhost:3102
 *
 * Exit code 0 = every check passed. Prints one line per check.
 */
const base = process.argv[2] ?? "http://localhost:3000";

let passed = 0;
let failed = 0;
const failures = [];

function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`PASS ${name}`);
  } else {
    failed += 1;
    failures.push(name);
    console.log(`FAIL ${name} ${detail}`);
  }
}

const jars = new Map(); // role -> cookie header

function cookieFor(role) {
  return jars.get(role) ?? "";
}

async function req(path, { role, method = "GET", body, redirect = "follow" } = {}) {
  const headers = {};
  if (cookieFor(role)) headers.cookie = cookieFor(role);
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect,
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie && role) {
    const session = setCookie.split(";")[0];
    jars.set(role, session);
  }
  return res;
}

async function json(res) {
  return res.json().catch(() => null);
}

async function loginAs(role, phone) {
  const otpRes = await req("/api/auth/request-otp", { method: "POST", body: { phone } });
  const otpData = await json(otpRes);
  check(`otp request (${role}) -> 200 + demo code`, otpRes.status === 200 && Boolean(otpData?.demoCode), `status=${otpRes.status}`);
  const verifyRes = await req("/api/auth/verify-otp", {
    role,
    method: "POST",
    body: { phone, code: otpData.demoCode },
  });
  check(`otp verify (${role}) -> 200 + session`, verifyRes.status === 200 && Boolean(cookieFor(role)), `status=${verifyRes.status}`);
}

async function main() {
  // ---- Public pages + security headers ----
  const home = await req("/fa");
  const homeText = await home.text();
  check("GET /fa -> 200 + brand", home.status === 200 && homeText.includes("مدورا"), `status=${home.status}`);
  check("headers: X-Frame-Options DENY", home.headers.get("x-frame-options") === "DENY", home.headers.get("x-frame-options") ?? "");
  check("headers: nosniff", home.headers.get("x-content-type-options") === "nosniff");
  check("headers: CSP default-src 'self'", (home.headers.get("content-security-policy") ?? "").includes("default-src 'self'"));
  check("headers: CSP frame-ancestors 'none'", (home.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"));
  check("headers: Referrer-Policy", (home.headers.get("referrer-policy") ?? "").includes("strict-origin-when-cross-origin"));
  check("headers: Permissions-Policy camera=(self)", (home.headers.get("permissions-policy") ?? "").includes("camera=(self)"));
  check("headers: HSTS", (home.headers.get("strict-transport-security") ?? "").includes("max-age=63072000"));

  const doctors = await req("/fa/doctors");
  const doctorsText = await doctors.text();
  check("GET /fa/doctors -> 200 + Dr. Sara", doctors.status === 200 && doctorsText.includes("دکتر سارا محمدی"), `status=${doctors.status}`);

  const robots = await req("/robots.txt");
  check("GET /robots.txt -> 200 + sitemap", robots.status === 200 && (await robots.text()).includes("sitemap.xml"));
  const sitemap = await req("/sitemap.xml");
  const sitemapText = await sitemap.text();
  check("GET /sitemap.xml -> 200 + 38 URLs", sitemap.status === 200 && (sitemapText.match(/<loc>/g) ?? []).length === 38, `locs=${(sitemapText.match(/<loc>/g) ?? []).length}`);

  const terms = await req("/fa/terms");
  check("GET /fa/terms -> 200 + demo disclaimer", terms.status === 200 && (await terms.text()).includes("نمایشی"));
  const privacy = await req("/en/privacy");
  check("GET /en/privacy -> 200", privacy.status === 200 && (await privacy.text()).includes("Privacy Policy"));

  const missing = await req("/fa/no-such-page-xyz");
  check("GET /fa/no-such-page -> 404 branded", missing.status === 404 && (await missing.text()).includes("صفحه پیدا نشد"), `status=${missing.status}`);

  const apiHeaders = await req("/api/doctors/dr-sara-mohammadi/slots?date=2027-01-01");
  check("headers on API response", apiHeaders.headers.get("x-frame-options") === "DENY");

  // ---- Auth ----
  await loginAs("patient", "09120000001");
  const badCode = await req("/api/auth/verify-otp", { method: "POST", body: { phone: "09120000001", code: "00000" } });
  check("wrong OTP code -> 401", badCode.status === 401, `status=${badCode.status}`);
  const unknown = await req("/api/auth/request-otp", { method: "POST", body: { phone: "09120000009" } });
  check("unknown phone -> 404 unknown_user", unknown.status === 404, `status=${unknown.status}`);
  const anon = await req("/api/appointments");
  check("anonymous appointments -> 401", anon.status === 401, `status=${anon.status}`);

  // ---- Booking ----
  const availability = await req("/api/doctors/dr-sara-mohammadi/availability?days=14", { role: "patient" });
  const availData = await json(availability);
  const target = availData?.days?.find((d) => d.free > 0);
  check("availability has a free day", Boolean(target));
  const slotsRes = await req(`/api/doctors/dr-sara-mohammadi/slots?date=${target.dateKey}`, { role: "patient" });
  const slotsData = await json(slotsRes);
  const slot = slotsData?.slots?.find((s) => s.available);
  check("slots list has a free slot", Boolean(slot));

  const bookRes = await req("/api/appointments", {
    role: "patient",
    method: "POST",
    body: { doctorId: "dr-sara-mohammadi", date: target.dateKey, time: slot.time, visitType: "online" },
  });
  const booked = await json(bookRes);
  check("book online -> 201", bookRes.status === 201 && Boolean(booked?.appointment?.id), `status=${bookRes.status}`);
  const apptId = booked.appointment.id;
  check("booked fee is the snapshotted 350000", booked.appointment.feeToman === 350000, `fee=${booked.appointment.feeToman}`);

  const dupRes = await req("/api/appointments", {
    role: "patient",
    method: "POST",
    body: { doctorId: "dr-sara-mohammadi", date: target.dateKey, time: slot.time, visitType: "online" },
  });
  check("duplicate booking -> 409 slot_taken", dupRes.status === 409 && (await json(dupRes))?.error === "slot_taken", `status=${dupRes.status}`);

  const mineRes = await req("/api/appointments", { role: "patient" });
  const mine = await json(mineRes);
  check("my appointments include the booking", mine?.appointments?.some((a) => a.id === apptId) ?? false);

  // Reschedule rules: book a second appointment, move it onto the taken slot -> 409, original intact.
  const slot2 = slotsData.slots.find((s) => s.available && s.time !== slot.time);
  let secondId = null;
  let secondDate = target.dateKey;
  let secondTime = slot2?.time;
  if (!slot2) {
    const target2 = availData.days.find((d) => d.free > 0 && d.dateKey !== target.dateKey);
    const slots2 = await json(await req(`/api/doctors/dr-sara-mohammadi/slots?date=${target2.dateKey}`, { role: "patient" }));
    secondDate = target2.dateKey;
    secondTime = slots2.slots.find((s) => s.available).time;
  }
  const book2 = await req("/api/appointments", {
    role: "patient",
    method: "POST",
    body: { doctorId: "dr-sara-mohammadi", date: secondDate, time: secondTime, visitType: "in-person" },
  });
  const booked2 = await json(book2);
  secondId = booked2?.appointment?.id;
  check("second booking -> 201", book2.status === 201 && Boolean(secondId), `status=${book2.status}`);
  const badMove = await req(`/api/appointments/${secondId}/reschedule`, {
    role: "patient",
    method: "POST",
    body: { date: target.dateKey, time: slot.time },
  });
  check("reschedule onto taken slot -> 409", badMove.status === 409, `status=${badMove.status}`);
  const mineAfter = await json(await req("/api/appointments", { role: "patient" }));
  const secondStill = mineAfter?.appointments?.find((a) => a.id === secondId);
  check("failed reschedule leaves original intact", secondStill?.date === secondDate && secondStill?.time === secondTime);

  // ---- Payment (mock) + refund ----
  const payRes = await req(`/api/payments/appointments/${apptId}`, { role: "patient", method: "POST", body: { locale: "fa" } });
  const payData = await json(payRes);
  check("initiate payment -> 200 + mock payUrl", payRes.status === 200 && (payData?.payUrl ?? "").includes("/pay/"), `status=${payRes.status}`);
  const decision = await req("/api/payments/mock-decision", {
    role: "patient",
    method: "POST",
    body: { authority: payData.authority, outcome: "success" },
  });
  const decisionData = await json(decision);
  check("mock decision -> callback URL", decision.status === 200 && Boolean(decisionData?.callbackUrl), `status=${decision.status}`);
  const callback = await req(decisionData.callbackUrl, { role: "patient", redirect: "manual" });
  check("callback -> redirect to patient panel success", [301, 302, 303, 307, 308].includes(callback.status) && (callback.headers.get("location") ?? "").includes("payment=success"), `status=${callback.status} loc=${callback.headers.get("location")}`);
  const afterPay = await json(await req("/api/appointments", { role: "patient" }));
  check("appointment is paid after callback", afterPay?.appointments?.find((a) => a.id === apptId)?.paymentStatus === "paid");

  const cancelRes = await req(`/api/appointments/${apptId}/cancel`, { role: "patient", method: "POST" });
  const cancelData = await json(cancelRes);
  check("cancel paid -> 200 + refunded", cancelRes.status === 200 && cancelData?.paymentStatus === "refunded" && cancelData?.refunded === true, `status=${cancelRes.status} ${JSON.stringify(cancelData)}`);

  // ---- Patient record / documents / notifications ----
  const record = await req("/api/patient/record", { role: "patient" });
  const recordData = await json(record);
  check("record has the 2 seeded completed visits", record.status === 200 && (recordData?.visits?.length ?? 0) >= 2, `visits=${recordData?.visits?.length}`);
  const rx = recordData?.visits?.find((v) => v.prescription);
  check("record carries a prescription", Boolean(rx?.prescription));

  // SSE: first frame arrives on connect.
  {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const stream = await fetch(`${base}/api/patient/notifications/stream`, {
        headers: { cookie: cookieFor("patient") },
        signal: controller.signal,
      });
      const reader = stream.body.getReader();
      const { value } = await reader.read();
      const text = new TextDecoder().decode(value);
      check("notifications SSE delivers an init frame", text.includes("data:"), text.slice(0, 80));
      reader.cancel();
    } catch {
      check("notifications SSE delivers an init frame", false, "no frame in 8s");
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- Staff / tenant isolation ----
  await loginAs("secretary", "09120000003");
  const queue = await req("/api/clinic/queue", { role: "secretary" });
  const queueData = await json(queue);
  check("secretary queue -> 200, own clinic only", queue.status === 200 && (queueData?.appointments ?? []).every((a) => a.clinicId === "pars-clinic"), `status=${queue.status}`);
  const foreignCheckin = await req("/api/clinic/appointments/appt-seed-history-2/check-in", { role: "secretary", method: "POST" });
  check("secretary check-in on Sina appt -> 403", foreignCheckin.status === 403 && (await json(foreignCheckin))?.error === "tenant_access_denied", `status=${foreignCheckin.status}`);
  const sub = await req("/api/clinic/subscription", { role: "secretary" });
  const subData = await json(sub);
  check("subscription overview -> Pars on Clinic plan", sub.status === 200 && subData?.subscription?.planId === "clinic", `status=${sub.status} plan=${subData?.subscription?.planId}`);

  await loginAs("doctor", "09120000002");
  const dQueue = await req("/api/doctor/queue", { role: "doctor" });
  check("doctor queue -> 200", dQueue.status === 200, `status=${dQueue.status}`);
  const dPatients = await req("/api/doctor/patients", { role: "doctor" });
  check("doctor patients -> 200", dPatients.status === 200, `status=${dPatients.status}`);

  await loginAs("admin", "09120000004");
  const billing = await req("/api/admin/billing", { role: "admin" });
  const billingData = await json(billing);
  check("admin billing -> 200 + 3 clinics", billing.status === 200 && (billingData?.clinics?.length ?? 0) === 3, `status=${billing.status}`);

  // Cross-role: the patient cannot open the admin billing API.
  const billingAsPatient = await req("/api/admin/billing", { role: "patient" });
  check("patient on admin billing -> 403", billingAsPatient.status === 403, `status=${billingAsPatient.status}`);

  // ---- Visit room (seeded imminent visit) ----
  const roomGet = await req("/api/visits/appt-seed-visit", { role: "patient" });
  check("visit room GET (patient) -> 200", roomGet.status === 200, `status=${roomGet.status}`);
  const joinP = await req("/api/visits/appt-seed-visit/join", { role: "patient", method: "POST" });
  const joinPData = await json(joinP);
  check("patient joins room -> waiting", joinP.status === 200 && joinPData?.room?.status === "waiting", `status=${joinP.status} ${joinPData?.room?.status}`);
  const joinD = await req("/api/visits/appt-seed-visit/join", { role: "doctor", method: "POST" });
  const joinDData = await json(joinD);
  check("doctor joins room -> live", joinD.status === 200 && joinDData?.room?.status === "live", `status=${joinD.status} ${joinDData?.room?.status}`);
  const msg = await req("/api/visits/appt-seed-visit/messages", {
    role: "patient",
    method: "POST",
    body: { text: "smoke test hello" },
  });
  check("chat message -> 201", msg.status === 201, `status=${msg.status}`);
  const summary = await req("/api/visits/appt-seed-visit/summary", { role: "patient" });
  const summaryData = await json(summary);
  check("visit summary shows the message", summary.status === 200 && (summaryData?.messages ?? []).some((m) => m.text === "smoke test hello"), `status=${summary.status}`);
  const end = await req("/api/visits/appt-seed-visit/end", { role: "doctor", method: "POST" });
  check("doctor ends room -> 200 ended", end.status === 200 && (await json(end))?.room?.status === "ended", `status=${end.status}`);
  const summaryAfter = await json(await req("/api/visits/appt-seed-visit/summary", { role: "patient" }));
  check("summary after end has a duration", summaryAfter?.status === "ended" && typeof summaryAfter?.durationMs === "number");

  // ---- Rate limit (last: it exhausts the per-IP OTP budget) ----
  let saw429 = false;
  let retryAfter = null;
  for (let i = 0; i < 8 && !saw429; i += 1) {
    const r = await req("/api/auth/request-otp", { method: "POST", body: { phone: "09120000001" } });
    if (r.status === 429) {
      saw429 = true;
      retryAfter = r.headers.get("retry-after");
    }
  }
  check("OTP request flood -> 429 with Retry-After", saw429 && retryAfter !== null, `retryAfter=${retryAfter}`);

  console.log(`\nSMOKE: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log(`Failures: ${failures.join(", ")}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error("SMOKE CRASH:", error);
  process.exit(1);
});
