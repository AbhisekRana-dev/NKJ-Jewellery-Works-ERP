
import "./InvoicePages.css";
import React, { useEffect, useRef, useState } from "react";

import { Link, useNavigate, useLocation } from "react-router-dom";

import {
  Home as HomeIcon,
  FileText,
  User,
  ChartNoAxesColumn,
  LogOut,
  LogIn,
  Plus,
  Eye,
  Copy,
  Pencil,
  X,
  MessageCircle,
  Printer,
  Search,
  ArrowLeftRight,
  Trash2,
  ArrowLeft,
  Save,
  RotateCcw,
  LockKeyhole,
  Diamond,
  EyeOff,
  Receipt,
  CalendarDays,
  LayoutDashboard,
  Boxes,
  Coins,
  Clock3,
  Contact,
  Truck,
  ShoppingCart,
  Wallet,
  CalendarCheck,
  ClipboardList,
  Banknote,
  Database,
  ScrollText,
  HardDrive,
  Settings,
  Gem,
  Wrench,
  Calculator as CalculatorIcon,
  CheckCircle2 as CheckCircle2Icon,
  ChevronRight,
} from "lucide-react";


import { request } from "../../core/api/client";
import { useRealtimeRefresh } from "../../core/realtime/realtime";

import { useAuth } from "../../core/auth/AuthProvider";
import InvoicePinDialog from "../../shared/components/InvoicePinDialog";
import { Page } from "../../shared/layouts/OwnerShell";
import { money } from "../../shared/utils/formatters";

const moneyWhole = (value) =>
  Math.round(Number(value) || 0).toLocaleString("en-IN", {
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  });


let invoicePrintDialogActive = false;

async function waitForInvoicePrintReady(
  source = document.getElementById("invoice-print"),
  expectedInvoiceNo = null,
) {
  if (!source) throw new Error("The selected invoice print sheet is not available.");

  if (document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise((resolve) => window.setTimeout(resolve, 3000)),
    ]);
  }

  await Promise.all(Array.from(source.querySelectorAll("img")).map((image) => {
    if (image.complete) {
      if (image.naturalWidth > 0 || !image.getAttribute("src")) return Promise.resolve();
      return Promise.reject(new Error("An invoice image could not be loaded. Printing was stopped."));
    }
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("An invoice image did not finish loading. Printing was stopped.")), 8000);
      image.addEventListener("load", () => { window.clearTimeout(timer); resolve(); }, { once: true });
      image.addEventListener("error", () => { window.clearTimeout(timer); reject(new Error("An invoice image could not be loaded. Printing was stopped.")); }, { once: true });
    });
  }));

  await new Promise((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(resolve));
  });

  // A new invoice receives its permanent number from the save response.
  // Wait until React has committed that number to the visible print sheet
  // before cloning/exporting, otherwise the PDF could contain "Auto-generated on save".
  if (expectedInvoiceNo) {
    const startedAt = Date.now();
    while (true) {
      const renderedInvoiceNo = source.querySelector(".inv-meta span strong")?.textContent?.trim();
      if (renderedInvoiceNo === String(expectedInvoiceNo).trim()) break;
      if (Date.now() - startedAt > 5000) {
        throw new Error("The saved invoice number did not finish rendering. PDF generation was stopped to avoid an incorrect invoice.");
      }
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    }
  }
}

async function openInvoicePrintPreview(onAfterPrint) {
  if (invoicePrintDialogActive) {
    throw new Error("An invoice print preview is already open. Close it before printing again.");
  }

  invoicePrintDialogActive = true;
  let released = false;
  let fallbackTimer = null;
  const release = (notifyAfterPrint = true) => {
    if (released) return;
    released = true;
    window.removeEventListener("afterprint", release);
    if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
    invoicePrintDialogActive = false;
    if (notifyAfterPrint) {
      try { onAfterPrint?.(); } catch (error) { console.error("Invoice after-print cleanup failed:", error); }
    }
  };

  try {
    await waitForInvoicePrintReady();
    if (typeof window.print !== "function") {
      throw new Error("This browser does not support invoice printing.");
    }

    window.addEventListener("afterprint", release, { once: true });
    fallbackTimer = window.setTimeout(release, 120000);
    window.print();
    return true;
  } catch (error) {
    release(false);
    throw error;
  }
}

function useInvoicePrintShortcut(action) {
  const actionRef = useRef(action);
  actionRef.current = action;

  useEffect(() => {
    const handlePrintShortcut = (event) => {
      const key = String(event.key || "").toLowerCase();
      const keyCode = Number(event.keyCode || event.which || 0);
      const isPKey = key === "p" || event.code === "KeyP" || keyCode === 80;
      if (!(event.ctrlKey || event.metaKey) || !isPKey || !event.cancelable || event.repeat || event.isComposing) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      actionRef.current?.();
    };

    window.addEventListener("keydown", handlePrintShortcut, true);
    return () => window.removeEventListener("keydown", handlePrintShortcut, true);
  }, []);
}

