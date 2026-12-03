package com.nkj.billing.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

class InvoiceAmountCalculatorTest {

    @Test
    void exchangeValueReducesNetPayableButDoesNotReduceJewelleryGstBase() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("showGstin", true);
        body.put("showDiamondJewels", true);
        body.put("gstPercent", "3");
        body.put("discount", "5");
        body.put("totalPaid", "10");
        body.put("paymentAmount", "10");
        body.put("newItems", List.of(newRow("20")));
        body.put("diamondItems", List.of(diamondRow("10")));
        body.put("oldItems", List.of(oldRow("10")));

        Map<String, Object> result = InvoiceAmountCalculator.calculate(body);

        assertMoney("20.00", result.get("newTotal"));
        assertMoney("10.00", result.get("diamondTotal"));
        assertMoney("10.00", result.get("oldTotal"));
        assertMoney("30.00", result.get("subTotal"));
        assertMoney("20.00", result.get("netItemValue"));
        assertMoney("30.00", result.get("gstTaxableValue"));
        assertMoney("0.90", result.get("gstAmount"));
        assertMoney("5.00", result.get("discount"));
        assertMoney("15.90", result.get("grandTotal"));
        assertMoney("10.00", result.get("totalPaid"));
        assertMoney("5.90", result.get("dueAmount"));
    }

    @Test
    void handlesGoldOnlyAndDiamondOnlyInvoices() {
        Map<String, Object> goldOnly = new LinkedHashMap<>();
        goldOnly.put("showGstin", true);
        goldOnly.put("showDiamondJewels", false);
        goldOnly.put("gstPercent", "3");
        goldOnly.put("newItems", List.of(newRow("20")));
        goldOnly.put("diamondItems", List.of(diamondRow("10")));
        goldOnly.put("oldItems", List.of());

        Map<String, Object> goldResult = InvoiceAmountCalculator.calculate(goldOnly);
        assertMoney("20.00", goldResult.get("subTotal"));
        assertMoney("20.00", goldResult.get("netItemValue"));
        assertMoney("0.60", goldResult.get("gstAmount"));
        assertMoney("20.60", goldResult.get("grandTotal"));
        assertMoney("0.00", goldResult.get("totalPaid"));
        assertMoney("20.60", goldResult.get("dueAmount"));

        Map<String, Object> diamondOnly = new LinkedHashMap<>();
        diamondOnly.put("showGstin", true);
        diamondOnly.put("showDiamondJewels", true);
        diamondOnly.put("gstPercent", "3");
        diamondOnly.put("newItems", List.of());
        diamondOnly.put("diamondItems", List.of(diamondRow("10")));
        diamondOnly.put("oldItems", List.of());

        Map<String, Object> diamondResult = InvoiceAmountCalculator.calculate(diamondOnly);
        assertMoney("0.00", diamondResult.get("newTotal"));
        assertMoney("10.00", diamondResult.get("diamondTotal"));
        assertMoney("0.30", diamondResult.get("gstAmount"));
        assertMoney("10.30", diamondResult.get("grandTotal"));
    }

    @Test
    void roundsLineAmountsAndGstToPaiseWithHalfUpRounding() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("showGstin", true);
        body.put("showDiamondJewels", false);
        body.put("gstPercent", "3");
        body.put("newItems", List.of(
                newRowWithWeightAndRate("0.1", "0.1"),
                newRowWithWeightAndRate("0.2", "0.1"),
                newRowWithWeightAndRate("0.3", "0.1")
        ));
        body.put("diamondItems", List.of());
        body.put("oldItems", List.of());

        Map<String, Object> result = InvoiceAmountCalculator.calculate(body);

        // Each displayed row amount is rounded to paise before summing:
        // 0.01 + 0.02 + 0.03 = 0.06; GST is 0.00 at 3%.
        assertMoney("0.06", result.get("newTotal"));
        assertMoney("0.00", result.get("gstAmount"));
        assertMoney("0.06", result.get("grandTotal"));
    }

    @Test
    void supportsFullPaymentAndDynamicallyChangedGstRate() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("showGstin", true);
        body.put("showDiamondJewels", false);
        body.put("gstPercent", "5");
        body.put("discount", "0");
        body.put("totalPaid", "21");
        body.put("paymentAmount", "21");
        body.put("newItems", List.of(newRow("20")));
        body.put("diamondItems", List.of());
        body.put("oldItems", List.of());

        Map<String, Object> result = InvoiceAmountCalculator.calculate(body);
        assertMoney("20.00", result.get("subTotal"));
        assertMoney("1.00", result.get("gstAmount"));
        assertMoney("21.00", result.get("grandTotal"));
        assertMoney("21.00", result.get("totalPaid"));
        assertMoney("0.00", result.get("dueAmount"));
    }

    @Test
    void disabledDiamondRowsArePreservedButExcludedFromValidationAndTotals() {
        Map<String, Object> hiddenDiamond = new LinkedHashMap<>(diamondRow("10"));
        hiddenDiamond.put("diamondWeight", "-1");

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("showGstin", true);
        body.put("showDiamondJewels", false);
        body.put("gstPercent", "3");
        body.put("newItems", List.of(newRow("20")));
        body.put("diamondItems", List.of(hiddenDiamond));
        body.put("oldItems", List.of());

        Map<String, Object> result = InvoiceAmountCalculator.calculate(body);
        assertMoney("20.00", result.get("subTotal"));
        assertMoney("0.00", result.get("diamondTotal"));
        assertMoney("0.60", result.get("gstAmount"));
        assertMoney("20.60", result.get("grandTotal"));
        assertEquals(1, ((List<?>) result.get("diamondItems")).size());
    }

    @Test
    void rejectsDiscountGreaterThanNetItemValuePlusGst() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("showGstin", true);
        body.put("showDiamondJewels", false);
        body.put("gstPercent", "3");
        body.put("discount", "21");
        body.put("newItems", List.of(newRow("20")));
        body.put("diamondItems", List.of());
        body.put("oldItems", List.of());

        assertThrows(IllegalArgumentException.class, () -> InvoiceAmountCalculator.calculate(body));
    }

    @Test
    void rejectsAmountPaidGreaterThanPayable() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("showGstin", true);
        body.put("showDiamondJewels", false);
        body.put("gstPercent", "3");
        body.put("totalPaid", "21");
        body.put("paymentAmount", "21");
        body.put("newItems", List.of(newRow("20")));
        body.put("diamondItems", List.of());
        body.put("oldItems", List.of());

        assertThrows(IllegalArgumentException.class, () -> InvoiceAmountCalculator.calculate(body));
    }

    @Test
    void clampsNetItemValueAndPayableAtZeroWhenOldExchangeExceedsNewSale() {
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("showGstin", true);
        body.put("showDiamondJewels", false);
        body.put("gstPercent", "3");
        body.put("newItems", List.of(newRow("20")));
        body.put("diamondItems", List.of());
        body.put("oldItems", List.of(oldRow("25")));

        Map<String, Object> result = InvoiceAmountCalculator.calculate(body);
        assertMoney("20.00", result.get("gstTaxableValue"));
        assertMoney("0.00", result.get("netItemValue"));
        assertMoney("0.60", result.get("gstAmount"));
        assertMoney("0.60", result.get("grandTotal"));
    }

    private static Map<String, Object> newRow(String rate) {
        return newRowWithWeightAndRate("1", rate);
    }

    private static Map<String, Object> newRowWithWeightAndRate(String weight, String rate) {
        return new LinkedHashMap<>(Map.of(
                "description", "Gold chain",
                "netWeight", weight,
                "rate", rate,
                "makingChargeMode", "amount",
                "makingChargeFlatAmount", "0",
                "makingCharge", "0",
                "stampCharge", "0",
                "extraCharge", "0"
        ));
    }

    private static Map<String, Object> diamondRow(String amount) {
        return new LinkedHashMap<>(Map.of(
                "description", "Diamond ring",
                "goldWeight", "0",
                "goldRate", "0",
                "diamondWeight", "1",
                "diamondRate", amount,
                "makingChargeMode", "amount",
                "makingChargeFixedAmount", "0",
                "makingCharge", "0",
                "diamondSettingCharge", "0",
                "stampCharge", "0"
        ));
    }

    private static Map<String, Object> oldRow(String rate) {
        return new LinkedHashMap<>(Map.of(
                "description", "Old gold",
                "pureWeight", "1",
                "rate", rate
        ));
    }

    private static void assertMoney(String expected, Object actual) {
        assertEquals(0, new BigDecimal(expected).compareTo(new BigDecimal(String.valueOf(actual))));
    }
}
