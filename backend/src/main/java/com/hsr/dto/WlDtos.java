package com.hsr.dto;

/** 候补 DTO（字段对齐前端 mock.js：id/from/to/date/cls/deadline/created/status/orderId/pos） */
public final class WlDtos {

    private WlDtos() {}

    /** 候补登记请求：POST /api/waitlist */
    public record WlReq(String from, String to, String date, String cls, String deadline) {}

    /** 候补对象（pos=当前排队位次，非排队中为 null） */
    public record WlDto(String id, String owner, String from, String to, String date,
                        String cls, long deadline, long created, String status,
                        String orderId, Integer pos) {}
}
