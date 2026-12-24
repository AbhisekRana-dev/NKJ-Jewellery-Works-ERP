import "./InstallmentManagementPage.css";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarDays, CheckCircle2, Clock3, CreditCard, Plus,
  Search, Wallet, Printer, UserRound, ReceiptText, Eye, Pencil,
  RotateCcw, History, AlertCircle,
} from "lucide-react";
import { Page } from "../../shared/layouts/OwnerShell";
import { money } from "../../shared/utils/formatters";
import { request } from "../../core/api/client";
import { useRealtimeRefresh } from "../../core/realtime/realtime";

const today = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
}).format(new Date());

const newIdempotencyKey = () => (
  window.crypto?.randomUUID?.()
  || `nkj-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
);

const fmtDate = (value) => {
  if (!value) return "—";
  const raw = String(value).slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return raw;
  return new Date(`${raw}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const asCents = (value) => {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0;
};

const addMonths = (dateValue, count, dueDay) => {
  const [year, month] = String(dateValue).slice(0, 10).split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 + count, 1));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  const day = Math.min(Math.max(1, Number(dueDay) || 1), lastDay);
  return `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const previewDueDate = (plan, index) => {
  if (index === 0) return plan.firstDueDate;
  if (plan.paymentFrequency === "WEEKLY") {
    const base = new Date(`${plan.firstDueDate}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() + index * 7);
    return base.toISOString().slice(0, 10);
  }
  return addMonths(plan.firstDueDate, index, plan.dueDay);
};

const statusLabel = (status) => ({
  PENDING: "Pending",
  DUE: "Due Today",
  PARTIAL: "Partially Paid",
  PARTIALLY_PAID: "Partially Paid",
  PAID: "Paid",
  OVERDUE: "Overdue",
}[status] || status || "Pending");

const statusClass = (status) => ({
  PENDING: "pending",
  DUE: "pending",
  PARTIAL: "partial",
  PARTIALLY_PAID: "partial",
  PAID: "paid",
  OVERDUE: "overdue",
}[status] || "pending");

const escapeHtml = (value) => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;")
  .replaceAll("'", "&#39;");

const emptyPlan = () => ({
  downPayment: "0.00",
  installmentCount: "",
  paymentFrequency: "MONTHLY",
  firstDueDate: today(),
  downPaymentDate: today(),
  downPaymentMethod: "Cash",
  downPaymentReferenceNo: "",
  dueDay: String(Number(today().slice(8, 10))),
});

const emptyReceipt = () => ({
  installmentId: "",
  paymentDate: today(),
  amount: "",
  paymentMethod: "Cash",
  referenceNo: "",
});

