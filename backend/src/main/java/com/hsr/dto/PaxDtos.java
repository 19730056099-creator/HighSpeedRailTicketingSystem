package com.hsr.dto;

/** 常用乘车人 DTO（idno/phone 原值仅向本人返回供编辑；界面展示一律用脱敏字段） */
public final class PaxDtos {

    private PaxDtos() {}

    public record SavePaxReq(String id, String name, String type, String idno, String phone) {}

    public record PaxDto(String id, String name, String type, String idno, String phone,
                         boolean self, String idMasked, String phoneMasked) {}
}
