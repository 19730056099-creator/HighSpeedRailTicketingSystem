package com.hsr.auth;

/** 当前登录用户（AuthInterceptor 解析 JWT 后注入 ThreadLocal） */
public final class UserContext {

    private static final ThreadLocal<JwtService.Claims> HOLDER = new ThreadLocal<>();

    private UserContext() {}

    public static void set(JwtService.Claims c) { HOLDER.set(c); }
    public static void clear() { HOLDER.remove(); }

    /** 未登录时返回 null */
    public static JwtService.Claims get() { return HOLDER.get(); }

    /** 必须已登录，否则抛 401 AUTH */
    public static JwtService.Claims requireLogin() {
        JwtService.Claims c = HOLDER.get();
        if (c == null) {
            throw com.hsr.common.ApiException.auth("登录已过期，请重新登录。");
        }
        return c;
    }

    /** 必须是管理员，否则 403 FORBIDDEN */
    public static JwtService.Claims requireAdmin() {
        JwtService.Claims c = requireLogin();
        if (!"admin".equals(c.role())) {
            throw com.hsr.common.ApiException.forbidden();
        }
        return c;
    }
}
