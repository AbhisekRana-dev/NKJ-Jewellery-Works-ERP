package com.nkj.billing.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Canonical invoice-summary calculation shared by the invoice create/update
 * endpoints. Line-item formulas match the existing React row calculators;
 * all currency totals are rounded to paise with HALF_UP before aggregation.
 *
 * GST is charged on the transaction value of the new Gold/Silver and Diamond
 * jewellery supply. Old/exchange value is a customer settlement and reduces
 * the net amount payable; it is not subtracted from the GST base.
 */
public final class InvoiceAmountCalculator {
    private static final BigDecimal ZERO = BigDecimal.ZERO;
    private static final BigDecimal HUNDRED = new BigDecimal("100");
    private static final BigDecimal DEFAULT_GST_PERCENT = new BigDecimal("3.000");
    private static final int MONEY_SCALE = 2;
    private static final RoundingMode MONEY_ROUNDING = RoundingMode.HALF_UP;

    private InvoiceAmountCalculator() {
    }

    /**
     * Returns a normalized copy of the incoming payload with all summary values
     * recomputed from line items. The input map and its nested row maps are not
     * mutated.
     */
    public static Map<String, Object> calculate(Map<String, Object> request) {
        if (request == null) {
            throw new IllegalArgumentException("Invoice details are required.");
        }

        Map<String, Object> result = new LinkedHashMap<>(request);

        boolean showDiamondJewels = booleanValue(request.get("showDiamondJewels"), false);
        boolean showGstin = booleanValue(request.get("showGstin"), true);

        NormalizedRows newRows = normalizeRows(request.get("newItems"), ItemType.NEW);
        // When the Diamond Jewels toggle is off, preserve existing draft rows
        // without validating or charging them. They are revalidated if enabled.
        NormalizedRows diamondRows = showDiamondJewels
                ? normalizeRows(request.get("diamondItems"), ItemType.DIAMOND)
                : new NormalizedRows(copyRows(request.get("diamondItems")), money(ZERO));
        NormalizedRows oldRows = normalizeRows(request.get("oldItems"), ItemType.OLD_EXCHANGE);

        BigDecimal newTotal = newRows.total();
        BigDecimal diamondTotal = showDiamondJewels ? diamondRows.total() : ZERO.setScale(MONEY_SCALE);
        BigDecimal oldTotal = oldRows.total();

        // subTotal retains the existing backend meaning: gross new-sale value.
        BigDecimal grossNewSaleValue = money(newTotal.add(diamondTotal));
        BigDecimal netItemValue = money(grossNewSaleValue.subtract(oldTotal).max(ZERO));

        BigDecimal gstPercent = request.containsKey("gstPercent")
                ? nonNegativeDecimal(request.get("gstPercent"), "GST rate")
                : DEFAULT_GST_PERCENT;
        if (gstPercent.compareTo(new BigDecimal("100")) > 0) {
            throw new IllegalArgumentException("GST rate cannot be greater than 100%.");
        }

        // CBIC's jewellery FAQ specifies 3% on the total transaction value of
        // gold/diamond/silver jewellery. Old exchange is accounted for after
        // GST as a settlement against the customer's amount payable.
        BigDecimal gstTaxableValue = grossNewSaleValue;
        BigDecimal gstAmount = showGstin
                ? gstTaxableValue.multiply(gstPercent).divide(HUNDRED, MONEY_SCALE, MONEY_ROUNDING)
                : money(ZERO);

        BigDecimal amountBeforeDiscount = money(netItemValue.add(gstAmount));
        BigDecimal discount = money(nonNegativeDecimal(request.get("discount"), "Discount"));
        if (discount.compareTo(amountBeforeDiscount) > 0) {
            throw new IllegalArgumentException(
                    "Discount cannot be greater than Net Item Value plus GST."
            );
        }

        BigDecimal amountPayable = money(amountBeforeDiscount.subtract(discount).max(ZERO));

        BigDecimal totalPaid = money(nonNegativeDecimal(
                firstPresent(request.get("totalPaid"), request.get("paymentAmount")),
                "Amount Paid"
        ));
        if (totalPaid.compareTo(amountPayable) > 0) {
            throw new IllegalArgumentException("Amount Paid cannot be greater than Amount Payable.");
        }

        result.put("newItems", newRows.rows());
        result.put("diamondItems", diamondRows.rows());
        result.put("oldItems", oldRows.rows());
        result.put("newTotal", newTotal);
        result.put("diamondTotal", diamondTotal);
        result.put("oldTotal", oldTotal);
        result.put("subTotal", grossNewSaleValue);
        result.put("netItemValue", netItemValue);
        result.put("gstTaxableValue", gstTaxableValue);
        result.put("gstPercent", gstPercent.setScale(3, MONEY_ROUNDING));
        result.put("gstAmount", gstAmount);
        result.put("discount", discount);
        result.put("grandTotal", amountPayable);
        result.put("totalPaid", totalPaid);
        result.put("dueAmount", money(amountPayable.subtract(totalPaid).max(ZERO)));

        BigDecimal makingChargeTotal = sumField(newRows.rows(), "makingCharge");
        BigDecimal stampAndExtraTotal = money(
                sumField(newRows.rows(), "stampCharge").add(sumField(newRows.rows(), "extraCharge"))
        );
        result.put("makingCharge", makingChargeTotal);
        result.put("extraCharge", stampAndExtraTotal);

        if (request.get("paymentAmount") != null) {
            BigDecimal paymentAmount = money(nonNegativeDecimal(request.get("paymentAmount"), "Payment Amount"));
            if (paymentAmount.compareTo(amountPayable) > 0) {
                throw new IllegalArgumentException("Amount Paid cannot be greater than Amount Payable.");
            }
            result.put("paymentAmount", paymentAmount);
        }

        return result;
    }

