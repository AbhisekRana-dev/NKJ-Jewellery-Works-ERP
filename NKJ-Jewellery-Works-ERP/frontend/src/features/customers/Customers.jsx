import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, CalendarDays, Check, ChevronLeft, ChevronRight,
  Download, Eye, FileSpreadsheet, FileText, History, MapPin, MessageCircle,
  NotebookPen, Pencil, Phone, Plus, RefreshCw, Search, SortAsc, Trash2, Upload,
  Users, UserPlus, X, LoaderCircle
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Page } from "../../shared/layouts/OwnerShell";
import { request } from "../../core/api/client";
import { useRealtimeRefresh } from "../../core/realtime/realtime";
import "./Customers.css";

const PAGE_SIZES = [10, 20, 50];
const EMPTY_STATS = { totalCustomers: 0, totalInvoices: 0, repeatCustomers: 0, newThisMonth: 0 };
const EMPTY_FORM = { name: "", phone: "", address: "", notes: "" };

function customerInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "CU";
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : parts[0].slice(0, 2)).toUpperCase();
}

function phoneDigits(value) {
  let digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

function dateKey(value) {
  if (!value) return "";
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : "";
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function todayInKolkata() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function formatDate(value) {
  const key = dateKey(value);
  if (!key) return "—";
  const parts = key.split("-").map(Number);
  const date = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
  }).format(date);
}

function formatDateTime(value) {
  if (!value) return "—";
  const raw = String(value);
  const normalized = raw.includes("T") ? raw : raw.replace(" ", "T");
  const date = new Date(normalized.includes("Z") || /[+-]\d{2}:?\d{2}$/.test(normalized) ? normalized : normalized + "+05:30");
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata",
  }).format(date);
}

function money(value) {
  const amount = Number(value || 0);
  return "₹ " + amount.toLocaleString("en-IN", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

function csvEscape(value) {
  return '"' + String(value ?? "").replace(/"/g, '""') + '"';
}

function parseCsv(source) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const text = String(source || "").replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell.replace(/\r$/, ""));
      if (row.some((entry) => String(entry).trim())) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }
  row.push(cell.replace(/\r$/, ""));
  if (row.some((entry) => String(entry).trim())) rows.push(row);
  return rows;
}

