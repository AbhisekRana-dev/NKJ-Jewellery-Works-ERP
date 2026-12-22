package com.nkj.billing.controller;

import com.nkj.billing.service.ErpModuleService;
import com.nkj.billing.service.AuthService;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import javax.sql.DataSource;
import java.sql.Connection;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/admin")
public class ErpModuleController {
    private final ErpModuleService modules;
    private final AuthService auth;
    private final JdbcTemplate jdbc;
    private final DataSource dataSource;
    private final com.nkj.billing.service.SalesAccountingService salesAccounting;
    private final com.nkj.billing.service.CashFlowService cashFlow;

    public ErpModuleController(
            ErpModuleService modules,
            AuthService auth,
            JdbcTemplate jdbc,
            DataSource dataSource,
            com.nkj.billing.service.SalesAccountingService salesAccounting,
            com.nkj.billing.service.CashFlowService cashFlow) {
        this.modules = modules;
        this.auth = auth;
        this.jdbc = jdbc;
        this.dataSource = dataSource;
        this.salesAccounting = salesAccounting;
        this.cashFlow = cashFlow;
    }

    @GetMapping("/modules/{module}")
    public Object list(@PathVariable String module) { return modules.list(module); }

    /**
     * Customer dashboard data. Invoice counts are aggregated in PostgreSQL
     * by the immutable customer_id relationship; the full invoice register is
     * never loaded just to paint the customer table or KPI cards.
     */
    @GetMapping("/customers/overview")
    public Map<String,Object> customerOverview() {
        Map<String,Object> stats = jdbc.queryForMap("""
            SELECT
                (SELECT COUNT(*) FROM public.customers) AS "totalCustomers",
                (SELECT COUNT(*) FROM public.invoices) AS "totalInvoices",
                (SELECT COUNT(*) FROM (
                    SELECT customer_id
                      FROM public.invoices
                     WHERE customer_id IS NOT NULL
                     GROUP BY customer_id
                    HAVING COUNT(*) >= 2
                ) repeat_customers) AS "repeatCustomers",
                (SELECT COUNT(*)
                   FROM public.customers c
                  WHERE c.created_at >= (
                        date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
                        AT TIME ZONE 'Asia/Kolkata'
                    )
                    AND c.created_at < (
                        (date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata') + INTERVAL '1 month')
                        AT TIME ZONE 'Asia/Kolkata'
                    )
                ) AS "newThisMonth"
            """);

        List<Map<String,Object>> customers = jdbc.queryForList("""
            SELECT c.id,
                   c.customer_code AS "customerCode",
                   c.name,
                   c.phone,
                   c.address,
                   c.notes,
                   c.created_at AS "createdAt",
                   c.updated_at AS "updatedAt",
                   COALESCE(invoice_counts.total_invoices, 0) AS "totalInvoices",
                   (
                     COALESCE(invoice_counts.total_invoices, 0) = 0
                     AND NOT EXISTS (SELECT 1 FROM public.customer_ledger cl WHERE cl.customer_id = c.id)
                     AND NOT EXISTS (SELECT 1 FROM public.pre_booking_bills pb WHERE pb.customer_id = c.id)
                     AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.customer_id = c.id)
                   ) AS "canDelete"
              FROM public.customers c
              LEFT JOIN (
                    SELECT customer_id, COUNT(*) AS total_invoices
                      FROM public.invoices
                     WHERE customer_id IS NOT NULL
                     GROUP BY customer_id
              ) invoice_counts ON invoice_counts.customer_id = c.id
             ORDER BY c.id DESC
            """);

        Map<String,Object> response = new LinkedHashMap<>();
        response.put("stats", stats);
        response.put("customers", customers);
        return response;
    }

