package com.hsr.dto;

import java.util.List;

/** 订单 DTO（字段对齐前端 mock.js 的订单对象，camelCase） */
public final class OrderDtos {

    private OrderDtos() {}

    /** 下单请求：POST /api/orders */
    public record CreateOrderReq(String trainNo, String date, int a, int b,
                                 String cls, List<String> seats, List<String> paxIds) {}

    /** 改签请求：POST /api/orders/{id}/rebook */
    public record RebookReq(String trainNo, List<String> seats) {}

    /** 订单对象（列表与详情共用；详情额外填 paxDetails） */
    public record OrderDto(String id,          // 对外订单号 code
                           String user,        // 下单用户 username
                           String trainNo,
                           String cls,
                           List<String> seats,
                           int a,
                           int b,
                           String fromName,    // 区间站名（列表直接展示）
                           String toName,
                           String status,
                           long departAt,
                           long createdAt,
                           long expireAt,
                           double amount,
                           List<String> pax,           // 乘车人姓名快照
                           List<String> paxIds,        // 来源乘车人 id（字符串）
                           Double refundFee,
                           String refundTierLabel,
                           RebookDto rebook,           // 改签历史（未改签为 null）
                           List<OpDto> ops,            // 操作记录
                           List<PaxDetail> paxDetails) {  // 详情：脱敏证件

        public static OrderDto empty() { return null; }
    }

    public record OpDto(long at, String text) {}

    public record PaxDetail(String name, String idMasked) {}

    public record RebookDto(String fromTrain, Double diff, Long at) {}

    /** 退票报价：GET /api/orders/{id}/refund-quote */
    public record RefundQuoteDto(OrderDto order, com.hsr.rules.Rules.RefundTier tier,
                                 double fee, double back, double hours) {}

    /** 退票结果：POST /api/orders/{id}/refund */
    public record RefundResultDto(OrderDto order, double fee, double back,
                                  com.hsr.rules.Rules.RefundTier tier,
                                  List<FulfilledDto> fulfilled) {}

    /** 取消结果：POST /api/orders/{id}/cancel */
    public record CancelResultDto(OrderDto order, List<FulfilledDto> fulfilled) {}

    /** 候补兑现结果：{ wl, order } */
    public record FulfilledDto(WlDtos.WlDto wl, OrderDto order) {}

    /** 改签可选车次：{ order, alts } */
    public record RebookOptionsDto(OrderDto order, List<RebookAltDto> alts) {}

    /** { train, price, diff }（train 为完整车次对象） */
    public record RebookAltDto(TrainDtos.TrainItem train, double price, double diff) {}

    /** 改签结果：{ order, diff } */
    public record RebookResultDto(OrderDto order, double diff) {}
}
