import "./ErpModulePage.css";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, Pencil, Trash2, X, Save, Printer, Package, Gem, Users, ShieldCheck, Clock3, Hammer, CalendarCheck, ClipboardList, CalendarDays, CheckCircle2, XCircle, ChevronLeft, ChevronRight, Receipt } from "lucide-react";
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

const indiaMonthKey = (value) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}`;
};

const formatCustomerInvoiceDate = (value) => {
  if (!value) return "—";
  const raw = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return String(value);
  const date = new Date(`${raw}T00:00:00+05:30`);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "Asia/Kolkata",
    });
};

const getCustomerInvoiceStatus = (invoice) => {
  const total = Number(invoice?.grandTotal || 0);
  const paid = Number(invoice?.totalPaid || 0);
  const due = Number(invoice?.dueAmount ?? Math.max(0, total - paid));
  if (total > 0 && due <= 0.01) return "PAID";
  if (paid > 0.01) return "PARTIAL";
  return "PENDING";
};

export default function ErpModulePage({ module }) {
  const config = moduleConfig[module];
  const formFields = module === "bookings"
    ? config.fields.filter(([key]) => !["bookingNo", "makingEstimate", "remainingAmount"].includes(key))
    : config.fields;
  const auditDeleteOnly = module === "audit-logs";
  const auditPageSize = 15;
  const [rows, setRows] = useState([]);
  const [staffOptions, setStaffOptions] = useState([]);
  const [salaryOptions, setSalaryOptions] = useState([]);
  const [totalInvoiceCount, setTotalInvoiceCount] = useState(null);
  const [invoiceCountError, setInvoiceCountError] = useState("");
  const [customerInvoices, setCustomerInvoices] = useState([]);
  const [customerInvoiceLoading, setCustomerInvoiceLoading] = useState(false);
  const [customerInvoiceError, setCustomerInvoiceError] = useState("");
  const [invoiceHistoryRefreshKey, setInvoiceHistoryRefreshKey] = useState(0);
  const [selectedCustomerId, setSelectedCustomerId] = useState(null);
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

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const needsStaffLookup = ["attendance", "salary", "leaves", "salary-payments"].includes(module);
      const needsSalaryLookup = module === "salary-payments";
      const invoiceCountRequest = module === "customers"
        ? request("/invoices/count")
            .then((value) => ({ value }))
            .catch((invoiceError) => ({ error: invoiceError }))
        : Promise.resolve(null);
      const [data, staffData, salaryData, invoiceCountResult] = await Promise.all([
        request(`/admin/modules/${config.api}`),
        needsStaffLookup ? request("/admin/modules/staff") : Promise.resolve([]),
        needsSalaryLookup ? request("/admin/modules/salary") : Promise.resolve([]),
        invoiceCountRequest,
      ]);
      setRows(Array.isArray(data) ? data : []);
      if (needsStaffLookup) setStaffOptions(Array.isArray(staffData) ? staffData : []);
      if (needsSalaryLookup) setSalaryOptions(Array.isArray(salaryData) ? salaryData : []);
      if (module === "customers") {
        setInvoiceHistoryRefreshKey((current) => current + 1);
        if (invoiceCountResult?.error) {
          setTotalInvoiceCount(null);
          setInvoiceCountError(invoiceCountResult.error.message || "Total invoice count could not be loaded.");
        } else {
          setTotalInvoiceCount(Number(invoiceCountResult?.value?.invoiceCount ?? 0));
          setInvoiceCountError("");
        }
      }
    } catch (e) {
      setError(e.message || "Could not load records.");
    } finally {
      setLoading(false);
    }
  }, [config.api, module]);

  useEffect(() => { load(); }, [load]);
  useRealtimeRefresh(load, module === "customers" ? [config.api, "invoices", "dashboard", "reports", "transactions", "cashbook"] : [config.api, "dashboard", "reports", "transactions", "cashbook"]);
  useEffect(() => {
    if (module !== "customers") return undefined;
    const refreshCustomers = () => { load(); };
    window.addEventListener("nkj:customers-updated", refreshCustomers);
    return () => window.removeEventListener("nkj:customers-updated", refreshCustomers);
  }, [module, load]);

  useEffect(() => {
    if (module !== "customers" || selectedCustomerId == null) {
      setCustomerInvoices([]);
      setCustomerInvoiceLoading(false);
      setCustomerInvoiceError("");
      return undefined;
    }
    let active = true;
    setCustomerInvoiceLoading(true);
    setCustomerInvoiceError("");
    request(`/invoices/by-customer/${encodeURIComponent(selectedCustomerId)}`)
      .then((data) => {
        if (active) setCustomerInvoices(Array.isArray(data) ? data : []);
      })
      .catch((invoiceError) => {
        if (active) {
          setCustomerInvoices([]);
          setCustomerInvoiceError(invoiceError.message || "Could not load this customer's invoice history.");
        }
      })
      .finally(() => {
        if (active) setCustomerInvoiceLoading(false);
      });
    return () => { active = false; };
  }, [module, selectedCustomerId, invoiceHistoryRefreshKey]);
  useEffect(() => {
    setRows([]);
    setStaffOptions([]);
    setSalaryOptions([]);
    setTotalInvoiceCount(null);
    setInvoiceCountError("");
    setCustomerInvoices([]);
    setCustomerInvoiceLoading(false);
    setCustomerInvoiceError("");
    setInvoiceHistoryRefreshKey(0);
    setSelectedCustomerId(null);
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

  const selectedCustomer = module === "customers"
    ? rows.find((row) => String(row.id) === String(selectedCustomerId)) || null
    : null;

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
    // The estimated value is entered by the owner. The server validates and
    // stores that amount without recalculating it from weight and rate.
    if (module === "bookings") {
      payload.bookingDate = form.bookingDate ? parseBookingDateInput(form.bookingDate) : null;
      payload.deliveryDate = form.deliveryDate ? parseBookingDateInput(form.deliveryDate) : null;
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
  const tableColumns = module === "customers"
    ? [...config.columns, ["invoiceCount", "Total Invoices"]]
    : config.columns;
  const columnCount = tableColumns.length + (showActions ? 1 : 0) + (auditDeleteOnly ? 1 : 0);
  const currentIndiaMonth = indiaMonthKey(new Date());
  const stats = module === "customers" ? [
    ["Total Customers", rows.length, Users],
    ["Total Invoices", invoiceCountError ? "—" : (totalInvoiceCount ?? 0).toLocaleString("en-IN"), Receipt],
    ["Repeat Customers", rows.filter((row) => Number(row.invoiceCount || 0) > 1).length, CalendarCheck],
    ["New This Month", rows.filter((row) => indiaMonthKey(row.createdAt) === currentIndiaMonth).length, Plus]
  ] : module === "inventory" ? [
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
    const formatLabel = (value) => String(value ?? "—")
      .replaceAll("_", " ")
      .toLowerCase()
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
    const estimatedValue = Number(row.estimatedValue || 0);
    const making = Number(row.makingEstimate || 0);
    const advance = Number(row.advanceAmount || 0);
    const status = formatLabel(row.status || "OPEN");
    const logoUrl = window.location.origin + "/nkj-sidebar-logo-ornate.png";
    const necklaceUrl = window.location.origin + "/collection-necklaces.png";
    const leftFlourishUrl = window.location.origin + "/invoice-flourish-left.png";
    const rightFlourishUrl = window.location.origin + "/invoice-flourish-right.png";
    const title = "Pre-Booking Receipt " + safe(row.bookingNo);
    const icon = (body) => '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + body + '</svg>';
    const icons = {
      calendar: icon('<rect x="3.5" y="5" width="17" height="16" rx="2.2"/><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17M8 13h.01M12 13h.01M16 13h.01M8 17h.01M12 17h.01"/>'),
      user: icon('<circle cx="12" cy="8" r="3.2"/><path d="M5.2 20c.6-3.1 3.1-5 6.8-5s6.2 1.9 6.8 5"/>'),
      phone: icon('<path d="M7 3.8 4.8 5c-.9.5-1.2 1.6-.8 2.6 2.1 5.2 6.2 9.3 11.4 11.4 1 .4 2.1.1 2.6-.8l1.2-2.2-4-2.2-1.4 1.5a13.8 13.8 0 0 1-5.1-5.1l1.5-1.4-2.2-4Z"/>'),
      pin: icon('<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Z"/><circle cx="12" cy="10" r="2.2"/>'),
      layers: icon('<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/>'),
      gem: icon('<path d="m6 3 12 0 4 6-10 12L2 9l4-6Z"/><path d="m2 9 20 0M6 3l3 6 3 12 3-12 3-6"/>'),
      check: icon('<circle cx="12" cy="12" r="9"/><path d="m8 12 2.6 2.6L16.5 9"/>'),
      bookmark: icon('<path d="M6 4.5A1.5 1.5 0 0 1 7.5 3h9A1.5 1.5 0 0 1 18 4.5V21l-6-4-6 4V4.5Z"/>'),
      calculator: icon('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 11h2M14 11h2M8 15h2M14 15h2M8 18h8"/>'),
      rupee: icon('<path d="M6 4h12M6 8h12M8 4c5 0 7 2 7 5s-2 5-7 5l7 6"/>'),
      truck: icon('<path d="M3 6h11v11H3zM14 10h4l3 3v4h-7z"/><circle cx="7" cy="19" r="1.8"/><circle cx="18" cy="19" r="1.8"/>'),
      tag: icon('<path d="M3 12.5 12.5 3H21v8.5L11.5 21 3 12.5Z"/><circle cx="16.2" cy="7.8" r="1.2"/>'),
      info: icon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5h.01"/>')
    };

    const html =
      '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>' +
      '<style>' +
      '@page{size:A4;margin:0}' +
      '*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      'html,body{margin:0;padding:0;background:#eee9df;color:#302229;font-family:Arial,Helvetica,sans-serif}' +
      'body{padding:15px}' +
      '.sheet{position:relative;width:210mm;min-height:297mm;margin:0 auto;padding:7mm 7mm 6mm;background:#fffdf8;border:1.2px solid #c99c4e;box-shadow:0 8px 30px rgba(40,20,10,.15);overflow:hidden}' +
      '.sheet:before{content:"";position:absolute;inset:2.2mm;border:1px solid #ead7ad;pointer-events:none}' +
      '.topline{height:2.3mm;margin:-7mm -7mm 0;background:linear-gradient(90deg,#6c001e,#e3bd69,#8a1232,#e6c67d)}' +
      '.brand{position:relative;display:flex;align-items:center;gap:5mm;min-height:34mm;margin:0 -7mm;padding:4mm 8mm;background:linear-gradient(115deg,#74001f 0%,#4b0018 58%,#27000e 100%);border-bottom:2px solid #d5ad5d;color:#fff;overflow:hidden}' +
      '.brand:after{content:"";position:absolute;right:0;top:0;width:45%;height:100%;background:linear-gradient(90deg,rgba(74,0,20,0),rgba(40,0,12,.18));pointer-events:none}' +
      '.brand-logo{position:relative;z-index:1;width:27mm;height:27mm;flex:0 0 27mm;object-fit:contain;border-radius:50%;background:#fff8e9;border:1.1mm solid #d9b75f;padding:1mm;box-shadow:0 2px 8px rgba(0,0,0,.3)}' +
      '.brand-copy{position:relative;z-index:2;flex:1;min-width:0;border-left:1px solid rgba(241,212,142,.8);padding-left:6mm}' +
      '.brand-name{margin:0;color:#f5d47c;font:700 21pt/1.02 Georgia,"Times New Roman",serif;letter-spacing:.6px;text-transform:uppercase}' +
      '.brand-sub{margin:2mm 0 0;color:#fff;font:700 8.5pt Georgia,serif;letter-spacing:1.4px;text-transform:uppercase}' +
      '.brand-address{margin:1.5mm 0 0;color:#f4e8cc;font-size:8.5pt;font-weight:600;letter-spacing:.2px}' +
      '.brand-art{position:relative;z-index:2;width:34mm;height:30mm;flex:0 0 34mm;object-fit:contain;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))}' +
      '.receipt-head{display:grid;grid-template-columns:1fr 58mm;align-items:center;gap:5mm;margin:4mm 0 3mm;padding:0 1mm 3mm;border-bottom:1px solid #cdb47f}' +
      '.receipt-kicker{display:flex;align-items:center;justify-content:center;gap:3mm;margin:0 0 2.5mm;color:#39242b;font-size:7.3pt;font-weight:800;letter-spacing:1.4px;text-transform:uppercase;text-align:center}' +
      '.receipt-kicker:before,.receipt-kicker:after{content:"";height:1px;flex:1;background:linear-gradient(90deg,transparent,#bd8a34)}.receipt-kicker:after{background:linear-gradient(90deg,#bd8a34,transparent)}' +
      '.receipt-title-row{display:flex;align-items:center;gap:3mm}.receipt-title-row svg{width:12mm;height:12mm;fill:none;stroke:#76001f;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}' +
      '.receipt-title-icon{width:12mm;height:12mm;color:#76001f;flex:none}' +
      '.receipt-title{margin:0;color:#76001f;font:700 23pt/1 Georgia,"Times New Roman",serif}' +
      '.receipt-caption{margin:2mm 0 0 15mm;color:#4f4542;font-size:8.5pt;font-style:italic}' +
      '.booking-chip{padding:3mm 4mm;border:1px solid #b98a43;border-radius:4mm;background:#fffaf0;text-align:center}' +
      '.booking-chip span{display:block;color:#40302d;font-size:7.5pt;font-weight:800;letter-spacing:.8px;text-transform:uppercase}' +
      '.booking-chip strong{display:block;max-width:100%;margin:1mm 0;color:#790022;font-size:10.5pt;font-weight:900;line-height:1.2;letter-spacing:0;white-space:normal;overflow-wrap:anywhere;word-break:break-word}' +
      '.booking-chip small{display:flex;align-items:center;justify-content:center;gap:1.5mm;padding-top:1.5mm;border-top:1px solid #ead9bd;color:#4b4140;font-size:7.8pt}.booking-chip small svg{width:4mm;height:4mm;fill:none;stroke:#7b1932;stroke-width:1.8;flex:none}' +
      '.section-ribbon{display:flex;align-items:center;gap:2mm;width:max-content;max-width:100%;margin:2.6mm 0 1.6mm;padding:1.6mm 6mm 1.6mm 3.5mm;border-radius:2mm 7mm 7mm 2mm;background:linear-gradient(105deg,#760020,#a51c43 72%,#6c001c);color:#fff7e7;font:700 11pt Georgia,"Times New Roman",serif;box-shadow:0 1px 2px rgba(71,0,20,.18)}' +
      '.section-ribbon svg{width:5mm;height:5mm;fill:none;stroke:#fff0d1;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}' +
      '.info-grid{display:grid;grid-template-columns:1.12fr .95fr;gap:3mm;padding-top:2mm}' +
      '.info-card{position:relative;min-height:29mm;padding:11mm 3.5mm 2.5mm;border:1px solid #d3b77f;border-radius:3mm;background:linear-gradient(120deg,#fffefa,#fcf8ef);box-shadow:0 1mm 2mm rgba(70,35,15,.05)}' +
      '.info-card-title{position:absolute;top:1.7mm;left:3mm;right:auto;max-width:calc(100% - 6mm);display:inline-flex;align-items:center;gap:2mm;padding:1.2mm 3.5mm;border-radius:2mm 5mm 5mm 2mm;background:linear-gradient(100deg,#71001d,#99173a);color:#fff7e9;font:700 9.5pt Georgia,serif;line-height:1.15;white-space:normal;overflow-wrap:anywhere;z-index:1}' +
      '.info-card-title svg{width:4.2mm;height:4.2mm;fill:none;stroke:#fff1d5;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;flex:none}' +
      '.info-line{display:grid;grid-template-columns:7mm 27mm 3mm minmax(0,1fr);align-items:center;gap:1.2mm;min-height:7mm;border-bottom:1px solid #e9dfcc;color:#241f20;font-size:8.3pt}' +
      '.info-line:last-child{border-bottom:0}.info-line svg{width:5mm;height:5mm;fill:none;stroke:#7c1731;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
      '.info-line b{font-size:8pt}.info-line .value{min-width:0;overflow-wrap:anywhere;font-weight:600}' +
      '.booking-status{display:inline-block;padding:.7mm 2.5mm;border:1px solid #72a37b;border-radius:4mm;background:#edf8ee;color:#226536;font-size:8pt;font-weight:800}' +
      '.details{width:100%;border-collapse:separate;border-spacing:0;border:1px solid #d3b77f;border-radius:3mm;overflow:hidden;font-size:8.2pt}' +
      '.details th{padding:2.5mm 2mm;background:linear-gradient(100deg,#790020,#560018);color:#fff5df;text-align:center;font-size:8pt;font-weight:800;border-right:1px solid rgba(255,255,255,.2)}' +
      '.details td{padding:3mm 2mm;border-right:1px solid #e8dcc5;border-bottom:1px solid #e8dcc5;color:#342a29;text-align:center;vertical-align:middle}' +
      '.details td:last-child,.details th:last-child{border-right:0}.details .desc{text-align:left;font-weight:800;color:#6d1028}.details .muted{display:block;margin-top:1mm;color:#83756d;font-size:7.2pt;font-style:italic;font-weight:500}' +
      '.details .money{text-align:right;font-weight:700;white-space:nowrap}.details .estimate-cell{background:#fff8e8;color:#65001b;font-size:10pt;font-weight:900}' +
      '.details .total-row td{padding:2.7mm 3mm;background:#fff4dd;color:#790022;font-size:11pt;font-weight:900}.details .total-row td:first-child{text-align:left}.details .total-row td:last-child{width:27%;text-align:right;font-size:12pt;white-space:nowrap;overflow:visible}' +
      '.summary-grid{display:grid;grid-template-columns:1fr 1fr;gap:3.5mm;margin-top:3.5mm}' +
      '.summary-card{position:relative;min-height:26mm;padding:3.4mm 4mm;border:1px solid #d4b49b;border-radius:3mm;background:linear-gradient(120deg,#fff7f4,#fffdfa)}' +
      '.summary-card.advance{border-color:#b7c09b;background:linear-gradient(120deg,#f6fbf1,#fffefa)}' +
      '.summary-title{display:flex;align-items:center;gap:2mm;color:#711027;font:700 10.5pt Georgia,serif}' +
      '.summary-card.advance .summary-title{color:#205c35}.summary-title svg{width:6mm;height:6mm;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
      '.summary-amount{margin:1.5mm 0 0 10mm;color:#76001f;font:700 19pt/1 Georgia,"Times New Roman",serif}' +
      '.summary-card.advance .summary-amount{color:#176232}.summary-hint{margin:1.5mm 0 0;color:#514947;font-size:7.5pt;line-height:1.35}' +
      '.recorded{position:absolute;right:3mm;top:3mm;display:flex;align-items:center;gap:1mm;padding:1mm 2mm;border:1px solid #8daf91;border-radius:4mm;background:#eff8ef;color:#286239;font-size:6.5pt;font-weight:800}.recorded svg{width:3.5mm;height:3.5mm;fill:none;stroke:currentColor;stroke-width:2}' +
      '.delivery-row{display:grid;grid-template-columns:1fr 1fr;gap:3.5mm;margin-top:3mm}' +
      '.delivery-box{display:flex;align-items:center;gap:3mm;min-height:16mm;padding:2.5mm 4mm;border:1px solid #d9c39c;border-radius:3mm;background:#fffaf3}' +
      '.delivery-box svg{width:7mm;height:7mm;fill:none;stroke:#7c1731;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
      '.delivery-box span{display:block;color:#78142e;font:700 10pt Georgia,serif}.delivery-box strong{display:block;margin-top:1mm;color:#302229;font:700 12pt Georgia,serif}' +
      '.notice{display:grid;grid-template-columns:8mm 1fr;gap:2mm;margin-top:3.2mm;padding:3mm 4mm;border:1px solid #dfbb6d;border-radius:3mm;background:#fff6df;color:#40372e;font-size:8pt;line-height:1.45}' +
      '.notice svg{width:7mm;height:7mm;fill:none;stroke:#9c6a17;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}' +
      '.notice-title{display:block;margin:0 0 1mm;color:#74001e;font:700 11pt Georgia,serif}.notice b{color:#74001e}' +
      '.signatures{display:grid;grid-template-columns:1fr 1fr;gap:16mm;margin:7mm 10mm 0}' +
      '.signature{padding-top:2mm;border-top:1px solid #4d4540;text-align:center;color:#292525;font-size:8pt;font-weight:700}.signature span{display:block;margin-top:1mm;font-size:7.5pt;font-weight:400}' +
      '.footer{position:relative;margin-top:5mm;padding-top:3mm;border-top:1px solid #dccda9;text-align:center;color:#4c423a;font-size:7.5pt}' +
      '.footer-pill{display:inline-block;margin:0 auto 2mm;padding:2mm 12mm;border:1px solid #dbb962;border-radius:8mm;background:linear-gradient(105deg,#6d001d,#8c0c30,#5d0019);color:#fff2d2;font:italic 700 13pt Georgia,serif;box-shadow:0 2px 0 #ead5a1}' +
      '.footer-ornaments{display:flex;align-items:center;justify-content:space-between;gap:5mm}.footer-ornaments img{width:25mm;height:9mm;object-fit:contain}.footer-copy{flex:1}' +
      '@media screen and (max-width:760px){body{padding:0}.sheet{width:100%;min-height:100vh;padding:12px;border:0;box-shadow:none}.topline{margin:-12px -12px 0}.brand{margin:0 -12px;gap:9px;padding:12px}.brand-logo{width:54px;height:54px;flex-basis:54px}.brand-name{font-size:16px}.brand-sub{font-size:7px;letter-spacing:.6px}.brand-address{font-size:7px}.brand-art{width:58px;height:52px;flex-basis:58px}.receipt-head{grid-template-columns:1fr;gap:10px}.booking-chip{text-align:left}.section-ribbon{font-size:10px}.info-grid{grid-template-columns:1fr;padding-top:2mm}.info-card{margin-top:1mm;padding-top:11mm}.info-card-title{top:1.7mm;max-width:calc(100% - 6mm)}.summary-grid,.delivery-row{grid-template-columns:1fr}.signatures{gap:18px;margin-left:3mm;margin-right:3mm}.footer-ornaments img{width:16mm}}' +
      '@media print{html,body{width:210mm;min-height:297mm;background:#fff}body{padding:0}.sheet{width:210mm;height:297mm;min-height:297mm;margin:0;padding:7mm 7mm 6mm;border:1px solid #c99c4e;box-shadow:none;page-break-after:avoid}.topline{margin:-7mm -7mm 0}.brand{margin:0 -7mm}.brand,.receipt-head,.info-grid,.info-card,.details,.summary-card,.delivery-box,.notice,.signatures,.footer{break-inside:avoid}.info-grid{padding-top:2mm}.info-card{padding-top:11mm}.info-card-title{top:1.7mm}.signatures{margin-top:7mm}}' +
      '</style></head><body><main class="sheet">' +
      '<div class="topline"></div>' +
      '<header class="brand">' +
      '<img class="brand-logo" src="' + safe(logoUrl) + '" alt="NKJ" onerror="this.style.display=\'none\'">' +
      '<div class="brand-copy"><h1 class="brand-name">Nandikishor</h1><h1 class="brand-name">Jewellery Works</h1><p class="brand-sub">◆ Jewellery • Trust • Tradition ◆</p><p class="brand-address">Sasra, Gopiballavpur, Jhargram</p></div>' +
      '<img class="brand-art" src="' + safe(necklaceUrl) + '" alt="" onerror="this.style.display=\'none\'">' +
      '</header>' +
      '<section class="receipt-head">' +
      '<div><p class="receipt-kicker">Booking confirmation & payment acknowledgement</p><div class="receipt-title-row">' + icons.calendar + '<h2 class="receipt-title">Pre-Booking Receipt</h2></div><p class="receipt-caption">A record of the jewellery booking details and advance payment received.</p></div>' +
      '<div class="booking-chip"><span>Booking reference</span><strong>' + safe(row.bookingNo) + '</strong><small>' + icons.calendar + ' Booking Date: ' + formatDate(row.bookingDate) + '</small></div>' +
      '</section>' +
      '<div class="section-ribbon">' + icons.user + ' Customer & Booking Information</div>' +
      '<section class="info-grid">' +
      '<div class="info-card"><div class="info-card-title">' + icons.user + ' Customer Details</div>' +
      '<div class="info-line">' + icons.user + '<b>Customer Name</b><span>:</span><span class="value">' + safe(row.customerName) + '</span></div>' +
      '<div class="info-line">' + icons.phone + '<b>Mobile No.</b><span>:</span><span class="value">' + safe(row.mobile) + '</span></div>' +
      '<div class="info-line">' + icons.pin + '<b>Address</b><span>:</span><span class="value">' + safe(row.customerAddress) + '</span></div></div>' +
      '<div class="info-card"><div class="info-card-title">' + icons.bookmark + ' Booking Details</div>' +
      '<div class="info-line">' + icons.layers + '<b>Metal Type</b><span>:</span><span class="value">' + safe(formatLabel(row.metalType)) + '</span></div>' +
      '<div class="info-line">' + icons.gem + '<b>Purity</b><span>:</span><span class="value">' + safe(row.purity) + '</span></div>' +
      '<div class="info-line">' + icons.check + '<b>Booking Status</b><span>:</span><span class="value"><span class="booking-status">' + safe(status) + '</span></span></div></div>' +
      '</section>' +
      '<div class="section-ribbon">' + icons.gem + ' Jewellery Details & Estimated Value</div>' +
      '<table class="details"><thead><tr><th style="width:7%">Sl. No.</th><th style="width:23%">Description</th><th style="width:14%">Purity</th><th style="width:12%">Weight</th><th style="width:17%">Making (₹)</th><th style="width:27%">Estimated Value (₹)</th></tr></thead><tbody>' +
      '<tr><td>01</td><td class="desc">' + safe(row.description) + '<span class="muted">(' + safe(formatLabel(row.metalType)) + ' Jewellery Booking)</span></td>' +
      '<td>' + safe(row.purity) + '</td><td>' + formatWeight(row.estimatedWeight) + ' g</td>' +
      '<td class="money">₹ ' + money(making) + '</td><td class="money estimate-cell">₹ ' + money(estimatedValue) + '</td></tr>' +
      '<tr class="total-row"><td colspan="5">Total Estimated Value</td><td>₹ ' + money(estimatedValue) + '</td></tr>' +
      '</tbody></table>' +
      '<section class="summary-grid">' +
      '<div class="summary-card"><div class="summary-title">' + icons.calculator + ' Estimated Value</div><div class="summary-amount">₹ ' + money(estimatedValue) + '</div><p class="summary-hint">Amount entered manually at booking. Final value may be confirmed or revised at billing.</p></div>' +
      '<div class="summary-card advance"><span class="recorded">' + icons.check + ' Payment Received</span><div class="summary-title">' + icons.rupee + ' Advance Payment Received</div><div class="summary-amount">₹ ' + money(advance) + '</div><p class="summary-hint">This payment is recorded independently from the Estimated Value.</p></div>' +
      '</section>' +
      '<section class="delivery-row"><div class="delivery-box">' + icons.truck + '<div><span>Expected Delivery</span><strong>' + formatDate(row.deliveryDate) + '</strong></div></div>' +
      '<div class="delivery-box">' + icons.tag + '<div><span>Booking Status</span><strong>' + safe(status) + '</strong></div></div></section>' +
      '<div class="notice">' + icons.info + '<div><span class="notice-title">Important Payment Note</span><b>Advance is independent of the Estimated Value.</b> The advance is not capped by or deducted from the Estimated Value. It is recorded separately and will be reconciled when the final sales invoice is prepared. This receipt is a booking and advance acknowledgement, not a final tax invoice. Final weight, rate, making charges and applicable taxes are confirmed at billing.</div></div>' +
      '<section class="signatures"><div class="signature">Customer Signature<span>Confirmation of booking details</span></div><div class="signature">For Nandikishor Jewellery Works<span>Authorised Signatory</span></div></section>' +
      '<footer class="footer"><div class="footer-ornaments"><img src="' + safe(leftFlourishUrl) + '" alt="" onerror="this.style.display=\'none\'"><div class="footer-copy"><div class="footer-pill">Thank you for choosing Nandikishor Jewellery Works</div><div>Sasra, Gopiballavpur, Jhargram &nbsp; | &nbsp; Please keep this receipt for your records.</div></div><img src="' + safe(rightFlourishUrl) + '" alt="" onerror="this.style.display=\'none\'"></div></footer>' +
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
            
            {!config.readOnly && !config.singleRecord && <button className="primary" onClick={startCreate}><Plus size={17} /> {module === "customers" ? "Add Customer" : "Add Record"}</button>}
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
          <input value={search} onChange={(event) => { setSearch(event.target.value); if (auditDeleteOnly) { setAuditPage(1); setSelectedAuditIds([]); } }} placeholder={module === "customers" ? "Search customer name, mobile or Customer ID..." : `Search ${config.title.toLowerCase()}...`} />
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
                        step={module === "bookings" && field[0] === "estimatedValue" ? "0.01" : field[2] === "number" ? "0.001" : undefined}
                        placeholder={module === "bookings" && field[0] === "estimatedValue" ? "Enter estimated value" : undefined}
                        inputMode={module === "bookings" && field[0] === "estimatedValue" ? "decimal" : module === "bookings" && field[0] === "mobile" ? "numeric" : undefined}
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
                  {tableColumns.map(([key, label]) => <th key={key}>{label}</th>)}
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
                    {tableColumns.map(([key]) => <td key={key}>
                      {module === "customers" && key === "invoiceCount" ? (
                        <button
                          type="button"
                          className="nkj-customer-invoice-count"
                          onClick={() => setSelectedCustomerId(row.id)}
                          disabled={loading}
                          title={`View all invoices for ${row.name || "this customer"}`}
                          aria-label={`View ${Number(row.invoiceCount || 0)} invoices for ${row.name || "this customer"}`}
                        >
                          <Receipt size={14} />
                          <strong>{Number(row.invoiceCount || 0).toLocaleString("en-IN")}</strong>
                          <span>View</span>
                        </button>
                      ) : key === "staffName" && row.staffId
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
        {module === "customers" && selectedCustomer && (
          <div
            className="nkj-customer-invoices-backdrop"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setSelectedCustomerId(null);
            }}
          >
            <section
              className="nkj-customer-invoices-drawer"
              role="dialog"
              aria-modal="true"
              aria-labelledby="nkj-customer-invoices-title"
            >
              <header className="nkj-customer-drawer-header">
                <div className="nkj-customer-avatar" aria-hidden="true">
                  {String(selectedCustomer.name || "C").trim().slice(0, 1).toUpperCase()}
                </div>
                <div className="nkj-customer-drawer-heading">
                  <span className="eyebrow">CUSTOMER INVOICE HISTORY</span>
                  <h3 id="nkj-customer-invoices-title">{selectedCustomer.name || "Customer"}</h3>
                  <span className="nkj-business-code">{selectedCustomer.customerCode || `NKJ-CUS-${String(selectedCustomer.id).padStart(6, "0")}`}</span>
                </div>
                <button
                  type="button"
                  className="nkj-customer-drawer-close"
                  onClick={() => setSelectedCustomerId(null)}
                  aria-label="Close customer invoice history"
                >
                  <X size={20} />
                </button>
              </header>

              <div className="nkj-customer-contact-card">
                <div><span>Mobile number</span><strong>{selectedCustomer.phone || "Not provided"}</strong></div>
                <div><span>Address</span><strong>{selectedCustomer.address || "Not provided"}</strong></div>
              </div>

              <div className="nkj-customer-invoice-summary">
                <Receipt size={21} />
                <div>
                  <span>Total Invoices</span>
                  <strong>{customerInvoiceLoading ? "…" : customerInvoiceError ? "—" : customerInvoices.length.toLocaleString("en-IN")}</strong>
                </div>
              </div>

              {customerInvoiceError ? (
                <p className="nkj-customer-invoice-error" role="alert">{customerInvoiceError}</p>
              ) : customerInvoiceLoading ? (
                <div className="nkj-customer-invoice-empty" role="status">
                  <Receipt size={30} />
                  <strong>Loading invoice history…</strong>
                  <p>Getting the saved invoices for this customer.</p>
                </div>
              ) : (
                <div className="nkj-customer-invoice-history">
                  <div className="nkj-customer-invoice-history-heading">
                    <div>
                      <h4>Invoice History</h4>
                      <p>All saved invoices linked to this customer account.</p>
                    </div>
                    <span>{customerInvoices.length} {customerInvoices.length === 1 ? "invoice" : "invoices"}</span>
                  </div>
                  {customerInvoices.length ? (
                    <div className="nkj-customer-invoice-table-wrap">
                      <table className="nkj-customer-invoice-table">
                        <thead>
                          <tr>
                            <th>Invoice No.</th>
                            <th>Date</th>
                            <th>Amount</th>
                            <th>Paid</th>
                            <th>Due</th>
                            <th>Status</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {customerInvoices.map((invoice) => {
                            const status = getCustomerInvoiceStatus(invoice);
                            return (
                              <tr key={invoice.id}>
                                <td><span className="nkj-business-code">{invoice.invoiceNo || "—"}</span></td>
                                <td>{formatCustomerInvoiceDate(invoice.invoiceDate || invoice.createdAt)}</td>
                                <td>₹ {money(invoice.grandTotal)}</td>
                                <td>₹ {money(invoice.totalPaid || 0)}</td>
                                <td>₹ {money(invoice.dueAmount || 0)}</td>
                                <td><span className={`nkj-customer-payment-status ${status.toLowerCase()}`}>{status}</span></td>
                                <td>
                                  <Link
                                    className="nkj-customer-open-invoice"
                                    to={`/saved-invoices?invoiceId=${encodeURIComponent(invoice.id)}`}
                                    onClick={() => setSelectedCustomerId(null)}
                                  >
                                    Open
                                  </Link>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="nkj-customer-invoice-empty">
                      <Receipt size={30} />
                      <strong>No invoices found</strong>
                      <p>Invoices saved for this customer will appear here automatically.</p>
                    </div>
                  )}
                </div>
              )}
            </section>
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
