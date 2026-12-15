package com.hsr.auth;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.lang.NonNull;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

/**
 * 鉴权拦截器：
 * - 放行公开接口（/api/health、/api/auth/**、查票/车次/座位图）
 * - 其余接口要求有效 JWT；/api/admin/** 额外要求 admin 角色
 * 角色越权返回 403 FORBIDDEN，未登录/过期返回 401 AUTH（前端约定码）。
 */
@Component
public class AuthInterceptor implements HandlerInterceptor {

    private final JwtService jwt;

    public AuthInterceptor(JwtService jwt) {
        this.jwt = jwt;
    }

    @Override
    public boolean preHandle(@NonNull HttpServletRequest request,
                             @NonNull HttpServletResponse response,
                             @NonNull Object handler) throws Exception {
        String path = request.getRequestURI();

        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;   // CORS 预检放行（带 Authorization 的跨域 fetch 会先发 OPTIONS）
        }
        // 公开接口白名单（查票/车次详情/座位图按 12306 口径开放，登录后才可下单）
        if (path.startsWith("/api/health") || path.startsWith("/api/auth/")) {
            return true;
        }
        if ("GET".equalsIgnoreCase(request.getMethod())
                && (path.startsWith("/api/trains"))) {
            return true;
        }

        String header = request.getHeader("Authorization");
        String token = null;
        if (header != null && header.startsWith("Bearer ")) {
            token = header.substring(7);
        }
        JwtService.Claims claims = token == null ? null : jwt.parse(token);
        if (claims == null) {
            response.setStatus(401);
            response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write(
                    "{\"code\":\"AUTH\",\"message\":\"登录已过期，请重新登录。\"}");
            return false;
        }
        UserContext.set(claims);

        if (path.startsWith("/api/admin") && !"admin".equals(claims.role())) {
            response.setStatus(403);
            response.setContentType("application/json;charset=UTF-8");
            response.getWriter().write(
                    "{\"code\":\"FORBIDDEN\",\"message\":\"没有权限执行该操作，请用管理员账号登录。\"}");
            UserContext.clear();
            return false;
        }
        return true;
    }

    @Override
    public void afterCompletion(@NonNull HttpServletRequest request,
                                @NonNull HttpServletResponse response,
                                @NonNull Object handler, Exception ex) {
        UserContext.clear();
    }
}
