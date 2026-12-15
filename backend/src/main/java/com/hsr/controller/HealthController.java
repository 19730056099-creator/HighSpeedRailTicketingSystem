package com.hsr.controller;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/** 健康检查（公开）：数据库连通 + 版本信息 */
@RestController
@RequestMapping("/api/health")
public class HealthController {

    private final JdbcTemplate jdbc;

    public HealthController(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @GetMapping
    public Map<String, Object> health() {
        Map<String, Object> out = new LinkedHashMap<>();
        try {
            String dbVersion = jdbc.queryForObject("SELECT VERSION()", String.class);
            long orders = jdbc.queryForObject("SELECT COUNT(*) FROM orders", Long.class);
            out.put("status", "ok");
            out.put("db", dbVersion);
            out.put("orders", orders);
        } catch (Exception e) {
            out.put("status", "degraded");
            out.put("db", "unreachable: " + e.getMessage());
        }
        return out;
    }
}