    /** Load invoices only after an owner selects a customer. */
    @GetMapping("/customers/{customerId}/invoices")
    public List<Map<String,Object>> customerInvoices(@PathVariable long customerId) {
        Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM public.customers WHERE id = ?)",
                Boolean.class, customerId);
        if (!Boolean.TRUE.equals(exists)) {
            throw new IllegalArgumentException("Customer not found.");
        }
        return jdbc.queryForList("""
            SELECT i.id,
                   i.invoice_no AS "invoiceNo",
                   i.invoice_date AS "invoiceDate",
                   i.grand_total AS amount,
                   COALESCE(payment_totals.total_paid, 0) AS "amountPaid",
                   GREATEST(i.grand_total - COALESCE(payment_totals.total_paid, 0), 0) AS "amountDue",
                   CASE
                     WHEN GREATEST(i.grand_total - COALESCE(payment_totals.total_paid, 0), 0) <= 0 THEN 'PAID'
                     WHEN COALESCE(payment_totals.total_paid, 0) > 0 THEN 'PARTIAL'
                     ELSE 'UNPAID'
                   END AS status
              FROM public.invoices i
              LEFT JOIN (
                    SELECT p.invoice_id, SUM(p.amount) AS total_paid
                      FROM public.payments p
                      JOIN public.invoices linked_invoice ON linked_invoice.id = p.invoice_id
                     WHERE linked_invoice.customer_id = ?
                     GROUP BY p.invoice_id
              ) payment_totals ON payment_totals.invoice_id = i.id
             WHERE i.customer_id = ?
             ORDER BY i.invoice_date DESC, i.created_at DESC, i.id DESC
            """, customerId, customerId);
    }

    /** Activity is assembled only from real audit rows and linked invoice creation timestamps. */
    @GetMapping("/customers/{customerId}/activity")
    public List<Map<String,Object>> customerActivity(@PathVariable long customerId) {
        Boolean exists = jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM public.customers WHERE id = ?)",
                Boolean.class, customerId);
        if (!Boolean.TRUE.equals(exists)) {
            throw new IllegalArgumentException("Customer not found.");
        }
        return jdbc.queryForList("""
            SELECT activity.action,
                   activity.actor,
                   activity.module,
                   activity."recordId",
                   activity."occurredAt",
                   activity."previousValue",
                   activity."newValue"
              FROM (
                    SELECT a.action,
                           a.actor_identity AS actor,
                           a.module,
                           a.record_id AS "recordId",
                           a.occurred_at AS "occurredAt",
                           a.previous_value AS "previousValue",
                           a.new_value AS "newValue"
                      FROM public.audit_logs a
                     WHERE LOWER(a.module) = 'customers'
                       AND a.record_id = CAST(? AS TEXT)
                    UNION ALL
                    SELECT 'INVOICE_CREATED' AS action,
                           'SYSTEM' AS actor,
                           'invoices' AS module,
                           CAST(i.id AS TEXT) AS "recordId",
                           i.created_at AS "occurredAt",
                           NULL::jsonb AS "previousValue",
                           jsonb_build_object(
                               'invoiceNo', i.invoice_no,
                               'amount', i.grand_total
                           ) AS "newValue"
                      FROM public.invoices i
                     WHERE i.customer_id = ?
              ) activity
             ORDER BY activity."occurredAt" DESC
             LIMIT 50
            """, String.valueOf(customerId), customerId);
    }

    @GetMapping("/attendance/dashboard")
    public Map<String,Object> attendanceDashboard(
            @RequestParam int year,
            @RequestParam int month) {
        return modules.attendanceDashboard(year, month);
    }

    @GetMapping("/attendance/leave-check")
    public Map<String,Object> checkAttendanceLeave(
            @RequestParam long staffId,
            @RequestParam String date) {
        return modules.checkAttendanceLeave(staffId, date);
    }

    @GetMapping("/modules/staff/{staffId}/notes")
    public Object listStaffNotes(@PathVariable long staffId) {
        return modules.listStaffNotes(staffId);
    }

    @DeleteMapping("/modules/staff/{staffId}/notes/{noteId}")
    public Map<String,Object> deleteStaffNote(
            @PathVariable long staffId,
            @PathVariable long noteId,
            jakarta.servlet.http.HttpServletRequest request) {
        return modules.deleteStaffNote(staffId, noteId, request.getRemoteAddr());
    }

    @GetMapping("/installments/accounts")
    public Object installmentAccounts() {
        return modules.installmentAccounts();
    }

    @GetMapping("/installments/eligible-invoices")
    public Object eligibleInstallmentInvoices(
            @RequestParam(name = "search", required = false) String search) {
        return modules.eligibleInstallmentInvoices(search);
    }

    @PostMapping("/installments/plans")
    public Map<String,Object> createInstallmentPlan(
            @RequestBody Map<String,Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            jakarta.servlet.http.HttpServletRequest request) throws Exception {
        return modules.createInstallmentPlan(body, idempotencyKey, request.getRemoteAddr());
    }

    @GetMapping("/installments/plans/{accountId}")
    public Map<String,Object> installmentPlanDetails(@PathVariable long accountId) {
        return modules.getInstallmentPlanDetails(accountId);
    }

    @PostMapping("/installments/payments")
    public Map<String,Object> collectInstallmentPayment(
            @RequestBody Map<String,Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            @RequestHeader("X-Admin-Password") String adminPassword,
            jakarta.servlet.http.HttpServletRequest request) throws Exception {
        return modules.collectInstallmentPayment(body, idempotencyKey, adminPassword, request.getRemoteAddr());
    }

    @PutMapping("/installments/schedules/{installmentId}/due-date")
    public Map<String,Object> updateInstallmentDueDate(
            @PathVariable long installmentId,
            @RequestBody Map<String,Object> body,
            jakarta.servlet.http.HttpServletRequest request) {
        return modules.updateInstallmentDueDate(installmentId, body.get("dueDate"), request.getRemoteAddr());
    }

    @PostMapping("/installments/payments/{paymentId}/reverse")
    public Map<String,Object> reverseInstallmentPayment(
            @PathVariable long paymentId,
            @RequestBody Map<String,Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            jakarta.servlet.http.HttpServletRequest request) throws Exception {
        return modules.reverseInstallmentPayment(paymentId, body, idempotencyKey, request.getRemoteAddr());
    }

    @GetMapping("/transactions")
    public Object transactions(
            @RequestParam(name = "direction", required = false) String direction,
            @RequestParam(name = "search", required = false) String search) {
        return cashFlow.list(direction, search);
    }

    @GetMapping("/transactions/summary")
    public Map<String,Object> transactionSummary() {
        return cashFlow.summary();
    }

    @GetMapping("/transactions/refundable")
    public Object refundableTransactions() {
        return cashFlow.refundableTransactions();
    }

    @PostMapping("/transactions/refunds")
    public Map<String,Object> createRefund(
            @RequestBody Map<String,Object> body,
            @RequestHeader("Idempotency-Key") String idempotencyKey,
            jakarta.servlet.http.HttpServletRequest request) {
        return cashFlow.createRefund(body, idempotencyKey, request.getRemoteAddr());
    }

    @PostMapping("/modules/{module}")
    public Map<String,Object> create(@PathVariable String module, @RequestBody Map<String,Object> body,
                                     @RequestHeader(value = "Idempotency-Key", required = false) String idempotencyKey,
                                     jakarta.servlet.http.HttpServletRequest request) {
        return modules.create(module, body, request.getRemoteAddr(), idempotencyKey);
    }

    @PutMapping("/modules/{module}/{id}")
    public Map<String,Object> update(@PathVariable String module, @PathVariable long id, @RequestBody Map<String,Object> body,
                                     jakarta.servlet.http.HttpServletRequest request) {
        return modules.update(module, id, body, request.getRemoteAddr());
    }

    @DeleteMapping("/modules/{module}/{id}")
    public Map<String,Object> delete(@PathVariable String module, @PathVariable long id,
                                     jakarta.servlet.http.HttpServletRequest request) {
        return modules.delete(module, id, request.getRemoteAddr());
    }

    @PostMapping("/audit-logs/permanent-delete")
    public Map<String,Object> permanentlyDeleteAuditLogs(
            @RequestBody Map<String, List<Long>> body,
            @RequestHeader(value = "X-Admin-Password", required = false) String adminPassword,
            jakarta.servlet.http.HttpServletRequest request) {
        auth.verifyAdminPasswordForAuditDeletion(adminPassword, request.getRemoteAddr());
        return modules.permanentlyDeleteAuditLogs(body == null ? null : body.get("ids"));
    }

    @DeleteMapping("/audit-logs/{id}")
    public Map<String,Object> deleteAuditLog(
            @PathVariable long id,
            @RequestHeader(value = "X-Admin-Password", required = false) String adminPassword,
            jakarta.servlet.http.HttpServletRequest request) {
        auth.verifyAdminPasswordForAuditDeletion(adminPassword, request.getRemoteAddr());
        return modules.permanentlyDeleteAuditLogs(List.of(id));
    }

    @GetMapping("/reports/summary")
    public Map<String,Object> reportSummary() {
        Map<String,Object> result = new LinkedHashMap<>();
        result.put("todaySales", salesAccounting.todaySales());
        result.put("monthSales", salesAccounting.monthSales());
        result.put("totalSales", salesAccounting.totalSales());
        result.put("todayExpenses", jdbc.queryForObject("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE expense_date=CURRENT_DATE", BigDecimal.class));
        result.put("monthExpenses", jdbc.queryForObject("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE date_trunc('month', expense_date)=date_trunc('month', CURRENT_DATE)", BigDecimal.class));
        result.put("totalExpenses", jdbc.queryForObject("SELECT COALESCE(SUM(amount),0) FROM expenses", BigDecimal.class));
        result.put("invoiceCount", jdbc.queryForObject("SELECT COUNT(*) FROM invoices", Long.class));
        result.put("customerCount", jdbc.queryForObject("SELECT COUNT(*) FROM customers", Long.class));
        result.put("staffCount", jdbc.queryForObject("SELECT COUNT(*) FROM staff WHERE status='ACTIVE'", Long.class));
        result.put("presentToday", jdbc.queryForObject("SELECT COUNT(*) FROM staff_attendance WHERE attendance_date=CURRENT_DATE AND status='PRESENT'", Long.class));
        result.put("absentToday", jdbc.queryForObject("SELECT COUNT(*) FROM staff_attendance WHERE attendance_date=CURRENT_DATE AND status='ABSENT'", Long.class));
        result.put("openBookings", jdbc.queryForObject("""
            SELECT COUNT(*) FROM pre_booking_bills b
             WHERE b.status IN ('OPEN','IN_PROGRESS')
            """, Long.class));
        result.put("monthlySalaryExpense", jdbc.queryForObject("SELECT COALESCE(SUM(net_salary),0) FROM staff_salary WHERE payroll_month=to_char(CURRENT_DATE,'YYYY-MM')", BigDecimal.class));
        result.put("pendingSalary", jdbc.queryForObject("SELECT COALESCE(SUM(remaining_salary),0) FROM staff_salary WHERE payment_status<>'PAID'", BigDecimal.class));
        result.put("goldStockQuantity", jdbc.queryForObject("SELECT COALESCE(SUM(stock_quantity),0) FROM products WHERE UPPER(COALESCE(metal_type,''))='GOLD'", BigDecimal.class));
        result.put("silverStockQuantity", jdbc.queryForObject("SELECT COALESCE(SUM(stock_quantity),0) FROM products WHERE UPPER(COALESCE(metal_type,''))='SILVER'", BigDecimal.class));
        result.put("lowStockCount", jdbc.queryForObject("SELECT COUNT(*) FROM products WHERE stock_quantity>0 AND stock_quantity<=2 AND status='IN_STOCK'", Long.class));
        result.put("supplierOutstanding", jdbc.queryForObject("SELECT COALESCE(SUM(balance),0) FROM purchases", BigDecimal.class));
        result.put("bookingOutstanding", jdbc.queryForObject("""
            SELECT COALESCE(SUM(b.remaining_amount),0) FROM pre_booking_bills b
             WHERE b.status IN ('OPEN','IN_PROGRESS')
            """, BigDecimal.class));
        // This is deliberately labelled operating result, not net profit: purchases/COGS are not yet reconciled.
        result.put("operatingResultBeforeCogs", ((BigDecimal) result.get("monthSales")).subtract((BigDecimal) result.get("monthExpenses")));
        return result;
    }

    @GetMapping("/database/status")
    public Map<String,Object> databaseStatus() throws Exception {
        try (Connection c = dataSource.getConnection()) {
            var md = c.getMetaData();
            Map<String,Object> result = new LinkedHashMap<>();
            result.put("connected", true); result.put("database", c.getCatalog()); result.put("product", md.getDatabaseProductName());
            result.put("version", md.getDatabaseProductVersion());
            result.put("tableCount", jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'", Long.class));
            result.put("size", jdbc.queryForObject("SELECT pg_size_pretty(pg_database_size(current_database()))", String.class));
            result.put("lastBackup", "Not configured");
            return result;
        }
    }
}
