package com.hsr.service;

import com.hsr.auth.JwtService;
import com.hsr.common.ApiException;
import com.hsr.dto.AuthDtos;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.UserMapper;
import com.hsr.model.OpRow;
import com.hsr.model.UserRow;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * 认证：注册 / 登录 / 登出。
 * 密码 BCrypt 加盐哈希（自带随机盐），任何接口不回传密码。
 * 登录写操作日志（PRD A8）。
 */
@Service
public class AuthService {

    private static final Logger log = LoggerFactory.getLogger(AuthService.class);

    private final UserMapper userMapper;
    private final OpMapper opMapper;
    private final JwtService jwt;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    public AuthService(UserMapper userMapper, OpMapper opMapper, JwtService jwt) {
        this.userMapper = userMapper;
        this.opMapper = opMapper;
        this.jwt = jwt;
    }

    public String hash(String rawPassword) {
        return encoder.encode(rawPassword);
    }

    @Transactional
    public AuthDtos.SessionDto register(String username, String password) {
        if (username == null || username.isBlank() || password == null || password.length() < 6) {
            throw ApiException.badLogin("账号必填，密码至少 6 位。");
        }
        if (userMapper.findByUsername(username.trim()) != null) {
            throw ApiException.dupUser("该账号已被注册，请换一个。");
        }
        UserRow u = new UserRow();
        u.setUsername(username.trim());
        u.setName(username.trim());
        u.setRole("passenger");
        u.setPwdHash(encoder.encode(password));
        u.setCreatedAt(System.currentTimeMillis());
        userMapper.insert(u);
        opMapper.insert(new OpRow(null, u.getId(), "REGISTER", "新用户注册：" + u.getUsername(), u.getCreatedAt()));
        log.info("用户注册：{}", u.getUsername());
        return new AuthDtos.SessionDto(u.getUsername(), u.getName(), u.getRole(),
                jwt.issue(u.getId(), u.getUsername(), u.getName(), u.getRole()));
    }

    @Transactional
    public AuthDtos.SessionDto login(String username, String password) {
        UserRow u = username == null ? null : userMapper.findByUsername(username.trim());
        if (u == null || !encoder.matches(password == null ? "" : password, u.getPwdHash())) {
            throw ApiException.badLogin("账号或密码不正确。");
        }
        long now = System.currentTimeMillis();
        opMapper.insert(new OpRow(null, u.getId(), "LOGIN", "用户登录：" + u.getUsername(), now));
        log.info("用户登录：{}", u.getUsername());
        return new AuthDtos.SessionDto(u.getUsername(), u.getName(), u.getRole(),
                jwt.issue(u.getId(), u.getUsername(), u.getName(), u.getRole()));
    }
}
