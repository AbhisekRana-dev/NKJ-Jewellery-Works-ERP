import "./MetalRatesShared.css";
import React, { useCallback, useEffect, useState } from "react";
import "./MetalRatesPage.css";
import { Save, Newspaper, PencilLine, History, ArrowRightLeft, ExternalLink } from "lucide-react";
import { Page } from "../../shared/layouts/OwnerShell";
import { request } from "../../core/api/client";
import { useRealtimeRefresh } from "../../core/realtime/realtime";

const fmt = (v) => Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const per10 = (value) => String(Number(value || 0) * 10);
const displayDate = (value) => {
  if (!value) return "—";
  const raw = String(value).slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match
    ? new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00+05:30`).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })
    : raw;
};
const isExternalUrl = (value) => /^https?:\/\//i.test(String(value || ""));

export default function MetalRatesPage() {
  const [rates, setRates] = useState({
    gold24kRate: 0,
    gold22kRate: 0,
    silverRate: 0,
    diamondRate: 0,
    rateMode: "MANUAL",
    rateSource: "",
    rateDate: null,
    sourcePublishedAt: null,
    sourceReference: null,
    updatedAt: null,
    lastAutoFetchAt: null,
    lastAutoFetchStatus: "NOT_CONFIGURED",
    rateFreshToday: false,
    ownerVerified: false,
  });
  const [form, setForm] = useState({ gold24kRate: "", gold22kRate: "", silverRate: "", diamondRate: "" });
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [r, h] = await Promise.all([
        request("/rates"),
        request("/admin/rates/history"),
      ]);
      setRates(r);
      setForm({
        gold24kRate: per10(r.gold24kRate),
        gold22kRate: per10(r.gold22kRate),
        silverRate: per10(r.silverRate),
        diamondRate: Number(r.diamondRate || 0) > 0 ? String(r.diamondRate) : "",
      });
      setHistory(Array.isArray(h) ? h : []);
    } catch (e) {
      setError(e.message || "Could not load rates.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(load, ["rates"]);

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setMessage("");
    const values = Object.fromEntries(
      Object.entries(form).map(([key, value]) => [
        key,
        value.trim() === "" ? null : key === "diamondRate" ? Number(value) : Number(value) / 10,
      ]),
    );
    if (!(values.gold24kRate > 0) || !(values.gold22kRate > 0) || !(values.silverRate > 0)) {
      setError("Enter positive 24K, 22K and 999 silver rates. Gold and silver values are per 10 grams.");
      setSaving(false);
      return;
    }
    if (values.diamondRate !== null && !(values.diamondRate > 0)) {
      setError("Diamond rate must be a positive amount per carat, or leave it blank to keep the saved rate.");
      setSaving(false);
      return;
    }
    try {
      const result = await request("/admin/rates", {
        method: "PUT",
        body: JSON.stringify(values),
      });
      setMessage(result?.historyEntryCreated === false
        ? "Rates saved. The rate values were unchanged, so no duplicate history entry was added."
        : "Manual Override Mode enabled. Gold, silver and diamond rates are saved; diamond is stored per carat.");
      await load();
    } catch (e) {
      setError(e.message || "Could not save manual rates.");
    } finally {
      setSaving(false);
    }
  };

  const enableAuto = async () => {
    if (!window.confirm(
      "Switch to Automatic Mode? The latest previously imported automatic rates will be restored first. The system will then check Anandabazar Patrika (if an authorized adapter is configured) and the Kolkata-specific fallback.",
    )) return;

    setSaving(true);
    setError("");
    setMessage("");
    try {
      const result = await request("/admin/rates/auto", { method: "PUT" });
      if (result?.lastAutoFetchStatus === "IMPORTED") {
        setMessage(`Automatic Mode enabled. Latest rates imported from ${result.rateSource || "the verified Kolkata source"}.`);
      } else if (result?.lastAutoFetchStatus === "NO_NEWER_KOLKATA_SNAPSHOT") {
        setMessage("Automatic Mode enabled. No newer Kolkata source snapshot was available; the last verified prices and original rate date remain active.");
      } else {
        setMessage("Automatic Mode enabled. The latest saved automatic snapshot is active; source status is shown below.");
      }
      await load();
    } catch (e) {
      setError(e.message || "Could not switch to Automatic Mode.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Page active="rates">
      <section className="nkj-module-page nkj-rate-management-page">
        <div className="nkj-module-heading">
          <div>
            <span className="eyebrow">OWNER MASTER DATA</span>
            <h2>Gold, Silver &amp; Diamond Rate Management</h2>
            <p>Manage Kolkata 24K, 22K and 999 silver reference rates per 10 grams, plus the owner-managed diamond rate per carat.</p>
          </div>

        </div>

        {error && <p className="error">{error}</p>}
        {message && <p className="success">{message}</p>}

        <div className="nkj-rate-admin-banner">
          <div className="nkj-rate-admin-icon"><Newspaper /></div>
          <div>
            <strong>Kolkata daily rate sources</strong>
            <span>
              Anandabazar Patrika is preferred when an authorized Kolkata feed is connected. If it is unavailable or has no newer issue, the system checks an authorized All India Bullion Kolkata feed. Public website pages and display widgets are not scraped. Authorized daily feeds update gold and silver; the diamond rate is entered by the owner and is maintained separately per carat.
            </span>
          </div>
          <b className={`nkj-rate-mode-pill ${rates.rateFreshToday ? "is-live" : ""}`}>
            {rates.rateMode === "AUTO"
              ? rates.rateFreshToday ? "AUTO · TODAY'S KOLKATA RATE" : "AUTOMATIC MODE · LAST VERIFIED RATE"
              : "MANUAL OVERRIDE MODE"}
          </b>
        </div>

        {!rates.ownerVerified && !rates.rateFreshToday && (
          <p className="warning">
            The database contains unverified legacy seed values. They are not treated as published Kolkata market prices. Enter the correct 24K, 22K and 999 silver values before using the rate board for new billing, and set the diamond rate separately per carat when applicable.
          </p>
        )}
        {rates.rateMode === "AUTO" && [
          "NO_AUTHORIZED_KOLKATA_SOURCE",
          "FALLBACK_FEED_NOT_CONFIGURED",
          "ALL_AUTHORIZED_FEEDS_FAILED",
          "KOLKATA_FEED_FAILED",
          "KOLKATA_FALLBACK_FAILED",
          "ALL_SOURCES_FAILED",
        ].includes(rates.lastAutoFetchStatus) && (
          <p className="warning">
            Automatic Mode is selected, but no authorized Kolkata feed has supplied a fresh rate. The current verified values and their original rate date remain active. Configure an authorized Anandabazar feed or an authorized Kolkata-specific fallback before expecting automatic updates.
          </p>
        )}

        <div className="nkj-rate-active-grid">
          {[
            ["24K Gold", rates.gold24kRate],
            ["22K Gold", rates.gold22kRate],
            ["Silver 999", rates.silverRate],
            ["Diamond", rates.diamondRate],
          ].map(([label, value]) => (
            <div className="nkj-rate-active-card" key={label}>
              <span>{label}</span>
              <strong>₹ {fmt(label === "Diamond" ? Number(value || 0) : Number(value || 0) * 10)}</strong>
              <small>{label === "Diamond" ? "per carat" : "per 10 grams"}</small>
            </div>
          ))}
        </div>

        <div className="nkj-rate-source-card">
          <div>
            <b>Active rate source</b>
            <strong>{rates.rateSource || "Not verified"}</strong>
          </div>
          <div>
            <b>Original rate date</b>
            <strong>{displayDate(rates.rateDate)}</strong>
          </div>
          <div>
            <b>Source publication time</b>
            <strong>{rates.sourcePublishedAt ? new Date(rates.sourcePublishedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "Manual entry / unavailable"}</strong>
          </div>
          {isExternalUrl(rates.sourceReference) && (
            <a href={rates.sourceReference} target="_blank" rel="noreferrer">
              View source <ExternalLink size={13} />
            </a>
          )}
        </div>

        <form className="nkj-module-form nkj-rates-form nkj-rate-edit-form" onSubmit={save}>
          <h3><PencilLine size={18} /> Manual Override <small>Gold &amp; silver: ₹ per 10 grams · Diamond: ₹ per carat</small></h3>
          <div className="nkj-module-fields">
            <label>
              <span>Gold 24K (₹ / 10 grams)</span>
              <input type="number" min="0.01" step="0.01" value={form.gold24kRate} onChange={(e) => setForm({ ...form, gold24kRate: e.target.value })} placeholder="Enter 24K rate" required />
            </label>
            <label>
              <span>Gold 22K (₹ / 10 grams)</span>
              <input type="number" min="0.01" step="0.01" value={form.gold22kRate} onChange={(e) => setForm({ ...form, gold22kRate: e.target.value })} placeholder="Enter 22K rate" required />
            </label>
            <label>
              <span>Silver 999 (₹ / 10 grams)</span>
              <input type="number" min="0.01" step="0.01" value={form.silverRate} onChange={(e) => setForm({ ...form, silverRate: e.target.value })} placeholder="Enter Silver 999 rate" required />
            </label>
            <label className="nkj-rate-diamond-input">
              <span>Diamond (₹ / carat)</span>
              <input type="number" min="0.01" step="0.01" value={form.diamondRate} onChange={(e) => setForm({ ...form, diamondRate: e.target.value })} placeholder="Enter diamond rate per carat" />
              <small>Optional. Leave blank to keep the currently saved diamond rate.</small>
            </label>
          </div>
          <div className="nkj-module-form-actions">
            <button className="primary" disabled={saving || loading}>
              <Save size={16} /> {saving ? "Saving…" : "Save Manual Rates"}
            </button>
            <button type="button" className="secondary" onClick={enableAuto} disabled={saving || loading}>
              <ArrowRightLeft size={16} /> Switch to Automatic Mode
            </button>
          </div>
        </form>

        <section className="panel nkj-rate-history-panel">
          <div className="nkj-panel-head">
            <h3><History size={18} /> Rate Change History</h3>
            <span>{history.length} entries</span>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Changed At</th>
                  <th>24K Gold (₹ / 10g)</th>
                  <th>22K Gold (₹ / 10g)</th>
                  <th>Silver 999 (₹ / 10g)</th>
                  <th>Diamond (₹ / carat)</th>
                  <th>Original Rate Date</th>
                  <th>Source Published At</th>
                  <th>Source</th>
                  <th>Action</th>
                  <th>Admin / Process</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id}>
                    <td>{row.changedAt ? new Date(row.changedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td>
                    <td>₹ {fmt(Number(row.newGold24kRate || 0) * 10)}</td>
                    <td>₹ {fmt(Number(row.newGold22kRate || 0) * 10)}</td>
                    <td>₹ {fmt(Number(row.newSilverRate || 0) * 10)}</td>
                    <td>{row.newDiamondRate == null ? "—" : `₹ ${fmt(row.newDiamondRate)}`}</td>
                    <td>{displayDate(row.newRateDate)}</td>
                    <td>{row.sourcePublishedAt ? new Date(row.sourcePublishedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "—"}</td>
                    <td>
                      <span>{row.rateSource || "—"}</span>
                      {isExternalUrl(row.sourceReference) && (
                        <a className="nkj-rate-history-source-link" href={row.sourceReference} target="_blank" rel="noreferrer">
                          Source link <ExternalLink size={11} />
                        </a>
                      )}
                    </td>
                    <td>{row.changeType === "HOMEPAGE_DAILY_SNAPSHOT" ? "DAILY HOMEPAGE SNAPSHOT" : row.changeType || "HISTORY"}</td>
                    <td>{row.changedBy || "—"}</td>
                  </tr>
                ))}
                {!history.length && (
                  <tr><td colSpan="10" className="empty">No rate changes recorded yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <div className="nkj-rate-fetch-meta">
          <span><b>Daily homepage snapshot:</b> {rates.homepageSnapshotPresent ? `Saved for ${displayDate(rates.homepageSnapshotDate)}` : "Waiting for verified rates"}</span>
          <span><b>Original rate date:</b> {displayDate(rates.rateDate)}</span>
          <span><b>Last scheduled check:</b> {rates.lastAutoFetchAt ? new Date(rates.lastAutoFetchAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "Not run yet"}</span>
          <span><b>Fetch status:</b> {rates.lastAutoFetchStatus || "UNKNOWN"}</span>
        </div>

        <p className="nkj-module-footnote">
          Gold and silver remain stored internally per gram so existing invoice calculations are unchanged. This page displays gold and silver per 10 grams and diamond per carat. The daily job runs once at 06:15 Asia/Kolkata and checks only authorized source adapters. Diamond is owner-managed and is not recalculated from a gold or silver rate feed. The All India Bullion Kolkata reference derives 22K from its 24K/999 metal reference and publishes silver per kilogram; the authorized adapter must normalize all three fields to the same unit before import. These are indicative reference rates, not final jewellery sale prices. Making charges and applicable taxes remain governed by your existing invoice workflow.
        </p>
      </section>
    </Page>
  );
}
