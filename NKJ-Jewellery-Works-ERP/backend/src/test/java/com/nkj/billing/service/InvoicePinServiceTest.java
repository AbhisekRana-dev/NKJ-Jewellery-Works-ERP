package com.nkj.billing.service;

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

class InvoicePinServiceTest {
    private static final String TEST_PIN = "123456";
    private static final String CLIENT_IP = "192.0.2.10";
    private static final String OTHER_CLIENT_IP = "198.51.100.25";
    private static final String CLIENT_ID = "nkj-browser-client-0001";
    private static final String OTHER_CLIENT_ID = "nkj-browser-client-0002";
    private static final String IDEMPOTENCY_KEY = "nkj-test-request-001";
    private static final Long EXISTING_INVOICE_ID = 42L;

    private JdbcTemplate jdbc;
    private InvoicePinService service;

    @BeforeEach
    void setUp() throws Exception {
        jdbc = mock(JdbcTemplate.class);
        service = new InvoicePinService(jdbc);

        byte[] salt = "nkj-unit-test-pin-salt".getBytes(StandardCharsets.UTF_8);
        ReflectionTestUtils.setField(service, "configuredSalt", Base64.getEncoder().encodeToString(salt));
        ReflectionTestUtils.setField(service, "configuredPinHash",
                Base64.getEncoder().encodeToString(deriveHash(TEST_PIN, salt)));

        when(jdbc.queryForObject(anyString(), eq(Boolean.class), any(Object[].class)))
                .thenReturn(Boolean.TRUE);
    }

    @Test
    void newInvoiceSaveTicketIsBoundToItsIdempotencyKeyAndSingleUse() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, null, "SAVE", IDEMPOTENCY_KEY);

        assertFalse(service.consumeForSave(ticket, CLIENT_IP, null, IDEMPOTENCY_KEY));
        assertThrows(IllegalArgumentException.class,
                () -> service.consumeForSave(ticket, CLIENT_IP, null, IDEMPOTENCY_KEY));
    }

    @Test
    void saveTicketSurvivesProxyIpChangeWhenStableBrowserClientIdMatches() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, null, "SAVE", IDEMPOTENCY_KEY, CLIENT_ID);

        assertDoesNotThrow(() -> service.consumeForSave(
                ticket, OTHER_CLIENT_IP, null, IDEMPOTENCY_KEY, CLIENT_ID));
    }

    @Test
    void mismatchedClientDoesNotConsumeTicketAndCorrectClientCanRetry() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, null, "SAVE", IDEMPOTENCY_KEY, CLIENT_ID);

        assertThrows(IllegalArgumentException.class, () -> service.consumeForSave(
                ticket, CLIENT_IP, null, IDEMPOTENCY_KEY, OTHER_CLIENT_ID));

        // A failed binding check must not remove the one-time ticket.
        assertDoesNotThrow(() -> service.consumeForSave(
                ticket, OTHER_CLIENT_IP, null, IDEMPOTENCY_KEY, CLIENT_ID));
    }

    @Test
    void printTicketSurvivesProxyIpChangeForTheSameBrowserClient() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, EXISTING_INVOICE_ID,
                "PRINT", null, CLIENT_ID);

        assertDoesNotThrow(() -> service.consume(
                ticket, OTHER_CLIENT_IP, EXISTING_INVOICE_ID, CLIENT_ID));
    }

    @Test
    void newInvoiceSaveTicketCannotAuthorizeAnotherIdempotencyKey() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, null, "SAVE", IDEMPOTENCY_KEY);

        assertThrows(IllegalArgumentException.class,
                () -> service.consumeForSave(ticket, CLIENT_IP, null, "different-request-key"));
    }

    @Test
    void saveTicketCannotBeUsedForPrinting() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, null, "SAVE", IDEMPOTENCY_KEY);

        assertThrows(IllegalArgumentException.class,
                () -> service.consume(ticket, CLIENT_IP, EXISTING_INVOICE_ID));
    }

    @Test
    void printPinCanAuthorizeSaveAndThenIssueOneTimePrintTicket() {
        String saveAndPrintTicket = service.verify(TEST_PIN, CLIENT_IP, null, "PRINT", IDEMPOTENCY_KEY, CLIENT_ID);
        assertThrows(IllegalArgumentException.class, () -> service.consumeForSave(
                saveAndPrintTicket, CLIENT_IP, null, "different-request-key", CLIENT_ID));
        assertTrue(service.consumeForSave(saveAndPrintTicket, CLIENT_IP, null, IDEMPOTENCY_KEY, CLIENT_ID));
        assertThrows(IllegalArgumentException.class, () -> service.consumeForSave(saveAndPrintTicket, CLIENT_IP, null, IDEMPOTENCY_KEY, CLIENT_ID));
        String printTicket = service.issuePrintTicketAfterSave(EXISTING_INVOICE_ID, CLIENT_IP, CLIENT_ID);
        assertDoesNotThrow(() -> service.consume(printTicket, CLIENT_IP, EXISTING_INVOICE_ID, CLIENT_ID));
        assertThrows(IllegalArgumentException.class, () -> service.consume(printTicket, CLIENT_IP, EXISTING_INVOICE_ID, CLIENT_ID));
    }

    @Test
    void printPinCanAuthorizeAnExistingInvoiceEditAndThenPrinting() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, EXISTING_INVOICE_ID, "PRINT", null, CLIENT_ID);
        assertTrue(service.consumeForSave(ticket, CLIENT_IP, EXISTING_INVOICE_ID, null, CLIENT_ID));
        String printTicket = service.issuePrintTicketAfterSave(EXISTING_INVOICE_ID, CLIENT_IP, CLIENT_ID);
        assertDoesNotThrow(() -> service.consume(printTicket, CLIENT_IP, EXISTING_INVOICE_ID, CLIENT_ID));
    }

    @Test
    void savedInvoiceEditTicketIsBoundToTheSpecificInvoice() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, EXISTING_INVOICE_ID, "SAVE", null);

        assertThrows(IllegalArgumentException.class,
                () -> service.consumeForSave(ticket, CLIENT_IP, EXISTING_INVOICE_ID + 1, null));
    }

    @Test
    void legacyThreeArgumentVerificationStillCreatesPrintOnlyTicket() {
        String ticket = service.verify(TEST_PIN, CLIENT_IP, EXISTING_INVOICE_ID);

        assertDoesNotThrow(() -> service.consume(ticket, CLIENT_IP, EXISTING_INVOICE_ID));
    }

    @Test
    void pinPurposeRequiresIdempotencyKeyForNewInvoice() {
        assertThrows(IllegalArgumentException.class,
                () -> service.verify(TEST_PIN, CLIENT_IP, null, "SAVE", null));
        assertThrows(IllegalArgumentException.class,
                () -> service.verify(TEST_PIN, CLIENT_IP, null, "PRINT", null));
    }

    private static byte[] deriveHash(String pin, byte[] salt) throws Exception {
        PBEKeySpec spec = new PBEKeySpec(pin.toCharArray(), salt, 210_000, 256);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                    .generateSecret(spec).getEncoded();
        } finally {
            spec.clearPassword();
        }
    }
}
