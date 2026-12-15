package com.hsr.service;

import com.hsr.auth.JwtService;
import com.hsr.auth.UserContext;
import com.hsr.common.ApiException;
import com.hsr.dto.PaxDtos;
import com.hsr.mapper.PaxMapper;
import com.hsr.mapper.UserMapper;
import com.hsr.model.PaxRow;
import com.hsr.model.UserRow;
import com.hsr.rules.Rules;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * 常用乘车人：增删改查。
 * - 证件号/手机号后端兜底校验（前端已校验一遍，PRD P9）
 * - idno/phone 原值仅向本人返回（编辑场景）；展示用 idMasked/phoneMasked
 * - 本人乘车人（self）不可删除（SELF_PAX）
 */
@Service
public class PassengerService {

    private static final Pattern ID18 = Pattern.compile("^\\d{17}[\\dXx]$");
    private static final Pattern PHONE11 = Pattern.compile("^1\\d{10}$");

    private final PaxMapper paxMapper;
    private final UserMapper userMapper;

    public PassengerService(PaxMapper paxMapper, UserMapper userMapper) {
        this.paxMapper = paxMapper;
        this.userMapper = userMapper;
    }

    public List<PaxDtos.PaxDto> list() {
        UserRow me = mustGetUser(UserContext.requireLogin());
        List<PaxDtos.PaxDto> out = new ArrayList<>();
        for (PaxRow p : paxMapper.findByOwner(me.getId())) {
            out.add(toDto(me.getUsername(), p));
        }
        return out;
    }

    @Transactional
    public PaxDtos.PaxDto save(PaxDtos.SavePaxReq req) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        String name = req.name() == null ? "" : req.name().trim();
        if (name.isEmpty()) {
            throw ApiException.badPax("请填写姓名。");
        }
        String type = (req.type() == null || req.type().isBlank()) ? "居民身份证" : req.type();
        String idno = req.idno() == null ? "" : req.idno().trim();
        String phone = req.phone() == null ? "" : req.phone().trim();
        if ("居民身份证".equals(type) && !ID18.matcher(idno).matches()) {
            throw ApiException.badPax("居民身份证号应为 18 位（最后一位可为 X）。");
        }
        if (!PHONE11.matcher(phone).matches()) {
            throw ApiException.badPax("手机号应为 11 位数字。");
        }

        PaxRow p;
        if (req.id() != null && !req.id().isBlank()) {
            Long id;
            try {
                id = Long.parseLong(req.id());
            } catch (NumberFormatException e) {
                throw ApiException.notFound("乘车人不存在。");
            }
            p = paxMapper.findById(id);
            if (p == null || !p.getOwnerId().equals(me.getId())) {
                throw ApiException.notFound("乘车人不存在。");
            }
            p.setName(name);
            p.setType(type);
            p.setIdno(idno);
            p.setPhone(phone);
            paxMapper.update(p);
        } else {
            p = new PaxRow();
            p.setOwnerId(me.getId());
            p.setName(name);
            p.setType(type);
            p.setIdno(idno);
            p.setPhone(phone);
            p.setSelf(false);
            paxMapper.insert(p);
        }
        return toDto(me.getUsername(), p);
    }

    @Transactional
    public void delete(String id) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        Long pid;
        try {
            pid = Long.parseLong(id);
        } catch (NumberFormatException e) {
            throw ApiException.notFound("乘车人不存在。");
        }
        PaxRow p = paxMapper.findById(pid);
        if (p == null) {
            throw ApiException.notFound("乘车人不存在。");
        }
        if (!p.getOwnerId().equals(me.getId())) {
            throw ApiException.forbidden();
        }
        if (p.isSelf()) {
            throw new ApiException("SELF_PAX", 409, "本人乘车人信息不能删除。");
        }
        paxMapper.deleteById(pid);
    }

    private PaxDtos.PaxDto toDto(String owner, PaxRow p) {
        return new PaxDtos.PaxDto(
                String.valueOf(p.getId()),
                p.getName(),
                p.getType(),
                p.getIdno(),
                p.getPhone(),
                p.isSelf(),
                Rules.maskId(p.getIdno()),
                Rules.maskPhone(p.getPhone()));
    }

    private UserRow mustGetUser(JwtService.Claims c) {
        UserRow u = userMapper.findById(c.userId());
        if (u == null) {
            throw ApiException.auth("登录已过期，请重新登录。");
        }
        return u;
    }
}
