package com.nkj.billing.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;

import javax.sql.DataSource;

import com.nkj.billing.service.AuthService;
import com.nkj.billing.service.CashFlowService;
import com.nkj.billing.service.ErpModuleService;
import com.nkj.billing.service.SalesAccountingService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class CustomerDashboardControllerTest {
    private JdbcTemplate jdbc;
    private ErpModuleController controller;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        controller = new ErpModuleController(
                mock(ErpModuleService.class),
                mock(AuthService.class),
                jdbc,
                mock(DataSource.class),
                mock(SalesAccountingService.class),
                mock(CashFlowService.class));
    }

    @Test
    void overviewReturnsDatabaseStatsAndCustomerInvoiceCounts() {
        Map<String, Object> stats = Map.of(
                "totalCustomers", 11L,
                "totalInvoices", 23L,
                "repeatCustomers", 4L,
                "newThisMonth", 2L);
        List<Map<String, Object>> customers = List.of(Map.of(
                "id", 27L,
                "customerCode", "NKJ-CUS-000027",
                "name", "ABHISEK GHOSH",
                "totalInvoices", 8L,
                "canDelete", false));

        when(jdbc.queryForMap(contains("repeat_customers"))).thenReturn(stats);
        when(jdbc.queryForList(contains("LEFT JOIN"))).thenReturn(customers);

        Map<String, Object> response = controller.customerOverview();

        assertEquals(stats, response.get("stats"));
        assertEquals(customers, response.get("customers"));
        verify(jdbc).queryForList(contains("GROUP BY customer_id"));
        verify(jdbc).queryForList(contains("public.customer_ledger"));
    }

    @Test
    void selectedCustomerInvoicesUseCustomerIdAndOnlyAggregateItsPayments() {
        when(jdbc.queryForObject(contains("SELECT EXISTS"), eq(Boolean.class), eq(7L))).thenReturn(true);
        List<Map<String, Object>> invoices = List.of(Map.of(
                "id", 101L, "invoiceNo", "NKJ-221226-001", "amount", 33787.75,
                "amountPaid", 15000.0, "amountDue", 18787.75, "status", "PARTIAL"));
        when(jdbc.queryForList(contains("WHERE i.customer_id = ?"), eq(7L), eq(7L))).thenReturn(invoices);

        List<Map<String, Object>> result = controller.customerInvoices(7L);

        assertEquals(invoices, result);
        verify(jdbc).queryForList(contains("linked_invoice.customer_id = ?"), eq(7L), eq(7L));
        verify(jdbc).queryForList(contains("WHERE i.customer_id = ?"), eq(7L), eq(7L));
    }

    @Test
    void unknownCustomerDoesNotRunInvoiceQuery() {
        when(jdbc.queryForObject(contains("SELECT EXISTS"), eq(Boolean.class), eq(404L))).thenReturn(false);

        IllegalArgumentException error = assertThrows(
                IllegalArgumentException.class,
                () -> controller.customerInvoices(404L));

        assertTrue(error.getMessage().contains("Customer not found"));
        verify(jdbc, never()).queryForList(any(String.class), any(Object[].class));
    }

    @Test
    void customerActivityUsesOnlyThatCustomersAuditAndLinkedInvoiceRows() {
        when(jdbc.queryForObject(contains("SELECT EXISTS"), eq(Boolean.class), eq(9L))).thenReturn(true);
        List<Map<String, Object>> activity = List.of(Map.of(
                "action", "INVOICE_CREATED",
                "actor", "SYSTEM",
                "module", "invoices",
                "recordId", "101"));
        when(jdbc.queryForList(contains("FROM public.audit_logs a"), eq("9"), eq(9L))).thenReturn(activity);

        List<Map<String, Object>> result = controller.customerActivity(9L);

        assertEquals(activity, result);
        verify(jdbc).queryForList(contains("WHERE i.customer_id = ?"), eq("9"), eq(9L));
    }
}
