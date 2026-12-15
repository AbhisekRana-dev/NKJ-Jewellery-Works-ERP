package com.nkj.billing.config;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

import org.springframework.stereotype.Component;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.servlet.HandlerInterceptor;

import com.nkj.billing.service.AuthService;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

@Component
public class AuthInterceptor implements HandlerInterceptor {

    private final AuthService auth;

    @Value("${nkj.auth.api-token-enabled:false}")
    private boolean apiTokenEndpointEnabled;

    public AuthInterceptor(AuthService auth) {
        this.auth = auth;
    }

    @Override
    public boolean preHandle(
            HttpServletRequest req,
            HttpServletResponse res,
            Object handler
    ) throws Exception {

        if ("OPTIONS".equalsIgnoreCase(req.getMethod())) return true;

        String requestPath = req.getRequestURI();
        String contextPath = req.getContextPath();
        if (contextPath != null && !contextPath.isEmpty() && requestPath.startsWith(contextPath)) {
            requestPath = requestPath.substring(contextPath.length());
        }

        // Public jewellery gallery: only active catalogue data is exposed by its controller.
        if ("GET".equalsIgnoreCase(req.getMethod())
                && ("/api/designs".equals(requestPath)
                || "/api/designs/categories".equals(requestPath)
                || requestPath.startsWith("/api/designs/"))) {
            return true;
        }

        // Short-lived QR upload capabilities are validated by their dedicated controller.
        String qrTokenRoute = "/api/mobile-design-upload/[A-Za-z0-9_-]{40,100}";
        if (requestPath.matches(qrTokenRoute) && "GET".equalsIgnoreCase(req.getMethod())) return true;
        if ((requestPath.matches(qrTokenRoute + "/design-id")
                || requestPath.matches(qrTokenRoute + "/design"))
                && "POST".equalsIgnoreCase(req.getMethod())) return true;

        // These narrowly scoped public invoice endpoints use one-time invoice PIN tickets.
        if (("GET".equalsIgnoreCase(req.getMethod()) && "/api/invoices/date-support".equals(requestPath))
                || ("POST".equalsIgnoreCase(req.getMethod())
                && ("/api/invoices".equals(requestPath)
                || "/api/invoices/verify-pin".equals(requestPath)
                || "/api/invoices/consume-print-ticket".equals(requestPath)))) {
            return true;
        }

        String authorization = req.getHeader("Authorization");
        boolean bearerAuth = apiTokenEndpointEnabled && authorization != null && authorization.startsWith("Bearer ");
        String token = bearerAuth ? authorization.substring(7) : cookieValue(req, "nkj_session");

        if (auth.valid(token)) {
            // Bearer credentials are explicit headers and are not automatically sent by browsers.
            // Cookie-authenticated writes require a double-submit CSRF token.
            if (!bearerAuth && !isSafeMethod(req.getMethod()) && !csrfMatches(req)) {
                res.setStatus(HttpServletResponse.SC_FORBIDDEN);
                res.setContentType("application/json");
                res.getWriter().write("{\"message\":\"Request verification failed. Refresh the page and try again.\"}");
                return false;
            }
            return true;
        }

        // The manual-rate grant only authorizes this exact endpoint and expires quickly.
        if ("PUT".equalsIgnoreCase(req.getMethod()) && "/api/admin/rates/board".equals(requestPath)) {
            String editToken = req.getHeader("X-NKJ-Rate-Edit-Token");
            if (editToken != null && !editToken.isBlank()) {
                if (auth.validRateBoardEditGrant(editToken, req.getRemoteAddr())) return true;
                res.setStatus(HttpServletResponse.SC_FORBIDDEN);
                res.setContentType("application/json");
                res.getWriter().write("{\"message\":\"Rate edit authorization expired. Verify the administrator password again.\"}");
                return false;
            }
        }

        boolean idleExpired = auth.wasIdleExpired(token);
        res.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
        res.setContentType("application/json");
        res.getWriter().write(idleExpired
                ? "{\"message\":\"Your session expired due to inactivity. Please log in again.\",\"reason\":\"inactivity\"}"
                : "{\"message\":\"Administrator login required\",\"reason\":\"expired\"}");
        return false;
    }

    private boolean isSafeMethod(String method) {
        return "GET".equalsIgnoreCase(method) || "HEAD".equalsIgnoreCase(method)
                || "OPTIONS".equalsIgnoreCase(method);
    }

    private boolean csrfMatches(HttpServletRequest request) {
        String cookieToken = cookieValue(request, "nkj_csrf");
        String headerToken = request.getHeader("X-NKJ-CSRF");
        if (cookieToken.isBlank() || headerToken == null || headerToken.isBlank()) return false;
        return MessageDigest.isEqual(
                cookieToken.getBytes(StandardCharsets.UTF_8),
                headerToken.getBytes(StandardCharsets.UTF_8));
    }

    private String cookieValue(HttpServletRequest request, String name) {
        Cookie[] cookies = request.getCookies();
        if (cookies == null) return "";
        for (Cookie cookie : cookies) {
            if (name.equals(cookie.getName())) return cookie.getValue();
        }
        return "";
    }
}
