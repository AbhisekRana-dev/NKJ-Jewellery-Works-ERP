package com.nkj.billing.controller;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;

import com.nkj.billing.service.AuthService;
import com.nkj.billing.service.JewelleryDesignImageStorageService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

class JewelleryDesignControllerCategoryCreateTest {
    private JdbcTemplate jdbc;
    private JewelleryDesignController controller;

    @BeforeEach
    void setUp() {
        jdbc = mock(JdbcTemplate.class);
        controller = new JewelleryDesignController(
                jdbc,
                mock(JewelleryDesignImageStorageService.class),
                mock(AuthService.class),
                "",
                false
        );
    }

    @Test
    void reactivatesInactiveCategoryUsingItsOriginalIdAndKeepsLinkedDesigns() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of(Map.of(
                        "id", 2L,
                        "subcategoryName", "Necklace Sets",
                        "isActive", false
                )))
                .thenReturn(List.of(Map.of(
                        "id", 2L,
                        "metalType", "GOLD",
                        "subcategoryName", "Necklace Sets",
                        "slug", "necklace-sets",
                        "displayOrder", 2,
                        "isActive", true,
                        "activeDesignCount", 25L,
                        "totalDesignCount", 25L
                )));

        Map<String, Object> result = controller.createCategory(Map.of(
                "metalType", "GOLD",
                "subcategoryName", "Necklace Sets",
                "displayOrder", 2
        ));

        assertEquals(2L, ((Number) result.get("id")).longValue());
        assertEquals(true, result.get("reactivated"));
        assertEquals(25L, ((Number) result.get("totalDesignCount")).longValue());
        verify(jdbc).update(contains("UPDATE public.jewellery_design_categories"), any(Object[].class));
        verify(jdbc, never()).update(contains("DELETE"), any(Object[].class));
    }

    @Test
    void rejectsDuplicateWhenCategoryIsAlreadyActive() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of(Map.of(
                        "id", 2L,
                        "subcategoryName", "Necklace Sets",
                        "isActive", true
                )));

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () ->
                controller.createCategory(Map.of(
                        "metalType", "GOLD",
                        "subcategoryName", "Necklace Sets",
                        "displayOrder", 3
                )));

        assertTrue(error.getMessage().contains("already exists"));
        assertTrue(error.getMessage().contains("Necklace Sets"));
        verify(jdbc, never()).update(anyString(), any(Object[].class));
    }

    @Test
    void insertsNewCategoryWhenNoExistingSlugMatches() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of())
                .thenReturn(List.of(Map.of("id", 101L)))
                .thenReturn(List.of(Map.of(
                        "id", 101L,
                        "metalType", "GOLD",
                        "subcategoryName", "Antique Necklaces",
                        "slug", "antique-necklaces",
                        "displayOrder", 30,
                        "isActive", true,
                        "activeDesignCount", 0L,
                        "totalDesignCount", 0L
                )));

        Map<String, Object> result = controller.createCategory(Map.of(
                "metalType", "GOLD",
                "subcategoryName", "Antique Necklaces",
                "displayOrder", 30
        ));

        assertEquals(101L, ((Number) result.get("id")).longValue());
        assertFalse(Boolean.TRUE.equals(result.get("reactivated")));
        verify(jdbc).queryForList(contains("ON CONFLICT (metal_type, slug) DO NOTHING"), any(Object[].class));
    }

    @Test
    void handlesConcurrentCreateRaceWithoutExposingConstraintError() {
        when(jdbc.queryForList(anyString(), any(Object[].class)))
                .thenReturn(List.of())
                .thenReturn(List.of())
                .thenReturn(List.of(Map.of(
                        "id", 2L,
                        "subcategoryName", "Necklace Sets",
                        "isActive", true
                )));

        IllegalArgumentException error = assertThrows(IllegalArgumentException.class, () ->
                controller.createCategory(Map.of(
                        "metalType", "GOLD",
                        "subcategoryName", "Necklace Sets",
                        "displayOrder", 3
                )));

        assertTrue(error.getMessage().contains("already exists"));
        assertFalse(error.getMessage().contains("uq_jewellery_design_category"));
    }
}