    private static List<Map<String, Object>> copyRows(Object rawRows) {
        if (!(rawRows instanceof List<?> list)) return List.of();
        List<Map<String, Object>> copied = new ArrayList<>();
        for (Object raw : list) {
            if (!(raw instanceof Map<?, ?> rawMap)) continue;
            Map<String, Object> row = new LinkedHashMap<>();
            rawMap.forEach((key, value) -> row.put(String.valueOf(key), value));
            copied.add(row);
        }
        return copied;
    }

    private static NormalizedRows normalizeRows(Object rawRows, ItemType type) {
        if (rawRows == null) {
            return new NormalizedRows(List.of(), money(ZERO));
        }
        if (!(rawRows instanceof List<?> list)) {
            throw new IllegalArgumentException("Invoice " + type.label + " items must be a list.");
        }

        List<Map<String, Object>> normalized = new ArrayList<>();
        BigDecimal total = ZERO;

        for (Object raw : list) {
            if (!(raw instanceof Map<?, ?> rawMap)) {
                throw new IllegalArgumentException("Each invoice item must be an object.");
            }

            Map<String, Object> row = new LinkedHashMap<>();
            rawMap.forEach((key, value) -> row.put(String.valueOf(key), value));

            BigDecimal amount;
            if (type == ItemType.OLD_EXCHANGE) {
                BigDecimal weight = nonNegativeDecimal(row.get("pureWeight"), "Old ornament weight");
                BigDecimal rate = nonNegativeDecimal(row.get("rate"), "Old ornament rate");
                amount = money(weight.multiply(rate));
            } else if (type == ItemType.DIAMOND) {
                BigDecimal goldAmount = nonNegativeDecimal(row.get("goldWeight"), "Diamond row gold weight")
                        .multiply(nonNegativeDecimal(row.get("goldRate"), "Diamond row gold rate"));
                BigDecimal diamondAmount = nonNegativeDecimal(row.get("diamondWeight"), "Diamond weight")
                        .multiply(nonNegativeDecimal(row.get("diamondRate"), "Diamond rate"));
                BigDecimal makingCharge = makingCharge(row, true, goldAmount);
                amount = money(
                        goldAmount
                                .add(diamondAmount)
                                .add(makingCharge)
                                .add(nonNegativeDecimal(row.get("diamondSettingCharge"), "Diamond setting charge"))
                                .add(nonNegativeDecimal(row.get("stampCharge"), "Diamond stamp charge"))
                );
                row.put("makingCharge", makingCharge);
            } else {
                BigDecimal netWeight = nonNegativeDecimal(row.get("netWeight"), "Gold/Silver net weight");
                BigDecimal rate = nonNegativeDecimal(row.get("rate"), "Gold/Silver rate");
                BigDecimal makingCharge = makingCharge(row, false, netWeight.multiply(rate));
                amount = money(
                        netWeight.multiply(rate)
                                .add(makingCharge)
                                .add(nonNegativeDecimal(row.get("stampCharge"), "Stamp charge"))
                                .add(nonNegativeDecimal(row.get("extraCharge"), "Extra charge"))
                );
                row.put("makingCharge", makingCharge);
            }

            amount = amount.max(ZERO).setScale(MONEY_SCALE, MONEY_ROUNDING);
            row.put("amount", amount);
            normalized.add(row);
            total = total.add(amount);
        }

        return new NormalizedRows(normalized, money(total));
    }

