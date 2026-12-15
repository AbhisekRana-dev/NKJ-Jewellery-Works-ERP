package com.nkj.billing.controller;

import java.security.SecureRandom;
import java.util.Base64;
import java.util.Map;
import java.time.Duration;

import jakarta.servlet.http.Cookie;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.jdbc.core.JdbcTemplate;

import com.nkj.billing.service.AuthService;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Duration SESSION_COOKIE_TTL = Duration.ofHours(15);

    private final AuthService auth;
    private final JdbcTemplate jdbc;

    @Value("${nkj.auth.cookie-secure:true}")
    private boolean secureCookies;

    @Value("${nkj.auth.api-token-enabled:false}")
    private boolean apiTokenEndpointEnabled;

    public AuthController(AuthService auth, JdbcTemplate jdbc) {
        this.auth = auth;
        this.jdbc = jdbc;
    }

    record Login(String username, String password) {}
    record Verify(String challengeId, String code) {}
    record SessionManagerUnlock(String password) {}
    record RateBoardUnlock(String password) {}
    record SetupEmailStart(String username, String password) {}
    record SetupEmailVerify(String challengeId, String code) {}

    @PostMapping("/rate-board/unlock")
    public Map<String,Object> unlockRateBoard(@RequestBody RateBoardUnlock body, HttpServletRequest request) {
        String editToken = auth.unlockRateBoard(body.password(), request.getRemoteAddr());
        return Map.of("editToken", editToken, "expiresInSeconds", 300);
    }

    @PostMapping("/login")
    public Map<String,Object> login(@RequestBody Login x) {
        return Map.of("challengeId", auth.login(x.username(), x.password()), "requiresTotp", true);
    }

    @PostMapping("/verify")
    public ResponseEntity<Map<String,Object>> verify(@RequestBody Verify x, HttpServletRequest request) {
        String token = auth.verify(x.challengeId(), x.code(),
                request.getHeader("User-Agent"), clientIp(request));
        String csrf = newCsrfToken();
        ResponseCookie sessionCookie = ResponseCookie.from("nkj_session", token)
                .httpOnly(true).secure(secureCookies).sameSite("Lax")
                .path("/api").maxAge(SESSION_COOKIE_TTL).build();
        ResponseCookie csrfCookie = ResponseCookie.from("nkj_csrf", csrf)
                .httpOnly(false).secure(secureCookies).sameSite("Strict")
                .path("/").maxAge(SESSION_COOKIE_TTL).build();
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, sessionCookie.toString(), csrfCookie.toString())
                .body(Map.of("username", auth.getUsername()));
    }

    /**
     * Explicit token response for trusted server-side automation and API clients.
     * Browser applications must use /verify, which only sets an HttpOnly cookie.
     */
    @PostMapping("/verify-token")
    public Map<String,Object> verifyToken(@RequestBody Verify x, HttpServletRequest request) {
        if (!apiTokenEndpointEnabled) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Token-based API login is disabled.");
        }
        String token = auth.verify(x.challengeId(), x.code(),
                request.getHeader("User-Agent"), clientIp(request));
        return Map.of("token", token, "username", auth.getUsername());
    }

    @PostMapping("/activity")
    public ResponseEntity<Map<String,Object>> recordActivity(HttpServletRequest request) {
        String token = ownerToken(request);
        if (!auth.recordActivity(token)) {
            boolean idleExpired = auth.wasIdleExpired(token);
            String message = idleExpired
                    ? "Your session expired due to inactivity. Please log in again."
                    : "Your session expired. Please log in again.";
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", message, "reason", idleExpired ? "inactivity" : "expired"));
        }
        return ResponseEntity.ok(Map.of("active", true, "lastActivityAt", auth.getLastActivityAt(token)));
    }

    @PostMapping("/logout")
    public ResponseEntity<Map<String,Object>> logout(HttpServletRequest request) {
        String token = ownerToken(request);
        if (!token.isBlank() && auth.valid(token)) {
            // A QR capability must not remain usable after the owner explicitly signs out.
            jdbc.update("""
                UPDATE public.jewellery_design_upload_sessions
                   SET revoked_at=NOW()
                 WHERE created_by=?
                   AND consumed_at IS NULL
                   AND revoked_at IS NULL
                   AND expires_at > NOW()
                """, auth.getUsername());
        }
        auth.logout(token);
        ResponseCookie clearSession = ResponseCookie.from("nkj_session", "")
                .httpOnly(true).secure(secureCookies).sameSite("Lax")
                .path("/api").maxAge(Duration.ZERO).build();
        ResponseCookie clearCsrf = ResponseCookie.from("nkj_csrf", "")
                .httpOnly(false).secure(secureCookies).sameSite("Strict")
                .path("/").maxAge(Duration.ZERO).build();
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, clearSession.toString(), clearCsrf.toString())
                .body(Map.of("success", true));
    }

    @GetMapping("/sessions/summary")
    public Map<String,Object> sessionSummary(HttpServletRequest request) {
        return auth.sessionSummary(ownerToken(request));
    }

    @PostMapping("/sessions/unlock")
    public Map<String,Object> unlockSessionManagement(
            @RequestBody SessionManagerUnlock body,
            HttpServletRequest request) {
        // The direct peer address is used for the attempt limiter; forwarded headers are metadata only.
        String managerToken = auth.unlockSessionManager(ownerToken(request), body.password(), request.getRemoteAddr());
        return Map.of("managerToken", managerToken, "expiresInSeconds", 300);
    }

    @GetMapping("/sessions")
    public Map<String,Object> loginHistory(
            @RequestHeader(value="X-Owner-Session-Manager", required=false) String managerToken,
            HttpServletRequest request) {
        return Map.of("sessions", auth.listLoginHistory(ownerToken(request), managerToken));
    }

    @PostMapping("/sessions/{sessionId}/logout")
    public Map<String,Object> logoutLoginSession(
            @RequestHeader(value="X-Owner-Session-Manager", required=false) String managerToken,
            @PathVariable String sessionId,
            HttpServletRequest request) {
        boolean current = auth.logoutLoginSession(ownerToken(request), managerToken, sessionId);
        revokePendingQrUploads();
        if (current) return Map.of("success", true, "currentSession", true);
        return Map.of("success", true, "currentSession", false);
    }

    @DeleteMapping("/sessions/{sessionId}")
    public Map<String,Object> deleteLoginHistoryEntry(
            @RequestHeader(value="X-Owner-Session-Manager", required=false) String managerToken,
            @PathVariable String sessionId,
            HttpServletRequest request) {
        auth.deleteLoginHistoryEntry(ownerToken(request), managerToken, sessionId);
        return Map.of("success", true, "deleted", true);
    }

    @PostMapping("/sessions/logout-others")
    public Map<String,Object> logoutOtherSessions(HttpServletRequest request) {
        int loggedOut = auth.logoutOtherLoginSessions(
                ownerToken(request), request.getHeader("X-Owner-Session-Manager"));
        revokePendingQrUploads();
        return Map.of("success", true, "loggedOutCount", loggedOut);
    }

    private String ownerToken(HttpServletRequest request) {
        String authorization = request.getHeader("Authorization");
        if (apiTokenEndpointEnabled && authorization != null && authorization.startsWith("Bearer ")) {
            return authorization.substring(7);
        }
        Cookie[] cookies = request.getCookies();
        if (cookies != null) {
            for (Cookie cookie : cookies) {
                if ("nkj_session".equals(cookie.getName())) return cookie.getValue();
            }
        }
        return "";
    }

    private String newCsrfToken() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private String clientIp(HttpServletRequest request) {
        String forwarded = request.getHeader("X-Forwarded-For");
        if (forwarded != null && !forwarded.isBlank()) return forwarded.split(",")[0].trim();
        return request.getRemoteAddr();
    }

    private void revokePendingQrUploads() {
        jdbc.update("""
            UPDATE public.jewellery_design_upload_sessions
               SET revoked_at=NOW()
             WHERE created_by=?
               AND consumed_at IS NULL
               AND revoked_at IS NULL
               AND expires_at > NOW()
            """, auth.getUsername());
    }

    /** Password verification only starts the email OTP challenge; it does not create a session. */
    @GetMapping("/session")
    public ResponseEntity<Map<String,Object>> session(HttpServletRequest request) {
        String token = ownerToken(request);
        if (!auth.valid(token)) {
            boolean idleExpired = auth.wasIdleExpired(token);
            String message = idleExpired
                    ? "Your session expired due to inactivity. Please log in again."
                    : "Your session expired. Please log in again.";
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                    .body(Map.of("message", message, "reason", idleExpired ? "inactivity" : "expired"));
        }
        return ResponseEntity.ok(Map.of(
                "username", auth.getUsername(),
                "lastActivityAt", auth.getLastActivityAt(token)));
    }

    @PostMapping("/setup-email/start")
    public Map<String,String> startSetupEmail(@RequestBody SetupEmailStart x) {
        return auth.sendSetupEmailOtp(x.username(), x.password());
    }

    @PostMapping("/setup-email/verify")
    public Map<String,String> verifySetupEmail(@RequestBody SetupEmailVerify x) {
        return Map.of("setupToken", auth.verifySetupEmailOtp(x.challengeId(), x.code()));
    }

    @GetMapping("/setup-uri")
    public Map<String,String> setup(@RequestHeader(value="X-Setup-Token", required=false) String token) {
        return Map.of("otpauthUri", auth.setupUri(token));
    }
}
