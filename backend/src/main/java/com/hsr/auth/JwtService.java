package com.hsr.auth;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.Date;

/**
 * JWT 登录态：登录签发，请求头 Authorization: Bearer <token> 携带。
 * token 内写 username + role + userId；每个接口由 AuthInterceptor 再验一遍（不依赖前端路由）。
 */
@Component
public class JwtService {

    /** application.yml 硬编码默认值与 .env.example 模板值：命中即拒启（ENV-02 安全提醒，防伪造 token） */
    private static final String DEFAULT_SECRET = "hsr-demo-secret-please-change-me-32chars!";
    private static final String TEMPLATE_SECRET = "请改成你自己的随机长字符串不少于32字符";

    private final SecretKey key;
    private final long ttlMs;

    public JwtService(@Value("${app.jwt-secret}") String secret,
                      @Value("${app.jwt-ttl-hours:24}") long ttlHours) {
        if (secret == null || secret.isBlank()
                || DEFAULT_SECRET.equals(secret) || TEMPLATE_SECRET.equals(secret)) {
            throw new IllegalStateException(
                    "JWT_SECRET 未配置或仍是默认/模板值，拒绝启动。请在 backend/.env 设置自己的随机密钥"
                    + "（≥32 字符，可用 openssl rand -hex 32 生成）后重启。");
        }
        byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
        // 不足 32 字节时补齐（HMAC-SHA256 要求），避免启动即失败
        if (bytes.length < 32) {
            byte[] padded = new byte[32];
            System.arraycopy(bytes, 0, padded, 0, bytes.length);
            bytes = padded;
        }
        this.key = Keys.hmacShaKeyFor(bytes);
        this.ttlMs = ttlHours * 3600_000L;
    }

    public record Claims(String username, String name, String role, Long userId) {}

    public String issue(Long userId, String username, String name, String role) {
        Date now = new Date();
        return Jwts.builder()
                .subject(username)
                .claim("name", name)
                .claim("role", role)
                .claim("uid", userId)
                .issuedAt(now)
                .expiration(new Date(now.getTime() + ttlMs))
                .signWith(key)
                .compact();
    }

    /** 解析并校验；无效/过期返回 null（调用方据此返回 401 AUTH） */
    public Claims parse(String token) {
        try {
            io.jsonwebtoken.Claims c = Jwts.parser().verifyWith(key).build()
                    .parseSignedClaims(token).getPayload();
            return new Claims(c.getSubject(),
                    c.get("name", String.class),
                    c.get("role", String.class),
                    c.get("uid", Long.class));
        } catch (Exception e) {
            return null;
        }
    }
}
