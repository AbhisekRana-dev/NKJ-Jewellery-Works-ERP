package com.nkj.billing.repo;

import com.nkj.billing.model.Customer;
import org.springframework.jdbc.core.BeanPropertyRowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class CustomerRepository {
    private static final BeanPropertyRowMapper<Customer> CUSTOMER_MAPPER =
            BeanPropertyRowMapper.newInstance(Customer.class);

    private final JdbcTemplate jdbc;
    private final com.nkj.billing.service.CustomerCodeGenerator customerCodeGenerator;

    public CustomerRepository(
            JdbcTemplate jdbc,
            com.nkj.billing.service.CustomerCodeGenerator customerCodeGenerator) {
        this.jdbc = jdbc;
        this.customerCodeGenerator = customerCodeGenerator;
    }

    /**
     * Serialize invoice/customer creation by normalized phone. Existing customers
     * are found before a new code is allocated, so saving another invoice for the
     * same phone does not consume a customer-facing ID.
     */
    public Customer upsertByNormalizedPhone(
            String name, String normalizedPhone, String email, String address) {
        jdbc.query(
                "SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
                rs -> null,
                normalizedPhone);

        java.util.List<Long> existingIds = jdbc.queryForList(
                "SELECT id FROM customers WHERE normalized_phone = ? ORDER BY id LIMIT 1 FOR UPDATE",
                Long.class,
                normalizedPhone);

        final Long id;
        if (!existingIds.isEmpty()) {
            id = existingIds.get(0);
            jdbc.update("""
                UPDATE customers
                   SET name = CASE
                         WHEN NULLIF(BTRIM(name), '') IS NULL
                         THEN COALESCE(NULLIF(BTRIM(?), ''), name)
                         ELSE name
                       END,
                       email = CASE
                         WHEN NULLIF(BTRIM(email), '') IS NULL
                         THEN COALESCE(NULLIF(BTRIM(?), ''), email)
                         ELSE email
                       END,
                       address = CASE
                         WHEN NULLIF(BTRIM(address), '') IS NULL
                         THEN COALESCE(NULLIF(BTRIM(?), ''), address)
                         ELSE address
                       END,
                       updated_at = NOW()
                 WHERE id = ?
                """,
                name, emptyToNull(email), emptyToNull(address), id);
        } else {
            String customerCode = customerCodeGenerator.nextCode();
            id = jdbc.queryForObject("""
                INSERT INTO customers(customer_code, name, phone, email, address)
                VALUES (?, ?, ?, ?, ?)
                RETURNING id
                """,
                Long.class,
                customerCode, name, normalizedPhone, emptyToNull(email), emptyToNull(address));
        }

        return jdbc.queryForObject("""
            SELECT id, customer_code, name, phone, normalized_phone, email, address,
                   notes, created_at, updated_at
              FROM customers
             WHERE id = ?
            """, CUSTOMER_MAPPER, id);
    }

    public boolean phoneBelongsToAnotherCustomer(String normalizedPhone, long customerId) {
        Boolean exists = jdbc.queryForObject("""
            SELECT EXISTS (
                SELECT 1 FROM customers
                 WHERE normalized_phone = ? AND id <> ?
            )
            """, Boolean.class, normalizedPhone, customerId);
        return Boolean.TRUE.equals(exists);
    }

    private String emptyToNull(String value) {
        return value == null || value.isBlank() ? null : value.trim();
    }
}