    private static BigDecimal makingCharge(Map<String, Object> row, boolean diamond, BigDecimal calculationBase) {
        String mode = String.valueOf(row.getOrDefault("makingChargeMode", "amount"));
        if ("percent".equalsIgnoreCase(mode)) {
            BigDecimal percent = nonNegativeDecimal(row.get("makingChargePercent"), "Making charge percentage");
            return money(calculationBase.multiply(percent).divide(HUNDRED, 8, MONEY_ROUNDING));
        }

        Object flat = diamond
                ? firstNonBlank(row.get("makingChargeFixedAmount"), row.get("makingCharge"))
                : firstNonBlank(row.get("makingChargeFlatAmount"), row.get("makingCharge"));
        return money(nonNegativeDecimal(flat, "Making charge"));
    }

    private static BigDecimal sumField(List<Map<String, Object>> rows, String field) {
        BigDecimal total = ZERO;
        for (Map<String, Object> row : rows) {
            total = total.add(nonNegativeDecimal(row.get(field), field));
        }
        return money(total);
    }

    private static Object firstPresent(Object first, Object second) {
        return first == null || String.valueOf(first).isBlank() ? second : first;
    }

    private static Object firstNonBlank(Object first, Object second) {
        return first == null || String.valueOf(first).isBlank() ? second : first;
    }

    private static boolean booleanValue(Object value, boolean fallback) {
        if (value == null) return fallback;
        if (value instanceof Boolean bool) return bool;
        String normalized = String.valueOf(value).trim();
        if ("true".equalsIgnoreCase(normalized)) return true;
        if ("false".equalsIgnoreCase(normalized)) return false;
        throw new IllegalArgumentException("Invoice visibility settings must be true or false.");
    }

    private static BigDecimal nonNegativeDecimal(Object value, String field) {
        if (value == null || String.valueOf(value).isBlank()) return ZERO;
        final BigDecimal parsed;
        try {
            parsed = new BigDecimal(String.valueOf(value).trim());
        } catch (NumberFormatException error) {
            throw new IllegalArgumentException(field + " must be a valid number.");
        }
        if (parsed.signum() < 0) {
            throw new IllegalArgumentException(field + " cannot be negative.");
        }
        return parsed;
    }

    private static BigDecimal money(BigDecimal value) {
        return value.setScale(MONEY_SCALE, MONEY_ROUNDING);
    }

    private enum ItemType {
        NEW("NEW"),
        DIAMOND("DIAMOND"),
        OLD_EXCHANGE("OLD_EXCHANGE");

        private final String label;

        ItemType(String label) {
            this.label = label;
        }
    }

    private record NormalizedRows(List<Map<String, Object>> rows, BigDecimal total) {
    }
}
