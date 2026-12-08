import "./AuthPages.css";
import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useLocation } from "react-router-dom";
import {
  ShieldCheck, LockKeyhole, User, EyeOff, Eye,
  ReceiptText, Boxes, UsersRound, ChartNoAxesColumnIncreasing, CheckCircle2,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useAuth } from "../../core/auth/AuthProvider";
import { request } from "../../core/api/client";
import { Nav } from "../../shared/layouts/OwnerShell";

export function TotpSetup() {
  const [username, setUsername] = useState("admin2026");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [setupToken, setSetupToken] = useState("");
  const [destination, setDestination] = useState("");
  const [uri, setUri] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function sendOtp(e) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      const data = await request("/auth/setup-email/start", {
        method: "POST",
        publicRequest: true,
        body: JSON.stringify({ username, password }),
      });
      setChallengeId(data.challengeId); setDestination(data.destination || "your owner email");
      setSetupToken(""); setUri(""); setCode("");
    } catch (e2) { setError(e2.message); }
    finally { setBusy(false); }
  }

  async function verifyOtp(e) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      const data = await request("/auth/setup-email/verify", {
        method: "POST",
        publicRequest: true,
        body: JSON.stringify({ challengeId, code }),
      });
      setSetupToken(data.setupToken);
      const qrData = await request("/auth/setup-uri", {
        publicRequest: true,
        headers: { "X-Setup-Token": data.setupToken },
      });
      setUri(qrData.otpauthUri);
    } catch (e2) { setError(e2.message); }
    finally { setBusy(false); }
  }

  return (
    <>
      <Nav active="login" />
      <div className="setup-screen">
        <div className="setup-card">
          <span className="eyebrow">FIRST-TIME OWNER SECURITY SETUP</span>
          <h2>Verify your owner email</h2>
          <p>Before generating the Google Authenticator setup QR, verify the owner mailbox. The one-time code is sent to the configured owner email address.</p>
          {!challengeId ? (
            <form onSubmit={sendOtp}>
              <label>Admin username</label><input value={username} onChange={e=>setUsername(e.target.value)} required autoComplete="username" />
              <label>Admin password</label><input type="password" value={password} onChange={e=>setPassword(e.target.value)} required autoComplete="current-password" />
              <button className="primary full" disabled={busy}>{busy ? "Sending OTP…" : "Send email OTP"}</button>
            </form>
          ) : !uri ? (
            <form onSubmit={verifyOtp}>
              <p className="success">OTP sent to {destination}. It expires in 5 minutes.</p>
              <label>Email verification code</label>
              <input inputMode="numeric" autoComplete="one-time-code" maxLength="6" value={code} onChange={e=>setCode(e.target.value.replace(/\D/g,"").slice(0,6))} required />
              <button className="primary full" disabled={busy || code.length!==6}>{busy ? "Verifying…" : "Verify OTP and continue"}</button>
              <button type="button" className="secondary full" onClick={()=>{setChallengeId("");setCode("");setError("");}}>Start again</button>
            </form>
          ) : (
            <div className="qr-box">
              <QRCodeSVG value={uri} size={220} />
              <b>Email verified. Scan using Google Authenticator.</b>
              <p>Keep this QR private. The configured TOTP_SECRET in backend/.env must match this setup URI before owner login can use authenticator codes.</p>
              <code>{uri}</code>
            </div>
          )}
          {error && <p className="error">{error}</p>}
          <Link className="link-button" to="/login">Return to login</Link>
        </div>
      </div>
    </>
  );
}