async function parseXlsxFile(file) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser cannot read .xlsx files. Save the workbook as CSV UTF-8 and import the CSV instead.");
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const decoder = new TextDecoder("utf-8");
  const minEocd = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;

  for (let offset = bytes.length - 22; offset >= minEocd; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error("The selected workbook is not a valid .xlsx file.");

  const entryCount = view.getUint16(eocd + 10, true);
  let centralOffset = view.getUint32(eocd + 16, true);
  const entries = new Map();

  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(centralOffset, true) !== 0x02014b50) {
      throw new Error("The Excel workbook contains an invalid file directory.");
    }
    const method = view.getUint16(centralOffset + 10, true);
    const compressedSize = view.getUint32(centralOffset + 20, true);
    const fileNameLength = view.getUint16(centralOffset + 28, true);
    const extraLength = view.getUint16(centralOffset + 30, true);
    const commentLength = view.getUint16(centralOffset + 32, true);
    const localOffset = view.getUint32(centralOffset + 42, true);
    const nameStart = centralOffset + 46;
    const entryName = decoder.decode(bytes.subarray(nameStart, nameStart + fileNameLength));

    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error("The Excel workbook contains an invalid worksheet entry.");
    }
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    let expanded;

    if (method === 0) {
      expanded = compressed;
    } else if (method === 8) {
      const stream = new Blob([compressed]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
      expanded = new Uint8Array(await new Response(stream).arrayBuffer());
    } else {
      throw new Error("This .xlsx workbook uses an unsupported compression method.");
    }

    entries.set(entryName, decoder.decode(expanded));
    centralOffset = nameStart + fileNameLength + extraLength + commentLength;
  }

  const parseXml = (name) => {
    const source = entries.get(name);
    if (!source) return null;
    const document = new DOMParser().parseFromString(source, "application/xml");
    if (document.getElementsByTagName("parsererror").length) {
      throw new Error("The Excel workbook contains invalid XML in " + name + ".");
    }
    return document;
  };
  const workbook = parseXml("xl/workbook.xml");
  const relationships = parseXml("xl/_rels/workbook.xml.rels");
  if (!workbook || !relationships) throw new Error("The Excel workbook is missing its sheet information.");

  const firstSheet = workbook.getElementsByTagNameNS("*", "sheet")[0];
  const relationshipId = firstSheet?.getAttributeNS(
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "id"
  ) || firstSheet?.getAttribute("r:id");
  const relationship = Array.from(relationships.getElementsByTagNameNS("*", "Relationship"))
    .find((item) => item.getAttribute("Id") === relationshipId);
  if (!relationship) throw new Error("The Excel workbook does not contain a readable worksheet.");

  const target = String(relationship.getAttribute("Target") || "").replace(/^\/+/, "");
  const sheetPath = target.startsWith("xl/") ? target : "xl/" + target.replace(/^\.\//, "");
  const worksheet = parseXml(sheetPath);
  if (!worksheet) throw new Error("The first Excel worksheet could not be found.");

  const sharedStringsDocument = parseXml("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsDocument
    ? Array.from(sharedStringsDocument.getElementsByTagNameNS("*", "si")).map((item) => (
        Array.from(item.getElementsByTagNameNS("*", "t"))
          .map((textNode) => textNode.textContent || "")
          .join("")
      ))
    : [];

  const columnIndex = (reference) => {
    const letters = String(reference || "").match(/^[A-Z]+/i)?.[0]?.toUpperCase() || "";
    return letters.split("").reduce((value, letter) => value * 26 + letter.charCodeAt(0) - 64, 0) - 1;
  };

  const matrix = [];
  const rows = Array.from(worksheet.getElementsByTagNameNS("*", "row"));
  rows.forEach((rowElement, rowIndex) => {
    const rowNumber = Math.max(0, Number(rowElement.getAttribute("r")) - 1 || rowIndex);
    const row = [];
    Array.from(rowElement.getElementsByTagNameNS("*", "c")).forEach((cell) => {
      const index = columnIndex(cell.getAttribute("r"));
      const type = cell.getAttribute("t") || "";
      const valueNode = cell.getElementsByTagNameNS("*", "v")[0];
      let value = valueNode?.textContent || "";

      if (type === "s") {
        value = sharedStrings[Number(value)] ?? "";
      } else if (type === "inlineStr") {
        value = Array.from(cell.getElementsByTagNameNS("*", "t"))
          .map((textNode) => textNode.textContent || "")
          .join("");
      } else if (type === "b") {
        value = value === "1" ? "TRUE" : "FALSE";
      }
      row[index] = value;
    });
    matrix[rowNumber] = row;
  });

  const populatedRows = matrix.filter((row) => Array.isArray(row) && row.some((value) => String(value ?? "").trim()));
  if (populatedRows.length < 2) throw new Error("The selected Excel worksheet has no customer rows.");
  return populatedRows;
}

function normalizedHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function weekStartFor(dateString) {
  if (!dateString) return "";
  const date = new Date(dateString + "T12:00:00Z");
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  return date.toISOString().slice(0, 10);
}

function actionLabel(action) {
  const known = {
    CREATE: "Customer created",
    UPDATE: "Customer updated",
    DELETE: "Customer deleted",
    INVOICE_CREATED: "Invoice created",
  };
  return known[String(action || "").toUpperCase()] || String(action || "Activity").replace(/_/g, " ").toLowerCase();
}

export default function Customers() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const importInputRef = useRef(null);
  const [customers, setCustomers] = useState([]);
  const [stats, setStats] = useState(EMPTY_STATS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState(() => searchParams.get("q") || "");
  const [dateFilter, setDateFilter] = useState(() => searchParams.get("date") || "ALL");
  const [customFrom, setCustomFrom] = useState(() => searchParams.get("from") || "");
  const [customTo, setCustomTo] = useState(() => searchParams.get("to") || "");
  const [sort, setSort] = useState(() => searchParams.get("sort") || "NEWEST");
  const [page, setPage] = useState(() => Math.max(1, Number(searchParams.get("page")) || 1));
  const [pageSize, setPageSize] = useState(() => PAGE_SIZES.includes(Number(searchParams.get("size"))) ? Number(searchParams.get("size")) : 10);
  const [selectedId, setSelectedId] = useState(() => searchParams.get("customer") || null);
  const [detailsOpen, setDetailsOpen] = useState(() => Boolean(searchParams.get("customer")));
  const [activeTab, setActiveTab] = useState("invoices");
  const [customerInvoices, setCustomerInvoices] = useState([]);
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [invoicesError, setInvoicesError] = useState("");
  const [activity, setActivity] = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState("");
  const [notesDraft, setNotesDraft] = useState("");
  const [notesEditing, setNotesEditing] = useState(false);
  const [notesSaving, setNotesSaving] = useState(false);
  const [rowsLoadedAt, setRowsLoadedAt] = useState("");

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await request("/admin/customers/overview");
      const nextCustomers = Array.isArray(response?.customers) ? response.customers : [];
      setCustomers(nextCustomers);
      setStats({ ...EMPTY_STATS, ...(response?.stats || {}) });
      setRowsLoadedAt(new Date().toISOString());
      setSelectedId((current) => (
        current && nextCustomers.some((customer) => String(customer.id) === String(current))
          ? current
          : (nextCustomers[0]?.id ?? null)
      ));
    } catch (loadError) {
      setError(loadError.message || "Could not load customer records.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => {
    const next = new URLSearchParams();
    if (search.trim()) next.set("q", search);
    if (dateFilter !== "ALL") next.set("date", dateFilter);
    if (customFrom) next.set("from", customFrom);
    if (customTo) next.set("to", customTo);
    if (sort !== "NEWEST") next.set("sort", sort);
    if (page > 1) next.set("page", String(page));
    if (pageSize !== 10) next.set("size", String(pageSize));
    if (selectedId != null) next.set("customer", String(selectedId));
    if (searchParams.toString() !== next.toString()) setSearchParams(next, { replace: true });
  }, [search, dateFilter, customFrom, customTo, sort, page, pageSize, selectedId, searchParams, setSearchParams]);

  useRealtimeRefresh(loadOverview, ["customers", "invoices", "payments", "dashboard", "reports"]);
  useEffect(() => {
    const refresh = () => loadOverview();
    window.addEventListener("nkj:customers-updated", refresh);
    return () => window.removeEventListener("nkj:customers-updated", refresh);
  }, [loadOverview]);

  const selectedCustomer = useMemo(
    () => customers.find((customer) => String(customer.id) === String(selectedId)) || null,
    [customers, selectedId],
  );

  useEffect(() => {
    setNotesDraft(selectedCustomer?.notes || "");
    setNotesEditing(false);
    setActiveTab("invoices");
    setCustomerInvoices([]);
    setActivity([]);
    setInvoicesError("");
    setActivityError("");
  }, [selectedId]);

  useEffect(() => {
    if (!selectedCustomer?.id) {
      setCustomerInvoices([]);
      return undefined;
    }
    let active = true;
    setInvoicesLoading(true);
    setInvoicesError("");
    request("/admin/customers/" + selectedCustomer.id + "/invoices")
      .then((rows) => {
        if (active) setCustomerInvoices(Array.isArray(rows) ? rows : []);
      })
      .catch((loadError) => {
        if (active) setInvoicesError(loadError.message || "Could not load this customer's invoices.");
      })
      .finally(() => {
        if (active) setInvoicesLoading(false);
      });
    return () => { active = false; };
  }, [selectedCustomer?.id]);

  useEffect(() => {
    if (activeTab !== "activity" || !selectedCustomer?.id) return undefined;
    let active = true;
    setActivityLoading(true);
    setActivityError("");
    request("/admin/customers/" + selectedCustomer.id + "/activity")
      .then((rows) => {
        if (active) setActivity(Array.isArray(rows) ? rows : []);
      })
      .catch((loadError) => {
        if (active) setActivityError(loadError.message || "Could not load customer activity.");
      })
      .finally(() => {
        if (active) setActivityLoading(false);
      });
    return () => { active = false; };
  }, [activeTab, selectedCustomer?.id]);

  const today = todayInKolkata();
  const weekStart = weekStartFor(today);
  const filteredCustomers = useMemo(() => {
    const query = search.trim().toLowerCase();
    const phoneQuery = search.replace(/\D/g, "");
    let rows = customers.filter((customer) => {
      const nameMatch = String(customer.name || "").toLowerCase().includes(query);
      const codeMatch = String(customer.customerCode || "").toLowerCase().includes(query);
      const phoneMatch = phoneQuery.length > 0 && phoneDigits(customer.phone).includes(phoneQuery);
      const matchesSearch = !query || nameMatch || codeMatch || phoneMatch;
      const created = dateKey(customer.createdAt);
      let matchesDate = true;
      if (dateFilter === "TODAY") matchesDate = created === today;
      if (dateFilter === "WEEK") matchesDate = Boolean(created && created >= weekStart && created <= today);
      if (dateFilter === "MONTH") matchesDate = created.startsWith(today.slice(0, 7));
      if (dateFilter === "CUSTOM") {
        matchesDate = (!customFrom || created >= customFrom) && (!customTo || created <= customTo);
      }
      return matchesSearch && matchesDate;
    });
    rows = [...rows];
    rows.sort((a, b) => {
      if (sort === "OLDEST") return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
      if (sort === "NAME_ASC") return String(a.name || "").localeCompare(String(b.name || ""));
      if (sort === "NAME_DESC") return String(b.name || "").localeCompare(String(a.name || ""));
      if (sort === "MOST_INVOICES") return Number(b.totalInvoices || 0) - Number(a.totalInvoices || 0)
        || String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
      return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
    });
    return rows;
  }, [customers, search, dateFilter, customFrom, customTo, sort, today, weekStart]);

  const pageCount = Math.max(1, Math.ceil(filteredCustomers.length / pageSize));
  const visibleCustomers = filteredCustomers.slice((page - 1) * pageSize, page * pageSize);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);

  const resetFilters = () => {
    setSearch("");
    setDateFilter("ALL");
    setCustomFrom("");
    setCustomTo("");
    setSort("NEWEST");
    setPage(1);
  };

  const selectCustomer = (customer) => {
    setSelectedId(customer.id);
    setDetailsOpen(true);
    setError("");
  };

  const startCreate = () => {
    setEditingCustomer(null);
    setForm({ ...EMPTY_FORM });
    setFormError("");
    setFormOpen(true);
  };

  const startEdit = (customer) => {
    setEditingCustomer(customer);
    setForm({
      name: customer.name || "",
      phone: customer.phone || "",
      address: customer.address || "",
      notes: customer.notes || "",
    });
    setFormError("");
    setFormOpen(true);
  };

  const saveCustomer = async (event) => {
    event.preventDefault();
    if (!form.name.trim()) {
      setFormError("Customer name is required.");
      return;
    }
    const normalizedPhone = phoneDigits(form.phone);
    if (form.phone.trim() && normalizedPhone.length !== 10) {
      setFormError("Enter a valid 10-digit Indian mobile number.");
      return;
    }
    const duplicate = customers.find((customer) => (
      normalizedPhone &&
      phoneDigits(customer.phone) === normalizedPhone &&
      String(customer.id) !== String(editingCustomer?.id || "")
    ));
    if (duplicate) {
      setFormError("This mobile number already belongs to " + duplicate.name + " (" + duplicate.customerCode + "). Open that customer to edit the record.");
      return;
    }
    setSaving(true);
    setFormError("");
    setError("");
    try {
      const payload = {
        name: form.name.trim(),
        phone: normalizedPhone || null,
        address: form.address.trim() || null,
        notes: form.notes.trim() || null,
      };
      if (editingCustomer) {
        await request("/admin/modules/customers/" + editingCustomer.id, {
          method: "PUT", body: JSON.stringify(payload),
        });
        setMessage("Customer details updated successfully.");
        setSelectedId(editingCustomer.id);
      } else {
        const result = await request("/admin/modules/customers", {
          method: "POST", body: JSON.stringify(payload),
        });
        if (result?.id && payload.notes) {
          await request("/admin/modules/customers/" + result.id, {
            method: "PUT", body: JSON.stringify({ notes: payload.notes }),
          });
        }
        if (result?.duplicate) {
          setMessage("Existing customer record was reused. No duplicate customer was created.");
        } else {
          setMessage("Customer added successfully.");
        }
        if (result?.id) setSelectedId(result.id);
      }
      setFormOpen(false);
      await loadOverview();
    } catch (saveError) {
      setFormError(saveError.message || "Could not save this customer.");
    } finally {
      setSaving(false);
    }
  };

  const deleteCustomer = async (customer) => {
    if (!customer.canDelete) {
      setError("This customer has linked invoices or financial ledger records and cannot be deleted. Keep the customer record to preserve business history.");
      return;
    }
    const confirmed = window.confirm("Delete " + customer.name + " (" + customer.customerCode + ")? This cannot be undone.");
    if (!confirmed) return;
    setError("");
    setMessage("");
    try {
      await request("/admin/modules/customers/" + customer.id, { method: "DELETE" });
      if (String(selectedId) === String(customer.id)) {
        setSelectedId(null);
        setDetailsOpen(false);
      }
      setMessage("Customer deleted successfully.");
      await loadOverview();
    } catch (deleteError) {
      setError(deleteError.message || "Could not delete customer.");
    }
  };

  const saveNotes = async () => {
    if (!selectedCustomer?.id || notesSaving) return;
    setNotesSaving(true);
    setError("");
    try {
      await request("/admin/modules/customers/" + selectedCustomer.id, {
        method: "PUT",
        body: JSON.stringify({ notes: notesDraft.trim() || null }),
      });
      setCustomers((current) => current.map((customer) => (
        String(customer.id) === String(selectedCustomer.id)
          ? { ...customer, notes: notesDraft.trim(), updatedAt: new Date().toISOString() }
          : customer
      )));
      setNotesEditing(false);
      setMessage("Customer notes saved to the database.");
    } catch (saveError) {
      setError(saveError.message || "Could not save customer notes.");
    } finally {
      setNotesSaving(false);
    }
  };

  const exportCustomers = () => {
    const headers = ["Customer ID", "Customer Name", "Mobile", "Address", "Notes", "Total Invoices", "Created At"];
    const records = filteredCustomers.map((customer) => [
      customer.customerCode, customer.name, customer.phone, customer.address,
      customer.notes, customer.totalInvoices, customer.createdAt,
    ]);
    const csv = [headers, ...records].map((row) => row.map(csvEscape).join(",")).join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "NKJ-Customers-" + today + ".csv";
    link.click();
    URL.revokeObjectURL(url);
    setMessage("Exported " + filteredCustomers.length + " customer record(s). The CSV file opens in Excel.");
  };

  const importCustomers = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(xlsx|csv|txt)$/i.test(file.name)) {
      setError("Choose an .xlsx workbook or a CSV/TXT file exported from Excel. Older .xls files must be saved as .xlsx first.");
      return;
    }
    setImporting(true);
    setError("");
    setMessage("");
    try {
      const matrix = /\.xlsx$/i.test(file.name)
        ? await parseXlsxFile(file)
        : parseCsv(await file.text());
      if (matrix.length < 2) throw new Error("The selected file has no customer rows.");
      const headers = matrix[0].map(normalizedHeader);
      const fieldValue = (row, names) => {
        const index = headers.findIndex((header) => names.includes(header));
        return index >= 0 ? String(row[index] ?? "").trim() : "";
      };
      let imported = 0;
      let failed = 0;
      const failures = [];
      for (let index = 1; index < matrix.length; index += 1) {
        const source = matrix[index];
        const name = fieldValue(source, ["customername", "name", "customer"]);
        if (!name) {
          failed += 1;
          failures.push("Row " + (index + 1) + ": customer name is missing.");
          continue;
        }
        const phone = fieldValue(source, ["mobile", "phone", "mobilenumber", "phonenumber"]);
        const code = fieldValue(source, ["customerid", "customercode", "code"]);
        const address = fieldValue(source, ["address"]);
        const notes = fieldValue(source, ["notes", "customernotes"]);
        const normalized = phoneDigits(phone);
        const existing = customers.find((customer) => (
          (code && String(customer.customerCode || "").toLowerCase() === code.toLowerCase()) ||
          (normalized && phoneDigits(customer.phone) === normalized)
        ));
        const payload = { name, phone: normalized || null, address: address || null, notes: notes || null };
        try {
          if (existing) {
            await request("/admin/modules/customers/" + existing.id, {
              method: "PUT", body: JSON.stringify(payload),
            });
          } else {
            const result = await request("/admin/modules/customers", {
              method: "POST", body: JSON.stringify(payload),
            });
            if (result?.id && payload.notes) {
              await request("/admin/modules/customers/" + result.id, {
                method: "PUT", body: JSON.stringify({ notes: payload.notes }),
              });
            }
          }
          imported += 1;
        } catch (rowError) {
          failed += 1;
          failures.push("Row " + (index + 1) + ": " + (rowError.message || "could not import."));
        }
      }
      await loadOverview();
      setMessage("Import completed: " + imported + " saved, " + failed + " skipped or failed.");
      if (failures.length) setError(failures.slice(0, 5).join(" "));
    } catch (importError) {
      setError(importError.message || "Could not import the selected file.");
    } finally {
      setImporting(false);
    }
  };

  const openSavedInvoice = (invoice) => {
    if (!invoice?.id) return;
    navigate("/saved-invoices?invoiceId=" + encodeURIComponent(invoice.id));
  };

  const openSavedInvoicePdf = (invoice) => {
    if (!invoice?.id) return;
    navigate("/saved-invoices?invoiceId=" + encodeURIComponent(invoice.id) + "&action=print");
  };

  const callCustomer = (customer) => {
    const phone = phoneDigits(customer?.phone);
    if (phone.length !== 10) return;
    window.location.href = "tel:" + phone;
  };

  const whatsappCustomer = (customer) => {
    const phone = phoneDigits(customer?.phone);
    if (phone.length !== 10) return;
    window.open("https://wa.me/91" + phone, "_blank", "noopener,noreferrer");
  };

  const setTab = (tab) => {
    setActiveTab(tab);
    if (tab === "activity") setActivity([]);
  };

  const closeDetails = () => setDetailsOpen(false);

  const detailPanel = (
    <aside className={"nkj-customer-detail-panel" + (detailsOpen ? " is-open" : "")}>
      {selectedCustomer ? (
        <>
          <div className="nkj-customer-detail-head">
            <div className="nkj-customer-detail-identity">
              <span className="nkj-customer-avatar large">{customerInitials(selectedCustomer.name)}</span>
              <div>
                <h2>{selectedCustomer.name}</h2>
                <span className="nkj-business-code">{selectedCustomer.customerCode || "NKJ-CUS-" + String(selectedCustomer.id).padStart(6, "0")}</span>
              </div>
            </div>
            <button className="nkj-customer-icon-button detail-close" type="button" onClick={closeDetails} title="Close customer details" aria-label="Close customer details"><X size={19} /></button>
          </div>

          <div className="nkj-customer-contact-block">
            <div className="nkj-customer-contact-lines">
              <span><Phone size={15} />{selectedCustomer.phone || "No mobile number"}</span>
              <span><MapPin size={15} />{selectedCustomer.address || "No address saved"}</span>
            </div>
            <button className="nkj-customer-outline-button" type="button" onClick={() => startEdit(selectedCustomer)}>
              <Pencil size={14} /> Edit
            </button>
          </div>

          <div className="nkj-customer-invoice-total">
            <span><FileText size={20} /> Total Invoices</span>
            <strong>{Number(selectedCustomer.totalInvoices || 0).toLocaleString("en-IN")}</strong>
          </div>

          <div className="nkj-customer-tabs" role="tablist" aria-label="Customer details">
            <button type="button" role="tab" aria-selected={activeTab === "invoices"} className={activeTab === "invoices" ? "active" : ""} onClick={() => setTab("invoices")}><FileText size={16} /> Invoices</button>
            <button type="button" role="tab" aria-selected={activeTab === "notes"} className={activeTab === "notes" ? "active" : ""} onClick={() => setTab("notes")}><NotebookPen size={16} /> Notes</button>
            <button type="button" role="tab" aria-selected={activeTab === "activity"} className={activeTab === "activity" ? "active" : ""} onClick={() => setTab("activity")}><History size={16} /> Activity</button>
          </div>

          {activeTab === "invoices" && (
            <div className="nkj-customer-tab-content">
              {invoicesLoading ? (
                <div className="nkj-customer-empty"><LoaderCircle className="spin" size={22} /> Loading linked invoices…</div>
              ) : invoicesError ? (
                <div className="nkj-customer-inline-error">{invoicesError}</div>
              ) : customerInvoices.length === 0 ? (
                <div className="nkj-customer-empty"><FileText size={26} /><strong>No invoices yet</strong><span>Invoices created for this customer will appear here.</span></div>
              ) : (
                <div className="nkj-customer-invoice-table-wrap">
                  <table className="nkj-customer-invoice-table">
                    <thead><tr><th>Invoice No.</th><th>Date</th><th>Amount</th><th>Status</th><th>Actions</th></tr></thead>
                    <tbody>
                      {customerInvoices.map((invoice) => (
                        <tr key={invoice.id}>
                          <td><strong>{invoice.invoiceNo}</strong></td>
                          <td>{formatDate(invoice.invoiceDate)}</td>
                          <td>{money(invoice.amount)}</td>
                          <td><span className={"nkj-customer-status " + String(invoice.status || "UNPAID").toLowerCase()}>{invoice.status}</span></td>
                          <td>
                            <div className="nkj-customer-compact-actions">
                              <button type="button" title="View saved invoice" aria-label={"View " + invoice.invoiceNo} onClick={() => openSavedInvoice(invoice)}><Eye size={15} /></button>
                              <button type="button" title="Download / Print invoice PDF" aria-label={"Open PDF for " + invoice.invoiceNo} onClick={() => openSavedInvoicePdf(invoice)}><Download size={15} /></button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === "notes" && (
            <div className="nkj-customer-tab-content nkj-customer-notes">
              <div className="nkj-customer-notes-head">
                <div><strong>Customer notes</strong><span>Saved notes stay with this customer record.</span></div>
                {!notesEditing && <button type="button" className="nkj-customer-outline-button" onClick={() => setNotesEditing(true)}><Pencil size={14} /> Edit</button>}
              </div>
              <textarea
                rows={7}
                value={notesDraft}
                readOnly={!notesEditing}
                onChange={(event) => setNotesDraft(event.target.value)}
                placeholder="Add important preferences, reminders or service notes for this customer…"
              />
              {notesEditing && (
                <div className="nkj-customer-form-actions">
                  <button type="button" className="nkj-customer-secondary-button" onClick={() => { setNotesDraft(selectedCustomer.notes || ""); setNotesEditing(false); }}>Cancel</button>
                  <button type="button" className="nkj-customer-primary-button" onClick={saveNotes} disabled={notesSaving}>{notesSaving ? "Saving…" : <><Check size={15} /> Save Notes</>}</button>
                </div>
              )}
              {!notesEditing && !notesDraft.trim() && <p className="nkj-customer-help">No notes have been saved for this customer.</p>}
            </div>
          )}

          {activeTab === "activity" && (
            <div className="nkj-customer-tab-content">
              {activityLoading ? (
                <div className="nkj-customer-empty"><LoaderCircle className="spin" size={22} /> Loading activity…</div>
              ) : activityError ? (
                <div className="nkj-customer-inline-error">{activityError}</div>
              ) : activity.length === 0 ? (
                <div className="nkj-customer-empty"><Activity size={26} /><strong>No recorded activity</strong><span>Recorded customer updates and linked invoice events will appear here.</span></div>
              ) : (
                <div className="nkj-customer-activity-list">
                  {activity.map((item, index) => {
                    const detail = item.newValue && typeof item.newValue === "object"
                      ? (item.newValue.invoiceNo ? "Invoice " + item.newValue.invoiceNo : item.newValue.name || item.newValue.customerCode || "")
                      : "";
                    return (
                      <article className="nkj-customer-activity-item" key={String(item.action) + "-" + String(item.recordId) + "-" + index}>
                        <span className="nkj-customer-activity-dot"><Activity size={13} /></span>
                        <div><strong>{actionLabel(item.action)}</strong>{detail && <span>{detail}</span>}<small>{formatDateTime(item.occurredAt)} · {item.actor || "System"}</small></div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="nkj-customer-detail-empty">
          <Users size={34} />
          <strong>Select a customer</strong>
          <span>Choose a customer from the list to view invoices, notes and activity.</span>
        </div>
      )}
    </aside>
  );

  const pageStart = filteredCustomers.length ? (page - 1) * pageSize + 1 : 0;
  const pageEnd = Math.min(page * pageSize, filteredCustomers.length);

  return (
    <Page active="customers">
      <section className="nkj-customer-page">
        <div className="nkj-customer-page-heading">
          <div className="nkj-customer-heading-copy">
            <span className="nkj-customer-heading-icon"><Users size={28} /></span>
            <div><h1>Customer Management</h1><p>Manage customer records, view their invoices, and build stronger relationships.</p></div>
          </div>
          <div className="nkj-customer-page-actions">
            <input ref={importInputRef} type="file" accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" hidden onChange={importCustomers} />
            <button className="nkj-customer-secondary-button" type="button" onClick={() => importInputRef.current?.click()} disabled={importing}>
              <Upload size={17} /> {importing ? "Importing…" : "Import (Excel)"}
            </button>
            <button className="nkj-customer-secondary-button" type="button" onClick={exportCustomers}><Download size={17} /> Export</button>
            <button className="nkj-customer-primary-button" type="button" onClick={startCreate}><Plus size={18} /> Add Customer</button>
          </div>
        </div>

        <div className="nkj-customer-kpis">
          <article className="nkj-customer-kpi kpi-customers"><span className="kpi-icon"><Users size={22} /></span><div><small>Total Customers</small><strong>{Number(stats.totalCustomers || 0).toLocaleString("en-IN")}</strong></div></article>
          <article className="nkj-customer-kpi kpi-invoices"><span className="kpi-icon"><FileText size={22} /></span><div><small>Total Invoices</small><strong>{Number(stats.totalInvoices || 0).toLocaleString("en-IN")}</strong></div></article>
          <article className="nkj-customer-kpi kpi-repeat"><span className="kpi-icon"><RefreshCw size={22} /></span><div><small>Repeat Customers</small><strong>{Number(stats.repeatCustomers || 0).toLocaleString("en-IN")}</strong></div></article>
          <article className="nkj-customer-kpi kpi-new"><span className="kpi-icon"><UserPlus size={22} /></span><div><small>New This Month</small><strong>{Number(stats.newThisMonth || 0).toLocaleString("en-IN")}</strong></div></article>
        </div>

        {(error || message) && (
          <div className={"nkj-customer-alert " + (error ? "error" : "success")} role={error ? "alert" : "status"}>
            <span>{error || message}</span>
            <button type="button" title="Dismiss message" onClick={() => { setError(""); setMessage(""); }}><X size={15} /></button>
          </div>
        )}

        <div className="nkj-customer-toolbar">
          <label className="nkj-customer-search"><Search size={18} /><input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Search by Customer Name, Mobile, or Customer ID…" /><span>{filteredCustomers.length.toLocaleString("en-IN")} records</span></label>
          <label className="nkj-customer-filter"><CalendarDays size={17} /><select value={dateFilter} onChange={(event) => { setDateFilter(event.target.value); setPage(1); }}><option value="ALL">All Time</option><option value="TODAY">Today</option><option value="WEEK">This Week</option><option value="MONTH">This Month</option><option value="CUSTOM">Custom Range</option></select></label>
          <label className="nkj-customer-filter"><SortAsc size={17} /><select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}><option value="NEWEST">Sort: Newest</option><option value="OLDEST">Sort: Oldest</option><option value="NAME_ASC">Name A–Z</option><option value="NAME_DESC">Name Z–A</option><option value="MOST_INVOICES">Most Invoices</option></select></label>
          <button type="button" className="nkj-customer-reset" onClick={resetFilters}><RefreshCw size={16} /> Reset</button>
          {dateFilter === "CUSTOM" && <div className="nkj-customer-custom-range"><label>From <input type="date" value={customFrom} onChange={(event) => { setCustomFrom(event.target.value); setPage(1); }} /></label><label>To <input type="date" value={customTo} onChange={(event) => { setCustomTo(event.target.value); setPage(1); }} /></label></div>}
        </div>

        <div className="nkj-customer-workspace">
          <section className="nkj-customer-list-card">
            {loading ? (
              <div className="nkj-customer-list-loading"><LoaderCircle className="spin" size={24} /> Loading customer records…</div>
            ) : visibleCustomers.length === 0 ? (
              <div className="nkj-customer-empty list-empty"><Users size={30} /><strong>No customers found</strong><span>Try another search or reset the filters.</span><button type="button" className="nkj-customer-primary-button" onClick={startCreate}><Plus size={16} /> Add Customer</button></div>
            ) : (
              <>
                <div className="nkj-customer-table-wrap">
                  <table className="nkj-customer-table">
                    <thead><tr><th>Customer ID</th><th>Customer Details</th><th>Phone</th><th>Address</th><th>Total Invoices</th><th>Actions</th></tr></thead>
                    <tbody>
                      {visibleCustomers.map((customer) => {
                        const selected = String(customer.id) === String(selectedId);
                        const hasPhone = phoneDigits(customer.phone).length === 10;
                        return (
                          <tr key={customer.id} className={selected ? "selected" : ""} onClick={() => selectCustomer(customer)} aria-selected={selected}>
                            <td><span className="nkj-business-code">{customer.customerCode || "NKJ-CUS-" + String(customer.id).padStart(6, "0")}</span></td>
                            <td><div className="nkj-customer-name-cell"><span className="nkj-customer-avatar">{customerInitials(customer.name)}</span><strong>{customer.name}</strong></div></td>
                            <td><span className="nkj-customer-phone-cell"><Phone size={14} />{customer.phone || "—"}</span></td>
                            <td><span className="nkj-customer-address-cell"><MapPin size={14} />{customer.address || "—"}</span></td>
                            <td><button className="nkj-customer-invoice-count" type="button" onClick={(event) => { event.stopPropagation(); selectCustomer(customer); setActiveTab("invoices"); }}>{Number(customer.totalInvoices || 0)} <FileText size={15} /></button></td>
                            <td><div className="nkj-customer-row-actions" onClick={(event) => event.stopPropagation()}>
                              <button type="button" title="View customer" aria-label="View customer" onClick={() => selectCustomer(customer)}><Eye size={16} /></button>
                              <button type="button" title="Edit customer" aria-label="Edit customer" onClick={() => startEdit(customer)}><Pencil size={15} /></button>
                              <button type="button" title="WhatsApp customer" aria-label="WhatsApp customer" disabled={!hasPhone} onClick={() => whatsappCustomer(customer)}><MessageCircle size={16} /></button>
                              <button type="button" title="Call customer" aria-label="Call customer" disabled={!hasPhone} onClick={() => callCustomer(customer)}><Phone size={15} /></button>
                              <button type="button" className="delete" title={customer.canDelete ? "Delete customer" : "Cannot delete a customer with linked invoices or ledger history"} aria-label="Delete customer" disabled={!customer.canDelete} onClick={() => deleteCustomer(customer)}><Trash2 size={15} /></button>
                            </div></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="nkj-customer-mobile-list">
                  {visibleCustomers.map((customer) => (
                    <article key={customer.id} className={"nkj-customer-mobile-card" + (String(customer.id) === String(selectedId) ? " selected" : "")} onClick={() => selectCustomer(customer)}>
                      <div className="nkj-customer-mobile-card-head"><span className="nkj-customer-avatar">{customerInitials(customer.name)}</span><div><strong>{customer.name}</strong><small>{customer.customerCode}</small></div><b>{Number(customer.totalInvoices || 0)} invoices</b></div>
                      <p><Phone size={14} /> {customer.phone || "No phone"} <span><MapPin size={14} /> {customer.address || "No address"}</span></p>
                      <div className="nkj-customer-mobile-actions">
                        <button type="button" onClick={(event) => { event.stopPropagation(); selectCustomer(customer); }}><Eye size={15} /> View</button>
                        <button type="button" onClick={(event) => { event.stopPropagation(); startEdit(customer); }}><Pencil size={15} /> Edit</button>
                        <button type="button" disabled={phoneDigits(customer.phone).length !== 10} onClick={(event) => { event.stopPropagation(); whatsappCustomer(customer); }} aria-label="WhatsApp customer" title="WhatsApp customer"><MessageCircle size={15} /> WhatsApp</button>
                        <button type="button" disabled={phoneDigits(customer.phone).length !== 10} onClick={(event) => { event.stopPropagation(); callCustomer(customer); }} aria-label="Call customer" title="Call customer"><Phone size={15} /> Call</button>
                        <button type="button" disabled={!customer.canDelete} onClick={(event) => { event.stopPropagation(); deleteCustomer(customer); }}><Trash2 size={15} /> Delete</button>
                      </div>
                    </article>
                  ))}
                </div>
              </>
            )}
            <div className="nkj-customer-pagination">
              <span>Showing {pageStart}–{pageEnd} of {filteredCustomers.length.toLocaleString("en-IN")} customers</span>
              <div className="nkj-customer-page-controls">
                <label>Rows per page <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>{PAGE_SIZES.map((size) => <option value={size} key={size}>{size}</option>)}</select></label>
                <button type="button" title="Previous page" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={17} /></button>
                <strong>{page} / {pageCount}</strong>
                <button type="button" title="Next page" disabled={page >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}><ChevronRight size={17} /></button>
              </div>
            </div>
          </section>

          {detailPanel}
        </div>

        {detailsOpen && <button type="button" className="nkj-customer-drawer-backdrop" aria-label="Close customer details" onClick={closeDetails} />}

        {formOpen && (
          <div className="nkj-customer-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setFormOpen(false); }}>
            <form className="nkj-customer-modal" role="dialog" aria-modal="true" aria-labelledby="nkj-customer-form-title" onSubmit={saveCustomer}>
              <div className="nkj-customer-modal-head"><div><span>{editingCustomer ? "CUSTOMER PROFILE" : "NEW CUSTOMER"}</span><h2 id="nkj-customer-form-title">{editingCustomer ? "Edit Customer" : "Add Customer"}</h2></div><button type="button" aria-label="Close" onClick={() => setFormOpen(false)} disabled={saving}><X size={19} /></button></div>
              <div className="nkj-customer-form-grid">
                <label>Customer Name <b>*</b><input autoFocus required maxLength={180} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Enter customer name" /></label>
                <label>Mobile Number<input type="tel" maxLength={16} value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} placeholder="10-digit mobile number" /></label>
                <label className="full">Address<textarea rows={3} value={form.address} onChange={(event) => setForm((current) => ({ ...current, address: event.target.value }))} placeholder="Customer address" /></label>
                <label className="full">Notes<textarea rows={3} value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Preferences, reminders or other details" /></label>
              </div>
              {formError && <p className="nkj-customer-form-error" role="alert">{formError}</p>}
              <div className="nkj-customer-form-actions"><button type="button" className="nkj-customer-secondary-button" onClick={() => setFormOpen(false)} disabled={saving}>Cancel</button><button type="submit" className="nkj-customer-primary-button" disabled={saving}>{saving ? "Saving…" : <><Check size={16} /> {editingCustomer ? "Save Changes" : "Create Customer"}</>}</button></div>
            </form>
          </div>
        )}

        <p className="nkj-customer-import-note"><FileSpreadsheet size={14} /> Import supports .xlsx workbooks and CSV UTF-8 from Excel. Export creates an Excel-compatible CSV.</p>
        <p className="nkj-customer-updated-note">{rowsLoadedAt ? "Customer records synced " + formatDateTime(rowsLoadedAt) : ""}</p>
      </section>
    </Page>
  );
}

