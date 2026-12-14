import "./ErpModulePage.css";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, Pencil, Trash2, X, Save, Printer, Package, Gem, Users, ShieldCheck, Clock3, Hammer, CalendarCheck, ClipboardList, CalendarDays, CheckCircle2, XCircle, ChevronLeft, ChevronRight } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { Page } from "../../shared/layouts/OwnerShell";
import { money } from "../../shared/utils/formatters";
import { request } from "../../core/api/client";
import { useRealtimeRefresh } from "../../core/realtime/realtime";
import { moduleConfig } from "./moduleConfig";

const emptyForm = (fields) => Object.fromEntries(fields.map((field) => [field[0], ""]));
const businessCodeFields = new Set(["staffCode", "customerCode", "itemCode", "supplierCode", "bookingNo", "orderNo"]);
const cashCreateModules = new Set(["payments", "bookings", "pre-bookings", "expenses", "purchases", "salary", "salary-payments"]);
const newIdempotencyKey = (module) => "ERP-" + module + "-" + (globalThis.crypto?.randomUUID?.() || Date.now() + "-" + Math.random().toString(36).slice(2));
const MIN_BOOKING_DATE = "1900-01-01";
const MAX_BOOKING_DATE = "2100-12-31";
const normalizeDateInput = (value) => {
  const raw = String(value ?? "").slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return "";
  const [, yearText, monthText, dayText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return year >= 1900 && year <= 2100
      && parsed.getUTCFullYear() === year
      && parsed.getUTCMonth() + 1 === month
      && parsed.getUTCDate() === day
    ? raw
    : "";
};
const parseBookingDateInput = (value) => {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(value ?? "").trim());
  if (!match) return "";
  const [, dayText, monthText, yearText] = match;
  const day = Number(dayText);
  const month = Number(monthText);
  const year = Number(yearText);
  if (year < 1900 || year > 2100) return "";
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year
      || parsed.getUTCMonth() + 1 !== month
      || parsed.getUTCDate() !== day) return "";
  return `${yearText}-${monthText}-${dayText}`;
};
const formatBookingDateInput = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? "").slice(0, 10));
  return match ? `${match[3]}-${match[2]}-${match[1]}` : "";
};
const formatBookingDateTyping = (value) => {
  const digits = String(value ?? "").replace(/[^0-9]/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}-${digits.slice(2)}`;
  return `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`;
};
const isValidBookingDate = (value) => !value || Boolean(parseBookingDateInput(value));
const currencyFields = new Set([
  "monthlySalary", "openingBalance", "amount", "totalAmount", "paidAmount", "balance",
  "purchasePrice", "makingCharge", "estimatedRate", "estimatedValue", "makingEstimate",
  "advanceAmount", "remainingAmount", "amountDue", "basicSalary", "allowances", "overtime",
  "bonus", "deductions", "advanceSalary", "absentDeduction", "netSalary", "amountPaid", "remainingSalary",
  "estimatedCost", "rate", "rateValue"
]);
const display = (key, value) => {
  if (value == null || value === "") return "—";
  if (typeof value === "number" && Number.isFinite(value)) {
    return currencyFields.has(key)
      ? money(value)
      : value.toLocaleString("en-IN", { maximumFractionDigits: 3 });
  }
  return String(value);
};

export default function ErpModulePage({ module }) {
  const config = moduleConfig[module];
  const formFields = module === "bookings"
    ? config.fields.filter(([key]) => !["bookingNo", "estimatedValue", "makingEstimate", "remainingAmount"].includes(key))
    : config.fields;
  const auditDeleteOnly = module === "audit-logs";
  const auditPageSize = 15;
  const [rows, setRows] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);
  const [salaryOptions, setSalaryOptions] = useState([]);
  const [searchParams, setSearchParams] = useSearchParams();
  const staffFilter = searchParams.get("staffId") || "";
  const staffLinkedModule = ["attendance", "leaves", "salary", "salary-payments"].includes(module);
  const [form, setForm] = useState(() => emptyForm(config.fields));
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [auditPage, setAuditPage] = useState(1);
  const [selectedAuditIds, setSelectedAuditIds] = useState([]);
  const [deletingAuditSelection, setDeletingAuditSelection] = useState(false);
  const [auditDeleteDialogOpen, setAuditDeleteDialogOpen] = useState(false);
  const [auditDeletePassword, setAuditDeletePassword] = useState("");
  const [auditDeletePasswordError, setAuditDeletePasswordError] = useState("");
  const [pendingAuditDeleteIds, setPendingAuditDeleteIds] = useState([]);
  const createRequestKeyRef = useRef("");
  const bookingDatePickerRefs = useRef({});

  const estimatedValuePreview = (() => {
    if (module !== "bookings" || form.estimatedWeight === "" || form.estimatedRate === "") return null;
    const weight = Number(form.estimatedWeight);
    const rate = Number(form.estimatedRate);
    if (!Number.isFinite(weight) || !Number.isFinite(rate) || weight < 0 || rate < 0) return null;
    return weight * rate;
  })();

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const needsStaffLookup = ["attendance", "salary", "leaves", "salary-payments"].includes(module);
      const needsSalaryLookup = module === "salary-payments";
      const [data, staffData, salaryData] = await Promise.all([
        request(`/admin/modules/${config.api}`),
        needsStaffLookup ? request("/admin/modules/staff") : Promise.resolve([]),
        needsSalaryLookup ? request("/admin/modules/salary") : Promise.resolve([]),
      ]);
      setRows(Array.isArray(data) ? data : []);
      if (needsStaffLookup) setStaffOptions(Array.isArray(staffData) ? staffData : []);
      if (needsSalaryLookup) setSalaryOptions(Array.isArray(salaryData) ? salaryData : []);
    } catch (e) {
      setError(e.message || "Could not load records.");
    } finally {
      setLoading(false);
    }
  }, [config.api, module]);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(load, [config.api, "dashboard", "reports", "transactions", "cashbook"]);
  useEffect(() => {
    if (module !== "customers") return undefined;
    const refreshCustomers = () => { load(); };
    window.addEventListener("nkj:customers-updated", refreshCustomers);
    return () => window.removeEventListener("nkj:customers-updated", refreshCustomers);
  }, [module, load]);
  useEffect(() => {
    setRows([]);
    setStaffOptions([]);
    setSalaryOptions([]);
    setForm(emptyForm(config.fields));
    setEditingId(null);
    setShowForm(false);
    setSearch("");
    setAuditPage(1);
    setSelectedAuditIds([]);
    setDeletingAuditSelection(false);
    setAuditDeleteDialogOpen(false);
    setAuditDeletePassword("");
    setAuditDeletePasswordError("");
    setPendingAuditDeleteIds([]);
    setMessage("");
    setError("");
  }, [module]);

  const needsActiveStaff = ["attendance", "salary", "leaves"].includes(module);
  const hasActiveStaff = staffOptions.some((person) => String(person.status || "").toUpperCase() === "ACTIVE");
  const staffSelectionBlocked = needsActiveStaff && !hasActiveStaff && !editingId;
  const salarySelectionBlocked = module === "salary-payments" && !salaryOptions.some((record) => Number(record.remainingSalary || 0) > 0) && !editingId;
  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => {
      const matchesSearch = Object.values(row).some((value) => String(value ?? "").toLowerCase().includes(query));
      const matchesStaff = !staffLinkedModule || !staffFilter || String(row.staffId || "") === String(staffFilter);
      return matchesSearch && matchesStaff;
    });
  }, [rows, search, staffLinkedModule, staffFilter]);

  const auditPageCount = auditDeleteOnly
    ? Math.max(1, Math.ceil(filtered.length / auditPageSize))
    : 1;
  const auditPageStart = (auditPage - 1) * auditPageSize;
  const visibleRows = auditDeleteOnly
    ? filtered.slice(auditPageStart, auditPageStart + auditPageSize)
    : filtered;
  const selectedVisibleAuditRows = auditDeleteOnly
    ? visibleRows.filter((row) => selectedAuditIds.includes(String(row.id)))
    : [];
  const allVisibleAuditRowsSelected = visibleRows.length > 0
    && selectedVisibleAuditRows.length === visibleRows.length;

  useEffect(() => {
    if (auditDeleteOnly && auditPage > auditPageCount) {
      setAuditPage(auditPageCount);
      setSelectedAuditIds([]);
    }
  }, [auditDeleteOnly, auditPage, auditPageCount]);

  const toggleAuditRow = (row, checked) => {
    const id = String(row.id);
    setSelectedAuditIds((current) => checked
      ? Array.from(new Set([...current, id]))
      : current.filter((selectedId) => selectedId !== id));
  };

  const toggleCurrentAuditPage = (checked) => {
    const pageIds = visibleRows.map((row) => String(row.id));
    setSelectedAuditIds((current) => checked
      ? Array.from(new Set([...current, ...pageIds]))
      : current.filter((id) => !pageIds.includes(id)));
  };

  const startCreate = () => {
    createRequestKeyRef.current = "";
    setEditingId(null);
    setForm(emptyForm(config.fields));
    setMessage("");
    setError("");
    if (["attendance", "salary", "leaves"].includes(module) && !hasActiveStaff) {
      setError("No active staff profiles are available. Add or activate a staff member in Staff Details first.");
    }
    if (module === "salary-payments" && !salaryOptions.some((record) => Number(record.remainingSalary || 0) > 0)) {
      setError("No salary record has an outstanding balance. Create a Salary Management record first.");
    }
    setShowForm(true);
  };

  const startEdit = (row) => {
    setEditingId(row.id);
    const nextForm = {};
    config.fields.forEach((field) => {
      const value = row[field[0]];
      nextForm[field[0]] = value == null ? "" : module === "bookings" && field[0] === "mobile"
        ? String(value).replace(/[^0-9]/g, "").slice(0, 10)
        : field[2] === "date"
          ? (module === "bookings" && ["bookingDate", "deliveryDate"].includes(field[0])
            ? formatBookingDateInput(value)
            : normalizeDateInput(value))
          : String(value);
    });
    setForm(nextForm);
    setMessage("");
    setError("");
    setShowForm(true);
  };

  const save = async (event) => {
    event.preventDefault();
    if (module === "bookings") {
      if (!form.mobile || !/^[0-9]{10}$/.test(form.mobile)) {
        setError("Enter a valid 10-digit mobile number.");
        return;
      }
      if (!isValidBookingDate(form.bookingDate) || !isValidBookingDate(form.deliveryDate)) {
        setError("Enter valid dates in DD-MM-YYYY format. The year must be between 1900 and 2100.");
        return;
      }
      const bookingDateIso = parseBookingDateInput(form.bookingDate);
      const deliveryDateIso = parseBookingDateInput(form.deliveryDate);
      if (bookingDateIso && deliveryDateIso && deliveryDateIso < bookingDateIso) {
        setError("Expected delivery date cannot be before the booking date.");
        return;
      }
    }
    if (module === "leaves" && form.fromDate && form.toDate && form.fromDate > form.toDate) {
      setError("Leave From Date cannot be after To Date.");
      return;
    }
    setSaving(true);
    setError("");
    setMessage("");
    const payload = { ...form };
    for (const field of config.fields) {
      if (field[2] === "number" || field[2] === "staff-select" || field[2] === "salary-select") {
        payload[field[0]] = payload[field[0]] === "" ? null : Number(payload[field[0]]);
      }
      if (payload[field[0]] === "") payload[field[0]] = null;
    }
    // These values are calculated by the server for Pre-Booking records,
    // not entered manually in the form.
    if (module === "bookings") {
      payload.bookingDate = form.bookingDate ? parseBookingDateInput(form.bookingDate) : null;
      payload.deliveryDate = form.deliveryDate ? parseBookingDateInput(form.deliveryDate) : null;
      delete payload.estimatedValue;
      delete payload.makingEstimate;
      delete payload.remainingAmount;
      // Booking IDs are assigned by the backend and are never client-editable.
      delete payload.bookingNo;
    }
    try {
      const headers = !editingId && cashCreateModules.has(module)
        ? { "Idempotency-Key": createRequestKeyRef.current || newIdempotencyKey(module) }
        : undefined;
      if (!editingId && cashCreateModules.has(module) && !createRequestKeyRef.current) {
        createRequestKeyRef.current = headers["Idempotency-Key"];
      }
      await request(editingId ? `/admin/modules/${config.api}/${editingId}` : `/admin/modules/${config.api}`, {
        method: editingId ? "PUT" : "POST",
        headers,
        body: JSON.stringify(payload),
      });
      createRequestKeyRef.current = "";
      setShowForm(false);
      setMessage(editingId ? "Record updated." : "Record created.");
      await load();
    } catch (e) {
      setError(e.message || "Could not save this record.");
    } finally {
      setSaving(false);
    }
  };

  const requestAuditDeletion = (ids) => {
    if (!auditDeleteOnly || deletingAuditSelection) return;
    const normalizedIds = Array.from(new Set(
      (ids || []).map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)
    ));
    if (!normalizedIds.length) return;
    setPendingAuditDeleteIds(normalizedIds);
    setAuditDeletePassword("");
    setAuditDeletePasswordError("");
    setAuditDeleteDialogOpen(true);
  };

  const closeAuditDeleteDialog = () => {
    if (deletingAuditSelection) return;
    setAuditDeleteDialogOpen(false);
    setAuditDeletePassword("");
    setAuditDeletePasswordError("");
    setPendingAuditDeleteIds([]);
  };

  const remove = async (row) => {
    if (auditDeleteOnly) {
      requestAuditDeletion([row.id]);
      return;
    }
    if (!window.confirm(`Delete this ${config.title.toLowerCase()} record?`)) return;
    setError("");
    setMessage("");
    try {
      await request(`/admin/modules/${config.api}/${row.id}`, { method: "DELETE" });
      setMessage("Record deleted.");
      await load();
    } catch (e) {
      setError(e.message || "Could not delete record.");
    }
  };

  const deleteSelectedAuditLogs = () => {
    if (!auditDeleteOnly || deletingAuditSelection || !selectedVisibleAuditRows.length) return;
    requestAuditDeletion(selectedVisibleAuditRows.map((row) => row.id));
  };

  const confirmPermanentAuditDeletion = async (event) => {
    event.preventDefault();
    if (!pendingAuditDeleteIds.length || deletingAuditSelection) return;
    if (!auditDeletePassword.trim()) {
      setAuditDeletePasswordError("Enter the administrator password to permanently delete these records.");
      return;
    }

    setDeletingAuditSelection(true);
    setAuditDeletePasswordError("");
    setError("");
    setMessage("");
    try {
      const result = await request("/admin/audit-logs/permanent-delete", {
        method: "POST",
        headers: { "X-Admin-Password": auditDeletePassword },
        body: JSON.stringify({ ids: pendingAuditDeleteIds }),
      });
      const deletedCount = Number(result.deletedCount ?? pendingAuditDeleteIds.length);
      setAuditDeleteDialogOpen(false);
      setAuditDeletePassword("");
      setAuditDeletePasswordError("");
      setPendingAuditDeleteIds([]);
      setSelectedAuditIds([]);
      setAuditPage(1);
      await load();
      setMessage(`${deletedCount} audit log record(s) permanently deleted. This action cannot be undone.`);
    } catch (deleteError) {
      setAuditDeletePassword("");
      setAuditDeletePasswordError(deleteError.message || "Could not verify the administrator password.");
    } finally {
      setDeletingAuditSelection(false);
    }
  };

  const updateLeaveStatus = async (row, status) => {
    const confirmation = status === "APPROVED"
      ? "Approve this leave? All covered dates will automatically become locked ABSENT attendance."
      : status === "CANCELLED"
        ? "Cancel this leave? System-generated attendance will be removed and previous manual attendance restored."
        : "Reject this leave request?";
    if (!window.confirm(confirmation)) return;
    setError("");
    setMessage("");
    try {
      await request(`/admin/modules/leaves/${row.id}`, {
        method: "PUT",
        body: JSON.stringify({ status })
      });
      setMessage(status === "APPROVED"
        ? "Leave approved. Covered attendance dates are now locked ABSENT."
        : status === "CANCELLED"
          ? "Leave cancelled and attendance reconciled."
          : "Leave request rejected.");
      await load();
    } catch (statusError) {
      setError(statusError.message || "Could not update leave status.");
    }
  };

  const showActions = auditDeleteOnly || (!config.readOnly && !config.appendOnly) || module === "bookings";
  const columnCount = config.columns.length + (showActions ? 1 : 0) + (auditDeleteOnly ? 1 : 0);
  const stats = module === "inventory" ? [
    ["Total Items", rows.length, Package], ["Gold Items", rows.filter(x=>String(x.metalType).toUpperCase()==="GOLD").length, Gem],
    ["Silver Items", rows.filter(x=>String(x.metalType).toUpperCase()==="SILVER").length, Gem], ["In Stock", rows.filter(x=>String(x.status).toUpperCase()==="IN_STOCK").length, ShieldCheck]
  ] : module === "karigars" ? [
    ["Total Karigars", rows.length, Users], ["Active", rows.filter(x=>String(x.status).toUpperCase()==="ACTIVE").length, ShieldCheck],
    ["On Hold", rows.filter(x=>String(x.status).toUpperCase()==="ON_HOLD").length, Clock3], ["Specialities", new Set(rows.map(x=>x.speciality).filter(Boolean)).size, Hammer]
  ] : module === "leaves" ? [
    ["Total Leave Requests", rows.length, CalendarDays],
    ["Pending", rows.filter((row) => String(row.status).toUpperCase() === "PENDING").length, Clock3],
    ["Approved", rows.filter((row) => String(row.status).toUpperCase() === "APPROVED").length, CheckCircle2],
    ["Rejected / Cancelled", rows.filter((row) => ["REJECTED", "CANCELLED", "REVOKED"].includes(String(row.status).toUpperCase())).length, XCircle]
  ] : [];
  const printBooking = (row) => {
    const safe = (value) => String(value ?? "—").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[character]));
    const formatDate = (value) => {
      if (!value) return "—";
      const parsed = new Date(String(value).slice(0, 10) + "T00:00:00");
      return Number.isNaN(parsed.getTime())
        ? safe(value)
        : parsed.toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" });
    };
    const formatWeight = (value) => Number(value || 0).toLocaleString("en-IN", { maximumFractionDigits: 3 });
    const itemValue = Number(row.estimatedValue || 0);
    const making = Number(row.makingEstimate || 0);
    const estimate = itemValue + making;
    const advance = Number(row.advanceAmount || 0);
    const status = String(row.status || "OPEN").replaceAll("_", " ").toUpperCase();
    const logoUrl = window.location.origin + "/nkj-sidebar-logo-ornate.png";
    const title = "Pre-Booking & Advance Receipt " + safe(row.bookingNo);

    const html =
      '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>' +
      '<style>' +
      '@page{size:A4;margin:0}' +
      '*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      'html,body{margin:0;padding:0;background:#eee9e0;color:#302329;font-family:Arial,Helvetica,sans-serif}' +
      'body{padding:18px}' +
      '.sheet{position:relative;width:210mm;min-height:297mm;margin:0 auto;padding:13mm 13mm 11mm;background:#fffdf9;border:1px solid #d5b66c;box-shadow:0 8px 30px rgba(40,20,10,.14);overflow:hidden}' +
      '.sheet:before{content:"";position:absolute;inset:5mm;border:1px solid #ead9b3;pointer-events:none}' +
      '.topline{height:6px;margin:-13mm -13mm 8mm;background:linear-gradient(90deg,#69001c,#f1d58d,#8b102c,#dfbd6c)}' +
      '.brand{display:flex;align-items:center;gap:16px;padding:16px 19px;background:linear-gradient(125deg,#790020 0%,#4b0017 62%,#31000f 100%);border:3px double #d7b45f;border-radius:13px;color:#fff;box-shadow:0 4px 0 #ead8ad}' +
      '.brand img{width:70px;height:70px;object-fit:contain;flex:none;border-radius:50%;background:#fff8e8;border:2px solid #dfc16e;padding:3px}' +
      '.brand-copy{flex:1;min-width:0}.brand-name{margin:0;color:#f7d77f;font-family:Georgia,serif;font-size:24px;font-weight:700;letter-spacing:.55px;text-transform:uppercase}.brand-sub{margin:5px 0 0;color:#fff;font-family:Georgia,serif;font-size:11px;letter-spacing:2.2px;text-transform:uppercase}.brand-address{margin:7px 0 0;color:#f3e6c7;font-size:10px;letter-spacing:.3px}' +
      '.brand-tag{align-self:flex-start;border:1px solid rgba(239,211,137,.7);border-radius:30px;padding:7px 10px;color:#f7dc96;font-size:8px;font-weight:700;letter-spacing:1px;white-space:nowrap}' +
      '.receipt-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;margin:23px 0 15px;padding-bottom:13px;border-bottom:2px solid #d8bd7d}' +
      '.eyebrow{margin:0 0 6px;color:#a27a2c;font-size:8px;font-weight:700;letter-spacing:2px;text-transform:uppercase}.receipt-title{margin:0;color:#69001d;font-family:Georgia,serif;font-size:24px}.receipt-caption{margin:5px 0 0;color:#776c63;font-size:10px;line-height:1.45}' +
      '.booking-chip{min-width:185px;padding:10px 13px;border-radius:9px;background:#fff7e7;border:1px solid #e3ce9c;text-align:right}.booking-chip span{display:block;color:#94712c;font-size:8px;font-weight:700;letter-spacing:1.1px;text-transform:uppercase}.booking-chip strong{display:block;margin-top:4px;color:#650019;font-size:14px;letter-spacing:.4px}.booking-chip small{display:block;margin-top:5px;color:#776c63;font-size:9px}' +
      '.section-label{margin:17px 0 8px;color:#7b1730;font-size:8px;font-weight:700;letter-spacing:1.45px;text-transform:uppercase}' +
      '.info-grid{display:grid;grid-template-columns:1.1fr .9fr;gap:11px}.info-card{min-height:82px;padding:12px 14px;background:#fcfaf6;border:1px solid #e8dfce;border-radius:8px}.info-title{margin:0 0 8px;color:#9b762d;font-size:8px;font-weight:700;letter-spacing:1.15px;text-transform:uppercase}.customer-name{margin:0 0 5px;color:#3a1820;font-size:14px;font-weight:700}.info-line{margin:3px 0;color:#625950;font-size:10px;line-height:1.45}.info-line b{color:#35292a}' +
      '.details{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #e2d4b7;border-radius:8px;overflow:hidden;font-size:9px}.details th{padding:10px 8px;background:#6c001d;color:#f9e9bf;text-align:left;font-size:7.5px;letter-spacing:.55px;text-transform:uppercase}.details td{padding:12px 8px;border-bottom:1px solid #eee6d8;color:#3f3432;vertical-align:top}.details tr:last-child td{border-bottom:0}.details .desc{font-weight:700;color:#650019}.details .muted{display:block;margin-top:4px;color:#82776d;font-size:8px}.details .right{text-align:right;white-space:nowrap}.details .total-row td{background:#fff9eb;font-weight:700;color:#650019}' +
      '.summary-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px}.summary-card{padding:14px 15px;border:1px solid #dfd2b5;border-radius:9px;background:#fffdf8}.summary-card.advance{border-color:#d4b66c;background:linear-gradient(135deg,#fff8e8,#fffdf8)}.summary-label{color:#85745b;font-size:8px;font-weight:700;letter-spacing:1.05px;text-transform:uppercase}.summary-amount{margin-top:7px;color:#63001b;font-family:Georgia,serif;font-size:22px;font-weight:700}.summary-card.advance .summary-amount{color:#17613f}.summary-hint{margin-top:5px;color:#887d71;font-size:8px;line-height:1.45}.recorded{display:inline-block;margin-top:8px;padding:4px 7px;border-radius:20px;background:#e8f3eb;color:#17613f;font-size:7px;font-weight:700;letter-spacing:.65px;text-transform:uppercase}' +
      '.notice{margin-top:16px;padding:13px 15px;border:1px solid #e7d6ae;border-left:4px solid #b78a34;border-radius:0 8px 8px 0;background:#fff9ed;color:#69583f;font-size:9px;line-height:1.6}.notice b{color:#6b001d}.notice-title{display:block;margin-bottom:4px;color:#6b001d;font-size:8px;font-weight:700;letter-spacing:1px;text-transform:uppercase}' +
      '.delivery-row{display:grid;grid-template-columns:1fr 1fr;gap:11px;margin-top:13px}.delivery-box{padding:10px 13px;border-radius:8px;background:#f8f5ef;border:1px solid #e8dfcf}.delivery-box span{display:block;color:#93732e;font-size:7.5px;font-weight:700;letter-spacing:1px;text-transform:uppercase}.delivery-box strong{display:block;margin-top:5px;color:#48212b;font-size:10px}' +
      '.signatures{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:38px}.signature{padding-top:8px;border-top:1px solid #988c79;text-align:center;color:#6e6258;font-size:9px}.signature span{display:block;margin-top:4px;color:#9a8c7d;font-size:8px}' +
      '.footer{margin-top:25px;padding-top:12px;border-top:1px solid #e4d7bd;text-align:center;color:#876e48;font-size:8px;letter-spacing:.3px;line-height:1.5}.footer strong{display:block;margin-bottom:4px;color:#69001d;font-family:Georgia,serif;font-size:12px}' +
      '@media screen and (max-width:760px){body{padding:0}.sheet{width:100%;min-height:100vh;padding:20px;border:0;box-shadow:none}.topline{margin:-20px -20px 14px}.brand{gap:10px;padding:12px}.brand img{width:54px;height:54px}.brand-name{font-size:17px}.brand-tag{display:none}.receipt-head{align-items:flex-start;flex-direction:column}.booking-chip{width:100%;text-align:left}.info-grid{grid-template-columns:1fr}.details{font-size:8px}.details th,.details td{padding:8px 5px}.summary-amount{font-size:19px}.delivery-row{grid-template-columns:1fr}}' +
      '@media print{html,body{width:210mm;height:297mm;background:#fff}body{padding:0}.sheet{width:210mm;min-height:297mm;margin:0;padding:13mm 13mm 11mm;border:0;box-shadow:none;page-break-after:avoid}.topline{margin:-13mm -13mm 8mm}.brand,.details th,.summary-card,.notice,.signatures,.footer{break-inside:avoid}}' +
      '</style></head><body><main class="sheet">' +
      '<div class="topline"></div>' +
      '<header class="brand">' +
      '<img src="' + safe(logoUrl) + '" alt="NKJ logo" onerror="this.style.display=\'none\'">' +
      '<div class="brand-copy"><h1 class="brand-name">Nandikishor Jewellery Works</h1><p class="brand-sub">Jewellery • Trust • Tradition</p><p class="brand-address">Sasra, Gopiballavpur, Jhargram</p></div>' +
      '<div class="brand-tag">NKJ • CUSTOMER COPY</div></header>' +
      '<section class="receipt-head"><div><p class="eyebrow">Booking confirmation & payment acknowledgement</p><h2 class="receipt-title">Pre-Booking Receipt</h2><p class="receipt-caption">A record of the jewellery booking details and advance payment received.</p></div>' +
      '<div class="booking-chip"><span>Booking reference</span><strong>' + safe(row.bookingNo) + '</strong><small>Booking date: ' + formatDate(row.bookingDate) + '</small></div></section>' +
      '<p class="section-label">Customer & booking information</p>' +
      '<section class="info-grid"><div class="info-card"><p class="info-title">Customer details</p><p class="customer-name">' + safe(row.customerName) + '</p>' +
      '<p class="info-line"><b>Mobile:</b> ' + safe(row.mobile) + '</p><p class="info-line"><b>Booking date:</b> ' + formatDate(row.bookingDate) + '</p></div>' +
      '<div class="info-card"><p class="info-title">Booking details</p><p class="info-line"><b>Metal type:</b> ' + safe(row.metalType) + '</p>' +
      '<p class="info-line"><b>Purity:</b> ' + safe(row.purity) + '</p><p class="info-line"><b>Status:</b> ' + safe(status) + '</p></div></section>' +
      '<p class="section-label">Jewellery details & provisional estimate</p>' +
      '<table class="details"><thead><tr><th style="width:6%">No.</th><th style="width:31%">Description</th><th>Purity</th><th class="right">Weight</th><th class="right">Rate / g</th><th class="right">Estimated value</th></tr></thead><tbody>' +
      '<tr><td>01</td><td class="desc">' + safe(row.description) + '<span class="muted">' + safe(row.metalType) + ' jewellery booking</span></td>' +
      '<td>' + safe(row.purity) + '</td><td class="right">' + formatWeight(row.estimatedWeight) + ' g</td>' +
      '<td class="right">₹ ' + money(row.estimatedRate) + '</td><td class="right">₹ ' + money(itemValue) + '</td></tr>' +
      (making > 0
        ? '<tr><td colspan="5">Estimated making charges</td><td class="right">₹ ' + money(making) + '</td></tr>'
        : '') +
      '<tr class="total-row"><td colspan="5">Total provisional booking estimate</td><td class="right">₹ ' + money(estimate) + '</td></tr>' +
      '</tbody></table>' +
      '<section class="summary-grid"><div class="summary-card"><div class="summary-label">Provisional jewellery estimate</div><div class="summary-amount">₹ ' + money(estimate) + '</div>' +
      '<div class="summary-hint">Indicative estimate based on the booking details. Final value is confirmed at billing.</div></div>' +
      '<div class="summary-card advance"><div class="summary-label">Advance payment received</div><div class="summary-amount">₹ ' + money(advance) + '</div>' +
      '<div class="summary-hint">This payment is recorded independently from the provisional jewellery estimate.</div><span class="recorded">Payment recorded</span></div></section>' +
      '<section class="delivery-row"><div class="delivery-box"><span>Expected delivery</span><strong>' + formatDate(row.deliveryDate) + '</strong></div>' +
      '<div class="delivery-box"><span>Booking status</span><strong>' + safe(status) + '</strong></div></section>' +
      '<div class="notice"><span class="notice-title">Important payment note</span><b>Advance is independent of the estimate.</b> The advance received is not capped by, or subtracted from, the provisional jewellery estimate on this receipt. It is recorded separately and will be reconciled when the final sales invoice is prepared. This document is a booking and advance receipt, not a final tax invoice. Final weight, rate, making charges and applicable taxes are confirmed at billing.</div>' +
      '<section class="signatures"><div class="signature">Customer signature<span>Confirmation of booking details</span></div><div class="signature">For Nandikishor Jewellery Works<span>Authorised signatory</span></div></section>' +
      '<footer class="footer"><strong>Thank you for choosing Nandikishor Jewellery Works</strong>Sasra, Gopiballavpur, Jhargram • Please keep this receipt for your records.</footer>' +
      '</main></body></html>';

    const printWindow = window.open("", "_blank", "width=900,height=1100");
    if (!printWindow) {
      setError("Allow popups to print this Pre-Booking receipt.");
      return;
    }
    printWindow.onload = async () => {
      try {
        await Promise.all(Array.from(printWindow.document.images).map((image) =>
          typeof image.decode === "function" ? image.decode().catch(() => {}) : Promise.resolve()
        ));
        if (printWindow.document.fonts?.ready) await printWindow.document.fonts.ready;
      } catch (_) {
        // Printing should continue even when a decorative logo cannot be loaded.
      }
      printWindow.focus();
      printWindow.print();
    };
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
  };

  return (
    <Page active={module}>
      <section className="nkj-module-page">
        <div className="nkj-module-heading">
          <div>
            <span className="eyebrow">OWNER WORKSPACE</span>
            <h2>{config.title}</h2>
            <p>{config.description}</p>
          </div>
          <div className="nkj-module-actions">
            
            {!config.readOnly && !config.singleRecord && <button className="primary" onClick={startCreate}><Plus size={17} /> Add Record</button>}
          </div>
        </div>

        {error && <p className="error">{error}</p>}
        {message && <p className="success">{message}</p>}

        {stats.length > 0 && <div className="nkj-module-kpis">{stats.map(([label,value,Icon])=><div key={label}><Icon size={20}/><span>{label}</span><strong>{value}</strong></div>)}</div>}
        <div className={`nkj-module-toolbar ${staffLinkedModule ? "has-staff-filter" : ""}`}>
          {staffLinkedModule && (
            <label className="nkj-module-staff-filter">
              <span>Staff member</span>
              <select value={staffFilter} onChange={(event) => {
                const next = new URLSearchParams(searchParams);
                if (event.target.value) next.set("staffId", event.target.value);
                else next.delete("staffId");
                setSearchParams(next, { replace: true });
              }}>
                <option value="">All staff</option>
                {staffOptions.map((person) => <option key={person.id} value={String(person.id)}>{person.staffCode || `NKJ-STF-${String(person.id).padStart(5, "0")}`} — {person.fullName}</option>)}
              </select>
            </label>
          )}
          <Search size={18} />
          <input value={search} onChange={(event) => { setSearch(event.target.value); if (auditDeleteOnly) { setAuditPage(1); setSelectedAuditIds([]); } }} placeholder={`Search ${config.title.toLowerCase()}...`} />
          <span>{filtered.length} records</span>
        </div>

        {auditDeleteOnly && (
          <div className="nkj-audit-bulk-toolbar">
            <label className="nkj-audit-select-all">
              <input
                type="checkbox"
                checked={allVisibleAuditRowsSelected}
                onChange={(event) => toggleCurrentAuditPage(event.target.checked)}
                disabled={!visibleRows.length || loading || deletingAuditSelection}
                aria-label="Select all audit log records on this page"
              />
              <span>
                Select All
                <small>Current page · {visibleRows.length} records</small>
              </span>
            </label>
            <span className="nkj-audit-selected-count">
              {selectedVisibleAuditRows.length} selected
            </span>
            <button
              type="button"
              className="nkj-audit-delete-selected"
              onClick={deleteSelectedAuditLogs}
              disabled={!selectedVisibleAuditRows.length || loading || deletingAuditSelection}
            >
              <Trash2 size={16} />
              {deletingAuditSelection
                ? "Deleting…"
                : `Delete Selected (${selectedVisibleAuditRows.length})`}
            </button>
          </div>
        )}

        {showForm && !config.readOnly && !auditDeleteOnly && (
          <form className="nkj-module-form" onSubmit={save}>
            <div className="nkj-module-form-head">
              <div>
                <h3>{editingId ? "Edit record" : "New record"}</h3>
                {module === "bookings" && (
                  <p className="nkj-booking-id-note">
                    Booking ID is generated automatically after saving. No manual ID entry is needed.
                  </p>
                )}
              </div>
              <button type="button" className="icon-btn" onClick={() => setShowForm(false)}><X size={18} /></button>
            </div>
            <div className="nkj-module-fields">
              {formFields.map((field) => (
                <React.Fragment key={field[0]}>
                <label>
                  <span>{field[1]}{field[3] ? " *" : ""}</span>
                  {module === "bookings" && ["bookingDate", "deliveryDate"].includes(field[0]) ? (
                    <>
                      <div className="nkj-booking-date-control">
                        <input
                          className="nkj-booking-date-text"
                          required={!!field[3]}
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          placeholder="DD-MM-YYYY"
                          maxLength={10}
                          minLength={10}
                          pattern="[0-9]{2}-[0-9]{2}-[0-9]{4}"
                          value={form[field[0]]}
                          onChange={(event) => setForm((current) => ({
                            ...current,
                            [field[0]]: formatBookingDateTyping(event.target.value),
                          }))}
                        />
                        <button
                          type="button"
                          className="nkj-booking-date-picker-button"
                          aria-label={`Choose ${field[1].toLowerCase()}`}
                          title="Open calendar"
                          onClick={() => {
                            const picker = bookingDatePickerRefs.current[field[0]];
                            if (!picker) return;
                            try {
                              if (typeof picker.showPicker === "function") picker.showPicker();
                              else picker.click();
                            } catch {
                              picker.click();
                            }
                          }}
                        >
                          <CalendarDays size={17} />
                        </button>
                        <input
                          ref={(element) => { bookingDatePickerRefs.current[field[0]] = element; }}
                          className="nkj-booking-date-native-picker"
                          type="date"
                          aria-hidden="true"
                          tabIndex={-1}
                          min={field[0] === "deliveryDate"
                            ? (parseBookingDateInput(form.bookingDate) || MIN_BOOKING_DATE)
                            : MIN_BOOKING_DATE}
                          max={MAX_BOOKING_DATE}
                          value={parseBookingDateInput(form[field[0]])}
                          onChange={(event) => setForm((current) => ({
                            ...current,
                            [field[0]]: formatBookingDateInput(event.target.value),
                          }))}
                        />
                      </div>
                      <small className="nkj-field-hint">Type DD-MM-YYYY or choose a date from the calendar. Only real dates from 1900 to 2100 are accepted.</small>
                    </>
                  ) : field[2] === "file" ? (
                    <>
                      <input type="file" accept={field[0] === "purchaseBill" ? "image/*,.pdf" : "image/*"} onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        const maxSize = field[0] === "purchaseBill" ? 5 * 1024 * 1024 : 2 * 1024 * 1024;
                        if (file.size > maxSize) { setError(field[0] === "purchaseBill" ? "Purchase bill must be 5 MB or smaller." : "Photo must be 2 MB or smaller."); event.target.value = ""; return; }
                        const reader = new FileReader();
                        reader.onload = () => setForm(current => ({ ...current, [field[0]]: String(reader.result || "") }));
                        reader.readAsDataURL(file);
                      }} />
                      {form[field[0]] && (String(form[field[0]]).startsWith("data:image/") ? <img className="nkj-staff-photo-preview" src={form[field[0]]} alt="File preview" /> : <a className="nkj-file-preview-link" href={form[field[0]]} download={field[0] === "purchaseBill" ? "purchase-bill" : "uploaded-file"}>Attached file</a>)}
                    </>
                  ) : field[2] === "textarea" ? (
                    <textarea required={!!field[3]} rows={2} value={form[field[0]]} onChange={(event) => setForm({ ...form, [field[0]]: event.target.value })} />
                  ) : field[2] === "salary-select" ? (
                    <>
                      <select required value={form[field[0]]} onChange={(event) => setForm((current) => ({ ...current, [field[0]]: event.target.value }))} disabled={!salaryOptions.some((record) => Number(record.remainingSalary || 0) > 0)}>
                        <option value="">Select staff payroll record</option>
                        {salaryOptions.filter((record) => Number(record.remainingSalary || 0) > 0 || String(record.id) === String(form[field[0]])).map((record) => (
                          <option key={record.id} value={String(record.id)}>
                            {record.staffCode || `NKJ-STF-${String(record.staffId).padStart(5, "0")}`} — {record.staffName} · {record.payrollMonth} · Due ₹{money(record.remainingSalary)}
                          </option>
                        ))}
                      </select>
                      <small className="nkj-field-hint">Select an existing payroll record. The receipt is linked to that staff member and updates the remaining salary automatically.</small>
                    </>
                  ) : field[2] === "staff-select" ? (
                    <>
                      <select
                        required={!!field[3]}
                        value={form[field[0]]}
                        disabled={!hasActiveStaff && !editingId}
                        onChange={(event) => {
                          const selectedId = event.target.value;
                          const selectedStaff = staffOptions.find((person) => String(person.id) === selectedId);
                          setForm((current) => {
                            const next = { ...current, [field[0]]: selectedId };
                            if (module === "salary" && selectedStaff && !next.basicSalary) {
                              next.basicSalary = String(selectedStaff.monthlySalary ?? "");
                            }
                            return next;
                          });
                        }}
                      >
                        <option value="">Select active staff member</option>
                        {staffOptions
                          .filter((person) => String(person.status || "").toUpperCase() === "ACTIVE" || (editingId && String(person.id) === String(form[field[0]])))
                          .map((person) => {
                            const inactive = String(person.status || "").toUpperCase() !== "ACTIVE";
                            const staffCode = person.staffCode || `NKJ-STF-${String(person.id).padStart(5, "0")}`;
                            return <option key={person.id} value={String(person.id)}>{staffCode} — {person.fullName || "Staff member"}{inactive ? " (Inactive · existing record)" : ""}</option>;
                          })}
                      </select>
                      <small className="nkj-field-hint">Only active staff can be selected for a new record. The staff ID is saved as a secure database link.</small>
                    </>
                  ) : field[2] === "select" ? (
                    <select required={!!field[3]} value={form[field[0]]} onChange={(event) => setForm({ ...form, [field[0]]: event.target.value })}>
                      <option value="">Select</option>
                      {(field[4] || []).map((value) => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}
                    </select>
                  ) : (
                    <>
                      <input required={!!field[3]} type={field[2]}
                        min={
                          field[2] === "number" ? "0"
                            : module === "bookings" && field[0] === "bookingDate" ? MIN_BOOKING_DATE
                              : module === "bookings" && field[0] === "deliveryDate" ? (form.bookingDate || MIN_BOOKING_DATE)
                                : module === "leaves" && field[0] === "toDate" ? (form.fromDate || undefined)
                                  : undefined
                        }
                        max={
                          module === "bookings" && ["bookingDate", "deliveryDate"].includes(field[0]) ? MAX_BOOKING_DATE
                            : module === "leaves" && field[0] === "fromDate" ? (form.toDate || undefined)
                              : undefined
                        }
                        step={field[2] === "number" ? "0.001" : undefined}
                        inputMode={module === "bookings" && field[0] === "mobile" ? "numeric" : undefined}
                        autoComplete={module === "bookings" && field[0] === "mobile" ? "tel-national" : undefined}
                        maxLength={module === "bookings" && field[0] === "mobile" ? 10 : undefined}
                        minLength={module === "bookings" && field[0] === "mobile" ? 10 : undefined}
                        pattern={module === "bookings" && field[0] === "mobile" ? "[0-9]{10}" : undefined}
                        value={form[field[0]]}
                        onChange={(event) => {
                          const nextValue = module === "bookings" && field[0] === "mobile"
                            ? event.target.value.replace(/[^0-9]/g, "").slice(0, 10)
                            : event.target.value;
                          setForm((current) => ({ ...current, [field[0]]: nextValue }));
                        }} />
                    </>
                  )}
                </label>
                {module === "bookings" && field[0] === "estimatedRate" && (
                  <div className="nkj-estimated-value-preview" aria-live="polite">
                    <div>
                      <span>ESTIMATED VALUE</span>
                      <small>Estimated weight × estimated rate</small>
                    </div>
                    <strong>
                      {estimatedValuePreview == null ? "—" : `₹ ${money(estimatedValuePreview)}`}
                    </strong>
                  </div>
                )}
                </React.Fragment>
              ))}
            </div>
            {module === "salary" && form.staffId && form.payrollMonth && (
              <div className="nkj-payroll-linked-review">
                <div><b>Linked staff records</b><small>Review attendance and approved leave for this staff member and payroll month before entering the unpaid absence deduction. No deduction is assumed automatically.</small></div>
                <Link to={`/attendance?staffId=${form.staffId}`}><CalendarCheck size={14} /> Review Attendance</Link>
                <Link to={`/leaves?staffId=${form.staffId}`}><ClipboardList size={14} /> Review Leave</Link>
              </div>
            )}
            <div className="nkj-module-form-actions">
              <button type="button" className="secondary" onClick={() => setShowForm(false)}>Cancel</button>
              <button type="submit" className="primary" disabled={saving || staffSelectionBlocked || salarySelectionBlocked}><Save size={16} />{saving ? "Saving…" : "Save Record"}</button>
            </div>
          </form>
        )}

        <div className="panel nkj-module-table">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  {auditDeleteOnly && <th className="nkj-audit-select-column" aria-label="Select record" />}
                  {config.columns.map(([key, label]) => <th key={key}>{label}</th>)}
                  {showActions && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id}>
                    {auditDeleteOnly && (
                      <td className="nkj-audit-select-column">
                        <input
                          type="checkbox"
                          checked={selectedAuditIds.includes(String(row.id))}
                          onChange={(event) => toggleAuditRow(row, event.target.checked)}
                          disabled={deletingAuditSelection || loading}
                          aria-label={`Select audit log record ${row.id}`}
                        />
                      </td>
                    )}
                    {config.columns.map(([key]) => <td key={key}>
                      {key === "staffName" && row.staffId
                        ? <Link className="nkj-module-staff-link" to={`/staff?staffId=${row.staffId}`}>{row[key] || "Staff member"}</Link>
                        : module === "leaves" && key === "status"
                          ? <span className={`nkj-status-pill ${String(row.status || "").toLowerCase()}`}>{String(row.status || "PENDING").replaceAll("_", " ")}</span>
                          : businessCodeFields.has(key) && row[key] ? <span className="nkj-business-code">{row[key]}</span> : display(key, row[key])}
                    </td>)}
                    {showActions && <td><div className="nkj-row-actions">
                      {!auditDeleteOnly && !config.readOnly && !config.appendOnly && <button className="small-action" onClick={() => startEdit(row)}><Pencil size={14} /> Edit</button>}
                      {module === "leaves" && String(row.status).toUpperCase() === "PENDING" && <>
                        <button className="small-action nkj-leave-approve-action" onClick={() => updateLeaveStatus(row, "APPROVED")}>Approve</button>
                        <button className="small-action nkj-leave-reject-action" onClick={() => updateLeaveStatus(row, "REJECTED")}>Reject</button>
                      </>}
                      {module === "leaves" && String(row.status).toUpperCase() === "APPROVED" && <button className="small-action nkj-leave-reject-action" onClick={() => updateLeaveStatus(row, "CANCELLED")}>Cancel Leave</button>}
                      {module === "bookings" && <button className="small-action" onClick={() => printBooking(row)}><Printer size={14}/> Print</button>}
                      {(auditDeleteOnly || (!config.readOnly && !config.appendOnly)) && <button className="small-action nkj-delete-action" onClick={() => remove(row)}><Trash2 size={14} /> Delete</button>}
                    </div></td>}
                  </tr>
                ))}
                {!loading && !filtered.length && <tr><td colSpan={columnCount} className="empty">No records found.</td></tr>}
                {loading && <tr><td colSpan={columnCount} className="empty">Loading records…</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
        {auditDeleteOnly && (
          <div className="nkj-audit-pagination">
            <span>
              Showing {filtered.length ? auditPageStart + 1 : 0}–{Math.min(auditPageStart + auditPageSize, filtered.length)} of {filtered.length} records
            </span>
            <div>
              <button
                type="button"
                onClick={() => { setAuditPage((page) => Math.max(1, page - 1)); setSelectedAuditIds([]); }}
                disabled={auditPage <= 1 || loading || deletingAuditSelection}
              >
                <ChevronLeft size={16} /> Previous
              </button>
              <strong>Page {auditPage} of {auditPageCount}</strong>
              <button
                type="button"
                onClick={() => { setAuditPage((page) => Math.min(auditPageCount, page + 1)); setSelectedAuditIds([]); }}
                disabled={auditPage >= auditPageCount || loading || deletingAuditSelection}
              >
                Next <ChevronRight size={16} />
              </button>
            </div>
          </div>
        )}
        {!auditDeleteOnly && (
          <p className="nkj-module-footnote">{config.readOnly ? "This register is read-only." : config.appendOnly ? "Posted transactions are append-only so linked balances and stock quantities cannot drift. Record a correcting transaction rather than editing or deleting a posted entry." : "Changes are saved to PostgreSQL and recorded in the owner audit log. Use the dedicated payment and stock workflows for reconciled financial and inventory transactions."}</p>
        )}
        {auditDeleteOnly && auditDeleteDialogOpen && (
          <div
            className="nkj-audit-delete-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) closeAuditDeleteDialog();
            }}
          >
            <form
              className="nkj-audit-delete-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="nkj-audit-delete-title"
              onSubmit={confirmPermanentAuditDeletion}
            >
              <div className="nkj-audit-delete-heading">
                <span><ShieldCheck size={21} /></span>
                <div>
                  <h3 id="nkj-audit-delete-title">Verify Administrator Password</h3>
                  <p>Permanently delete {pendingAuditDeleteIds.length} selected audit log {pendingAuditDeleteIds.length === 1 ? "entry" : "entries"}?</p>
                </div>
              </div>
              <div className="nkj-audit-delete-warning">
                <Trash2 size={16} />
                <span>This is a permanent deletion. These records cannot be recovered and no replacement audit entries will be created.</span>
              </div>
              <label className="nkj-audit-password-field">
                <span>Administrator password</span>
                <input
                  type="password"
                  value={auditDeletePassword}
                  onChange={(event) => {
                    setAuditDeletePassword(event.target.value);
                    setAuditDeletePasswordError("");
                  }}
                  placeholder="Enter administrator password"
                  autoComplete="current-password"
                  autoFocus
                  required
                  disabled={deletingAuditSelection}
                />
              </label>
              {auditDeletePasswordError && <p className="nkj-audit-password-error" role="alert">{auditDeletePasswordError}</p>}
              <footer>
                <button type="button" className="nkj-audit-cancel-delete" onClick={closeAuditDeleteDialog} disabled={deletingAuditSelection}>Cancel</button>
                <button type="submit" className="nkj-audit-confirm-delete" disabled={deletingAuditSelection || !auditDeletePassword.trim()}>
                  <Trash2 size={15} />
                  {deletingAuditSelection ? "Verifying & deleting…" : "Verify & Permanently Delete"}
                </button>
              </footer>
            </form>
          </div>
        )}
      </section>
    </Page>
  );
}
