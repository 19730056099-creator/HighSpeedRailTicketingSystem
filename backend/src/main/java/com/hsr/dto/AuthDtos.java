package com.hsr.dto;

import java.util.List;

/** 认证相关 DTO */
public final class AuthDtos {

    private AuthDtos() {}

    public record LoginReq(String username, String password) {}

    public record RegisterReq(String username, String password) {}

    /** 登录/注册成功返回（token 由后端签发，前端存入 session） */
    public record SessionDto(String username, String name, String role, String token) {}
}