export function Login() {
  const { begin, verify, isAdmin } = useAuth();

  const nav = useNavigate();
  const location = useLocation();

  const [username, setUsername] = useState("");

  const [password, setPassword] = useState("");

  const [code, setCode] = useState("");

  const [showPassword, setShowPassword] = useState(false);

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submitInProgressRef = useRef(false);
  const sessionExpiredMessage = location.state?.sessionExpiredMessage || "";

  if (isAdmin) return <NavigateHome />;

  async function submit(e) {
    e.preventDefault();

    // Ignore rapid duplicate clicks/Enter presses while a login request is
    // already running. The ref locks synchronously before React re-renders.
    if (submitInProgressRef.current || code.length !== 6) return;
    submitInProgressRef.current = true;
    setError("");
    setBusy(true);

    try {
      const challenge = await begin(username.trim(), password);
      await verify(code, challenge.challengeId);

      const from = location.state?.from;
      const destination = from
        ? `${from.pathname || "/"}${from.search || ""}${from.hash || ""}`
        : "/";
      nav(destination, { replace: true });
    } catch (x) {
      setError(x?.message || "Login could not be completed. Please try again.");
    } finally {
      submitInProgressRef.current = false;
      setBusy(false);
    }
  }

  function reset() {
    setUsername("admin2026");

    setPassword("");

    setCode("");

    setError("");
  }

  return (
    <>
      <Nav active="login" />

      <div className="nkj-login-page">
        <div className="nkj-login-brand nkj-login-open-brand">
          <img src="/nkj-login-arch-decor.svg" alt="" aria-hidden="true" className="nkj-login-arch-decor" />

          <div className="nkj-login-brand-header">
            <div className="nkj-login-emblem">
              <img
                src="/nkj-sidebar-logo-ornate.png"
                alt="Nandikishor Jewellery Works NKJ emblem"
                className="nkj-login-logo"
              />
            </div>
            <p className="nkj-login-welcome">Welcome to</p>
            <h1>NKJ Jewellery</h1>
            <div className="nkj-login-software-label">
              <span aria-hidden="true">◇</span>
              <strong>ERP Software</strong>
              <span aria-hidden="true">◇</span>
            </div>
            <p className="nkj-login-tagline">A Complete Jewellery Business Management Solution</p>
          </div>

          <div className="nkj-login-feature-zone">
            <div className="nkj-login-feature-divider" aria-hidden="true">
              <span></span><b>✧</b><span></span>
            </div>
            <ul className="nkj-login-feature-grid">
              <li><ReceiptText /><span>Invoicing</span></li>
              <li><Boxes /><span>Inventory</span></li>
              <li><UsersRound /><span>Customers</span></li>
              <li><ChartNoAxesColumnIncreasing /><span>Reports</span></li>
            </ul>
          </div>

          <section className="nkj-login-main-features" aria-label="Main ERP features">
            <div className="nkj-login-main-features-title">
              <span aria-hidden="true">◆</span>
              <strong>Main Features</strong>
              <span aria-hidden="true">◆</span>
            </div>
            <ul>
              <li><CheckCircle2 aria-hidden="true" /><span>Jewellery Billing &amp; Invoicing</span></li>
              <li><CheckCircle2 aria-hidden="true" /><span>Gold, Silver &amp; Diamond Rates</span></li>
              <li><CheckCircle2 aria-hidden="true" /><span>Inventory &amp; Stock Management</span></li>
              <li><CheckCircle2 aria-hidden="true" /><span>Reports &amp; Business Analytics</span></li>
              <li><CheckCircle2 aria-hidden="true" /><span>Customer Management</span></li>
              <li><CheckCircle2 aria-hidden="true" /><span>GST, Expense &amp; Payments</span></li>
            </ul>
          </section>

          <div className="nkj-login-product-display" aria-hidden="true">
            <img className="nkj-login-product-bangles" src="/collection-bangles.png" alt="" />
            <img className="nkj-login-product-necklace" src="/collection-necklaces.png" alt="" />
            <img className="nkj-login-product-earrings" src="/collection-earrings.png" alt="" />
            <img className="nkj-login-product-floral" src="/nkj-login-hero-floral.svg" alt="" />
          </div>
        </div>

        <section className="nkj-login-card">
          <div className="nkj-login-lock">
            <LockKeyhole />
          </div>

          <div className="nkj-login-rule">
            <span></span>◆<span></span>
          </div>

          <h2>Account Login</h2>

          <div className="nkj-login-dashboard-banner">
            <span aria-hidden="true">◆</span>
            <strong>Access Your Jewellery ERP Dashboard</strong>
            <span aria-hidden="true">◆</span>
          </div>

          <form onSubmit={submit}>
            <label className="nkj-login-field">
              <User />

              <span>
                <b>Login ID</b>

                <input
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your Login ID"
                  required
                />
              </span>
            </label>

            <label className="nkj-login-field">
              <LockKeyhole />

              <span>
                <b>Password</b>

                <div className="nkj-password-wrap">
                  <input
                    autoComplete="current-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your Password"
                    required
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff /> : <Eye />}
                  </button>
                </div>
              </span>
            </label>

            <label className="nkj-login-field nkj-totp-field">
              <ShieldCheck />

              <span>
                <b>Google Authenticator (OTP)</b>

                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength="6"
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  placeholder="Enter 6-digit OTP"
                  required
                />
              </span>

              <span className="nkj-google-mark">✣</span>
            </label>

            <div className="nkj-otp-note">
              <ShieldCheck /> Enter the 6-digit code from Google Authenticator
              app
            </div>

            {sessionExpiredMessage && <p className="error" role="alert">{sessionExpiredMessage}</p>}
            {error && <p className="error">{error}</p>}

            <button
              className="nkj-login-submit"
              type="submit"
              disabled={busy || code.length !== 6}
            >
              {busy ? "Verifying…" : "⇥  Login"}
            </button>

            <div className="nkj-reset-row">
              <span></span>

              <button type="button" onClick={reset}>
                Reset
              </button>

              <span></span>
            </div>
          </form>

          <Link className="nkj-totp-setup-link" to="/setup-totp">
            First-time setup: connect Google Authenticator
          </Link>
        </section>
      </div>
    </>
  );
}

function NavigateHome() {
  const nav = useNavigate();
  const location = useLocation();
  const from = location.state?.from;
  const destination = from
    ? `${from.pathname || "/"}${from.search || ""}${from.hash || ""}`
    : "/";

  useEffect(() => {
    nav(destination, { replace: true });
  }, [nav, destination]);

  return null;
}

