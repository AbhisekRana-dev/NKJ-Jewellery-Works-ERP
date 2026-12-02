package com.nkj.billing.controller;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;

import com.nkj.billing.service.AuthService;
import com.nkj.billing.service.JewelleryDesignImageStorageService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class JewelleryDesignControllerCategoryPasswordTest {
    private static final long CATEGORY_ID = 12L;

    private JdbcTemplate jdbc;
    private AuthService auth;
    private JewelleryDesignController controller;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        auth = mock(AuthService.class);
        controller = new JewelleryDesignController(
                jdbc,
                mock(JewelleryDesignImageStorageService.class),
                auth,
                "",
                false
        );
    }

    @Test
    void rejectsSubcategoryRemovalWhenAdminPasswordIsIncorrect() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of(activeCategory()));
        doThrow(new IllegalArgumentException("Incorrect administrator password."))
                .when(auth).verifyAdminPassword("wrong-password");

        assertThrows(IllegalArgumentException.class, () -> controller.updateCategory(
                CATEGORY_ID,
                Map.of("isActive", false, "adminPassword", "wrong-password")
        ));

        verify(auth).verifyAdminPassword("wrong-password");
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void acceptsSubcategoryRemovalOnlyAfterAdminPasswordVerification() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of(activeCategory()));

        controller.updateCategory(
                CATEGORY_ID,
                Map.of("isActive", false, "adminPassword", "correct-password")
        );

        verify(auth).verifyAdminPassword("correct-password");
        verify(jdbc).update(anyString(), any(Object[].class));
    }

    @Test
    void renamingAnActiveSubcategoryDoesNotAskForAdminPassword() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of(activeCategory()));

        controller.updateCategory(
                CATEGORY_ID,
                Map.of("subcategoryName", "Antique Necklaces")
        );

        verifyNoInteractions(auth);
        verify(jdbc).update(anyString(), any(Object[].class));
    }

    private Map<String, Object> activeCategory() {
        return Map.of(
                "id", CATEGORY_ID,
                "metalType", "GOLD",
                "subcategoryName", "Necklaces",
                "slug", "necklaces",
                "displayOrder", 1,
                "isActive", true,
                "activeDesignCount", 25,
                "totalDesignCount", 25
        );
    }
}