export default function InstallmentManagementPage() {
  const [tab, setTab] = useState("new");
  const [eligibleInvoices, setEligibleInvoices] = useState([]);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [installmentAccounts, setInstallmentAccounts] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [receipts, setReceipts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [plan, setPlan] = useState(emptyPlan);
  const [planIdempotencyKey, setPlanIdempotencyKey] = useState(newIdempotencyKey);
  const [receiptForm, setReceiptForm] = useState(emptyReceipt);
  const [paymentIdempotencyKey, setPaymentIdempotencyKey] = useState(newIdempotencyKey);
  const [receiptConfirmationOpen, setReceiptConfirmationOpen] = useState(false);
  const [adminPassword, setAdminPassword] = useState("");
  const [receiptConfirmationError, setReceiptConfirmationError] = useState("");
  const [selectedAccount, setSelectedAccount] = useState(null);
  const [accountDetails, setAccountDetails] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    const endpoints = [
      ["/admin/installments/eligible-invoices", setEligibleInvoices],
      ["/admin/installments/accounts", setInstallmentAccounts],
      ["/admin/modules/installments", setSchedules],
      ["/admin/modules/installment-payments", setReceipts],
    ];
    const results = await Promise.allSettled(endpoints.map(([url]) => request(url)));
    const failures = [];
    results.forEach((result, index) => {
      const [url, setter] = endpoints[index];
      if (result.status === "fulfilled") {
        setter(Array.isArray(result.value) ? result.value : []);
      } else {
        failures.push(`${url}: ${result.reason?.message || "request failed"}`);
      }
    });
    if (failures.length) {
      setError(`Some installment data could not be refreshed: ${failures.join(" | ")}`);
    }
    setLoading(false);
    return failures.length === 0;
  }, []);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(load, ["installments", "bookings", "invoices", "customers", "payments", "transactions", "cashbook", "dashboard", "reports"]);

  const selectedInvoice = eligibleInvoices.find((invoice) => String(invoice.id) === String(invoiceId));

  const remainingBalance = selectedInvoice
    ? Math.max(0, (asCents(selectedInvoice.grandTotal) - asCents(plan.downPayment)) / 100)
    : 0;

  const schedulePreview = useMemo(() => {
    const count = Number(plan.installmentCount);
    const totalCents = selectedInvoice ? asCents(selectedInvoice.grandTotal) : 0;
    const downCents = asCents(plan.downPayment);
    const balanceCents = totalCents - downCents;
    if (!selectedInvoice || !Number.isInteger(count) || count < 1 || count > 12
      || balanceCents <= 0 || downCents < 0 || downCents > totalCents
      || !plan.firstDueDate) return [];
    const baseCents = Math.round(balanceCents / count);
    let allocatedCents = 0;
    return Array.from({ length: count }, (_, index) => {
      const amountCents = index === count - 1
        ? balanceCents - allocatedCents
        : baseCents;
      allocatedCents += amountCents;
      return {
        installmentNo: index + 1,
        amount: amountCents / 100,
        dueDate: previewDueDate(plan, index),
      };
    });
  }, [selectedInvoice, plan]);

  const accounts = useMemo(() => installmentAccounts
    .map((booking) => {
      const rows = schedules
        .filter((schedule) => Number(schedule.accountId) === Number(booking.id))
        .sort((a, b) => Number(a.installmentNo) - Number(b.installmentNo));
      const total = Number(booking.originalInvoiceAmount ?? (Number(booking.estimatedValue || 0) + Number(booking.makingEstimate || 0)));
      const outstanding = Math.max(0, Number(
        booking.remainingAmount ?? rows.reduce((sum, row) => sum + Number(row.remainingAmount || 0), 0),
      ));
      const paid = Math.max(0, total - outstanding);
      return {
        ...booking,
        schedules: rows,
        total,
        outstanding,
        paid,
        paidCount: rows.filter((row) => row.paymentStatus === "PAID").length,
        count: Number(booking.totalInstallments || rows.length),
      };
    })
    .sort((a, b) => String(b.planCreatedDate || "").localeCompare(String(a.planCreatedDate || ""))),
  [installmentAccounts, schedules]);

  // An account is complete when its outstanding balance rounds to zero cents.
  // Keep every record in the same source collection; the two tables are separate views.
  const activeAccounts = accounts.filter((account) => asCents(account.outstanding) > 0);
  const completedAccounts = accounts.filter((account) => asCents(account.outstanding) <= 0);
  const accountMatchesSearch = (account) =>
    `${account.invoiceNo || account.accountNo || ""} ${account.customerName || ""} ${account.mobile || ""}`
      .toLowerCase().includes(search.toLowerCase());
  const filteredActiveAccounts = activeAccounts.filter(accountMatchesSearch);
  const filteredCompletedAccounts = completedAccounts.filter(accountMatchesSearch);

  const dueRows = schedules
    .filter((schedule) => Number(schedule.remainingAmount || 0) > 0)
    .sort((a, b) => String(a.dueDate || "").localeCompare(String(b.dueDate || "")));
  const dueTodayRows = dueRows.filter((schedule) => String(schedule.dueDate || "").slice(0, 10) === today());
  const overdueRows = dueRows.filter((schedule) => {
    const dueDate = String(schedule.dueDate || "").slice(0, 10);
    return Boolean(dueDate) && dueDate < today();
  });
  const upcomingRows = dueRows.filter((schedule) => {
    const dueDate = String(schedule.dueDate || "").slice(0, 10);
    return Boolean(dueDate) && dueDate > today();
  });
  const undatedRows = dueRows.filter((schedule) => !String(schedule.dueDate || "").slice(0, 10));

  const totalOutstanding = accounts.reduce((sum, account) => sum + account.outstanding, 0);
  const totalCollected = accounts.reduce((sum, account) => sum + account.paid, 0);

  const openAccountDetails = async (account) => {
    setSelectedAccount(account);
    setAccountDetails(null);
    setDetailLoading(true);
    setError("");
    try {
      const details = await request(`/admin/installments/plans/${account.id}`);
      setAccountDetails(details);
    } catch (e) {
      setError(e.message || "Could not load the installment account details.");
    } finally {
      setDetailLoading(false);
    }
  };

  const searchEligibleInvoices = async (searchTerm = invoiceSearch) => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams();
      if (searchTerm.trim()) params.set("search", searchTerm.trim());
      const result = await request(`/admin/installments/eligible-invoices${params.toString() ? `?${params.toString()}` : ""}`);
      setEligibleInvoices(Array.isArray(result) ? result : []);
      setInvoiceId("");
    } catch (e) {
      setError(e.message || "Could not search eligible invoices.");
    } finally {
      setLoading(false);
    }
  };

  const createPlan = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError("");
    setMessage("");
    if (!selectedInvoice) {
      setError("Select an existing saved invoice first.");
      return;
    }
    const count = Number(plan.installmentCount);
    const downCents = asCents(plan.downPayment);
    const invoiceCents = asCents(selectedInvoice.grandTotal);
    if (!Number.isInteger(count) || count < 1 || count > 12) {
      setError("Select a total installment count between 1 and 12.");
      return;
    }
    if (downCents < 0 || downCents > invoiceCents) {
      setError("Down payment cannot be negative or exceed the original invoice amount.");
      return;
    }
    if (!plan.firstDueDate || !plan.downPaymentDate) {
      setError("Select the first due date and actual down payment date.");
      return;
    }
    if (downCents < invoiceCents && (invoiceCents - downCents) < count) {
      setError("The remaining balance is too small to create this many positive two-decimal installments.");
      return;
    }

    setSaving(true);
    try {
      const result = await request("/admin/installments/plans", {
        method: "POST",
        headers: { "Idempotency-Key": planIdempotencyKey },
        body: JSON.stringify({
          invoiceId: Number(selectedInvoice.id),
          downPayment: downCents / 100,
          installmentCount: count,
          paymentFrequency: plan.paymentFrequency,
          firstDueDate: plan.firstDueDate,
          downPaymentDate: plan.downPaymentDate,
          dueDay: Number(plan.dueDay || 1),
          downPaymentMethod: plan.downPaymentMethod,
          downPaymentReferenceNo: plan.downPaymentReferenceNo,
        }),
      });
      // A wrapped API response is accepted only when it still carries the
      // independent EMI account contract. Never treat a legacy bookingId as success.
      const payload = result?.data?.accountId
        ? result.data
        : result?.result?.accountId
          ? result.result
          : result;
      if (payload?.bookingId || payload?.bookingNo) {
        throw new Error(
          "The connected backend is outdated: it returned a bookingId/bookingNo instead of an independent EMI accountId. Do not retry this invoice. Restart the backend from branch fix/installment-emi-workflow and ensure Flyway migration V20 has completed. Check Pre-Booking and Installment Management before trying again, because the old backend may have saved this plan as a booking."
        );
      }
      if (payload?.success !== true || !payload?.accountId) {
        const fields = payload && typeof payload === "object"
          ? Object.keys(payload).join(", ") || "no response fields"
          : "an empty response";
        throw new Error(
          `The backend response is missing the required independent EMI accountId (received: ${fields}). Verify that the matching backend build is running and database migration V20 is applied. Do not submit this invoice again until its current status is checked.`
        );
      }
      setMessage(payload.message || `Installment account created for invoice ${selectedInvoice.invoiceNo}.`);
      setInvoiceId("");
      setPlan(emptyPlan());
      setPlanIdempotencyKey(newIdempotencyKey());
      setInvoiceSearch("");
      await load();
      setTab("accounts");
      window.alert(`Installment Plan Saved Successfully!\nInvoice: ${selectedInvoice.invoiceNo}\nAccount: ${payload.accountNo || payload.accountId}\nInstallments: ${payload.scheduleCount || 0}`);
    } catch (e) {
      await load();
      setError(e.message || "Could not create the installment plan.");
    } finally {
      setSaving(false);
    }
  };

  const postReceipt = async (event) => {
    event.preventDefault();
    if (saving) return;
    setError("");
    setMessage("");
    const schedule = schedules.find((row) => String(row.id) === String(receiptForm.installmentId));
    const amountCents = asCents(receiptForm.amount);
    if (!schedule || amountCents <= 0 || amountCents > asCents(schedule.remainingAmount)) {
      setError("Choose an installment and enter an amount no greater than its remaining balance.");
      return;
    }
    if (!receiptForm.paymentDate || receiptForm.paymentDate > today()) {
      setError("Enter a valid payment date that is not in the future.");
      return;
    }

    // Do not post anything yet. Ask the administrator to re-enter the password.
    setAdminPassword("");
    setReceiptConfirmationError("");
    setReceiptConfirmationOpen(true);
  };

  const confirmReceipt = async (event) => {
    event.preventDefault();
    if (saving) return;
    if (!adminPassword) {
      setReceiptConfirmationError("Enter the administrator password to confirm this receipt.");
      return;
    }

    const schedule = schedules.find((row) => String(row.id) === String(receiptForm.installmentId));
    const amountCents = asCents(receiptForm.amount);
    if (!schedule || amountCents <= 0) {
      setReceiptConfirmationError("The selected installment or receipt amount is no longer valid. Close this window and review the receipt details.");
      return;
    }

    setSaving(true);
    setReceiptConfirmationError("");
    try {
      const result = await request("/admin/installments/payments", {
        method: "POST",
        headers: {
          "Idempotency-Key": paymentIdempotencyKey,
          "X-Admin-Password": adminPassword,
        },
        body: JSON.stringify({
          installmentId: Number(receiptForm.installmentId),
          paymentDate: receiptForm.paymentDate,
          amount: amountCents / 100,
          paymentMethod: receiptForm.paymentMethod,
          referenceNo: receiptForm.referenceNo,
        }),
      });
      if (result?.success !== true || !(result?.transactionId || result?.paymentId)) {
        throw new Error("The server did not confirm that the payment transaction was saved. No success message was shown.");
      }

      const transactionId = result.transactionId || result.paymentId;
      setMessage(`₹ ${money(result.amount || amountCents / 100)} receipt saved against invoice ${schedule.invoiceNo}.`);
      setReceiptForm(emptyReceipt());
      setPaymentIdempotencyKey(newIdempotencyKey());
      setReceiptConfirmationOpen(false);
      setAdminPassword("");
      setReceiptConfirmationError("");
      await load();
      setTab("receipts");
      if (selectedAccount) await openAccountDetails(selectedAccount);
      window.alert(
        `Installment Payment Received Successfully!\\nTransaction ID: ${transactionId}\\nInvoice: ${result.invoiceNo || schedule.invoiceNo}\\nAmount: ₹ ${money(result.amount || amountCents / 100)}\\nPayment Date: ${fmtDate(result.paymentDate || receiptForm.paymentDate)}\\nRemaining Account Balance: ₹ ${money(result.accountRemainingBalance ?? result.remainingAmount ?? 0)}`
      );
    } catch (e) {
      setReceiptConfirmationError(e.message || "Could not confirm and save the receipt.");
    } finally {
      setSaving(false);
    }
  };

  const cancelReceiptConfirmation = () => {
    if (saving) return;
    setReceiptConfirmationOpen(false);
    setAdminPassword("");
    setReceiptConfirmationError("");
  };

  const startReceipt = (schedule) => {
    setReceiptForm({
      installmentId: String(schedule.id),
      paymentDate: today(),
      amount: String(schedule.remainingAmount || ""),
      paymentMethod: "Cash",
      referenceNo: `Invoice ${schedule.invoiceNo} / Installment ${schedule.installmentNo}`,
    });
    setPaymentIdempotencyKey(newIdempotencyKey());
    setTab("receipts");
  };

  const updateDueDate = async (schedule) => {
    const dueDate = window.prompt(
      `Enter new due date for installment ${schedule.installmentNo} (YYYY-MM-DD)`,
      String(schedule.dueDate || today()).slice(0, 10),
    );
    if (!dueDate) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      setError("Enter the due date in YYYY-MM-DD format.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await request(`/admin/installments/schedules/${schedule.id}/due-date`, {
        method: "PUT",
        body: JSON.stringify({ dueDate }),
      });
      setMessage(`Due date updated for installment ${schedule.installmentNo}.`);
      await load();
      if (selectedAccount) await openAccountDetails(selectedAccount);
    } catch (e) {
      setError(e.message || "Could not update the installment due date.");
    } finally {
      setSaving(false);
    }
  };

  const reversePayment = async (payment) => {
    if (payment.entryType !== "INSTALLMENT" || payment.reversedAmount) return;
    const reason = window.prompt(
      `Why are you reversing payment #${payment.id}? The original payment will remain in history.`,
    );
    if (!reason) return;
    if (reason.trim().length < 5) {
      setError("Enter a clear reversal reason of at least 5 characters.");
      return;
    }
    if (!window.confirm(`Reverse ₹ ${money(payment.amount)} for invoice ${payment.invoiceNo}?`)) return;
    setSaving(true);
    setError("");
    try {
      await request(`/admin/installments/payments/${payment.id}/reverse`, {
        method: "POST",
        headers: { "Idempotency-Key": newIdempotencyKey() },
        body: JSON.stringify({ reason: reason.trim(), reversalDate: today() }),
      });
      setMessage("Payment reversal recorded. The original receipt remains available in history.");
      await load();
      if (selectedAccount) await openAccountDetails(selectedAccount);
    } catch (e) {
      setError(e.message || "Could not reverse payment.");
    } finally {
      setSaving(false);
    }
  };

  const printAccount = (account) => {
    const statementDate = new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date());
    const accountNumber = account.accountNo || account.invoiceNo || "—";
    const customerName = account.customerName || "—";
    const invoiceNumber = account.invoiceNo || "—";
    const scheduleCount = account.schedules.length;
    const paidPercent = account.total > 0
      ? Math.max(0, Math.min(100, (account.paid / account.total) * 100))
      : 0;

    const rows = account.schedules.map((schedule) => {
      const status = statusClass(schedule.paymentStatus);
      return `
        <tr>
          <td class="installment-no"><span>${escapeHtml(schedule.installmentNo)}/${escapeHtml(account.count)}</span></td>
          <td>${escapeHtml(fmtDate(schedule.dueDate))}</td>
          <td class="amount">₹ ${escapeHtml(money(schedule.amountDue))}</td>
          <td class="amount paid-amount">₹ ${escapeHtml(money(schedule.amountPaid))}</td>
          <td class="amount balance-amount">₹ ${escapeHtml(money(schedule.remainingAmount))}</td>
          <td><span class="status status-${status}">${escapeHtml(statusLabel(schedule.paymentStatus))}</span></td>
        </tr>`;
    }).join("");

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Installment Statement - ${escapeHtml(accountNumber)}</title>
  <style>
    :root {
      color-scheme: light;
      --ink: #302326;
      --muted: #76696a;
      --burgundy: #850b2e;
      --burgundy-dark: #5f0922;
      --gold: #bd9144;
      --gold-soft: #f7f0e3;
      --line: #e9e0d8;
      --paper: #ffffff;
    }
    * { box-sizing: border-box; }
    html { background: #f1eeeb; }
    body {
      margin: 0;
      padding: 22px;
      background: #f1eeeb;
      color: var(--ink);
      font: 13px/1.45 Arial, Helvetica, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .statement-sheet {
      position: relative;
      width: min(100%, 210mm);
      min-height: 265mm;
      margin: 0 auto;
      padding: 19mm 14mm 13mm;
      overflow: hidden;
      background: var(--paper);
      box-shadow: 0 12px 42px rgba(52, 27, 32, .13);
    }
    .top-rule {
      position: absolute;
      inset: 0 0 auto;
      height: 7px;
      background: linear-gradient(90deg, var(--burgundy-dark), var(--burgundy) 65%, var(--gold));
    }
    .brand-header {
      display: grid;
      grid-template-columns: 62px minmax(0, 1fr) 178px;
      align-items: center;
      gap: 16px;
      min-height: 94px;
      margin-top: 5px;
      padding: 15px 16px 16px;
      border: 1px solid #e8ddcf;
      border-bottom: 3px solid var(--gold);
      border-radius: 8px;
      background: linear-gradient(105deg, #fffdf9 0%, #ffffff 58%, #fcf7ed 100%);
    }
    .brand-copy {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      justify-content: center;
      gap: 4px;
      min-width: 0;
      padding: 1px 0;
    }
    .brand-mark {
      display: grid;
      place-items: center;
      width: 56px;
      height: 56px;
      border: 1px solid #d9bf8c;
      border-radius: 14px 4px 14px 4px;
      background: linear-gradient(145deg, #fffaf0, #f4e6ca);
      color: var(--burgundy);
      font: 700 21px Georgia, "Times New Roman", serif;
      letter-spacing: -1px;
    }
    .brand-copy .eyebrow {
      display: block;
      margin: 0;
      color: var(--burgundy);
      font-size: 10px;
      font-weight: 800;
      line-height: 1.35;
      letter-spacing: 1.5px;
      text-transform: uppercase;
    }
    h1 {
      display: block;
      margin: 1px 0 0;
      color: var(--burgundy-dark);
      font: 700 24px/1.18 Georgia, "Times New Roman", serif;
      letter-spacing: .1px;
      overflow-wrap: anywhere;
    }
    .brand-copy .subtitle {
      display: block;
      margin: 2px 0 0;
      color: var(--muted);
      font-size: 11px;
      line-height: 1.4;
    }
    .document-meta {
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      justify-content: center;
      gap: 6px;
      width: 100%;
      min-width: 0;
      text-align: right;
    }
    .document-meta .document-label {
      display: inline-block;
      padding: 5px 9px;
      border: 1px solid #e7d7b8;
      border-radius: 3px;
      background: var(--gold-soft);
      color: #795a25;
      font-size: 9px;
      font-weight: 800;
      letter-spacing: 1px;
    }
    .document-meta strong {
      color: var(--burgundy);
      font-size: 12px;
      overflow-wrap: anywhere;
    }
    .document-meta small {
      color: var(--muted);
      font-size: 10px;
    }
    .section-heading {
      display: flex;
      align-items: center;
      gap: 9px;
      margin: 21px 0 10px;
      color: var(--burgundy-dark);
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 1px;
      text-transform: uppercase;
    }
    .section-heading::before {
      width: 4px;
      height: 15px;
      border-radius: 2px;
      background: var(--gold);
      content: "";
    }
    .customer-panel {
      display: grid;
      grid-template-columns: 1.4fr 1fr 1fr;
      gap: 0;
      border: 1px solid var(--line);
      border-radius: 7px;
      background: #fffdfa;
    }
    .customer-field {
      min-width: 0;
      padding: 12px 14px;
    }
    .customer-field + .customer-field {
      border-left: 1px solid var(--line);
    }
    .field-label {
      display: block;
      margin-bottom: 5px;
      color: var(--muted);
      font-size: 9px;
      font-weight: 700;
      letter-spacing: .7px;
      text-transform: uppercase;
    }
    .field-value {
      display: block;
      color: var(--ink);
      font-size: 13px;
      font-weight: 700;
      overflow-wrap: anywhere;
    }
    .summary-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 9px;
      margin-top: 12px;
    }
    .summary-card {
      min-width: 0;
      padding: 12px 11px;
      border: 1px solid var(--line);
      border-top: 3px solid #d7c29d;
      border-radius: 5px;
      background: #fff;
    }
    .summary-card.total { border-top-color: var(--burgundy); }
    .summary-card.collected { border-top-color: #43805e; }
    .summary-card.balance { border-top-color: #c08a30; background: #fffbf2; }
    .summary-label {
      display: block;
      min-height: 25px;
      color: var(--muted);
      font-size: 9px;
      font-weight: 700;
      line-height: 1.3;
      text-transform: uppercase;
      letter-spacing: .45px;
    }
    .summary-value {
      display: block;
      margin-top: 4px;
      color: var(--ink);
      font-size: 15px;
      font-weight: 800;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .summary-card.total .summary-value { color: var(--burgundy); }
    .summary-card.collected .summary-value { color: #276744; }
    .summary-card.balance .summary-value { color: #8b5b0a; }
    .progress-panel {
      margin-top: 12px;
      padding: 11px 13px;
      border: 1px solid var(--line);
      border-radius: 5px;
      background: #fcfaf7;
    }
    .progress-copy {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 7px;
      color: var(--muted);
      font-size: 10px;
    }
    .progress-copy strong { color: var(--burgundy); font-size: 11px; }
    .progress-track {
      height: 7px;
      overflow: hidden;
      border-radius: 20px;
      background: #eee8e2;
    }
    .progress-fill {
      width: ${paidPercent.toFixed(2)}%;
      height: 100%;
      border-radius: inherit;
      background: linear-gradient(90deg, #8e1537, #c49a4d);
    }
    .schedule-wrap {
      margin-top: 12px;
      overflow: visible;
      border: 1px solid #e6dcd5;
      border-radius: 6px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    thead { display: table-header-group; }
    th {
      padding: 11px 9px;
      background: var(--burgundy);
      color: #fff;
      font-size: 9px;
      font-weight: 800;
      letter-spacing: .5px;
      text-align: left;
      text-transform: uppercase;
    }
    td {
      padding: 12px 9px;
      border-top: 1px solid #eee7e1;
      color: var(--ink);
      font-size: 11px;
      vertical-align: middle;
    }
    tbody tr:nth-child(even) { background: #fcf9f5; }
    tbody tr { break-inside: avoid; page-break-inside: avoid; }
    th:nth-child(1), td:nth-child(1) { width: 10%; }
    th:nth-child(2), td:nth-child(2) { width: 18%; }
    th:nth-child(3), td:nth-child(3) { width: 17%; }
    th:nth-child(4), td:nth-child(4) { width: 17%; }
    th:nth-child(5), td:nth-child(5) { width: 19%; }
    th:nth-child(6), td:nth-child(6) { width: 19%; }
    .installment-no span {
      display: inline-grid;
      place-items: center;
      min-width: 29px;
      padding: 4px 6px;
      border-radius: 4px;
      background: var(--gold-soft);
      color: var(--burgundy);
      font-weight: 800;
    }
    .amount {
      text-align: right;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
    th.amount { text-align: right; }
    .paid-amount { color: #276744; font-weight: 700; }
    .balance-amount { color: #8b5b0a; font-weight: 800; }
    .status {
      display: inline-block;
      padding: 4px 7px;
      border: 1px solid transparent;
      border-radius: 20px;
      font-size: 9px;
      font-weight: 800;
      white-space: nowrap;
    }
    .status-pending { border-color: #f0dcae; background: #fff5dc; color: #805900; }
    .status-partial { border-color: #c8ddef; background: #edf6ff; color: #275e88; }
    .status-paid { border-color: #c6e4d0; background: #eaf7ef; color: #21623d; }
    .status-overdue { border-color: #edc5ce; background: #fff0f2; color: #9b2440; }
    .empty-row {
      padding: 22px 12px;
      color: var(--muted);
      text-align: center;
    }
    .closing-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
      margin-top: 20px;
    }
    .closing-note {
      padding: 13px 14px;
      border: 1px solid var(--line);
      border-radius: 5px;
      background: #fcfaf7;
    }
    .closing-note h3 {
      margin: 0 0 6px;
      color: var(--burgundy);
      font: 700 13px Georgia, "Times New Roman", serif;
    }
    .closing-note p {
      margin: 0;
      color: var(--muted);
      font-size: 10px;
      line-height: 1.55;
    }
    .signature-card {
      display: flex;
      flex-direction: column;
      justify-content: flex-end;
      min-height: 82px;
      padding: 10px 13px 0;
      text-align: center;
    }
    .signature-line {
      width: 72%;
      margin: 0 auto 6px;
      border-top: 1px solid #8f7d78;
    }
    .signature-card strong { color: var(--ink); font-size: 10px; }
    .signature-card small { color: var(--muted); font-size: 9px; }
    .footer {
      display: flex;
      justify-content: space-between;
      gap: 15px;
      margin-top: 22px;
      padding-top: 10px;
      border-top: 1px solid var(--line);
      color: var(--muted);
      font-size: 9px;
    }
    .footer strong { color: var(--burgundy); }
    @page {
      size: A4 portrait;
      margin: 12mm 12mm 14mm;
    }
    @media screen {
      .statement-sheet { min-height: 265mm; }
    }
    @media print {
      html, body {
        width: auto;
        min-width: 0;
        margin: 0;
        padding: 0;
        background: #fff;
      }
      body { font-size: 11px; }
      .statement-sheet {
        width: auto;
        min-height: 0;
        margin: 0;
        padding: 8mm 0 0;
        overflow: visible;
        box-shadow: none;
      }
      .brand-header {
        min-height: 94px;
        margin-top: 0;
        padding: 15px 16px 16px;
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .brand-copy { gap: 5px; }
      .brand-copy .eyebrow { line-height: 1.4; }
      .brand-copy h1 { line-height: 1.2; }
      .brand-copy .subtitle { line-height: 1.4; }
      .document-meta { gap: 6px; }
      .customer-panel, .summary-grid, .progress-panel,
      .closing-grid, .footer {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .section-heading { break-after: avoid; page-break-after: avoid; }
      th { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    }
  </style>
</head>
<body>
  <main class="statement-sheet">
    <div class="top-rule"></div>
    <header class="brand-header">
      <div class="brand-mark">NKJ</div>
      <div class="brand-copy">
        <p class="eyebrow">Nandikishor Jewellery Works</p>
        <h1>Installment Account Statement</h1>
        <p class="subtitle">Payment schedule and account balance summary</p>
      </div>
      <div class="document-meta">
        <span class="document-label">ACCOUNT STATEMENT</span>
        <strong>${escapeHtml(accountNumber)}</strong>
        <small>Printed: ${escapeHtml(statementDate)}</small>
      </div>
    </header>

    <div class="section-heading">Customer &amp; Invoice Details</div>
    <section class="customer-panel">
      <div class="customer-field">
        <span class="field-label">Customer Name</span>
        <strong class="field-value">${escapeHtml(customerName)}</strong>
      </div>
      <div class="customer-field">
        <span class="field-label">Mobile Number</span>
        <strong class="field-value">${escapeHtml(account.mobile || "—")}</strong>
      </div>
      <div class="customer-field">
        <span class="field-label">Original Invoice</span>
        <strong class="field-value">${escapeHtml(invoiceNumber)}</strong>
      </div>
    </section>

    <div class="section-heading">Account Summary</div>
    <section class="summary-grid">
      <div class="summary-card total">
        <span class="summary-label">Original Invoice Value</span>
        <strong class="summary-value">₹ ${escapeHtml(money(account.total))}</strong>
      </div>
      <div class="summary-card">
        <span class="summary-label">Down Payment</span>
        <strong class="summary-value">₹ ${escapeHtml(money(account.advanceAmount))}</strong>
      </div>
      <div class="summary-card collected">
        <span class="summary-label">Total Collected</span>
        <strong class="summary-value">₹ ${escapeHtml(money(account.paid))}</strong>
      </div>
      <div class="summary-card balance">
        <span class="summary-label">Outstanding Balance</span>
        <strong class="summary-value">₹ ${escapeHtml(money(account.outstanding))}</strong>
      </div>
    </section>

    <section class="progress-panel">
      <div class="progress-copy">
        <span>Payment progress</span>
        <strong>${paidPercent.toFixed(1)}% collected</strong>
      </div>
      <div class="progress-track"><div class="progress-fill"></div></div>
    </section>

    <div class="section-heading">Installment Schedule</div>
    <div class="schedule-wrap">
      <table>
        <thead>
          <tr>
            <th>No.</th>
            <th>Due Date</th>
            <th class="amount">Scheduled</th>
            <th class="amount">Paid</th>
            <th class="amount">Remaining</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${rows || '<tr><td class="empty-row" colspan="6">No future installments are required. The down payment covers the invoice.</td></tr>'}
        </tbody>
      </table>
    </div>

    <section class="closing-grid">
      <div class="closing-note">
        <h3>Statement Information</h3>
        <p>This statement reflects the installment schedule and account balances recorded in the NKJ Jewellery Works system at the time of printing. Please contact the shop if you notice any discrepancy.</p>
      </div>
      <div class="signature-card">
        <div class="signature-line"></div>
        <strong>Authorized Signature</strong>
        <small>Nandikishor Jewellery Works</small>
      </div>
    </section>

    <footer class="footer">
      <span><strong>Thank you</strong> for choosing Nandikishor Jewellery Works.</span>
      <span>${scheduleCount} installment record${scheduleCount === 1 ? "" : "s"} · Generated electronically</span>
    </footer>
  </main>
  <script>
    window.addEventListener("load", () => {
      window.setTimeout(() => {
        window.focus();
        window.print();
      }, 300);
    });
  </script>
</body>
</html>`;

    const win = window.open("", "_blank", "width=980,height=760");
    if (!win) {
      setError("Your browser blocked the print popup. Allow popups for this site and retry.");
      return;
    }
    win.document.open();
    win.document.write(html);
    win.document.close();
  };

  const renderScheduleTable = (rows, accountCount) => (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Installment</th><th>Due Date</th><th>Scheduled (₹)</th><th>Paid (₹)</th><th>Remaining (₹)</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>
          {rows.map((schedule) => (
            <tr key={schedule.id}>
              <td><b>{schedule.installmentNo}/{schedule.totalInstallments || accountCount}</b></td>
              <td>{fmtDate(schedule.dueDate)}</td>
              <td>{money(schedule.amountDue)}</td>
              <td>{money(schedule.amountPaid)}</td>
              <td className="nkj-outstanding">{money(schedule.remainingAmount)}</td>
              <td><span className={`nkj-installment-status ${statusClass(schedule.paymentStatus)}`}>{statusLabel(schedule.paymentStatus)}</span></td>
              <td className="nkj-installment-row-actions">
                {Number(schedule.remainingAmount) > 0 && <button type="button" className="small-action" onClick={() => startReceipt(schedule)}><CreditCard size={13}/> Collect</button>}
                <button type="button" className="small-action" onClick={() => updateDueDate(schedule)} disabled={saving}><Pencil size={13}/> Due date</button>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan="7" className="empty">No installment collection is required. The down payment covers the invoice.</td></tr>}
        </tbody>
      </table>
    </div>
  );

  const renderDueTable = (rows) => (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Invoice Number</th><th>Customer</th><th>Installment</th><th>Due Date</th><th>Scheduled (₹)</th><th>Paid (₹)</th><th>Remaining (₹)</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>
          {rows.map((schedule) => (
            <tr key={schedule.id}>
              <td><b>{schedule.invoiceNo || schedule.accountNo || "—"}</b></td>
              <td>{schedule.customerName || "—"}</td>
              <td>{schedule.installmentNo}/{schedule.totalInstallments}</td>
              <td>{fmtDate(schedule.dueDate)}</td>
              <td>{money(schedule.amountDue)}</td>
              <td>{money(schedule.amountPaid)}</td>
              <td className="nkj-outstanding">{money(schedule.remainingAmount)}</td>
              <td><span className={`nkj-installment-status ${statusClass(schedule.paymentStatus)}`}>{statusLabel(schedule.paymentStatus)}</span></td>
              <td className="nkj-installment-row-actions">
                <button type="button" className="small-action" onClick={() => startReceipt(schedule)}><Plus size={13}/> Receive</button>
                <button type="button" className="small-action" onClick={() => updateDueDate(schedule)} disabled={saving}><Pencil size={13}/> Reschedule</button>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan="9" className="empty">No installments in this category.</td></tr>}
        </tbody>
      </table>
    </div>
  );

  const renderPaymentHistory = (rows) => (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Transaction ID</th><th>Customer</th><th>Invoice Number</th><th>Installment</th><th>Payment Date</th><th>Amount (₹)</th><th>Method</th><th>Reference</th><th>Recorded By</th><th>Status / Action</th></tr></thead>
        <tbody>
          {rows.map((payment) => (
            <tr key={payment.id}>
              <td><b>{payment.transactionId || payment.id}</b></td>
              <td>{payment.customerName || "—"}</td>
              <td>{payment.invoiceNo || "—"}</td>
              <td>{payment.installmentNo ? `${payment.installmentNo}` : payment.entryType === "DOWN_PAYMENT" ? "Down payment" : "—"}</td>
              <td>{fmtDate(payment.paymentDate)}</td>
              <td>{money(payment.amount)}</td>
              <td>{payment.paymentMethod || "—"}</td>
              <td>{payment.referenceNo || "—"}</td>
              <td>{payment.recordedBy || "—"}</td>
              <td>
                {payment.entryType === "DOWN_PAYMENT" ? (
                  <span className="nkj-downpayment-tag">Down payment</span>
                ) : payment.reversedAmount ? (
                  <span className="nkj-installment-status overdue">Reversed · {fmtDate(payment.reversalDate)}</span>
                ) : payment.entryType === "INSTALLMENT" ? (
                  <button type="button" className="small-action" disabled={saving} onClick={() => reversePayment(payment)}>
                    <RotateCcw size={13}/> Reverse
                  </button>
                ) : (
                  <span>—</span>
                )}
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan="10" className="empty">No payment transactions recorded yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );

  return (
    <Page active="installments">
      <section className="nkj-module-page nkj-installment-page">
        <div className="nkj-module-heading">
          <div>
            <span className="eyebrow">OWNER WORKSPACE</span>
            <h2>Installment / EMI Management</h2>
            <p>Convert saved invoices into server-calculated installment plans and track every actual receipt.</p>
          </div>
          <div className="nkj-module-actions">
            <button className="primary" onClick={() => setTab("new")}><Plus size={16}/> New Installment</button>
          </div>
        </div>

        {error && <p className="error">{error}</p>}
        {message && <p className="success">{message}</p>}

        <div className="nkj-installment-kpis">
          <div><UserRound/><span>Active Accounts</span><strong>{activeAccounts.length}</strong></div>
          <div><Wallet/><span>Total Outstanding</span><strong>₹ {money(totalOutstanding)}</strong></div>
          <div><CheckCircle2/><span>Total Collected</span><strong>₹ {money(totalCollected)}</strong></div>
          <div><Clock3/><span>Due Today / Overdue</span><strong>{dueTodayRows.length} / {overdueRows.length}</strong></div>
        </div>

        <div className="nkj-installment-tabs">
          {[["new", "New Installment"], ["accounts", "Active Installment Accounts"], ["history", "Completed History"], ["receipts", "Payments / Receipts"], ["due", "Due & Reminder"]].map(([key, label]) => (
            <button key={key} className={tab === key ? "active" : ""} onClick={() => setTab(key)}>{label}</button>
          ))}
        </div>

        {tab === "new" && (
          <form className="nkj-module-form nkj-installment-form" onSubmit={createPlan}>
            <div className="nkj-module-form-head"><h3><ReceiptText size={18}/> Convert Invoice to Installment Plan</h3></div>
            <div className="nkj-installment-form-grid">
              <section>
                <h4>Customer / Invoice Details</h4>
                <label>
                  <span>Search older or recent invoices</span>
                  <input
                    type="search"
                    value={invoiceSearch}
                    onChange={(event) => {
                      const value = event.target.value;
                      setInvoiceSearch(value);
                      // Clearing a manual search must restore the backend's
                      // default last-three-calendar-days invoice list.
                      if (!value.trim() && invoiceSearch.trim()) {
                        searchEligibleInvoices("");
                      }
                    }}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); searchEligibleInvoices(); } }}
                    placeholder="Invoice number, customer name or mobile"
                  />
                </label>
                <div className="nkj-module-form-actions">
                  <button type="button" className="secondary" onClick={searchEligibleInvoices} disabled={loading}>
                    <Search size={15}/> Search invoices
                  </button>
                  <small>Default list: today and the previous 2 calendar days (Asia/Kolkata). Search by invoice number, customer name or mobile to find older eligible invoices. Clear the search to return to the 3-day list.</small>
                </div>
                <label>
                  <span>Select eligible saved invoice *</span>
                  <select value={invoiceId} onChange={(event) => setInvoiceId(event.target.value)} required>
                    <option value="">Choose saved invoice ({eligibleInvoices.length} found)</option>
                    {eligibleInvoices.map((invoice) => (
                      <option key={invoice.id} value={invoice.id}>
                        {invoice.invoiceNo} · {invoice.customerName} · {invoice.mobile || "—"} · ₹ {money(invoice.grandTotal)}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedInvoice && (
                  <div className="nkj-installment-selected">
                    <b>{selectedInvoice.customerName}</b>
                    <span>{selectedInvoice.mobile || "No mobile"}</span>
                    <span>Invoice: {selectedInvoice.invoiceNo}</span>
                    <span>Invoice date: {fmtDate(selectedInvoice.invoiceDate)}</span>
                    <strong>Original invoice amount: ₹ {money(selectedInvoice.grandTotal)}</strong>
                  </div>
                )}
                {!eligibleInvoices.length && (
                  <p className="nkj-module-footnote">No eligible invoices are available. Each invoice can be converted only once.</p>
                )}
              </section>
              <section>
                <h4>Installment Plan</h4>
                <div className="nkj-installment-input-grid">
                  <label>
                    <span>Original invoice amount (₹)</span>
                    <input type="text" value={selectedInvoice ? money(selectedInvoice.grandTotal) : ""} readOnly placeholder="Select an invoice"/>
                  </label>
                  <label>
                    <span>Down payment (₹) *</span>
                    <input type="number" min="0" step="0.01" value={plan.downPayment} onChange={(event) => setPlan({ ...plan, downPayment: event.target.value })} required/>
                  </label>
                  <label>
                    <span>Total Number of Installments *</span>
                    <select value={plan.installmentCount} onChange={(event) => setPlan({ ...plan, installmentCount: event.target.value })} required>
                      <option value="">Select installment count</option>
                      {Array.from({ length: 12 }, (_, index) => index + 1).map((count) => (
                        <option key={count} value={count}>{count}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Payment frequency *</span>
                    <select value={plan.paymentFrequency} onChange={(event) => setPlan({ ...plan, paymentFrequency: event.target.value })}>
                      <option value="MONTHLY">Monthly</option>
                      <option value="WEEKLY">Weekly</option>
                    </select>
                  </label>
                  <label>
                    <span>First installment due date *</span>
                    <input type="date" value={plan.firstDueDate} onChange={(event) => setPlan({ ...plan, firstDueDate: event.target.value })} required/>
                  </label>
                  <label>
                    <span>Actual down payment date *</span>
                    <input type="date" max={today()} value={plan.downPaymentDate} onChange={(event) => setPlan({ ...plan, downPaymentDate: event.target.value })} required/>
                  </label>
                  <label>
                    <span>Down payment method *</span>
                    <select value={plan.downPaymentMethod} onChange={(event) => setPlan({ ...plan, downPaymentMethod: event.target.value })}>
                      <option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option><option>Cheque</option><option>NEFT</option><option>RTGS</option>
                    </select>
                  </label>
                  <label>
                    <span>Down payment reference</span>
                    <input type="text" maxLength="100" value={plan.downPaymentReferenceNo} onChange={(event) => setPlan({ ...plan, downPaymentReferenceNo: event.target.value })} placeholder="Optional transaction reference"/>
                  </label>
                  {plan.paymentFrequency === "MONTHLY" && (
                    <label>
                      <span>Due day for following months</span>
                      <input type="number" min="1" max="31" value={plan.dueDay} onChange={(event) => setPlan({ ...plan, dueDay: event.target.value })}/>
                    </label>
                  )}
                </div>
                <div className="nkj-installment-calculation">
                  <div><span>Remaining balance</span><strong>₹ {money(remainingBalance)}</strong></div>
                  <div><span>Selected installments</span><strong>{plan.installmentCount || "—"}</strong></div>
                </div>
                {selectedInvoice && Number(plan.installmentCount) > 0 && remainingBalance === 0 && (
                  <p className="nkj-module-footnote">The down payment covers the complete invoice. The plan will be saved without creating unnecessary zero-value installment rows.</p>
                )}
              </section>
            </div>

            {schedulePreview.length > 0 && (
              <section className="nkj-installment-preview">
                <div className="nkj-panel-head">
                  <h3>Automatic installment schedule preview</h3>
                  <span>Backend recalculates and verifies these amounts before saving.</span>
                </div>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Installment Number</th><th>Due Date</th><th>Scheduled Amount (₹)</th></tr></thead>
                    <tbody>
                      {schedulePreview.map((row) => (
                        <tr key={row.installmentNo}>
                          <td>{row.installmentNo}/{plan.installmentCount}</td>
                          <td>{fmtDate(row.dueDate)}</td>
                          <td>{money(row.amount)}</td>
                        </tr>
                      ))}
                      <tr><th colSpan="2">Total scheduled</th><th>₹ {money(schedulePreview.reduce((sum, row) => sum + row.amount, 0))}</th></tr>
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            <div className="nkj-module-form-actions">
              <button type="submit" className="primary" disabled={saving || loading || !selectedInvoice}>
                {saving ? "Creating…" : "Save Installment Plan"}
              </button>
            </div>
          </form>
        )}

        {tab === "accounts" && (
          <section className="panel nkj-module-table">
            <div className="nkj-installment-toolbar">
              <div className="nkj-module-toolbar"><Search size={17}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search invoice, customer or mobile"/></div>
              <span>{filteredActiveAccounts.length} active accounts</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Invoice Number</th><th>Customer</th><th>Mobile Number</th><th>Installments</th><th>Original Amount (₹)</th><th>Amount Paid (₹)</th><th>Remaining (₹)</th><th>Progress</th><th>Next Due</th><th>Action</th></tr></thead>
                <tbody>
                  {filteredActiveAccounts.map((account) => {
                    const next = account.schedules.find((schedule) => Number(schedule.remainingAmount) > 0);
                    const progress = account.total > 0 ? Math.min(100, account.paid / account.total * 100) : 0;
                    return (
                      <tr key={account.id}>
                        <td><b>{account.invoiceNo || account.accountNo}</b><small className="nkj-table-sub">{account.accountNo}</small></td>
                        <td>{account.customerName || "—"}</td>
                        <td><span className="nkj-account-mobile">{account.mobile || "—"}</span></td>
                        <td>{account.paidCount}/{account.count}<small className="nkj-table-sub">{account.count} selected</small></td>
                        <td>{money(account.total)}</td>
                        <td>{money(account.paid)}</td>
                        <td className="nkj-outstanding">{money(account.outstanding)}</td>
                        <td><div className="nkj-installment-progress"><i style={{ width: `${progress}%` }}/></div><small>{progress.toFixed(0)}%</small></td>
                        <td>{next ? fmtDate(next.dueDate) : "—"}</td>
                        <td className="nkj-installment-row-actions">
                          <button type="button" className="small-action" onClick={() => openAccountDetails(account)}><Eye size={14}/> View</button>
                          <button type="button" className="small-action" onClick={() => printAccount(account)}><Printer size={14}/> Print</button>
                          {next && <button type="button" className="small-action" onClick={() => startReceipt(next)}><CreditCard size={14}/> Collect</button>}
                        </td>
                      </tr>
                    );
                  })}
                  {!filteredActiveAccounts.length && <tr><td colSpan="10" className="empty">No active installment accounts found. Fully paid accounts are available in Completed History.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === "history" && (
          <section className="panel nkj-module-table nkj-completed-installment-panel">
            <div className="nkj-installment-toolbar">
              <div>
                <strong className="nkj-completed-history-title">Completed Installment History</strong>
                <small className="nkj-completed-history-note">Fully settled accounts are kept here for reference and audit.</small>
              </div>
              <div className="nkj-module-toolbar"><Search size={17}/><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search invoice, customer or mobile"/></div>
              <span>{filteredCompletedAccounts.length} completed</span>
            </div>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Invoice Number</th><th>Customer</th><th>Mobile Number</th><th>Installments</th><th>Original Amount (₹)</th><th>Total Collected (₹)</th><th>Progress</th><th>Status</th><th>Action</th></tr></thead>
                <tbody>
                  {filteredCompletedAccounts.map((account) => (
                    <tr key={account.id}>
                      <td><b>{account.invoiceNo || account.accountNo}</b><small className="nkj-table-sub">{account.accountNo}</small></td>
                      <td>{account.customerName || "—"}</td>
                      <td><span className="nkj-account-mobile">{account.mobile || "—"}</span></td>
                      <td>{account.count}/{account.count}<small className="nkj-table-sub">Plan complete</small></td>
                      <td>{money(account.total)}</td>
                      <td className="nkj-completed-collected">{money(account.paid)}</td>
                      <td><div className="nkj-installment-progress"><i style={{ width: "100%" }}/></div><small>100%</small></td>
                      <td><span className="nkj-installment-status paid">Fully Paid</span></td>
                      <td className="nkj-installment-row-actions">
                        <button type="button" className="small-action" onClick={() => openAccountDetails(account)}><Eye size={14}/> View</button>
                        <button type="button" className="small-action" onClick={() => printAccount(account)}><Printer size={14}/> Print</button>
                      </td>
                    </tr>
                  ))}
                  {!filteredCompletedAccounts.length && <tr><td colSpan="9" className="empty">No completed installment accounts found yet. Accounts move here automatically when the outstanding balance reaches ₹0.00.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {(tab === "accounts" || tab === "history") && (
          {selectedAccount && (
            <section className="panel nkj-installment-detail-panel">
              <div className="nkj-panel-head">
                <div><h3><Eye size={18}/> Installment Details · {selectedAccount.invoiceNo}</h3><span>{selectedAccount.customerName}</span></div>
                <button type="button" className="secondary" onClick={() => { setSelectedAccount(null); setAccountDetails(null); }}>Close</button>
              </div>
              {detailLoading && <p>Loading installment details…</p>}
              {accountDetails && (
                <>
                  <div className="nkj-installment-detail-summary">
                    <div><span>Original invoice</span><b>₹ {money(accountDetails.plan.originalInvoiceAmount)}</b><small>{fmtDate(accountDetails.plan.invoiceDate)}</small></div>
                    <div><span>Down payment</span><b>₹ {money(accountDetails.plan.downPayment)}</b><small>{fmtDate(accountDetails.plan.downPaymentDate)} · {accountDetails.plan.downPaymentMethod || "Method not recorded"}</small></div>
                    <div><span>Paid amount</span><b>₹ {money(accountDetails.plan.paidAmount)}</b></div>
                    <div><span>Remaining balance</span><b>₹ {money(accountDetails.plan.remainingBalance)}</b></div>
                    <div><span>Total installments</span><b>{accountDetails.plan.totalInstallments}</b><small>{accountDetails.plan.paymentFrequency}</small></div>
                  </div>
                  <div className="nkj-installment-customer-invoice">
                    <div><span>Customer</span><b>{accountDetails.plan.customerName}</b></div>
                    <div><span>Mobile</span><b>{accountDetails.plan.mobile || "—"}</b></div>
                    <div><span>Address</span><b>{accountDetails.plan.customerAddress || "—"}</b></div>
                    <div><span>Invoice Number</span><b>{accountDetails.plan.invoiceNo}</b></div>
                    <div><span>Invoice Date</span><b>{fmtDate(accountDetails.plan.invoiceDate)}</b></div>
                    <div><span>Payment Frequency</span><b>{accountDetails.plan.paymentFrequency}</b></div>
                    <div><span>Next Due Date</span><b>{fmtDate((accountDetails.schedule || []).find((row) => Number(row.remainingAmount) > 0)?.dueDate)}</b></div>
                    <div><span>Plan Status</span><b>{accountDetails.plan.status || "OPEN"}</b></div>
                  </div>
                  {Array.isArray(accountDetails.invoiceItems) && accountDetails.invoiceItems.length > 0 && (
                    <>
                      <h4>Original Invoice Items</h4>
                      <div className="table-wrap">
                        <table>
                          <thead><tr><th>Type</th><th>Description</th><th>Purity</th><th>Gross (g)</th><th>Net (g)</th><th>Rate / g</th><th>Amount (₹)</th></tr></thead>
                          <tbody>
                            {accountDetails.invoiceItems.map((item, index) => (
                              <tr key={`${item.itemType}-${index}`}>
                                <td>{item.itemType || "—"}</td>
                                <td>{item.description || "—"}</td>
                                <td>{item.purity || "—"}</td>
                                <td>{item.grossWeight ?? "—"}</td>
                                <td>{item.netWeight ?? "—"}</td>
                                <td>{money(item.rate)}</td>
                                <td>{money(item.amount)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )}
                  <h4>Installment Schedule</h4>
                  {renderScheduleTable(accountDetails.schedule || [], accountDetails.plan.totalInstallments)}
                  {Number(accountDetails.legacyBalanceReconciliation || 0) > 0 && (
                    <p className="nkj-module-footnote">
                      ₹ {money(accountDetails.legacyBalanceReconciliation)} is a legacy reconciled paid amount from the older system. Its original individual receipt transaction details were not retained. It remains included in the paid and remaining balance calculations, but is intentionally not listed as an actual receipt transaction.
                    </p>
                  )}
                  <h4>Payment History</h4>
                  {renderPaymentHistory(accountDetails.payments || [])}
                </>
              )}
            </section>
          )}
        )}
        {tab === "receipts" && (
          <div className="nkj-installment-receipt-layout">
            <form className="nkj-module-form" onSubmit={postReceipt}>
              <h3><Wallet size={18}/> Collect Installment Payment</h3>
              <label>
                <span>Installment / invoice *</span>
                <select value={receiptForm.installmentId} onChange={(event) => setReceiptForm({ ...receiptForm, installmentId: event.target.value })} required>
                  <option value="">Select any outstanding installment</option>
                  {dueRows.map((schedule) => (
                    <option key={schedule.id} value={schedule.id}>
                      {schedule.invoiceNo} · {schedule.customerName} · {schedule.installmentNo}/{schedule.totalInstallments} · remaining ₹{money(schedule.remainingAmount)}
                    </option>
                  ))}
                </select>
              </label>
              <div className="nkj-installment-input-grid">
                <label><span>Payment date *</span><input type="date" max={today()} value={receiptForm.paymentDate} onChange={(event) => setReceiptForm({ ...receiptForm, paymentDate: event.target.value })} required/></label>
                <label><span>Amount received (₹) *</span><input type="number" min="0.01" step="0.01" value={receiptForm.amount} onChange={(event) => setReceiptForm({ ...receiptForm, amount: event.target.value })} required/></label>
                <label><span>Payment method *</span><select value={receiptForm.paymentMethod} onChange={(event) => setReceiptForm({ ...receiptForm, paymentMethod: event.target.value })}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option><option>Cheque</option></select></label>
                <label><span>Transaction reference</span><input type="text" maxLength="100" value={receiptForm.referenceNo} onChange={(event) => setReceiptForm({ ...receiptForm, referenceNo: event.target.value })} placeholder="UPI / bank reference"/></label>
              </div>
              <p className="nkj-module-footnote">Partial and early payments are supported. The backend locks the installment row, checks the outstanding balance and prevents duplicate submissions.</p>
              <div className="nkj-module-form-actions"><button className="primary" disabled={saving || loading}>{saving ? "Saving receipt…" : "Save Receipt"}</button></div>
            </form>

            <section className="panel nkj-notebook-ledger">
              <h3><ReceiptText size={18}/> Payment Notebook</h3>
              {renderPaymentHistory(receipts)}
            </section>
          </div>
        )}

        {tab === "due" && (
          <section className="panel nkj-module-table nkj-due-reminder-panel">
            <div className="nkj-panel-head">
              <h3><CalendarDays size={18}/> Due &amp; Reminder Register</h3>
              <span>{dueRows.length} outstanding installments</span>
            </div>
            <section className="nkj-due-group">
              <div className="nkj-due-group-heading"><h4>Due Today</h4><span>{dueTodayRows.length} installments</span></div>
              {renderDueTable(dueTodayRows)}
            </section>
            <section className="nkj-due-group">
              <div className="nkj-due-group-heading"><h4>Overdue</h4><span>{overdueRows.length} installments</span></div>
              {renderDueTable(overdueRows)}
            </section>
            <section className="nkj-due-group">
              <div className="nkj-due-group-heading"><h4>Upcoming Due Dates</h4><span>{upcomingRows.length} installments</span></div>
              {renderDueTable(upcomingRows)}
            </section>
            {undatedRows.length > 0 && (
              <section className="nkj-due-group">
                <div className="nkj-due-group-heading"><h4>Due Date Not Set</h4><span>{undatedRows.length} installments</span></div>
                {renderDueTable(undatedRows)}
              </section>
            )}
          </section>
        )}
      </section>

      {receiptConfirmationOpen && (
        <div className="nkj-receipt-confirm-overlay">
          <form
            className="nkj-receipt-confirm-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="nkj-receipt-confirm-title"
            onSubmit={confirmReceipt}
          >
            <div className="nkj-receipt-confirm-heading">
              <span className="nkj-receipt-confirm-icon"><Wallet size={20}/></span>
              <div>
                <h3 id="nkj-receipt-confirm-title">Administrator Confirmation</h3>
                <p>Verify the administrator password before recording this payment.</p>
              </div>
            </div>
            <div className="nkj-receipt-confirm-summary">
              <div><span>Invoice</span><strong>{schedules.find((row) => String(row.id) === String(receiptForm.installmentId))?.invoiceNo || "—"}</strong></div>
              <div><span>Amount received</span><strong>₹ {money(receiptForm.amount)}</strong></div>
              <div><span>Payment date</span><strong>{fmtDate(receiptForm.paymentDate)}</strong></div>
              <div><span>Method</span><strong>{receiptForm.paymentMethod}</strong></div>
            </div>
            <label className="nkj-receipt-confirm-password">
              <span>Admin password *</span>
              <input
                type="password"
                value={adminPassword}
                onChange={(event) => {
                  setAdminPassword(event.target.value);
                  if (receiptConfirmationError) setReceiptConfirmationError("");
                }}
                placeholder="Enter administrator password"
                autoComplete="current-password"
                autoFocus
                required
              />
            </label>
            {receiptConfirmationError && <p className="nkj-receipt-confirm-error" role="alert">{receiptConfirmationError}</p>}
            <p className="nkj-receipt-confirm-note">The receipt will be saved and the installment balance updated only after the server verifies this password.</p>
            <div className="nkj-receipt-confirm-actions">
              <button type="button" className="secondary" onClick={cancelReceiptConfirmation} disabled={saving}>Cancel</button>
              <button type="submit" className="primary" disabled={saving || !adminPassword}>
                {saving ? "Verifying & Saving…" : "Confirm & Save Receipt"}
              </button>
            </div>
          </form>
        </div>
      )}
    </Page>
  );
}