function normalizeCustomerName(value) {
  return String(value ?? "")
    .replace(/[^\p{L}\p{M}\s.'’-]/gu, "")
    .replace(/\s+/gu, " ")
    .toUpperCase();
}

function normalizeCustomerAddress(value) {
  return String(value ?? "").toUpperCase();
}

function parseInvoiceDetails(invoice) {
  if (!invoice) return {};
  let details = invoice.details;

  if (typeof details === "string") {
    try {
      details = JSON.parse(details);
    } catch {
      details = {};
    }
  }

  if (!details || typeof details !== "object" || Array.isArray(details)) {
    details = {};
  }

  if ((!details.newItems && !details.oldItems) && typeof invoice.payload === "string") {
    try {
      const payload = JSON.parse(invoice.payload);
      if (payload && typeof payload === "object") details = { ...details, ...payload };
    } catch {
      // Older summary-only invoice records may have no parseable payload.
    }
  }

  return { ...details, ...invoice };
}

function invoiceRows(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function rowHasAnyInput(row, fields) {
  return fields.some((field) => {
    const value = row?.[field];
    return value !== null && value !== undefined && String(value).trim() !== "";
  });
}

// makingCharge is a calculated payload value, often 0 even for an untouched row.
// It must not make an otherwise blank row appear as an entered row.
const NEW_PRINT_FIELDS = ["description", "purity", "netWeight", "rate", "makingChargeFlatAmount", "makingChargePercent", "stampCharge", "extraCharge"];
const DIAMOND_PRINT_FIELDS = ["description", "purity", "goldWeight", "goldRate", "diamondWeight", "diamondRate", "makingChargeFixedAmount", "makingChargePercent", "diamondSettingCharge", "stampCharge"];
const OLD_PRINT_FIELDS = ["description", "purity", "pureWeight", "rate"];

function countEnteredInvoiceRows(rows, fields) {
  return rows.filter((row) => rowHasAnyInput(row, fields)).length;
}

function isEighthEnteredInvoiceRow(rows, index, fields, rowsBefore = 0) {
  if (!rowHasAnyInput(rows[index], fields)) return false;
  const enteredThroughThisRow = countEnteredInvoiceRows(rows.slice(0, index + 1), fields);
  return rowsBefore + enteredThroughThisRow === 8;
}

function hasInvoiceLineItems(invoice) {
  const data = parseInvoiceDetails(invoice);
  const newItems = invoiceRows(data.newItems);
  const oldItems = invoiceRows(data.oldItems);
  return (
    newItems.some((row) => rowHasAnyInput(row, NEW_PRINT_FIELDS)) ||
    oldItems.some((row) => rowHasAnyInput(row, ["description", "purity", "pureWeight", "rate"])) ||
    (data.showDiamondJewels !== false && invoiceRows(data.diamondItems).some((row) =>
      rowHasAnyInput(row, DIAMOND_PRINT_FIELDS)
    ))
  );
}

const blankNew = () => ({
  description: "",

  purity: "",

  netWeight: "",

  rate: "",

  makingCharge: "",
  makingChargeMode: "amount",
  makingChargeFlatAmount: "",
  makingChargePercent: "",

  stampCharge: "",

  extraCharge: "",
});

const blankOld = () => ({
  description: "",

  purity: "",

  pureWeight: "",

  rate: "",
});

const blankDiamond = () => ({
  description: "",
  purity: "",
  goldWeight: "",
  goldRate: "",
  diamondWeight: "",
  diamondRate: "",
  makingChargeMode: "percent",
  makingChargeFixedAmount: "",
  makingChargePercent: "",
  diamondSettingCharge: "",
  stampCharge: "",
});

const diamondMakingChargeAmount = (row) => {
  if (row?.makingChargeMode === "percent") {
    const goldAmount = (Number(row?.goldWeight) || 0) * (Number(row?.goldRate) || 0);
    return Math.round((goldAmount * (Number(row?.makingChargePercent) || 0) / 100 + Number.EPSILON) * 100) / 100;
  }
  return Math.round(((Number(row?.makingChargeFixedAmount) || 0) + Number.EPSILON) * 100) / 100;
};

const diamondAmt = (row) => Math.max(
  0,
  (Number(row?.goldWeight) || 0) * (Number(row?.goldRate) || 0) +
  (Number(row?.diamondWeight) || 0) * (Number(row?.diamondRate) || 0) +
  diamondMakingChargeAmount(row) +
  (Number(row?.diamondSettingCharge) || 0) +
  (Number(row?.stampCharge) || 0)
);

const makingChargeAmount = (row) => {
  const mode = row?.makingChargeMode === "percent" ? "percent" : "amount";
  if (mode === "percent") {
    const baseAmount = (Number(row?.netWeight) || 0) * (Number(row?.rate) || 0);
    const percent = Number(row?.makingChargePercent) || 0;
    return Math.round((baseAmount * percent / 100 + Number.EPSILON) * 100) / 100;
  }
  const flatAmount = Number(row?.makingChargeFlatAmount ?? row?.makingCharge) || 0;
  return Math.round((flatAmount + Number.EPSILON) * 100) / 100;
};

const normalizeNewItemRow = (row) => {
  const merged = { ...blankNew(), ...(row || {}) };
  return {
    ...merged,
    // Legacy invoices contain only makingCharge in rupees. Keep that mode.
    makingChargeMode: merged.makingChargeMode === "percent" ? "percent" : "amount",
    makingChargeFlatAmount: row?.makingChargeFlatAmount ?? row?.makingCharge ?? "",
    makingChargePercent: merged.makingChargePercent ?? "",
  };
};

const newAmt = (x) => {
  const netWeight = Number(x.netWeight) || 0;
  const rate = Number(x.rate) || 0;
  const makingCharge = makingChargeAmount(x);
  const stampCharge = Number(x.stampCharge) || 0;
  const extraCharge = Number(x.extraCharge) || 0;

  // Add each charge independently. Extra, making, or stamp charges
  // must still appear in Amount even when weight or rate is zero.
  return Math.max(
    0,
    netWeight * rate + makingCharge + stampCharge + extraCharge,
  );
};

const oldAmt = (x) => (+x.pureWeight || 0) * (+x.rate || 0);

function decimalParts(value) {
  const raw = String(value ?? "0").trim();
  if (!raw) return { coefficient: BigInt(0), scale: 0 };
  const match = raw.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/);
  if (!match) return { coefficient: BigInt(0), scale: 0 };
  const sign = match[1] === "-" ? "-" : "";
  const fraction = match[3] || "";
  return {
    coefficient: BigInt(sign + match[2] + fraction),
    scale: fraction.length - Number(match[4] || 0),
  };
}

function roundBigIntDivision(numerator, denominator) {
  if (denominator <= BigInt(0)) return BigInt(0);
  const negative = numerator < BigInt(0);
  const absolute = negative ? -numerator : numerator;
  const quotient = absolute / denominator;
  const remainder = absolute % denominator;
  const rounded = quotient + (remainder * BigInt(2) >= denominator ? BigInt(1) : BigInt(0));
  return negative ? -rounded : rounded;
}

function decimalToPaise(value) {
  const { coefficient, scale } = decimalParts(value);
  if (scale <= 2) return coefficient * (BigInt(10) ** BigInt(2 - scale));
  return roundBigIntDivision(coefficient, BigInt(10) ** BigInt(scale - 2));
}

function paiseToAmount(paise) {
  return Number(paise) / 100;
}

function sumMoneyAmounts(values) {
  return paiseToAmount(
    values.reduce((total, value) => total + decimalToPaise(value), BigInt(0)),
  );
}

function percentageOfPaise(basePaise, percentage) {
  const { coefficient, scale } = decimalParts(percentage);
  const denominator = BigInt(100) * (BigInt(10) ** BigInt(Math.max(0, scale)));
  const normalizedNumerator = scale < 0
    ? basePaise * coefficient * (BigInt(10) ** BigInt(-scale))
    : basePaise * coefficient;
  return roundBigIntDivision(normalizedNumerator, denominator);
}

function amountInWords(value) {
  const fixed = (Number(value) || 0).toFixed(2);

  const parts = fixed.split(".");

  const n = Number(parts[0]);

  const paise = Number(parts[1]);

  const ones = [
    "",

    "One",

    "Two",

    "Three",

    "Four",

    "Five",

    "Six",

    "Seven",

    "Eight",

    "Nine",

    "Ten",

    "Eleven",

    "Twelve",

    "Thirteen",

    "Fourteen",

    "Fifteen",

    "Sixteen",

    "Seventeen",

    "Eighteen",

    "Nineteen",
  ];

  const tens = [
    "",

    "",

    "Twenty",

    "Thirty",

    "Forty",

    "Fifty",

    "Sixty",

    "Seventy",

    "Eighty",

    "Ninety",
  ];

  const under1000 = (x) => {
    let out = "";

    if (x >= 100) {
      out += ones[Math.floor(x / 100)] + " Hundred ";

      x %= 100;
    }

    if (x >= 20) {
      out += tens[Math.floor(x / 10)] + " ";

      x %= 10;
    }

    if (x > 0) out += ones[x] + " ";

    return out.trim();
  };

  if (n === 0) {
    return paise ? `Zero Rupees and ${under1000(paise)} Paise Only` : "Zero Rupees Only";
  }

  let x = n,
    out = "";

  const crore = Math.floor(x / 10000000);

  x %= 10000000;

  const lakh = Math.floor(x / 100000);

  x %= 100000;

  const thousand = Math.floor(x / 1000);

  x %= 1000;

  if (crore) out += under1000(crore) + " Crore ";

  if (lakh) out += under1000(lakh) + " Lakh ";

  if (thousand) out += under1000(thousand) + " Thousand ";

  if (x) out += under1000(x);

  return (
    out.trim() + (paise ? " and " + under1000(paise) + " Paise" : "") + " Only"
  );
}

const INVOICE_DRAFT_STORAGE_KEY = "nkj.invoice.draft.v2";

function getInvoiceDraftStorageKey(owner, isEditingSavedInvoice = false, invoiceId = null) {
  const account = encodeURIComponent(String(owner || "guest").trim().toLowerCase() || "guest");
  const scope = isEditingSavedInvoice && invoiceId ? `edit-${invoiceId}` : "new";
  return `${INVOICE_DRAFT_STORAGE_KEY}:${account}:${scope}`;
}

function getTodayIndiaDate() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatInvoiceDateForDisplay(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : String(value || "—");
}

function createInvoiceDraftKey() {
  try {
    if (typeof window !== "undefined" && typeof window.crypto?.randomUUID === "function") {
      return window.crypto.randomUUID();
    }
  } catch {
    // Fall back for browsers without crypto.randomUUID.
  }
  return `nkj-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function InvoicePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const editingInvoice = location.state?.editInvoice
    ? parseInvoiceDetails(location.state.editInvoice)
    : null;
  const copiedInvoice = location.state?.copyInvoice
    ? parseInvoiceDetails(location.state.copyInvoice)
    : null;
  const invoiceSeed = editingInvoice || copiedInvoice;
  const [isEditingSavedInvoice, setIsEditingSavedInvoice] = useState(
    () => Boolean(location.state?.editInvoice?.id)
  );
  const startingNewInvoice = location.state?.startNewInvoice === true;

  // Capture the account namespace before inactivity logout clears nkj_user.
  // The key remains stable for this form instance and never contains a token.
  const invoiceOwnerRef = useRef(null);
  if (invoiceOwnerRef.current === null) {
    try {
      invoiceOwnerRef.current = localStorage.getItem("nkj_user") || "guest";
    } catch {
      invoiceOwnerRef.current = "guest";
    }
  }
  const [draftStorageKey, setDraftStorageKey] = useState(() =>
    getInvoiceDraftStorageKey(
      invoiceOwnerRef.current,
      Boolean(location.state?.editInvoice?.id),
      location.state?.editInvoice?.id ?? null
    )
  );
  // A browser refresh always starts a fresh unsaved invoice. Only explicit
  // edit/copy navigation may seed the form; old local drafts are never restored.
  const [invoiceDate, setInvoiceDate] = useState(() =>
    invoiceSeed?.invoiceDate || invoiceSeed?.date || getTodayIndiaDate()
  );
  const [showGstin, setShowGstin] = useState(() =>
    Boolean(invoiceSeed?.showGstin ?? true)
  );
  const [showDiamondJewels, setShowDiamondJewels] = useState(() =>
    Boolean(invoiceSeed?.showDiamondJewels ?? false)
  );
  const maxInvoiceDate = getTodayIndiaDate();

  const copiedRows = (value, fallback) => {
    if (Array.isArray(value) && value.length) return value;
    if (typeof value === "string") {
      try {
        const parsed = JSON.parse(value);
        if (Array.isArray(parsed) && parsed.length) return parsed;
      } catch {}
    }
    return fallback;
  };

  const [customer, setCustomer] = useState(() => ({
    name: normalizeCustomerName(invoiceSeed?.customerName || invoiceSeed?.name || ""),
    mobile: invoiceSeed?.mobile || "",
    address: normalizeCustomerAddress(invoiceSeed?.address || ""),
  }));

  const [paymentMode, setPaymentMode] = useState(() => invoiceSeed?.paymentMode || "Cash");
  const [referenceNo, setReferenceNo] = useState(() => invoiceSeed?.referenceNo || "");
  const [totalPaid, setTotalPaid] = useState(() => {
    if (isEditingSavedInvoice) {
      return String(invoiceSeed?.totalPaid ?? invoiceSeed?.paymentAmount ?? 0);
    }
    return null;
  });
  const [newItems, setNewItems] = useState(() =>
    copiedRows(invoiceSeed?.newItems, [blankNew()]).map(normalizeNewItemRow)
  );
  // Keep all entered/copied old-ornament rows, remove unused blank rows,
  // and always start with exactly one empty row at the end.
  const [oldItems, setOldItems] = useState(() => {
    const rows = copiedRows(invoiceSeed?.oldItems, [blankOld()]).map((x) => ({ ...blankOld(), ...x }));
    const enteredRows = rows.filter((row) =>
      String(row.description ?? "").trim() !== "" ||
      String(row.purity ?? "").trim() !== "" ||
      Number(row.pureWeight) > 0 ||
      Number(row.rate) > 0
    );
    return [...enteredRows, blankOld()];
  });
  const [diamondItems, setDiamondItems] = useState(() =>
    copiedRows(invoiceSeed?.diamondItems, [blankDiamond()]).map((row) => ({ ...blankDiamond(), ...row }))
  );
  const [discount, setDiscount] = useState(() => String(invoiceSeed?.discount ?? ""));
  const [gst, setGst] = useState(() => String(invoiceSeed?.gstPercent ?? 3));
  const [description, setDescription] = useState(() => invoiceSeed?.description || "");
  const [saved, setSaved] = useState(false);
  const [draftStorageError, setDraftStorageError] = useState(false);
  // Each page load gets a fresh request key; an old unsaved request is discarded.
  const [idempotencyKey, setIdempotencyKey] = useState(() => createInvoiceDraftKey());
  const [saving, setSaving] = useState(false);

  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const [invoiceNo, setInvoiceNo] = useState(() =>
    isEditingSavedInvoice ? String(invoiceSeed?.invoiceNo || "") : ""
  );
  const [invoiceId, setInvoiceId] = useState(() =>
    isEditingSavedInvoice ? invoiceSeed?.id ?? null : null
  );
  const [showInvoicePin, setShowInvoicePin] = useState(false);
  const [showSavePin, setShowSavePin] = useState(false);
  const [pendingPrintAfterSave, setPendingPrintAfterSave] = useState(false);
  const [pendingPdfAfterSave, setPendingPdfAfterSave] = useState(false);
  const [isPrintPreparing, setIsPrintPreparing] = useState(false);
  const savePinActionRef = useRef("SAVE");
  const printPinActionRef = useRef("PRINT");
  const pdfDownloadInProgressRef = useRef(false);
  const saveInProgressRef = useRef(false);
  const skipNextDraftPersistRef = useRef(false);

  useEffect(() => {
    if (location.state?.copyInvoice || location.state?.editInvoice || location.state?.startNewInvoice) {
      if (startingNewInvoice) {
        // A deliberate New Invoice navigation always starts with blank fields,
        // including when the previous invoice page is still mounted.
        resetInvoiceFields({ allowSaved: true });
      }
      navigate("/invoice", { replace: true, state: null });
    }
  }, [location.key, location.state, startingNewInvoice, navigate]);

  useEffect(() => {
    // Do not restore unfinished data on a browser refresh. Clear only this
    // signed-in account's current invoice draft; saved invoices are untouched.
    try {
      window.localStorage.removeItem(draftStorageKey);
    } catch {
      // The invoice form still starts blank if browser storage is unavailable.
    }
  }, []);

  useEffect(() => {
    if (saved) {
      try { window.localStorage.removeItem(draftStorageKey); } catch {}
      return;
    }
    if (skipNextDraftPersistRef.current) {
      skipNextDraftPersistRef.current = false;
      return;
    }

    const draft = {
      version: 2,
      idempotencyKey,
      invoiceDate,
      customer,
      paymentMode,
      referenceNo,
      totalPaid,
      newItems,
      oldItems,
      diamondItems,
      discount,
      gst,
      description,
      showGstin,
      showDiamondJewels,
      savedAt: new Date().toISOString(),
    };

    try {
      window.localStorage.setItem(draftStorageKey, JSON.stringify(draft));
      setDraftStorageError(false);
    } catch {
      // Keep the form usable, but warn before a reload/navigation can lose it.
      setDraftStorageError(true);
    }
  }, [
    invoiceDate, customer, paymentMode, referenceNo, totalPaid,
    newItems, oldItems, diamondItems, discount, gst, description, showGstin, showDiamondJewels,
    idempotencyKey, saved, draftStorageKey,
  ]);

  // Sum already-calculated line amounts as integer paise so displayed row
  // totals and Billing Summary cannot differ because of binary float addition.
  const newTotal = sumMoneyAmounts(newItems.map((item) => newAmt(item)));
  const oldTotal = sumMoneyAmounts(oldItems.map((item) => oldAmt(item)));

  // Diamond ornaments are included only while Diamond Jewels is enabled.
  const diamondTotal = showDiamondJewels
    ? sumMoneyAmounts(diamondItems.map((row) => diamondAmt(row)))
    : 0;
  const newTotalPaise = decimalToPaise(newTotal);
  const diamondTotalPaise = decimalToPaise(diamondTotal);
  const oldTotalPaise = decimalToPaise(oldTotal);
  const taxableSubtotalPaise = newTotalPaise + diamondTotalPaise;
  const taxableSubtotal = paiseToAmount(taxableSubtotalPaise);
  const netItemValuePaise = taxableSubtotalPaise > oldTotalPaise
    ? taxableSubtotalPaise - oldTotalPaise
    : BigInt(0);
  const netItemValue = paiseToAmount(netItemValuePaise);

  // Only entered ornament lines count toward the seven-row print limit.
  const newPrintRowCount = countEnteredInvoiceRows(newItems, NEW_PRINT_FIELDS);
  const diamondPrintRowCount = showDiamondJewels
    ? countEnteredInvoiceRows(diamondItems, DIAMOND_PRINT_FIELDS)
    : 0;
  const oldPrintRowCount = countEnteredInvoiceRows(oldItems, OLD_PRINT_FIELDS);
  const invoicePrintRowCount = newPrintRowCount + diamondPrintRowCount + oldPrintRowCount;

  const makingTotal = newItems.reduce(
    (sum, item) => sum + makingChargeAmount(item),
    0,
  );

  const stampTotal = newItems.reduce(
    (sum, item) => sum + (+item.stampCharge || 0),
    0,
  );

  const extraTotal = newItems.reduce(
    (sum, item) => sum + (+item.extraCharge || 0),
    0,
  );

  // Old exchange is a settlement/consideration against the new jewellery
  // purchase; it reduces the customer's net payable, not the GST base.
  const gstPaise = showGstin
    ? percentageOfPaise(taxableSubtotalPaise, gst || 0)
    : BigInt(0);
  const tax = paiseToAmount(gstPaise);
  const preDiscountPayablePaise = netItemValuePaise + gstPaise;
  const requestedDiscountPaise = decimalToPaise(discount || 0);
  const discountValuePaise = requestedDiscountPaise > preDiscountPayablePaise
    ? preDiscountPayablePaise
    : requestedDiscountPaise > BigInt(0) ? requestedDiscountPaise : BigInt(0);
  const discountValue = paiseToAmount(discountValuePaise);
  const grandPaise = preDiscountPayablePaise - discountValuePaise;
  const grand = paiseToAmount(grandPaise);

  // Default the new invoice's Amount Paid to its current Amount Payable.
  // Until the user edits the field, it follows amount changes. Once edited,
  // the entered receipt amount is preserved independently.
  const totalPaidPaise = totalPaid === null ? grandPaise : decimalToPaise(totalPaid);
  const totalPaidValue = paiseToAmount(totalPaidPaise);
  const dueAmount = paiseToAmount(
    grandPaise > totalPaidPaise ? grandPaise - totalPaidPaise : BigInt(0),
  );

  // Update only the field being edited. Description and purity never
  // change or auto-fill the Rate / GM field.
  const update = (setter, _items, i, key, val) => {
    if (setter === setNewItems) setError("");
    setter((current) =>
      current.map((item, rowIndex) =>
        rowIndex === i ? { ...item, [key]: val } : item,
      ),
    );
  };

  const numberProps = {
    type: "number",

    min: "0",

    onWheel: (e) => e.currentTarget.blur(),
  };

  const hasNewItemDetails = newItems.some((row) =>
    rowHasAnyInput(row, NEW_PRINT_FIELDS),
  );
  const hasOldItemDetails = oldItems.some((row) =>
    rowHasAnyInput(row, OLD_PRINT_FIELDS),
  );
  const hasDiamondItemDetails = showDiamondJewels && diamondItems.some((row) =>
    rowHasAnyInput(row, DIAMOND_PRINT_FIELDS),
  );
  // Add the next row only after the current last row has at least one detail.
  const addNewOrnamentRow = (event) => {
    event?.preventDefault();
    event?.stopPropagation();

    const previousRow = newItems[newItems.length - 1];
    const hasPreviousRowDetail = rowHasAnyInput(previousRow, NEW_PRINT_FIELDS);

    if (!hasPreviousRowDetail) {
      setError("Please enter details in the previous ornament row");
      return;
    }

    setError("");
    setNewItems((current) => [...current, blankNew()]);
  };

  // Add an old/exchange row once any field in the current row is entered.
  const addOldOrnamentRow = (event) => {
    event?.preventDefault();
    event?.stopPropagation();

    const previousRow = oldItems[oldItems.length - 1];
    const hasPreviousRowDetail = rowHasAnyInput(previousRow, OLD_PRINT_FIELDS);

    if (!hasPreviousRowDetail) {
      setError("Please enter at least one detail in the previous old ornament row before adding another row.");
      return;
    }

    setError("");
    setOldItems((current) => [...current, blankOld()]);
  };
  const removeNewOrnamentRow = (index) => setNewItems((current) => {
    const next = current.filter((_, rowIndex) => rowIndex !== index);
    return next.length ? next : [blankNew()];
  });
  const removeOldOrnamentRow = (index) => setOldItems((current) => {
    const next = current.filter((_, rowIndex) => rowIndex !== index);
    return next.length ? next : [blankOld()];
  });
  const addDiamondOrnamentRow = (event) => {
    event?.preventDefault();
    event?.stopPropagation();
    const previousRow = diamondItems[diamondItems.length - 1];
    if (!rowHasAnyInput(previousRow, ["description", "purity", "goldWeight", "goldRate", "diamondWeight", "diamondRate", "makingChargeFixedAmount", "makingChargePercent", "diamondSettingCharge", "stampCharge"])) {
      setError("Please enter details in the previous diamond ornament row before adding another row.");
      return;
    }
    setError("");
    setDiamondItems((current) => [...current, blankDiamond()]);
  };
  const removeDiamondOrnamentRow = (index) => setDiamondItems((current) => {
    const next = current.filter((_, rowIndex) => rowIndex !== index);
    return next.length ? next : [blankDiamond()];
  });

  function buildInvoicePayload() {
    return {
      invoiceDate,
      showGstin,
      showDiamondJewels,
      customerName: normalizeCustomerName(customer.name),
      mobile: customer.mobile,
      address: normalizeCustomerAddress(customer.address),
      paymentMode,
      referenceNo,
      description,
      // Preserve the selected input mode while sending the calculated
      // rupee amount in the existing backend-compatible makingCharge field.
      newItems: newItems.map((row) => ({
        ...row,
        makingCharge: makingChargeAmount(row),
      })),
      oldItems,
      diamondItems: diamondItems.map((row) => ({
        ...row,
        makingCharge: diamondMakingChargeAmount(row),
        amount: diamondAmt(row),
      })),
      newTotal,
      diamondTotal,
      oldTotal,
      makingCharge: makingTotal,
      extraCharge: stampTotal + extraTotal,
      discount: discountValue,
      subTotal: taxableSubtotal,
      netItemValue,
      gstTaxableValue: taxableSubtotal,
      gstPercent: +gst || 0,
      gstAmount: tax,
      otherCharge: 0,
      grandTotal: grand,
      totalPaid: totalPaidValue,
      dueAmount,
      // Reuse the existing initial-collection payment and Cashbook workflow.
      // Editing a saved invoice must never create another receipt.
      paymentAmount: isEditingSavedInvoice ? undefined : totalPaidValue,
    };
  }

  // Clear every editable invoice field and discard this page's temporary draft.
  function resetInvoiceFields({ allowSaved = false } = {}) {
    if (saving || (saved && !allowSaved)) return;

    skipNextDraftPersistRef.current = true;
    try { window.localStorage.removeItem(draftStorageKey); } catch {}

    setInvoiceDate(getTodayIndiaDate());
    setShowGstin(true);
    setShowDiamondJewels(false);
    setCustomer({ name: "", mobile: "", address: "" });
    setPaymentMode("Cash");
    setReferenceNo("");
    setTotalPaid(null);
    setNewItems([blankNew()]);
    setOldItems([blankOld()]);
    setDiamondItems([blankDiamond()]);
    setDiscount("");
    setGst("3");
    setDescription("");
    setSaved(false);
    setDraftStorageError(false);
    setIsEditingSavedInvoice(false);
    setDraftStorageKey(getInvoiceDraftStorageKey(invoiceOwnerRef.current, false, null));
    setIdempotencyKey(createInvoiceDraftKey());
    setInvoiceNo("");
    setInvoiceId(null);
    setError("");
    setSuccessMessage("");
    setShowInvoicePin(false);
    setShowSavePin(false);
    setPendingPrintAfterSave(false);
    setIsPrintPreparing(false);
  }

  function handleResetInvoice() {
    if (saving || isPrintPreparing || showInvoicePin || showSavePin) return;
    const confirmed = window.confirm(
      "Are you sure you want to reset this invoice? All unsaved data will be deleted."
    );
    if (!confirmed) return;
    resetInvoiceFields({ allowSaved: true });
  }

  function validateInvoiceForm() {
    if (!invoiceDate) return "Please select an invoice date.";
    if (invoiceDate > maxInvoiceDate) return "Invoice date cannot be in the future.";
    if (!customer.name.trim()) return "Please enter customer name.";
    if (!customer.mobile.trim()) return "Please enter customer mobile number.";
    if (!/^[0-9]{10}$/.test(customer.mobile.trim())) {
      return "Please enter a valid 10-digit Indian mobile number using digits 0-9 only.";
    }
    if (!customer.address.trim()) return "Please enter customer address.";
    if (!hasNewItemDetails && !hasOldItemDetails && !hasDiamondItemDetails) {
      return "Enter at least one ornament row (Gold & Silver, Diamond, or Old / Exchange) before saving or printing.";
    }

    const hasInvalidNumber = (row, fields) => fields.some((field) => {
      const raw = String(row?.[field] ?? "").trim();
      return raw !== "" && (!Number.isFinite(Number(raw)) || Number(raw) < 0);
    });
    const invalidNewItem = newItems.some((row) =>
      rowHasAnyInput(row, NEW_PRINT_FIELDS) &&
      hasInvalidNumber(row, ["netWeight", "rate", "makingChargeFlatAmount", "makingChargePercent", "stampCharge", "extraCharge"]),
    );
    if (invalidNewItem) return "New ornament weights, rates, and charges must be valid non-negative numbers.";

    const invalidOldItem = oldItems.some((row) =>
      rowHasAnyInput(row, ["description", "purity", "pureWeight", "rate"]) &&
      hasInvalidNumber(row, ["pureWeight", "rate"]),
    );
    if (invalidOldItem) return "Old ornament weights and rates must be valid non-negative numbers.";

    const diamondNumericFields = ["goldWeight", "goldRate", "diamondWeight", "diamondRate", "makingChargeFixedAmount", "makingChargePercent", "diamondSettingCharge", "stampCharge"];
    const invalidDiamondItem = showDiamondJewels && diamondItems.some((row) =>
      rowHasAnyInput(row, ["description", "purity", ...diamondNumericFields]) &&
      diamondNumericFields.some((field) => {
        const raw = String(row?.[field] ?? "").trim();
        return raw !== "" && (!Number.isFinite(Number(raw)) || Number(raw) < 0);
      })
    );
    if (invalidDiamondItem) return "Diamond weights, rates, and charges must be valid non-negative numbers.";

    for (const [label, value] of [["GST", gst], ["Discount", discount], ["Total Paid", totalPaidValue]]) {
      const raw = String(value ?? "").trim();
      if (raw !== "" && (!Number.isFinite(Number(raw)) || Number(raw) < 0)) {
        return `${label} must be a valid non-negative number.`;
      }
    }
    if (Number(gst || 0) > 100) {
      return "GST rate cannot be greater than 100%.";
    }
    if (decimalToPaise(discount || 0) > preDiscountPayablePaise) {
      return "Discount cannot be greater than Net Item Value plus GST.";
    }
    if (!isEditingSavedInvoice && decimalToPaise(totalPaidValue) > grandPaise) {
      return "Amount Paid cannot be greater than Amount Payable.";
    }
    return "";
  }

  async function persistInvoice(pinTicket) {
    if (saved && invoiceId) return { id: invoiceId, invoiceNo };
    if (saveInProgressRef.current) {
      throw new Error("The invoice is already being saved. Please wait.");
    }

    setError("");
    setSuccessMessage("");
    const validationError = validateInvoiceForm();
    if (validationError) {
      setError(validationError);
      throw new Error(validationError);
    }

    saveInProgressRef.current = true;
    setSaving(true);
    try {
      // Preflight before POST. Older deployed backends ignored invoiceDate
      // and generated the invoice date/number from createdAt, which could
      // persist an incorrect invoice even though the UI later detected it.
      let dateSupport = null;
      let dateSupportRequestFailed = false;
      try {
        dateSupport = await request("/invoices/date-support", {
          publicRequest: true,
          suppressSessionExpiry: true,
        });
      } catch {
        dateSupportRequestFailed = true;
      }

      const supportsBackdatedInvoices =
        !dateSupportRequestFailed &&
        dateSupport?.invoiceDateSupported === true &&
        dateSupport?.apiVersion === "backdated-invoice-date-v1";
      const supportsInvoiceGstinVisibility =
        !dateSupportRequestFailed &&
        dateSupport?.invoiceGstinVisibilitySupported === true;
      const selectedDateIsToday = invoiceDate === getTodayIndiaDate();

      if (!supportsInvoiceGstinVisibility) {
        throw new Error(
          "Per-invoice GSTIN visibility is not enabled on the connected backend. No invoice was submitted. Deploy the updated Spring Boot backend and apply Flyway migration V12, then retry."
        );
      }

      // Keep the existing safe fallback for today's invoices when an older
      // backend is still deployed; backdated dates remain protected.
      if (!supportsBackdatedInvoices && !selectedDateIsToday) {
        throw new Error(
          "Backdated invoice saving is not enabled on the connected backend. No invoice was submitted. Deploy the updated Spring Boot backend with Flyway migration V11, then retry this same draft. Today's invoices can still be saved using the existing backend."
        );
      }

      const invoicePayload = JSON.stringify(buildInvoicePayload());
      if (!pinTicket) {
        throw new Error("Verify the invoice security PIN before saving this invoice.");
      }

      const result = isEditingSavedInvoice && invoiceId
        ? await request(`/invoices/${invoiceId}`, {
            method: "PUT",
            headers: { "X-Invoice-Pin-Ticket": pinTicket },
            body: invoicePayload,
          })
        : await request("/invoices", {
            method: "POST",
            headers: {
              "Idempotency-Key": idempotencyKey,
              "X-Invoice-Pin-Ticket": pinTicket,
            },
            body: invoicePayload,
          });
      if (!result?.id || !result?.invoiceNo) {
        throw new Error("The server did not confirm a saved invoice ID and number. Nothing will be printed or downloaded. Your draft is still available.");
      }
      if (result.showGstin !== showGstin) {
        throw new Error("The server did not confirm the selected GSTIN visibility setting. Check the backend migration and reopen Invoice History before retrying.");
      }
      const expectedDatePart = invoiceDate.slice(8, 10) + invoiceDate.slice(5, 7) + invoiceDate.slice(2, 4);
      const invoiceNumberMatchesDate = result.invoiceNo.startsWith(`NKJ-${expectedDatePart}-`);
      if (result.invoiceDate !== invoiceDate || !invoiceNumberMatchesDate) {
        throw new Error(
          `Invoice date confirmation mismatch. You selected ${formatInvoiceDateForDisplay(invoiceDate)}, but the server returned ${formatInvoiceDateForDisplay(result.invoiceDate)} with invoice number ${result.invoiceNo}. Check Invoice History before retrying; the server may already have saved this request.`
        );
      }
      try { window.localStorage.removeItem(draftStorageKey); } catch {}
      setInvoiceId(result.id);
      setInvoiceNo(result.invoiceNo);
      setSaved(true);
      window.dispatchEvent(new Event("nkj:customers-updated"));
      setShowInvoicePin(false);
      setSuccessMessage(`Invoice ${result.invoiceNo} ${isEditingSavedInvoice ? "updated" : "saved"} successfully. It is now available in Invoice History.`);
      return result;
    } catch (e) {
      const message = e.message || "Could not save the invoice. Printing has been stopped; your draft is still available.";
      setError(message);
      // Propagate the failure to InvoicePinDialog so the PIN dialog remains
      // open and the user receives an actionable message instead of a silent close.
      throw new Error(message);
    } finally {
      saveInProgressRef.current = false;
      setSaving(false);
    }
  }

  async function save() {
    if (saved && invoiceId) return;
    const validationError = validateInvoiceForm();
    if (validationError) {
      setError(validationError);
      setSuccessMessage("");
      return;
    }
    savePinActionRef.current = "SAVE";
    setPendingPrintAfterSave(false);
    setPendingPdfAfterSave(false);
    setShowSavePin(true);
  }

  async function saveInvoiceWithPin(ticket) {
    const result = await persistInvoice(ticket);
    if (!result?.id || !result?.invoiceNo) {
      throw new Error("The server did not confirm that the invoice was saved. Your draft is still available.");
    }

    setShowSavePin(false);
    setPendingPrintAfterSave(false);
    setError("");
    setSuccessMessage(`Invoice ${result.invoiceNo} saved successfully. It is now available in Invoice History.`);
  }

  async function saveInvoiceForPrintingWithPin(ticket) {
    const result = await persistInvoice(ticket);
    if (!result?.id || !result?.invoiceNo) {
      throw new Error("The server did not confirm that the invoice was saved. Printing has been stopped; your draft is still available.");
    }

    // This is a separate callback used only by a print-initiated SAVE PIN.
    // It cannot lose the print intent while the save request is in flight.
    setShowSavePin(false);
    setPendingPrintAfterSave(false);
    setError("");
    setSuccessMessage(`Invoice ${result.invoiceNo} saved successfully. Step 2 of 2: verify the PRINT PIN.`);
    setShowInvoicePin(true);
  }

  async function saveInvoiceForPdfWithPin(ticket) {
    if (pdfDownloadInProgressRef.current) return;
    pdfDownloadInProgressRef.current = true;
    setIsPrintPreparing(true);
    try {
      const result = await persistInvoice(ticket);
      if (!result?.id || !result?.invoiceNo) {
        throw new Error("The server did not confirm the invoice save. PDF generation was stopped.");
      }

      await waitForInvoicePrintReady(document.getElementById("invoice-print"), result.invoiceNo);
      const file = await createInvoicePdfFile({
        id: result.id,
        invoiceNo: result.invoiceNo,
      });
      downloadInvoicePdfFile(file);
      setShowSavePin(false);
      setPendingPrintAfterSave(false);
      setPendingPdfAfterSave(false);
      setSuccessMessage(`Invoice ${result.invoiceNo} was saved and its PDF was downloaded.`);
    } finally {
      pdfDownloadInProgressRef.current = false;
      setIsPrintPreparing(false);
    }
  }

  async function handleSavePinVerified(ticket) {
    const action = savePinActionRef.current;
    if (action === "PRINT") return saveInvoiceForPrintingWithPin(ticket);
    if (action === "PDF") return saveInvoiceForPdfWithPin(ticket);
    return saveInvoiceWithPin(ticket);
  }

  function requestInvoicePdfDownload() {
    if (saving || isPrintPreparing || showSavePin || showInvoicePin || pdfDownloadInProgressRef.current) return;

    setCalculatorOpen(false);
    setError("");
    setSuccessMessage("");

    if (!saved || !invoiceId) {
      const validationError = validateInvoiceForm();
      if (validationError) {
        setError(validationError);
        return;
      }

      savePinActionRef.current = "PDF";
      setPendingPrintAfterSave(false);
      setPendingPdfAfterSave(true);
      setShowSavePin(true);
      return;
    }

    printPinActionRef.current = "PDF";
    setShowInvoicePin(true);
  }

  async function downloadInvoicePdfWithPrintPin(ticket) {
    if (pdfDownloadInProgressRef.current) return;
    pdfDownloadInProgressRef.current = true;
    setIsPrintPreparing(true);
    setError("");
    try {
      if (!invoiceId || !invoiceNo) {
        throw new Error("Save the invoice before downloading its PDF.");
      }
      await request("/invoices/consume-print-ticket", {
        method: "POST",
        body: JSON.stringify({ ticket, invoiceId }),
      });
      await waitForInvoicePrintReady(document.getElementById("invoice-print"), invoiceNo);
      const file = await createInvoicePdfFile({ id: invoiceId, invoiceNo });
      downloadInvoicePdfFile(file);
      setShowInvoicePin(false);
      setSuccessMessage(`Invoice ${invoiceNo} PDF downloaded successfully.`);
    } finally {
      pdfDownloadInProgressRef.current = false;
      setIsPrintPreparing(false);
    }
  }

  async function handlePrintPinVerified(ticket) {
    if (printPinActionRef.current === "PDF") {
      return downloadInvoicePdfWithPrintPin(ticket);
    }
    return printCurrentInvoice(ticket);
  }

  function requestPrintPin() {
    if (saving || isPrintPreparing || showSavePin || showInvoicePin) return;

    printPinActionRef.current = "PRINT";
    setCalculatorOpen(false);
    setError("");
    setSuccessMessage("");

    if (!saved || !invoiceId) {
      const validationError = validateInvoiceForm();
      if (validationError) {
        setError(validationError);
        return;
      }

      // One click starts the two-stage secure flow:
      // 1) SAVE PIN -> persist the invoice to PostgreSQL.
      // 2) PRINT PIN -> authorize the native A4 landscape print preview.
      savePinActionRef.current = "PRINT";
      setPendingPdfAfterSave(false);
      setPendingPrintAfterSave(true);
      setSuccessMessage("Step 1 of 2: verify the SAVE PIN. The invoice will be saved before printing.");
      setShowSavePin(true);
      return;
    }

    printPinActionRef.current = "PRINT";
    setPendingPrintAfterSave(false);
    setPendingPdfAfterSave(false);
    setSuccessMessage(`Invoice ${invoiceNo} is already saved. Verify the PRINT PIN to open the print preview.`);
    setShowInvoicePin(true);
  }

  useInvoicePrintShortcut(requestPrintPin);

  async function printCurrentInvoice(ticket) {
    setIsPrintPreparing(true);
    setError("");

    const printedInvoiceNo = invoiceNo;
    let printTicketConsumed = false;
    try {
      if (!invoiceId || !invoiceNo) {
        throw new Error("Save the invoice successfully before printing.");
      }

      await request("/invoices/consume-print-ticket", {
        method: "POST",
        body: JSON.stringify({ ticket, invoiceId }),
      });
      printTicketConsumed = true;

      setShowInvoicePin(false);
      await openInvoicePrintPreview(() => {
        setIsPrintPreparing(false);
        resetInvoiceFields({ allowSaved: true });
        setSuccessMessage(
          printedInvoiceNo
            ? `Invoice ${printedInvoiceNo} print dialog closed. Ready for a new invoice.`
            : "Print dialog closed. Ready for a new invoice.",
        );
      });
    } catch (error) {
      if (printTicketConsumed) setShowInvoicePin(false);
      setIsPrintPreparing(false);
      setError(error.message || "Could not open the invoice print dialog.");
    }
  }

  const now = new Date();

  const time = now.toLocaleTimeString("en-IN", {
    hour: "2-digit",

    minute: "2-digit",
  });

  return (
    <Page active="invoice">
      <div className="invoice-page-body-scale">
      <div className="page-title no-print">
        <div>
          <span className="eyebrow">BILLING</span>

          <h2>{isEditingSavedInvoice ? "Edit Invoice" : "Create New Invoice"}</h2>
        </div>

        <Link to="/" className="secondary">
          <ArrowLeft /> Home
        </Link>
      </div>

      <div className="nkj-invoice-toolbar no-print">
        <label className="nkj-gstin-toggle">
          <input
            type="checkbox"
            checked={showDiamondJewels}
            disabled={saving || saved}
            onChange={(event) => setShowDiamondJewels(event.target.checked)}
            aria-label="Diamond Jewels"
          />
          <span>Diamond Jewels</span>
          <strong>{showDiamondJewels ? "ON" : "OFF"}</strong>
        </label>
        <label className="nkj-gstin-toggle">
          <input
            type="checkbox"
            checked={showGstin}
            disabled={saving || saved}
            onChange={(event) => setShowGstin(event.target.checked)}
            aria-label="GST on Invoice"
          />
          <span>GST on Invoice</span>
          <strong>{showGstin ? "ON" : "OFF"}</strong>
        </label>
        {isEditingSavedInvoice && invoiceNo && (
          <span className="nkj-editing-invoice-note">Editing {invoiceNo}</span>
        )}
      </div>

      <div
        className={`invoice-sheet nkj-reference-layout ${invoicePrintRowCount <= 7 ? "nkj-print-single-page" : "nkj-print-multi-page"} ${invoicePrintRowCount > 0 && invoicePrintRowCount <= 2 ? "nkj-print-compact-rows" : ""}`}
        id="invoice-print"
        data-print-row-count={invoicePrintRowCount}
      >
        <header className="inv-head">
          <div className="inv-logo-wrap">
            <img
              className="invoice-logo-image"
              src="/nkj-logo-reference.png"
              alt="Nandikishor Jewellery Works logo"
            />
          </div>

          <div className="inv-shop">
            <h1>NANDIKISHOR JEWELLERY WORKS</h1>

 
            <h3>Owner : Bhuteswar Rana</h3>

            <b>Contact No. : 99322770722 |  8116022248</b>

            <p>Sasra, Gopiballavpur, Jhargram, Pin - 721506</p>

            <strong>Gold, Silver &amp; Diamond Ornaments</strong>
            {showGstin && (
              <small className="invoice-gstin">
                GSTIN No: 19ABCDE1234F1Z5
              </small>
            )}
          
          </div>
          
          <div className="inv-meta">
            <b>INVOICE</b>

            <span>
              <label>Invoice No.</label>

              <strong>{invoiceNo || "Auto-generated on save"}</strong>
            </span>

            <span>
              <label>Date</label>

              <strong>
                {saved || isEditingSavedInvoice ? (
                  formatInvoiceDateForDisplay(invoiceDate)
                ) : (
                  <>
                    <span className="invoice-date-print-value">
                      {formatInvoiceDateForDisplay(invoiceDate)}
                    </span>
                    <input
                      className="invoice-date-input"
                      type="date"
                      value={invoiceDate}
                      max={maxInvoiceDate}
                      disabled={saving || isEditingSavedInvoice}
                      onChange={(e) => {
                        setInvoiceDate(e.target.value);
                        setError("");
                      }}
                      aria-label="Invoice Date"
                    />
                  </>
                )}
              </strong>
            </span>

            <span>
              <label>Time</label>

              <strong>{time}</strong>
            </span>
          </div>
        </header>

        <div className="inv-two">
          <section className="inv-panel">
            <h3>Customer Details</h3>

            <div className="form-grid">
              <label>
                <span>Customer Name</span>

                <i>:</i>

                <div className="customer-name-field">
                  <input
                    className="customer-name-input"
                    type="text"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoComplete="name"
                    value={customer.name}
                    onChange={(e) => {
                      setCustomer({
                        ...customer,
                        name: normalizeCustomerName(e.target.value),
                      });
                      setError("");
                    }}
                    placeholder="Customer name"
                    aria-label="Customer name (letters only)"
                  />
                  <span className="invoice-print-field-value">{customer.name}</span>
                </div>
              </label>

              <label>
                <span>Mobile No.</span>

                <i>:</i>

                <div className="customer-name-field">
                  <input
                    className="customer-name-input"
                    type="tel"
                    inputMode="numeric"
                    pattern="[0-9]{10}"
                    maxLength={10}
                    value={customer.mobile}
                    onChange={(e) => {
                      const digits = e.target.value.replace(/[^0-9]/g, "");
                      setCustomer({ ...customer, mobile: digits });
                      setError("");
                    }}
                    onPaste={(e) => {
                      const pastedDigits = e.clipboardData.getData("text").replace(/[^0-9]/g, "");
                      if (pastedDigits.length > 10) {
                        e.preventDefault();
                        setError("Paste only the 10-digit mobile number without country code.");
                        return;
                      }
                      e.preventDefault();
                      setCustomer({ ...customer, mobile: pastedDigits });
                      setError("");
                    }}
                    placeholder="10-digit mobile number"
                    aria-label="10-digit mobile number"
                  />
                  <span className="invoice-print-field-value">{customer.mobile}</span>
                </div>
              </label>

              <label>
                <span>Address</span>

                <i>:</i>

                <div className="customer-name-field">
                  <input
                    className="customer-name-input"
                    type="text"
                    inputMode="text"
                    autoCapitalize="characters"
                    autoComplete="street-address"
                    value={customer.address}
                    onChange={(e) =>
                      setCustomer({
                        ...customer,
                        address: normalizeCustomerAddress(e.target.value),
                      })
                    }
                    placeholder="Address"
                    aria-label="Address (uppercase)"
                  />
                  <span className="invoice-print-field-value">{customer.address}</span>
                </div>
              </label>
            </div>
          </section>

          <section className="inv-panel">
            <h3>Payment Details</h3>

            <div className="form-grid">
              <label>
                <span>Payment Mode</span>

                <i>:</i>

                <select
                  value={paymentMode}
                  onChange={(e) => setPaymentMode(e.target.value)}
                >
                  {["Cash", "UPI", "Card", "Bank Transfer", "Other"].map(
                    (x) => (
                      <option key={x}>{x}</option>
                    ),
                  )}
                </select>
              </label>

              <label>
                <span>Reference No.</span>

                <i>:</i>

                <input
                  value={referenceNo}
                  onChange={(e) => setReferenceNo(e.target.value)}
                  placeholder="Optional transaction reference"
                />
              </label>
            </div>
          </section>
        </div>

        <div className="inv-main">
          <div className="inv-left">
            <section className={`inv-panel ornament-panel gold-silver-panel ${newPrintRowCount === 0 ? "nkj-empty-invoice-section" : ""}`}>
              <h3>
                <Diamond size={18} /> Gold & Silver Ornaments Details
              </h3>

              <div className="table-wrap">
                <table className="items-table new-items-table">
                  <thead>
                    <tr>
                      {[
                        "Sl. No.",

                        "Description",

                        "Purity",

                        "Net Wt. (gm)",

                        "Rate / GM (₹)",

                        "Making Charge (MC)",

                        "Stamp (₹)",

                        "Extra (₹)",

                        "Amount (₹)",

                        "",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {newItems.map((x, i) => (
                      <tr
                        key={i}
                        className={[
                          rowHasAnyInput(x, NEW_PRINT_FIELDS) ? "" : "nkj-print-empty-row",
                          isEighthEnteredInvoiceRow(newItems, i, NEW_PRINT_FIELDS) ? "nkj-print-page-break-before" : "",
                        ].filter(Boolean).join(" ")}
                      >
                        <td>{i + 1}</td>

                        <td>
                          <input
                            value={x.description}
                            onChange={(e) =>
                              update(
                                setNewItems,

                                newItems,

                                i,

                                "description",

                                e.target.value,
                              )
                            }
                            placeholder="Description"
                          />
                        </td>

                        <td>
                          <input
                            value={x.purity}
                            onChange={(e) =>
                              update(
                                setNewItems,

                                newItems,

                                i,

                                "purity",

                                e.target.value,
                              )
                            }
                            placeholder="e.g. 22K / 916"
                          />
                        </td>

                        <td>
                          <input
                            {...numberProps}
                            step="0.001"
                            value={x.netWeight}
                            onChange={(e) =>
                              update(
                                setNewItems,

                                newItems,

                                i,

                                "netWeight",

                                e.target.value,
                              )
                            }
                            placeholder="0.00"
                          />
                        </td>

                        <td>
                          <input
                            {...numberProps}
                            value={x.rate}
                            onChange={(e) =>
                              update(
                                setNewItems,

                                newItems,

                                i,

                                "rate",

                                e.target.value,
                              )
                            }
                            placeholder="0.00"
                          />
                        </td>

                        <td className="making-charge-cell">
                          <div className="making-charge-editor">
                            <div className="making-charge-mode-picker" role="radiogroup" aria-label={`Making charge mode for ornament ${i + 1}`}>
                              <label className={`making-charge-mode-option ${x.makingChargeMode === "percent" ? "is-active" : ""}`}>
                                <input
                                  type="radio"
                                  name={`making-charge-mode-${i}`}
                                  value="percent"
                                  checked={x.makingChargeMode === "percent"}
                                  onChange={() => update(setNewItems, newItems, i, "makingChargeMode", "percent")}
                                />
                                <span>%</span>
                              </label>
                              <label className={`making-charge-mode-option ${x.makingChargeMode !== "percent" ? "is-active" : ""}`}>
                                <input
                                  type="radio"
                                  name={`making-charge-mode-${i}`}
                                  value="amount"
                                  checked={x.makingChargeMode !== "percent"}
                                  onChange={() => update(setNewItems, newItems, i, "makingChargeMode", "amount")}
                                />
                                <span>₹</span>
                              </label>
                            </div>

                            {x.makingChargeMode === "percent" ? (
                              <div className="making-charge-percent-row">
                                <label className="making-charge-entry making-charge-percent-entry">
                                  <input
                                    {...numberProps}
                                    step="0.01"
                                    min="0"
                                    className="making-charge-percent-input"
                                    aria-label={`Making charge percentage for ornament ${i + 1}`}
                                    value={x.makingChargePercent}
                                    onChange={(e) => update(setNewItems, newItems, i, "makingChargePercent", e.target.value)}
                                    placeholder="0.00"
                                  />
                                  <span className="making-charge-suffix">%</span>
                                </label>
                                <span className="making-charge-arrow" aria-hidden="true">⇒</span>
                                <output className="making-charge-result" aria-live="polite" aria-label={`Calculated making charge ${money(makingChargeAmount(x))} rupees`}>
                                  ₹ {money(makingChargeAmount(x))}
                                </output>
                              </div>
                            ) : (
                              <label className="making-charge-entry making-charge-flat-entry">
                                <span className="making-charge-prefix">₹</span>
                                <input
                                  {...numberProps}
                                  step="0.01"
                                  min="0"
                                  className="making-charge-flat-input"
                                  aria-label={`Making charge rupees for ornament ${i + 1}`}
                                  value={x.makingChargeFlatAmount}
                                  onChange={(e) => update(setNewItems, newItems, i, "makingChargeFlatAmount", e.target.value)}
                                  placeholder="0.00"
                                />
                              </label>
                            )}
                          </div>
                          <span className="making-charge-print-value">
                            {x.makingChargeMode === "percent" && Number(x.makingChargePercent) > 0
                              ? `${x.makingChargePercent}% · `
                              : ""}
                            ₹ {money(makingChargeAmount(x))}
                          </span>
                        </td>

                        <td>
                          <input
                            {...numberProps}
                            value={x.stampCharge}
                            onChange={(e) =>
                              update(
                                setNewItems,

                                newItems,

                                i,

                                "stampCharge",

                                e.target.value,
                              )
                            }
                            placeholder="0.00"
                          />
                        </td>

                        <td>
                          <input
                            {...numberProps}
                            value={x.extraCharge}
                            onChange={(e) =>
                              update(
                                setNewItems,

                                newItems,

                                i,

                                "extraCharge",

                                e.target.value,
                              )
                            }
                            placeholder="0.00"
                          />
                        </td>

                        <td>{money(newAmt(x))}</td>

                        <td className="no-print">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Remove new ornament row ${i + 1}`}
                            onClick={() => removeNewOrnamentRow(i)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="row-end">
                <button
                  type="button"
                  className="small-action no-print"
                  onClick={addNewOrnamentRow}
                >
                  + Add Ornament
                </button>

                <b>
                  Total Gold & Silver Ornaments Amount :{" "}
                  <strong>₹ {money(newTotal)}</strong>
                </b>
              </div>
            </section>


            {showDiamondJewels && (diamondPrintRowCount > 0 || !saved) && (
              <section
                className={`inv-panel ornament-panel diamond-panel ${invoicePrintRowCount > 7 && newPrintRowCount === 7 && diamondPrintRowCount > 0 ? "nkj-print-page-break-before" : ""} ${diamondPrintRowCount === 0 ? "nkj-empty-invoice-section" : ""}`}
                onBlurCapture={(event) => {
                  if (
                    diamondPrintRowCount === 0 &&
                    !event.currentTarget.contains(event.relatedTarget)
                  ) {
                    setShowDiamondJewels(false);
                  }
                }}
              >
                <h3><Gem size={18} /> Diamond Ornaments Details</h3>
                <div className="table-wrap">
                  <table className="items-table diamond-items-table">
                    <thead>
                      <tr>
                        {["Sl. No.", "Description", "Purity", "Gold Wt. (gm)", "Gold Rate (₹/gm)", "Diamond Wt. (ct)", "Diamond Rate (₹/ct)", "Gold Making Charge (MC)", "Diamond Setting Charge (₹)", "Stamp (₹)", "Amount (₹)", ""].map((label, index) => (
                          <th key={`diamond-${label}-${index}`}>{label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {diamondItems.map((row, index) => (
                        <tr
                          key={row.id ?? index}
                          className={[
                            rowHasAnyInput(row, DIAMOND_PRINT_FIELDS) ? "" : "nkj-print-empty-row",
                            isEighthEnteredInvoiceRow(diamondItems, index, DIAMOND_PRINT_FIELDS, newPrintRowCount) ? "nkj-print-page-break-before" : "",
                          ].filter(Boolean).join(" ")}
                        >
                          <td>{index + 1}</td>
                          <td><input autoFocus={diamondPrintRowCount === 0 && index === 0} value={row.description} onChange={(event) => update(setDiamondItems, diamondItems, index, "description", event.target.value)} placeholder="Enter Description" /></td>
                          <td><input value={row.purity} onChange={(event) => update(setDiamondItems, diamondItems, index, "purity", event.target.value)} placeholder="Enter Purity" /></td>
                          <td><input {...numberProps} step="0.001" value={row.goldWeight} onChange={(event) => update(setDiamondItems, diamondItems, index, "goldWeight", event.target.value)} placeholder="0.000" /></td>
                          <td><input {...numberProps} step="0.01" value={row.goldRate} onChange={(event) => update(setDiamondItems, diamondItems, index, "goldRate", event.target.value)} placeholder="0.00" /></td>
                          <td><input {...numberProps} step="0.001" value={row.diamondWeight} onChange={(event) => update(setDiamondItems, diamondItems, index, "diamondWeight", event.target.value)} placeholder="0.000" /></td>
                          <td><input {...numberProps} step="0.01" value={row.diamondRate} onChange={(event) => update(setDiamondItems, diamondItems, index, "diamondRate", event.target.value)} placeholder="0.00" /></td>
                          <td className="making-charge-cell">
                            <div className="making-charge-editor">
                              <div className="making-charge-mode-picker" role="radiogroup" aria-label={`Diamond making charge mode for row ${index + 1}`}>
                                <label className={`making-charge-mode-option ${row.makingChargeMode === "percent" ? "is-active" : ""}`}>
                                  <input
                                    type="radio"
                                    name={`diamond-making-charge-mode-${index}`}
                                    value="percent"
                                    checked={row.makingChargeMode === "percent"}
                                    onChange={() => update(setDiamondItems, diamondItems, index, "makingChargeMode", "percent")}
                                  />
                                  <span>%</span>
                                </label>
                                <label className={`making-charge-mode-option ${row.makingChargeMode !== "percent" ? "is-active" : ""}`}>
                                  <input
                                    type="radio"
                                    name={`diamond-making-charge-mode-${index}`}
                                    value="amount"
                                    checked={row.makingChargeMode !== "percent"}
                                    onChange={() => update(setDiamondItems, diamondItems, index, "makingChargeMode", "amount")}
                                  />
                                  <span>₹</span>
                                </label>
                              </div>
                              {row.makingChargeMode === "percent" ? (
                                <div className="making-charge-percent-row">
                                  <label className="making-charge-entry making-charge-percent-entry">
                                    <input
                                      {...numberProps}
                                      step="0.01"
                                      min="0"
                                      className="making-charge-percent-input"
                                      aria-label={`Diamond making charge percentage for row ${index + 1}`}
                                      value={row.makingChargePercent}
                                      onChange={(event) => update(setDiamondItems, diamondItems, index, "makingChargePercent", event.target.value)}
                                      placeholder="0.00"
                                    />
                                    <span className="making-charge-suffix">%</span>
                                  </label>
                                  <span className="making-charge-arrow" aria-hidden="true">⇒</span>
                                  <output
                                    className="making-charge-result"
                                    aria-live="polite"
                                    aria-label={`Calculated diamond making charge ${money(diamondMakingChargeAmount(row))} rupees`}
                                  >
                                    ₹ {money(diamondMakingChargeAmount(row))}
                                  </output>
                                </div>
                              ) : (
                                <label className="making-charge-entry making-charge-flat-entry">
                                  <span className="making-charge-prefix">₹</span>
                                  <input
                                    {...numberProps}
                                    step="0.01"
                                    min="0"
                                    className="making-charge-flat-input"
                                    aria-label={`Diamond making charge rupees for row ${index + 1}`}
                                    value={row.makingChargeFixedAmount}
                                    onChange={(event) => update(setDiamondItems, diamondItems, index, "makingChargeFixedAmount", event.target.value)}
                                    placeholder="0.00"
                                  />
                                </label>
                              )}
                            </div>
                            <span className="making-charge-print-value">
                              {row.makingChargeMode === "percent" && Number(row.makingChargePercent) > 0
                                ? `${row.makingChargePercent}% · `
                                : ""}
                              ₹ {money(diamondMakingChargeAmount(row))}
                            </span>
                          </td>
                          <td><input {...numberProps} step="0.01" value={row.diamondSettingCharge} onChange={(event) => update(setDiamondItems, diamondItems, index, "diamondSettingCharge", event.target.value)} placeholder="Enter Charge" /></td>
                          <td><input {...numberProps} step="0.01" value={row.stampCharge} onChange={(event) => update(setDiamondItems, diamondItems, index, "stampCharge", event.target.value)} placeholder="Enter Stamp" /></td>
                          <td>{money(diamondAmt(row))}</td>
                          <td className="no-print">
                            <button type="button" className="icon-btn" aria-label={`Remove diamond ornament row ${index + 1}`} onClick={() => removeDiamondOrnamentRow(index)}>
                              <Trash2 size={14} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="row-end">
                  <button type="button" className="small-action no-print" onClick={addDiamondOrnamentRow}>+ Add Diamond Ornament</button>
                  <b>Total Diamond Ornaments Amount : <strong>₹ {money(diamondTotal)}</strong></b>
                </div>
              </section>
            )}
            {(!saved || oldPrintRowCount > 0) && (
              <section
                className={`inv-panel ornament-panel old-panel ${invoicePrintRowCount > 7 && newPrintRowCount + diamondPrintRowCount === 7 && oldPrintRowCount > 0 ? "nkj-print-page-break-before" : ""} ${oldPrintRowCount === 0 ? "nkj-empty-invoice-section" : ""}`}
              >
                <h3>
                  <ArrowLeftRight size={18} /> Old / Exchange Ornaments Details
              </h3>

              <div className="table-wrap">
                <table className="items-table old-items-table">
                  <thead>
                    <tr>
                      {[
                        "Sl. No.",

                        "Description",

                        "Purity",

                        "Wt. (gm)",

                        "Rate / GM (₹)",

                        "Amount (₹)",

                        "",
                      ].map((x) => (
                        <th key={x}>{x}</th>
                      ))}
                    </tr>
                  </thead>

                  <tbody>
                    {oldItems.map((x, i) => (
                      <tr
                        key={i}
                        className={[
                          rowHasAnyInput(x, OLD_PRINT_FIELDS) ? "" : "nkj-print-empty-row",
                          isEighthEnteredInvoiceRow(oldItems, i, OLD_PRINT_FIELDS, newPrintRowCount + diamondPrintRowCount) ? "nkj-print-page-break-before" : "",
                        ].filter(Boolean).join(" ")}
                      >
                        <td>{i + 1}</td>

                        <td>
                          <input
                            autoFocus={oldPrintRowCount === 0 && i === 0}
                            value={x.description}
                            onChange={(e) =>
                              update(
                                setOldItems,

                                oldItems,

                                i,

                                "description",

                                e.target.value,
                              )
                            }
                            placeholder="Description"
                          />
                        </td>

                        <td>
                          <input
                            value={x.purity}
                            onChange={(e) =>
                              update(
                                setOldItems,

                                oldItems,

                                i,

                                "purity",

                                e.target.value,
                              )
                            }
                            placeholder="e.g. 22k / 916"
                          />
                        </td>

                        <td>
                          <input
                            {...numberProps}
                            step="0.001"
                            value={x.pureWeight}
                            onChange={(e) =>
                              update(
                                setOldItems,

                                oldItems,

                                i,

                                "pureWeight",

                                e.target.value,
                              )
                            }
                            placeholder="0.00"
                          />
                        </td>

                        <td>
                          <input
                            {...numberProps}
                            value={x.rate}
                            onChange={(e) =>
                              update(
                                setOldItems,

                                oldItems,

                                i,

                                "rate",

                                e.target.value,
                              )
                            }
                            placeholder="0.00"
                          />
                        </td>

                        <td>{money(oldAmt(x))}</td>

                        <td className="no-print">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Remove old ornament row ${i + 1}`}
                            onClick={() => removeOldOrnamentRow(i)}
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="row-end">
                <button
                  type="button"
                  className="small-action no-print"
                  onClick={addOldOrnamentRow}
                >
                  + Add Old Ornament
                </button>

                <b>
                  Total Old Ornaments Value (₹) : <strong>₹ {money(oldTotal)}</strong>
                </b>
              </div>
              </section>
            )}
          </div>

          <BillingSummary
            newTotal={newTotal}
            diamondTotal={diamondTotal}
            oldTotal={oldTotal}
            netItemValue={netItemValue}
            showDiamondSection={diamondPrintRowCount > 0}
            showOldSection={oldPrintRowCount > 0}
            showGoldSilverSection={newPrintRowCount > 0}
            showGstin={showGstin}
            gstPercent={gst}
            gstAmount={tax}
            onGstChange={(event) => setGst(event.target.value)}
            discount={discount}
            onDiscountChange={(event) => setDiscount(event.target.value)}
            amountPayable={grand}
            amountPaid={totalPaidValue}
            paidInputValue={totalPaid === null ? Math.round(grand).toString() : totalPaid}
            onPaidChange={(event) => setTotalPaid(event.target.value)}
            paidReadOnly={isEditingSavedInvoice || saved}
            dueAmount={dueAmount}
          />

          <div className="inv-bottom">
          <section className="inv-panel description-panel">
            <h3>✎ Additional Description :</h3>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </section>

          <section className="inv-panel words-panel">
            <h3>Amount in Words :</h3>
            <div className="amount-words">{amountInWords(grand)}</div>
          </section>

          <section className="inv-panel signature-panel">
            <h3>Signatures :</h3>
            <div className="signatures">
              <span>Customer Signature</span>
              <span>Authorised Signature</span>
            </div>
          </section>
        </div>
        </div>

        <div className="thankyou">
          <img
            className="flourish-img"
            src="/invoice-flourish-left.png"
            alt=""
          />

          <div>
            <i>Thank You</i>

            <b>Visit Again</b>
          </div>

          <img
            className="flourish-img"
            src="/invoice-flourish-right.png"
            alt=""
          />
        </div>
      </div>

      {error && <p className="error no-print" role="alert">{error}</p>}

      {successMessage && <p className="success no-print" role="status">{successMessage}</p>}
      {saving && <p className="draft-note no-print" role="status">Saving the complete invoice to PostgreSQL. Printing will start only after the server confirms the save.</p>}
      {draftStorageError && (
        <p className="error no-print" role="alert">
          Temporary invoice backup is unavailable in this browser. Your unfinished invoice can only be recovered while this page remains open.
        </p>
      )}

      <div className="invoice-actions no-print">
        <button type="button" className="primary" onClick={save} disabled={saving || saved}>
          <Save /> {saving ? (isEditingSavedInvoice ? "Updating..." : "Saving...") : saved ? (isEditingSavedInvoice ? "Invoice Updated" : "Invoice Saved") : (isEditingSavedInvoice ? "Update Invoice" : "Save Invoice")}
        </button>

        <button
          type="button"
          className="secondary nkj-invoice-reset-button"
          onClick={handleResetInvoice}
          disabled={saving || isPrintPreparing || showInvoicePin || showSavePin}
          title="Clear all entered details and start a blank invoice"
        >
          <RotateCcw size={17} /> Reset
        </button>

        <button
          type="button"
          className="secondary"
          onClick={requestPrintPin}
          disabled={saving || isPrintPreparing || showInvoicePin || showSavePin}
          title="Verify the PRINT PIN, then open the invoice print preview"
        >
          <Printer /> {isPrintPreparing ? "Preparing..." : saving ? "Saving..." : "Print Invoice"}
        </button>
        <button
          type="button"
          className="secondary"
          onClick={requestInvoicePdfDownload}
          disabled={saving || isPrintPreparing || showInvoicePin || showSavePin}
          title="Verify the security PIN, generate the complete invoice PDF and download it"
        >
          <FileText /> Download PDF
        </button>

      </div>
      {!saved && (
        <p className="draft-note no-print" role="status">
          Your unfinished invoice is saved temporarily while this page is open. Reloading this page or pressing Reset will clear it.
        </p>
      )}
      </div>
      {showSavePin && (
        <InvoicePinDialog
          invoiceId={isEditingSavedInvoice ? invoiceId : null}
          purpose="SAVE"
          idempotencyKey={isEditingSavedInvoice ? null : idempotencyKey}
          onClose={() => {
            setShowSavePin(false);
            setPendingPrintAfterSave(false);
            setPendingPdfAfterSave(false);
            savePinActionRef.current = "SAVE";
          }}
          onVerified={handleSavePinVerified}
          title={pendingPrintAfterSave ? "Step 1 of 2: Save Invoice" : pendingPdfAfterSave ? "Authorize PDF Download" : isEditingSavedInvoice ? "Authorize invoice update" : "Authorize invoice saving"}
        />
      )}
      {showInvoicePin && (
        <InvoicePinDialog
          invoiceId={invoiceId}
          purpose="PRINT"
          onClose={() => {
            setShowInvoicePin(false);
            setIsPrintPreparing(false);
          }}
          onVerified={handlePrintPinVerified}
          title={printPinActionRef.current === "PDF" ? "Authorize Invoice PDF Download" : "Step 2 of 2: Authorize Invoice Printing"}
        />
      )}
    </Page>
  );
}


function displaySavedInvoiceDate(value) {
  if (!value) return "—";
  const text = String(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : text;
}

function displaySavedInvoiceTime(value) {
  if (!value) return "—";
  const match = String(value).match(/^(\d{1,2}):(\d{2})/);
  if (!match) return String(value);
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const time = new Date(2000, 0, 1, hour, minute);
  return time.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Presentation-only summary shared by the live invoice and saved invoice.
 * Values are passed from the existing invoice calculations; this component
 * does not change totals, persistence, or payment behaviour.
 */
function BillingSummary({
  readOnly = false,
  newTotal,
  diamondTotal,
  oldTotal,
  netItemValue,
  showDiamondSection = false,
  showOldSection = false,
  showGoldSilverSection = true,
  showGstin,
  gstPercent,
  gstAmount,
  onGstChange,
  discount,
  onDiscountChange,
  amountPayable,
  amountPaid,
  paidInputValue,
  onPaidChange,
  paidReadOnly = false,
  dueAmount,
}) {
  return (
    <aside className="totals second-reference-totals billing-summary">
      <h3><CalculatorIcon size={19} strokeWidth={2.5} /> Billing Summary</h3>

      {showGoldSilverSection && (
        <div className="total-row billing-summary-row billing-gold-silver-total-row">
          <span>Gold & Silver Ornaments Total</span>
          <b>₹ {money(newTotal)}</b>
        </div>
      )}

      {showDiamondSection && (
        <div className="total-row billing-summary-row billing-diamond-total-row">
          <span>Diamond Ornaments Total</span>
          <b>₹ {money(diamondTotal)}</b>
        </div>
      )}

      {showOldSection && (
        <div className="total-row billing-summary-row billing-old-total-row">
          <span>Old Ornaments Value</span>
          <b>− ₹ {money(oldTotal)}</b>
        </div>
      )}

      <div className="total-row net-item-value-row">
        <span>Net Item Value</span>
        <b>₹ {money(netItemValue)}</b>
      </div>

      {showGstin && (
        <div className="total-row billing-summary-row billing-gst-row">
          <span>
            GST Charges (
            {readOnly ? (
              <>{gstPercent}%</>
            ) : (
              <>
                <input
                  className="gst-percent-input"
                  aria-label="GST percentage"
                  type="number"
                  min="0"
                  step="0.01"
                  onWheel={(event) => event.currentTarget.blur()}
                  value={gstPercent}
                  onChange={onGstChange}
                />%
              </>
            )}
            )
          </span>
          <b>₹ {money(gstAmount)}</b>
        </div>
      )}

      <div className="total-row billing-summary-row billing-discount-row">
        <span>Discount</span>
        <b>
          {readOnly ? (
            <>₹ {money(discount)}</>
          ) : (
            <input
              aria-label="Discount"
              type="number"
              min="0"
              placeholder="0.00"
              onWheel={(event) => event.currentTarget.blur()}
              value={discount}
              onChange={onDiscountChange}
            />
          )}
        </b>
      </div>

      <div className="grand amount-payable-row">
        <span>Amount Payable</span>
        <b>₹ {moneyWhole(amountPayable)}</b>
      </div>

      <div className="total-row total-paid-row billing-paid-row">
        <span><CheckCircle2Icon size={18} aria-hidden="true" /> Amount Paid</span>
        <b>
          {readOnly ? (
            <>₹ {moneyWhole(amountPaid)}</>
          ) : (
            <input
              aria-label="Total Paid"
              type="number"
              min="0"
              max={amountPayable}
              step="1"
              value={Math.round(Number(paidInputValue) || 0).toString()}
              readOnly={paidReadOnly}
              onWheel={(event) => event.currentTarget.blur()}
              onChange={onPaidChange}
            />
          )}
        </b>
      </div>

      <div className="total-row due-amount-row billing-due-row">
        <span><Clock3 size={18} aria-hidden="true" /> Balance Due</span>
        <b>₹ {moneyWhole(dueAmount)}</b>
      </div>
    </aside>
  );
}

/**
 * Read-only version of the original invoice sheet.
 * It deliberately reuses the same invoice classes, structure, logo, ornament
 * columns, totals, signature area and A4 print stylesheet as InvoicePage.
 */
function SavedInvoicePrintSheet({ invoice }) {
  const data = parseInvoiceDetails(invoice);
  const newRows = invoiceRows(data.newItems);
  const oldRows = invoiceRows(data.oldItems);
  const diamondRows = invoiceRows(data.diamondItems);
  const calculatedNewTotal = sumMoneyAmounts(newRows.map((row) => newAmt(row)));
  const calculatedOldTotal = sumMoneyAmounts(oldRows.map((row) => oldAmt(row)));
  const showGstin = data.showGstin !== false;
  const showDiamondJewels = data.showDiamondJewels !== false;
  const diamondTotal = showDiamondJewels
    ? sumMoneyAmounts(diamondRows.map((row) => diamondAmt(row)))
    : 0;
  // Ignore empty input placeholders when deciding where the eighth item prints.
  const newPrintRowCount = countEnteredInvoiceRows(newRows, NEW_PRINT_FIELDS);
  const diamondPrintRowCount = showDiamondJewels
    ? countEnteredInvoiceRows(diamondRows, DIAMOND_PRINT_FIELDS)
    : 0;
  const oldPrintRowCount = countEnteredInvoiceRows(oldRows, OLD_PRINT_FIELDS);
  const invoicePrintRowCount = newPrintRowCount + diamondPrintRowCount + oldPrintRowCount;
  const newTotal = paiseToAmount(decimalToPaise(data.newTotal ?? calculatedNewTotal));
  const oldTotal = paiseToAmount(decimalToPaise(data.oldTotal ?? calculatedOldTotal));
  const subTotal = paiseToAmount(decimalToPaise(newTotal) + decimalToPaise(diamondTotal));
  const netItemValuePaise = decimalToPaise(subTotal) > decimalToPaise(oldTotal)
    ? decimalToPaise(subTotal) - decimalToPaise(oldTotal)
    : BigInt(0);
  const netItemValue = paiseToAmount(netItemValuePaise);
  const gstPercent = Number(data.gstPercent ?? 3) || 0;
  const calculatedGst = showGstin
    ? paiseToAmount(percentageOfPaise(decimalToPaise(subTotal), gstPercent))
    : 0;
  const gstAmount = showGstin
    ? paiseToAmount(decimalToPaise(data.gstAmount ?? calculatedGst))
    : 0;
  const discount = paiseToAmount(decimalToPaise(data.discount ?? 0));
  const calculatedGrandTotal = paiseToAmount(
    netItemValuePaise + decimalToPaise(gstAmount) - decimalToPaise(discount) > BigInt(0)
      ? netItemValuePaise + decimalToPaise(gstAmount) - decimalToPaise(discount)
      : BigInt(0),
  );
  const grandTotal = data.grandTotal == null
    ? calculatedGrandTotal
    : paiseToAmount(decimalToPaise(data.grandTotal));
  const totalPaid = Math.max(0, Number(data.totalPaid ?? data.paymentAmount ?? 0) || 0);
  const dueAmount = Math.max(0, grandTotal - totalPaid);
  const invoiceDate = displaySavedInvoiceDate(data.invoiceDate || data.date);
  const invoiceTime = displaySavedInvoiceTime(data.invoiceTime || data.time);

  return (
    <div
      className={`invoice-sheet nkj-reference-layout nkj-saved-invoice-sheet ${invoicePrintRowCount <= 7 ? "nkj-print-single-page" : "nkj-print-multi-page"} ${invoicePrintRowCount > 0 && invoicePrintRowCount <= 2 ? "nkj-print-compact-rows" : ""}`}
      id="invoice-print"
      data-print-row-count={invoicePrintRowCount}
    >
      <header className="inv-head">
        <div className="inv-logo-wrap">
          <img
            className="invoice-logo-image"
            src="/nkj-logo-reference.png"
            alt="Nandikishor Jewellery Works logo"
          />
        </div>

        <div className="inv-shop">
          <h1 id="invoice-detail-title">NANDIKISHOR JEWELLERY WORKS</h1>
          <h3>Owner : Bhuteswar Rana</h3>
          <b>Contact No. : 99322770722 | 8116022248</b>
          <p>Sasra, Gopiballavpur, Jhargram, Pin - 721506</p>
          <strong>Gold, Silver &amp; Diamond Ornaments</strong>
          {showGstin && (
            <small className="invoice-gstin">
              GSTIN No: 19ABCDE1234F1Z5
            </small>
          )}
        </div>

        <div className="inv-meta">
          <b>INVOICE</b>
          <span><label>Invoice No.</label><strong>{data.invoiceNo || "—"}</strong></span>
          <span><label>Date</label><strong>{invoiceDate}</strong></span>
          <span><label>Time</label><strong>{invoiceTime}</strong></span>
        </div>
      </header>

      <div className="inv-two">
        <section className="inv-panel">
          <h3>Customer Details</h3>
          <div className="form-grid">
            <label>
              <span>Customer Name</span><i>:</i>
              <div className="customer-name-field">
                <input
                  className="customer-name-input"
                  value={data.customerName || data.name || ""}
                  readOnly
                />
                <span className="invoice-print-field-value">{data.customerName || data.name || ""}</span>
              </div>
            </label>
            <label>
              <span>Mobile No.</span><i>:</i>
              <div className="customer-name-field">
                <input className="customer-name-input" value={data.mobile || ""} readOnly />
                <span className="invoice-print-field-value">{data.mobile || ""}</span>
              </div>
            </label>
            <label>
              <span>Address</span><i>:</i>
              <div className="customer-name-field">
                <input className="customer-name-input" value={data.address || ""} readOnly />
                <span className="invoice-print-field-value">{data.address || ""}</span>
              </div>
            </label>
          </div>
        </section>

        <section className="inv-panel">
          <h3>Payment Details</h3>
          <div className="form-grid">
            <label>
              <span>Payment Mode</span><i>:</i>
              <input value={data.paymentMode || "Cash"} readOnly />
            </label>
            <label>
              <span>Reference No.</span><i>:</i>
              <input value={data.referenceNo || ""} readOnly />
            </label>
          </div>
        </section>
      </div>

      <div className="inv-main">
        <div className="inv-left">
          {newPrintRowCount > 0 && (
          <section className="inv-panel ornament-panel">
            <h3><Diamond size={18} /> Gold & Silver Ornaments Details</h3>
            <div className="table-wrap">
              <table className="items-table new-items-table">
                <thead>
                  <tr>
                    {["Sl. No.", "Description", "Purity", "Net Wt. (gm)", "Rate / GM (₹)", "Making Charge (MC)", "Stamp (₹)", "Extra (₹)", "Amount (₹)", ""].map((label, index) => (
                      <th key={`${label}-${index}`}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {newRows.map((row, index) => (
                    <tr
                        key={row.id ?? index}
                        className={[
                          rowHasAnyInput(row, NEW_PRINT_FIELDS) ? "" : "nkj-print-empty-row",
                          isEighthEnteredInvoiceRow(newRows, index, NEW_PRINT_FIELDS) ? "nkj-print-page-break-before" : "",
                        ].filter(Boolean).join(" ")}
                      >
                      <td>{index + 1}</td>
                      <td><input value={row.description || ""} readOnly /></td>
                      <td><input value={row.purity || ""} readOnly /></td>
                      <td><input value={row.netWeight ?? ""} readOnly /></td>
                      <td><input value={row.rate ?? ""} readOnly /></td>
                      <td><span className="making-charge-saved-value">
                        {row.makingChargeMode === "percent" && Number(row.makingChargePercent) > 0
                          ? `${row.makingChargePercent}% · `
                          : ""}
                        ₹ {money(row.makingCharge ?? 0)}
                      </span></td>
                      <td><input value={row.stampCharge ?? ""} readOnly /></td>
                      <td><input value={row.extraCharge ?? ""} readOnly /></td>
                      <td>{money(row.amount ?? newAmt(row))}</td>
                      <td className="no-print saved-invoice-empty-action" />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row-end">
              <b>Total Gold & Silver Ornaments Amount : <strong>₹ {money(newTotal)}</strong></b>
            </div>
          </section>
          )}


          {showDiamondJewels && diamondPrintRowCount > 0 && (
            <section
              className={`inv-panel ornament-panel diamond-panel ${invoicePrintRowCount > 7 && newPrintRowCount === 7 && diamondPrintRowCount > 0 ? "nkj-print-page-break-before" : ""}`}
            >
              <h3><Gem size={18} /> Diamond Ornaments Details</h3>
              <div className="table-wrap">
                <table className="items-table diamond-items-table">
                  <thead>
                    <tr>
                      {["Sl. No.", "Description", "Purity", "Gold Wt. (gm)", "Gold Rate (₹/gm)", "Diamond Wt. (ct)", "Diamond Rate (₹/ct)", "Gold Making Charge (MC)", "Diamond Setting Charge (₹)", "Stamp (₹)", "Amount (₹)", ""].map((label, index) => (
                        <th key={`saved-diamond-${label}-${index}`}>{label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {diamondRows.map((row, index) => (
                      <tr
                        key={row.id ?? index}
                        className={[
                          rowHasAnyInput(row, DIAMOND_PRINT_FIELDS) ? "" : "nkj-print-empty-row",
                          isEighthEnteredInvoiceRow(diamondRows, index, DIAMOND_PRINT_FIELDS, newPrintRowCount) ? "nkj-print-page-break-before" : "",
                        ].filter(Boolean).join(" ")}
                      >
                        <td>{index + 1}</td>
                        <td><input value={row.description || ""} readOnly /></td>
                        <td><input value={row.purity || ""} readOnly /></td>
                        <td><input value={row.goldWeight ?? ""} readOnly /></td>
                        <td><input value={row.goldRate ?? ""} readOnly /></td>
                        <td><input value={row.diamondWeight ?? ""} readOnly /></td>
                        <td><input value={row.diamondRate ?? ""} readOnly /></td>
                        <td><span className="making-charge-saved-value">
                          {row.makingChargeMode === "percent" && Number(row.makingChargePercent) > 0 ? `${row.makingChargePercent}% · ` : ""}
                          ₹ {money(row.makingCharge ?? diamondMakingChargeAmount(row))}
                        </span></td>
                        <td><input value={row.diamondSettingCharge ?? ""} readOnly /></td>
                        <td><input value={row.stampCharge ?? ""} readOnly /></td>
                        <td>{money(row.amount ?? diamondAmt(row))}</td>
                        <td className="no-print saved-invoice-empty-action" />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="row-end">
                <b>Total Diamond Ornaments Amount : <strong>₹ {money(diamondTotal)}</strong></b>
              </div>
            </section>
          )}
          {oldPrintRowCount > 0 && (
            <section
              className={`inv-panel ornament-panel old-panel ${invoicePrintRowCount > 7 && newPrintRowCount + diamondPrintRowCount === 7 && oldPrintRowCount > 0 ? "nkj-print-page-break-before" : ""}`}
            >
              <h3><ArrowLeftRight size={18} /> Old / Exchange Ornaments Details</h3>
            <div className="table-wrap">
              <table className="items-table old-items-table">
                <thead>
                  <tr>
                    {["Sl. No.", "Description", "Purity", "Wt. (gm)", "Rate / GM (₹)", "Amount (₹)", ""].map((label, index) => (
                      <th key={`${label}-${index}`}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {oldRows.map((row, index) => (
                    <tr
                      key={row.id ?? index}
                      className={[
                        rowHasAnyInput(row, OLD_PRINT_FIELDS) ? "" : "nkj-print-empty-row",
                        isEighthEnteredInvoiceRow(oldRows, index, OLD_PRINT_FIELDS, newPrintRowCount + diamondPrintRowCount) ? "nkj-print-page-break-before" : "",
                      ].filter(Boolean).join(" ")}
                    >
                      <td>{index + 1}</td>
                      <td><input value={row.description || ""} readOnly /></td>
                      <td><input value={row.purity || ""} readOnly /></td>
                      <td><input value={row.pureWeight ?? ""} readOnly /></td>
                      <td><input value={row.rate ?? ""} readOnly /></td>
                      <td>{money(row.amount ?? oldAmt(row))}</td>
                      <td className="no-print saved-invoice-empty-action" />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="row-end">
              <b>Total Old Ornaments Value (₹) : <strong>₹ {money(oldTotal)}</strong></b>
            </div>
            </section>
          )}
        </div>

        <BillingSummary
          readOnly
          newTotal={newTotal}
          diamondTotal={diamondTotal}
          oldTotal={oldTotal}
          netItemValue={subTotal - oldTotal}
          showDiamondSection={diamondPrintRowCount > 0}
          showOldSection={oldPrintRowCount > 0}
          showGoldSilverSection={newPrintRowCount > 0}
          showGstin={showGstin}
          gstPercent={gstPercent}
          gstAmount={gstAmount}
          discount={discount}
          amountPayable={grandTotal}
          amountPaid={totalPaid}
          dueAmount={dueAmount}
        />

        <div className="inv-bottom">
        <section className="inv-panel description-panel">
          <h3>✎ Additional Description :</h3>
          <textarea value={data.description || ""} readOnly />
        </section>
        <section className="inv-panel words-panel">
          <h3>Amount in Words :</h3>
          <div className="amount-words">{amountInWords(grandTotal)}</div>
        </section>
        <section className="inv-panel signature-panel">
          <h3>Signatures :</h3>
          <div className="signatures">
            <span>Customer Signature</span>
            <span>Authorised Signature</span>
          </div>
        </section>
        </div>
      </div>

      <div className="thankyou">
        <img className="flourish-img" src="/invoice-flourish-left.png" alt="" />
        <div><i>Thank You</i><b>Visit Again</b></div>
        <img className="flourish-img" src="/invoice-flourish-right.png" alt="" />
      </div>
    </div>
  );
}

let html2pdfLibraryPromise = null;

function loadHtml2PdfLibrary() {
  if (typeof window !== "undefined" && typeof window.html2pdf === "function") return Promise.resolve(window.html2pdf);
  if (html2pdfLibraryPromise) return html2pdfLibraryPromise;
  html2pdfLibraryPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";
    script.integrity = "sha512-GsLlZN/3F2ErC5ifS5QtgpiJtWd43JWSuIgh7mbzZ8zBps+dvLusV+eNQATqgA/HdeKFVgA5v3S/cIrLF7QnIg==";
    script.crossOrigin = "anonymous";
    script.referrerPolicy = "no-referrer";
    script.async = true;
    script.onload = () => typeof window.html2pdf === "function"
      ? resolve(window.html2pdf)
      : reject(new Error("The PDF library could not be initialized."));
    script.onerror = () => reject(new Error("Could not load the PDF generator. Check your internet connection and try again."));
    document.head.appendChild(script);
  }).catch((error) => {
    html2pdfLibraryPromise = null;
    throw error;
  });
  return html2pdfLibraryPromise;
}

function downloadInvoicePdfFile(file) {
  if (!(file instanceof Blob) || file.type !== "application/pdf" || file.size < 1000) {
    throw new Error("The invoice PDF is empty or invalid. Nothing was downloaded.");
  }
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.name;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Export the existing SavedInvoicePrintSheet as a PDF file. */
function collectInvoicePrintStyles() {
  const collected = [];
  const relevantSelector = /#invoice-print|\.invoice-sheet|\.inv-|\.form-grid|\.items-table|\.diamond-items-table|\.diamond-panel|\.old-panel|\.nkj-empty-invoice-section|\.nkj-print-page-break-before|\.nkj-print-single-page|\.nkj-print-multi-page|\.invoice-date-print-value|\.invoice-date-input|\.customer-name-field|\.customer-name-input|\.invoice-print-field-value|\.totals|\.row-end|\.second-reference-totals|\.billing-summary|\.amount-payable-row|\.billing-paid-row|\.billing-due-row|\.net-item-value-row|\.signature-panel|\.new-items-table|\.old-items-table|\.invoice-logo-image|\.words-sign|\.amount-words|\.signatures|\.thankyou|\.description-panel|\.making-charge/;

  const visit = (rules, insidePrint = false) => {
    Array.from(rules || []).forEach((rule) => {
      if (rule.type === 4) {
        const mediaText = rule.conditionText || rule.media?.mediaText || "";
        const isPrint = insidePrint || /(^|,\s*)print(\s*,|$)/i.test(mediaText.trim());
        visit(rule.cssRules, isPrint);
        return;
      }
      if (rule.type === 3 && rule.styleSheet) {
        try { visit(rule.styleSheet.cssRules, insidePrint); } catch { /* Ignore cross-origin imports. */ }
        return;
      }
      if (rule.type !== 1 || !insidePrint || !rule.selectorText || !relevantSelector.test(rule.selectorText)) return;

      // Keep invoice-scoped print rules, but never copy page-level body:has()
      // rules into the html2canvas export document. Those rules hide the ERP
      // shell and rely on :has() selector handling; in a cloned export tree
      // they can make html2canvas capture an entirely white page.
      const selectors = rule.selectorText.split(",")
        .map((selector) => selector.trim())
        .filter((selector) => !/^body\s*:has\(/i.test(selector))
        .map((trimmed) => trimmed.includes("#invoice-print")
          ? trimmed.replaceAll("#invoice-print", "#invoice-print.nkj-pdf-export-root")
          : "#invoice-print.nkj-pdf-export-root " + trimmed);
      if (selectors.length) {
        collected.push(selectors.join(",") + "{" + rule.style.cssText + "}");
      }
    });
  };

  Array.from(document.styleSheets).forEach((sheet) => {
    try { visit(sheet.cssRules); } catch { /* Ignore inaccessible stylesheets. */ }
  });
  return collected.join("\n");
}

/**
 * Render the saved invoice using the exact @media print CSS already used by
 * the website. The cloned invoice takes over #invoice-print while rendering,
 * so print selectors target the clone, never the visible source invoice.
 */
async function createInvoicePdfFile(invoice, sourceElement = null) {
  if (!invoice?.id || !invoice?.invoiceNo) {
    throw new Error("Only a saved invoice can be shared as a PDF.");
  }
  const source = sourceElement || document.getElementById("invoice-print");
  if (!source) throw new Error("Open the selected invoice before generating its PDF.");

  const displayedInvoiceNo = source.querySelector(".inv-meta span strong")?.textContent?.trim();
  if (!displayedInvoiceNo || displayedInvoiceNo !== String(invoice.invoiceNo).trim()) {
    throw new Error("The displayed invoice does not match the selected saved invoice. Close and reopen it before sharing.");
  }

  const html2pdf = await loadHtml2PdfLibrary();
  if (document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise((resolve) => window.setTimeout(resolve, 1800)),
    ]);
  }

  const printStyles = collectInvoicePrintStyles();
  if (!printStyles || !printStyles.includes("31mm 3mm")) {
    throw new Error("The website's original invoice print styles could not be loaded. PDF sharing was stopped to avoid a broken invoice.");
  }

  const originalId = source.id;
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = [
    "position:fixed", "left:0", "top:0", "width:277mm", "height:auto",
    "overflow:visible", "pointer-events:none", "z-index:2147482999",
    "background:#fff",
  ].join(";");

  const clone = source.cloneNode(true);
  clone.id = originalId;
  clone.classList.add("nkj-pdf-export-root");
  const isMultiPageInvoice = clone.classList.contains("nkj-print-multi-page");
  [
    ["display", "block"],
    ["position", "relative"],
    ["inset", "auto"],
    ["width", "277mm"],
    ["min-width", "277mm"],
    ["max-width", "277mm"],
    ["height", "auto"],
    ["min-height", "0"],
    ["max-height", "none"],
    ["margin", "0"],
    ["padding", "2mm"],
    ["box-sizing", "border-box"],
    ["zoom", "1"],
    ["transform", "none"],
    ["rotate", "none"],
    ["translate", "none"],
    ["box-shadow", "none"],
    ["border", "0.35mm solid #c98a2a"],
    ["border-radius", "0"],
    ["overflow", "visible"],
    ["background", "#fff"],
    ["break-inside", isMultiPageInvoice ? "auto" : "avoid"],
    ["page-break-inside", isMultiPageInvoice ? "auto" : "avoid"],
  ].forEach(([property, value]) => clone.style.setProperty(property, value, "important"));

  const style = document.createElement("style");
  style.textContent = printStyles + `
    #invoice-print.nkj-pdf-export-root {
      display: block !important;
      position: relative !important;
      inset: auto !important;
      width: 277mm !important;
      min-width: 277mm !important;
      max-width: 277mm !important;
      height: auto !important;
      min-height: 0 !important;
      max-height: none !important;
      margin: 0 !important;
      padding: 2mm !important;
      overflow: visible !important;
      visibility: visible !important;
      background: #fff !important;
      break-inside: ${isMultiPageInvoice ? "auto" : "avoid"} !important;
      page-break-inside: ${isMultiPageInvoice ? "auto" : "avoid"} !important;
    }
    #invoice-print.nkj-pdf-export-root,
    #invoice-print.nkj-pdf-export-root * {
      visibility: visible !important;
    }

    /* Rebuild the invoice's original three-column layout inside the isolated
       export clone. The live page's responsive/legacy print rules must not
       shift the first grid column outside the PDF page. */
    #invoice-print.nkj-pdf-export-root .inv-head {
      display: grid !important;
      grid-template-columns: 30mm minmax(0, 1fr) 72mm !important;
      width: 100% !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      padding-left: 0 !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-logo-wrap,
    #invoice-print.nkj-pdf-export-root .inv-shop,
    #invoice-print.nkj-pdf-export-root .inv-meta,
    #invoice-print.nkj-pdf-export-root .inv-two > *,
    #invoice-print.nkj-pdf-export-root .inv-main > *,
    #invoice-print.nkj-pdf-export-root .inv-bottom > * {
      min-width: 0 !important;
      max-width: 100% !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-logo-wrap {
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      overflow: visible !important;
    }
    #invoice-print.nkj-pdf-export-root .invoice-logo-image {
      display: block !important;
      width: 27mm !important;
      max-width: 27mm !important;
      height: 27mm !important;
      object-fit: contain !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-two {
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
      width: 100% !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-main {
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) 75mm !important;
      gap: 2mm !important;
      width: 100% !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-bottom {
      display: grid !important;
      grid-template-columns: minmax(0, 1.05fr) minmax(0, 1.2fr) minmax(0, .9fr) !important;
      gap: 1.8mm !important;
      width: 100% !important;
      min-width: 0 !important;
      margin-left: 0 !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-meta {
      min-width: 0 !important;
      overflow: visible !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-meta span {
      display: grid !important;
      grid-template-columns: minmax(0, .9fr) minmax(0, 1.1fr) !important;
      gap: 1mm !important;
      min-width: 0 !important;
      padding: 1mm 1.5mm !important;
      box-sizing: border-box !important;
      font-size: 7pt !important;
    }
    #invoice-print.nkj-pdf-export-root .inv-meta span label,
    #invoice-print.nkj-pdf-export-root .inv-meta span strong {
      min-width: 0 !important;
      max-width: 100% !important;
      white-space: normal !important;
      overflow-wrap: anywhere !important;
      font-size: 7pt !important;
    }
    #invoice-print.nkj-pdf-export-root .totals {
      width: 75mm !important;
      min-width: 0 !important;
      max-width: 75mm !important;
      overflow: visible !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .totals .total-row {
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) minmax(0, auto) !important;
      gap: 1mm !important;
      min-width: 0 !important;
      box-sizing: border-box !important;
    }
    #invoice-print.nkj-pdf-export-root .totals .total-row span {
      min-width: 0 !important;
      max-width: 100% !important;
      white-space: normal !important;
      overflow-wrap: anywhere !important;
      font-size: 7pt !important;
      line-height: 1.15 !important;
    }
    #invoice-print.nkj-pdf-export-root .totals .total-row b {
      min-width: 0 !important;
      max-width: 100% !important;
      white-space: nowrap !important;
      font-size: 8pt !important;
      line-height: 1.15 !important;
    }
    #invoice-print.nkj-pdf-export-root .totals .grand {
      grid-template-columns: minmax(0, 1fr) minmax(0, auto) !important;
      gap: 1mm !important;
    }
    #invoice-print.nkj-pdf-export-root .totals .grand span {
      min-width: 0 !important;
      white-space: normal !important;
      font-size: 8pt !important;
    }
    #invoice-print.nkj-pdf-export-root .totals .grand b {
      min-width: 0 !important;
      white-space: nowrap !important;
      font-size: 8pt !important;
    }
    #invoice-print.nkj-pdf-export-root .words-sign {
      grid-template-columns: minmax(0, 1fr) 95mm !important;
      min-width: 0 !important;
    }
    #invoice-print.nkj-pdf-export-root .signatures {
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
      gap: 1mm !important;
      min-width: 0 !important;
    }
    #invoice-print.nkj-pdf-export-root .signatures span {
      min-width: 0 !important;
      max-width: 100% !important;
      padding: 1mm .5mm 0 !important;
      white-space: normal !important;
      overflow-wrap: anywhere !important;
      font-size: 7pt !important;
      line-height: 1.15 !important;
      text-align: center !important;
    }
    #invoice-print.nkj-pdf-export-root .form-grid label {
      display: grid !important;
      grid-template-columns: 31mm 3mm minmax(0, 1fr) !important;
      min-width: 0 !important;
    }
    #invoice-print.nkj-pdf-export-root .table-wrap {
      width: 100% !important;
      max-width: 100% !important;
      overflow: visible !important;
      margin-left: 0 !important;
    }
    #invoice-print.nkj-pdf-export-root .items-table {
      width: 100% !important;
      min-width: 0 !important;
      max-width: 100% !important;
      table-layout: fixed !important;
      border-collapse: collapse !important;
    }

    /* PDF clone parity with the visible three-panel invoice footer. */
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .inv-bottom {
      grid-template-columns: minmax(0, 1.05fr) minmax(0, 1.2fr) minmax(0, .9fr) !important;
      gap: 1.8mm !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .inv-bottom > .inv-panel {
      display: flex !important;
      flex-direction: column !important;
      min-width: 0 !important;
      min-height: 22mm !important;
      padding: 1.6mm 1.8mm !important;
      box-sizing: border-box !important;
      overflow: hidden !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .signature-panel .signatures {
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) !important;
      min-height: 13.5mm !important;
      gap: 2mm !important;
      padding: 3mm 0 .5mm !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .old-panel .items-table tr.nkj-print-empty-row,
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .old-panel .items-table tr.saved-invoice-empty-row {
      display: none !important;
    }

    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page {
      break-inside: auto !important;
      page-break-inside: auto !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .inv-main,
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .inv-left,
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .inv-left > .inv-panel,
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .diamond-panel,
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .old-panel,
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .items-table,
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .items-table tbody {
      break-inside: auto !important;
      page-break-inside: auto !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page .nkj-print-page-break-before,
    #invoice-print.nkj-pdf-export-root.nkj-print-multi-page tr.nkj-print-page-break-before {
      break-before: page !important;
      page-break-before: always !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .billing-summary .amount-payable-row {
      min-height: 10.5mm !important;
      margin: 1.2mm .8mm !important;
      padding: 1.2mm 1.5mm !important;
      border: .35mm solid #73091f !important;
      border-radius: 1.5mm !important;
      background: #970c2c !important;
      color: #fff !important;
      opacity: 1 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .billing-summary .amount-payable-row span {
      color: #fff !important;
      font: 900 9.5pt/1.1 Georgia, "Times New Roman", serif !important;
    }
    #invoice-print.nkj-pdf-export-root.nkj-reference-layout .billing-summary .amount-payable-row b {
      padding: 1.1mm 1.6mm !important;
      border: .25mm solid #d5ad4a !important;
      border-radius: 1mm !important;
      background: #fff2be !important;
      color: #71091f !important;
      font: 900 10.2pt/1.1 Georgia, "Times New Roman", serif !important;
      text-shadow: none !important;
      opacity: 1 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
  `;
  host.appendChild(style);
  host.appendChild(clone);

  const originalIdAttribute = source.getAttribute("id");
  source.removeAttribute("id");
  document.body.appendChild(host);

  try {
    const originalControls = source.querySelectorAll("input,textarea,select");
    const clonedControls = clone.querySelectorAll("input,textarea,select");
    originalControls.forEach((control, index) => {
      const target = clonedControls[index];
      if (!target) return;
      if (control instanceof HTMLInputElement && target instanceof HTMLInputElement) {
        target.value = control.value;
        target.setAttribute("value", control.value);
        target.checked = control.checked;
      } else if (control instanceof HTMLTextAreaElement && target instanceof HTMLTextAreaElement) {
        target.value = control.value;
        target.textContent = control.value;
      } else if (control instanceof HTMLSelectElement && target instanceof HTMLSelectElement) {
        target.value = control.value;
        Array.from(target.options).forEach((option, optionIndex) => {
          if (control.options[optionIndex]?.selected) option.setAttribute("selected", "selected");
          else option.removeAttribute("selected");
        });
      }
    });

    await Promise.all(Array.from(clone.querySelectorAll("img")).map((image) => {
      if (image.complete && image.naturalWidth > 0) return Promise.resolve();
      return new Promise((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error("An invoice image did not load; PDF generation was stopped.")), 5000);
        image.addEventListener("load", () => { window.clearTimeout(timer); resolve(); }, { once: true });
        image.addEventListener("error", () => { window.clearTimeout(timer); reject(new Error("An invoice image could not be loaded; PDF generation was stopped.")); }, { once: true });
      });
    }));

    await new Promise((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));

    const label = clone.querySelector(".form-grid label");
    const labelChildren = label ? Array.from(label.children) : [];
    const labelRects = labelChildren.map((element) => element.getBoundingClientRect());
    if (
      labelChildren.length !== 3 ||
      labelRects.length !== 3 ||
      !(labelRects[0].left < labelRects[1].left && labelRects[1].left < labelRects[2].left) ||
      labelRects.some((rect) => rect.width <= 0 || rect.height <= 0)
    ) {
      throw new Error("Invoice customer/payment fields failed the print-layout check. Nothing was shared.");
    }

    const invoiceRect = clone.getBoundingClientRect();
    const printableWidth = 277 * 96 / 25.4;
    const printableHeight = 190 * 96 / 25.4;
    const printRows = Math.max(8, Number(clone.dataset.printRowCount) || 8);
    const maxPdfPages = isMultiPageInvoice ? Math.max(2, Math.ceil(printRows / 7)) : 1;
    if (
      invoiceRect.width < printableWidth - 24 ||
      invoiceRect.width > printableWidth + 24 ||
      invoiceRect.height > printableHeight * maxPdfPages
    ) {
      throw new Error("The invoice does not fit within the allowed A4 PDF page count. PDF sharing was stopped.");
    }

    const fileName = String(invoice.invoiceNo).replace(/[^a-zA-Z0-9_-]/g, "_") + ".pdf";
    const blob = await html2pdf().set({
      // The invoice clone is exactly 277mm wide, matching the usable width
      // of A4 landscape after 10mm margins on both sides. Matching the
      // DOM width to the PDF content box prevents right-edge cropping and
      // guarantees visible white space around all four sides.
      margin: [10, 10, 10, 10],
      filename: fileName,
      image: { type: "jpeg", quality: 0.98 },
      html2canvas: {
        scale: 3,
        useCORS: true,
        allowTaint: false,
        backgroundColor: "#ffffff",
        logging: false,
        windowWidth: Math.max(1200, Math.ceil(clone.getBoundingClientRect().width)),
        width: Math.ceil(clone.getBoundingClientRect().width),
        height: Math.ceil(clone.getBoundingClientRect().height),
        x: 0,
        y: 0,
        scrollX: 0,
        scrollY: 0,
      },
      jsPDF: { unit: "mm", format: [297, 210], orientation: "landscape", compress: true },
      pagebreak: {
        mode: ["css", "legacy"],
        avoid: isMultiPageInvoice
          ? [".inv-head", ".inv-two", ".billing-summary", ".inv-bottom", ".thankyou", ".items-table tr"]
          : ["#invoice-print", ".inv-head", ".inv-two", ".inv-main", ".inv-bottom", ".thankyou", ".items-table tr"],
      },
    }).from(clone).outputPdf("blob");

    if (!(blob instanceof Blob) || blob.size < 1000) {
      throw new Error("The generated invoice PDF is empty or invalid.");
    }
    const pdfBytes = new Uint8Array(await blob.slice(0, Math.min(blob.size, 200000)).arrayBuffer());
    const pdfHeader = new TextDecoder("ascii").decode(pdfBytes);
    if (!pdfHeader.startsWith("%PDF-")) {
      throw new Error("The generated file is not a valid PDF. Nothing was shared.");
    }

    // Do not let a portrait PDF escape: it would shrink the invoice
    // into a narrow column and recreate the exact WhatsApp problem.
    const mediaBox = pdfHeader.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
    if (!mediaBox) {
      throw new Error("Could not verify the PDF page dimensions. Nothing was shared.");
    }
    const pageWidth = Number(mediaBox[3]) - Number(mediaBox[1]);
    const pageHeight = Number(mediaBox[4]) - Number(mediaBox[2]);
    if (!(pageWidth > pageHeight && pageWidth >= 840 && pageHeight >= 590)) {
      throw new Error("PDF was not generated in full A4 landscape. Nothing was shared; please update the app and try again.");
    }

    return new File([blob], fileName, { type: "application/pdf" });
  } finally {
    host.remove();
    if (originalIdAttribute !== null) source.setAttribute("id", originalIdAttribute);
  }
}

export function SavedInvoices() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [items, setItems] = useState([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [selectedInvoice, setSelectedInvoice] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [showPrintPin, setShowPrintPin] = useState(false);
  const [verifiedInvoiceId, setVerifiedInvoiceId] = useState(null);
  const [sharePdfFile, setSharePdfFile] = useState(null);
  const [sharePreparing, setSharePreparing] = useState(false);
  const [sharingInvoice, setSharingInvoice] = useState(false);
  const [savedPdfBusy, setSavedPdfBusy] = useState(false);
  const [detailSuccess, setDetailSuccess] = useState("");
  const savedInvoiceActionRef = useRef("PRINT");
  const savedPrintShortcutActionRef = useRef(null);
  const shareInProgressRef = useRef(false);

  // Ctrl+P/Cmd+P in Invoice History targets the currently opened invoice.
  useInvoicePrintShortcut(() => savedPrintShortcutActionRef.current?.());

  const load = async () => {
    setLoading(true);
    setErr("");
    try {
      const data = await request("/invoices");
      setItems(Array.isArray(data) ? data : []);
    } catch (e) {
      setErr(e.message || "Could not load saved invoices.");
    } finally {
      setLoading(false);
    }
  };

  useRealtimeRefresh(load, ["invoices", "installments", "payments", "transactions", "cashbook", "dashboard", "reports", "customers"]);

  // Prepare the PDF before the user presses Share so Web Share API still has
  // the direct user-activation required to open the native file share sheet.
  useEffect(() => {
    let active = true;
    setSharePdfFile(null);
    if (
      !selectedInvoice?.id ||
      verifiedInvoiceId !== String(selectedInvoice.id) ||
      !hasInvoiceLineItems(selectedInvoice)
    ) {
      setSharePreparing(false);
      return () => { active = false; };
    }

    setSharePreparing(true);
    createInvoicePdfFile(selectedInvoice)
      .then((file) => {
        if (active) setSharePdfFile(file);
      })
      .catch((error) => {
        if (active) setDetailError(error.message || "Could not prepare the invoice PDF.");
      })
      .finally(() => {
        if (active) setSharePreparing(false);
      });

    return () => { active = false; };
  }, [selectedInvoice, verifiedInvoiceId]);

  const openInvoiceDetails = async (invoice) => {
    setDetailLoading(true);
    setDetailError("");
    setDetailSuccess("");
    setSelectedInvoice(null);
    setVerifiedInvoiceId(null);
    setSharePdfFile(null);
    try {
      if (!invoice?.id) throw new Error("This invoice has no saved database ID.");
      const fullRecord = await request(`/invoices/${invoice.id}`);
      if (!fullRecord?.id || String(fullRecord.id) !== String(invoice.id) || !fullRecord.invoiceNo) {
        throw new Error("The server did not return the complete saved invoice.");
      }
      setSelectedInvoice(parseInvoiceDetails(fullRecord));
      setVerifiedInvoiceId(String(fullRecord.id));
    } catch (error) {
      const message = error.message || "Could not verify the saved invoice. Please reload and try again.";
      setDetailError(message);
      setErr(message);
    } finally {
      setDetailLoading(false);
    }
  };

  useEffect(() => {
    if (!isAdmin) {
      navigate("/login", { replace: true });
      return;
    }
    load();
  }, [isAdmin, navigate]);

  useEffect(() => {
    const invoiceId = new URLSearchParams(location.search).get("invoiceId");
    if (!invoiceId || !items.length) return;
    const match = items.find((item) => String(item.id) === invoiceId);
    if (match) openInvoiceDetails(match);
  }, [location.search, items]);

  const searchText = q.trim().toLowerCase();
  const searchPhone = q.replace(/\D/g, "");
  const filtered = items.filter((x) => {
    const invoiceNo = String(x.invoiceNo || "").toLowerCase();
    const customerName = String(x.customerName || "").toLowerCase();
    const customerPhone = String(x.mobile || "").replace(/\D/g, "");
    return invoiceNo.includes(searchText) || customerName.includes(searchText) ||
      (searchPhone.length > 0 && customerPhone.includes(searchPhone));
  });

  const editSelectedInvoice = () => {
    if (!selectedInvoice?.id) {
      setDetailError("This saved invoice cannot be edited because its database ID is missing.");
      return;
    }
    if (!hasInvoiceLineItems(selectedInvoice)) {
      setDetailError("This older saved record has no ornament line items, so it cannot be edited as a complete invoice.");
      return;
    }
    const invoice = selectedInvoice;
    setSelectedInvoice(null);
    setShowPrintPin(false);
    navigate("/invoice", { state: { editInvoice: invoice } });
  };

  const copySelectedInvoice = () => {
    if (!selectedInvoice) return;
    if (!hasInvoiceLineItems(selectedInvoice)) {
      setDetailError("This saved record has no ornament line items. It can be printed or shared as a summary, but it cannot be copied as a complete invoice.");
      return;
    }
    const invoice = selectedInvoice;
    setSelectedInvoice(null);
    navigate("/invoice", { state: { copyInvoice: invoice } });
  };

  const closeInvoiceDetails = () => {
    setSelectedInvoice(null);
    setVerifiedInvoiceId(null);
    setSharePdfFile(null);
    setDetailError("");
    setDetailSuccess("");
    if (location.search) navigate("/saved-invoices", { replace: true });
  };

  const copyInvoiceToNew = async (invoice) => {
    setDetailLoading(true);
    setErr("");
    try {
      const fullRecord = invoice?.id
        ? await request(`/invoices/${invoice.id}`)
        : invoice;
      const copyData = parseInvoiceDetails(fullRecord);
      setDetailLoading(false);
      if (!hasInvoiceLineItems(copyData)) {
        setErr("This saved record has no ornament line items, so it cannot be copied as a complete invoice.");
        return;
      }
      navigate("/invoice", { state: { copyInvoice: copyData } });
    } catch (error) {
      setDetailLoading(false);
      setErr(error.message || "Could not load the complete invoice for copying.");
    }
  };

  const deleteInvoice = async (invoice) => {
    if (!invoice?.id) {
      setErr("This invoice cannot be deleted because its database ID is missing.");
      return;
    }
    const confirmed = window.confirm(
      `Delete invoice ${invoice.invoiceNo || ""}? This action cannot be undone.`,
    );
    if (!confirmed) return;

    const password = window.prompt("Enter the administrator password to confirm deletion:");
    if (password === null) return;
    if (!password.trim()) {
      setErr("Administrator password is required.");
      return;
    }

    setErr("");
    try {
      await request(`/invoices/${invoice.id}`, {
        method: "DELETE",
        body: JSON.stringify({ password }),
      });
      setItems((current) => current.filter((item) => item.id !== invoice.id));
      if (selectedInvoice?.id === invoice.id) closeInvoiceDetails();
    } catch (error) {
      setErr(error.message || "Could not delete the invoice.");
    }
  };

  if (!isAdmin) return null;

  function requestSavedInvoicePrint() {
    if (savedPdfBusy || showPrintPin) return;
    if (!selectedInvoice?.id || !selectedInvoice?.invoiceNo) {
      setDetailError("Open a saved invoice before printing.");
      return;
    }
    if (!hasInvoiceLineItems(selectedInvoice)) {
      setDetailError("This saved invoice has no ornament rows and cannot be printed as a complete invoice.");
      return;
    }
    savedInvoiceActionRef.current = "PRINT";
    setDetailError("");
    setDetailSuccess("");
    setShowPrintPin(true);
  }

  function requestSavedInvoicePdfDownload() {
    if (savedPdfBusy || showPrintPin) return;
    if (!selectedInvoice?.id || !selectedInvoice?.invoiceNo) {
      setDetailError("Open a saved invoice before downloading its PDF.");
      return;
    }
    if (!hasInvoiceLineItems(selectedInvoice)) {
      setDetailError("This saved invoice has no ornament rows and cannot be downloaded as a complete invoice.");
      return;
    }
    savedInvoiceActionRef.current = "PDF";
    setDetailError("");
    setDetailSuccess("");
    setShowPrintPin(true);
  }

  async function printSavedInvoice(ticket) {
    if (!selectedInvoice?.id || !selectedInvoice?.invoiceNo) {
      throw new Error("Open a saved invoice before printing.");
    }

    setSavedPdfBusy(true);
    setDetailError("");
    try {
      await request("/invoices/consume-print-ticket", {
        method: "POST",
        body: JSON.stringify({ ticket, invoiceId: selectedInvoice.id }),
      });

      setShowPrintPin(false);
      await openInvoicePrintPreview(() => setSavedPdfBusy(false));
      setDetailSuccess(`Invoice ${selectedInvoice.invoiceNo} print preview opened.`);
    } catch (error) {
      setSavedPdfBusy(false);
      setDetailError(error.message || "Could not open the saved invoice print preview.");
      throw error;
    }
  }

  async function downloadSavedInvoicePdf(ticket) {
    if (!selectedInvoice?.id || !selectedInvoice?.invoiceNo) {
      throw new Error("Open a saved invoice before downloading its PDF.");
    }

    setSavedPdfBusy(true);
    setDetailError("");
    try {
      await request("/invoices/consume-print-ticket", {
        method: "POST",
        body: JSON.stringify({ ticket, invoiceId: selectedInvoice.id }),
      });

      await waitForInvoicePrintReady();
      const file = await createInvoicePdfFile(selectedInvoice);
      downloadInvoicePdfFile(file);
      setShowPrintPin(false);
      setDetailSuccess(`Invoice ${selectedInvoice.invoiceNo} PDF downloaded successfully.`);
    } finally {
      setSavedPdfBusy(false);
    }
  }

  async function handleSavedInvoicePinVerified(ticket) {
    if (savedInvoiceActionRef.current === "PDF") {
      return downloadSavedInvoicePdf(ticket);
    }
    return printSavedInvoice(ticket);
  }

  savedPrintShortcutActionRef.current = requestSavedInvoicePrint;

  const shareInvoiceOnWhatsApp = async () => {
    if (
      !selectedInvoice?.id ||
      !selectedInvoice?.invoiceNo ||
      verifiedInvoiceId !== String(selectedInvoice.id)
    ) {
      setDetailError("Open a saved invoice and wait for it to finish loading before sharing.");
      return;
    }
    if (!sharePdfFile) {
      setDetailError(
        sharePreparing
          ? "Preparing the invoice PDF. Please try again in a moment."
          : "The invoice PDF is not ready. Close and reopen this saved invoice, then try again.",
      );
      return;
    }
    if (shareInProgressRef.current) return;

    const file = sharePdfFile;
    if (!(file instanceof File) || file.type !== "application/pdf" || file.size < 1000) {
      setDetailError("The invoice PDF is invalid. Nothing was shared.");
      return;
    }

    shareInProgressRef.current = true;
    setSharingInvoice(true);
    setDetailError("");

    let canSharePdf = false;
    try {
      canSharePdf =
        typeof navigator.share === "function" &&
        typeof navigator.canShare === "function" &&
        navigator.canShare({ files: [file] });
    } catch {
      canSharePdf = false;
    }

    if (canSharePdf) {
      try {
        // PDF only: deliberately do not send invoice text, captions, or wa.me links.
        await navigator.share({ files: [file] });
        setDetailError("The PDF was handed to the device share sheet. Choose WhatsApp and send the document there.");
      } catch (error) {
        if (error?.name === "AbortError") {
          setDetailError("PDF sharing was cancelled. No document was sent.");
          return;
        }
        console.warn("Native PDF sharing is unavailable:", error);
        downloadInvoicePdfFile(file);
        setDetailError("This browser could not share files directly. The invoice PDF was downloaded; attach it in WhatsApp using Attach > Document.");
      } finally {
        shareInProgressRef.current = false;
        setSharingInvoice(false);
      }
      return;
    }

    // Desktop/unsupported-browser fallback: download the PDF and open
    // WhatsApp Web's home screen. The user chooses any contact and attaches
    // the PDF manually; no customer number or message is preselected.
    try {
      downloadInvoicePdfFile(file);
      const whatsappWindow = window.open("https://web.whatsapp.com/", "_blank");
      if (whatsappWindow) {
        try { whatsappWindow.opener = null; } catch { /* Ignore browser restrictions. */ }
        setDetailError("The invoice PDF was downloaded and WhatsApp Web was opened. Select any contact, attach the downloaded PDF using Attach > Document, then press Send.");
      } else {
        setDetailError("The invoice PDF was downloaded, but the WhatsApp tab was blocked. Open WhatsApp Web, select any contact, and attach the downloaded PDF using Attach > Document.");
      }
    } catch (error) {
      setDetailError(error.message || "Could not download the invoice PDF.");
    } finally {
      shareInProgressRef.current = false;
      setSharingInvoice(false);
    }
  };

  return (
    <Page active="saved">
      <div className="page-title">
        <div>
          <span className="eyebrow">RECORDS</span>
          <h2>Saved Invoices</h2>
        </div>
        <Link className="primary" to="/invoice" state={{ startNewInvoice: true }}><Plus /> New Invoice</Link>
      </div>

      <div className="nkj-saved-toolbar-row">
        <div className="toolbar">
          <Search />
          <input
            placeholder="Search by invoice number, customer name or phone"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

      </div>

      {err && <p className="error">{err}</p>}

      <div className="panel nkj-saved-panel">
        <div className="table-wrap">
          <table className="nkj-saved-table">
            <thead>
              <tr>
                <th>Invoice No.</th><th>Customer Name</th><th>Date</th>
                <th>Mobile</th><th>Amount (₹)</th><th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((x, index) => (
                <tr key={x.id ?? x.invoiceNo ?? index}>
                  <td>{x.invoiceNo || "—"}</td>
                  <td>{x.customerName || "—"}</td>
                  <td>{displaySavedInvoiceDate(x.invoiceDate)}</td>
                  <td>{x.mobile || "—"}</td>
                  <td>₹ {money(x.grandTotal)}</td>
                  <td>
                    <div className="nkj-invoice-row-actions">
                      <button
                        className="small-action"
                        onClick={() => openInvoiceDetails(x)}
                        disabled={detailLoading}
                      >
                        <Eye size={15} /> Full Details
                      </button>
                      <button
                        className="small-action nkj-copy-action"
                        onClick={() => copyInvoiceToNew(x)}
                        disabled={detailLoading}
                      >
                        <Copy size={15} /> Copy Invoice
                      </button>
                      <button className="small-action nkj-delete-action" onClick={() => deleteInvoice(x)}>
                        <Trash2 size={15} /> Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && !filtered.length && (
                <tr><td colSpan="6" className="empty">{q ? "No matching invoices found." : "No invoices saved yet."}</td></tr>
              )}
              {loading && <tr><td colSpan="6" className="empty">Loading saved invoices…</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {detailLoading && <p className="success" role="status">Loading complete invoice details…</p>}
      {selectedInvoice && (
        <div
          className="nkj-invoice-detail-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeInvoiceDetails();
          }}
        >
          <section
            className="nkj-invoice-detail-sheet nkj-full-invoice-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="invoice-detail-title"
          >
            <div className="nkj-invoice-detail-actions no-print">
              <button type="button" className="secondary" onClick={editSelectedInvoice}>
                <Pencil size={16} /> Edit Invoice
              </button>
              <button
                type="button"
                className="secondary"
                onClick={requestSavedInvoicePrint}
                disabled={savedPdfBusy}
              >
                <Printer size={16} /> Print Invoice
              </button>
              <button
                type="button"
                className="secondary"
                onClick={requestSavedInvoicePdfDownload}
                disabled={savedPdfBusy}
              >
                <FileText size={16} /> Download PDF
              </button>
              <button
                type="button"
                className="secondary nkj-whatsapp-action"
                onClick={shareInvoiceOnWhatsApp}
                disabled={
                  !selectedInvoice?.id ||
                  verifiedInvoiceId !== String(selectedInvoice.id) ||
                  sharePreparing ||
                  sharingInvoice ||
                  !sharePdfFile
                }
              >
                <MessageCircle size={16} />
                {sharingInvoice ? "Sharing PDF..." : sharePreparing ? "Preparing PDF..." : "Share PDF via WhatsApp"}
              </button>
              <button type="button" className="primary" onClick={copySelectedInvoice}>
                <Copy size={16} /> Copy Invoice
              </button>
              <button type="button" className="nkj-modal-close" onClick={closeInvoiceDetails} aria-label="Close invoice details">
                <X size={20} />
              </button>
            </div>

            {detailError && <p className="error no-print" role="alert">{detailError}</p>}
            {detailSuccess && <p className="success no-print" role="status">{detailSuccess}</p>}
            {savedPdfBusy && <p className="draft-note no-print" role="status">Preparing the selected invoice document…</p>}
            {!hasInvoiceLineItems(selectedInvoice) && (
              <p className="nkj-detail-notice no-print">
                This older saved record does not contain ornament line items. The available saved values are shown below; missing rows cannot be reconstructed from totals alone.
              </p>
            )}
            <SavedInvoicePrintSheet invoice={selectedInvoice} />
          </section>
        </div>
      )}
      {showPrintPin && (
        <InvoicePinDialog
          invoiceId={selectedInvoice?.id}
          purpose="PRINT"
          onClose={() => {
            setShowPrintPin(false);
            savedInvoiceActionRef.current = "PRINT";
          }}
          onVerified={handleSavedInvoicePinVerified}
          title={savedInvoiceActionRef.current === "PDF" ? "Authorize Invoice PDF Download" : "Authorize Saved Invoice Printing"}
        />
      )}
    </Page>
  );
}
