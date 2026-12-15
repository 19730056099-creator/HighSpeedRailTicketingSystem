package com.hsr.controller;

import com.hsr.dto.AuthDtos;
import com.hsr.service.AuthService;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** 认证接口（公开） */
@RestController
@RequestMapping("/api/auth")
public class AuthController {

    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/login")
    public AuthDtos.SessionDto login(@RequestBody Map<String, String> body) {
        return authService.login(body.get("username"), body.get("password"));
    }

    @PostMapping("/register")
    public AuthDtos.SessionDto register(@RequestBody Map<String, String> body) {
        return authService.register(body.get("username"), body.get("password"));
    }

    /** JWT 无状态：登出由前端清理本地会话即可 */
    @PostMapping("/logout")
    public Map<String, Object> logout() {
        return Map.of("ok", true);
    }
}
