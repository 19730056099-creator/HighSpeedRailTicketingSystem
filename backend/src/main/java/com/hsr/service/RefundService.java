package com.hsr.service;

import com.hsr.auth.JwtService;
import com.hsr.auth.UserContext;
import com.hsr.common.ApiException;
import com.hsr.dto.OrderDtos;
import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.model.OrderRow;
import com.hsr.model.TrainAgg;
import com.hsr.model.UserRow;
import com.hsr.mapper.UserMapper;
import com.hsr.rules.Rules;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * 退票（PRD F4）：手续费按开车时间分档（8 天 0% / 48h 5% / 24h 10% / <24h 20%）。
 * 退票时把 fee / back / 档位原文 落库（详情展示历史值，不随时间漂移）；
 * 成功后释放区间并触发候补兑现。
 */
@Service
public class RefundService {

    private final OrderService orderService;
    private final TrainLoader loader;
    private final TrainMapper trainMapper;
    private final OrderMapper orderMapper;
    private final OccMapper occMapper;
    private final OpMapper opMapper;
    private final UserMapper userMapper;
    private final OrderAssembler assembler;

    public RefundService(OrderService orderService, TrainLoader loader, TrainMapper trainMapper,
                         OrderMapper orderMapper, OccMapper occMapper, OpMapper opMapper,
                         UserMapper userMapper, OrderAssembler assembler) {
        this.orderService = orderService;
        this.loader = loader;
        this.trainMapper = trainMapper;
        this.orderMapper = orderMapper;
        this.occMapper = occMapper;
        this.opMapper = opMapper;
        this.userMapper = userMapper;
        this.assembler = assembler;
    }

    /** GET /api/orders/{id}/refund-quote：报价只读，不含落库 */
    public OrderDtos.RefundQuoteDto quote(String code) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        OrderRow o = orderService.myOrder(code, me.getId());
        if (!"已支付".equals(o.getStatus())) {
            throw ApiException.badStatus("只有已支付订单可以退票。");
        }
        long now = System.currentTimeMillis();
        // Q1 拍板（2026-12-08）：开车后不可退票；开车 1 小时后巡检转「已乘车」，同样被上方状态校验拒绝
        if (o.getDepartAt() <= now) {
            throw ApiException.badStatus("列车已发车，不能退票。");
        }
        Rules.RefundTier tier = Rules.refundTier(o.getDepartAt(), now);
        double fee = Rules.round2(o.getAmount() * tier.rate());
        return new OrderDtos.RefundQuoteDto(
                assembler.toDto(o, loader.loadById(o.getTrainId()), false),
                tier, fee, Rules.round2(o.getAmount() - fee),
                Math.max(0, (o.getDepartAt() - now) / 3600000.0));
    }

    /** POST /api/orders/{id}/refund：事务内完成 退票 + 落库 + 释放 + 候补 */
    @Transactional
    public OrderDtos.RefundResultDto refund(String code) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        OrderRow o = orderService.lockMyOrder(code, me.getId());
        if (!"已支付".equals(o.getStatus())) {
            throw ApiException.badStatus("只有已支付订单可以退票。");
        }
        long now = System.currentTimeMillis();
        // Q1 拍板（2026-12-08）：开车后不可退票（锁后复查，与报价同口径）
        if (o.getDepartAt() <= now) {
            throw ApiException.badStatus("列车已发车，不能退票。");
        }
        Rules.RefundTier tier = Rules.refundTier(o.getDepartAt(), now);
        double fee = Rules.round2(o.getAmount() * tier.rate());
        double back = Rules.round2(o.getAmount() - fee);

        orderMapper.updateRefund(o.getId(), "已退票", fee, back, tier.label());
        o.setStatus("已退票");
        o.setRefundFee(fee);
        o.setRefundBack(back);
        o.setRefundTierLabel(tier.label());

        occMapper.updateStatusByOrder(o.getId(), null, "已退票", o.getTrainId());
        opMapper.insert(new com.hsr.model.OpRow(o.getId(), me.getId(), "REFUND",
                "退票成功，区间已释放", now));

        // 释放区间 → 触发候补
        trainMapper.lockById(o.getTrainId());
        List<OrderDtos.FulfilledDto> fulfilled =
                orderService.releaseAndFulfill(o);

        return new OrderDtos.RefundResultDto(
                assembler.toDto(orderMapper.findByCode(o.getCode()),
                        loader.loadById(o.getTrainId()), false),
                fee, back, tier, fulfilled);
    }

    private UserRow mustGetUser(JwtService.Claims c) {
        UserRow u = userMapper.findById(c.userId());
        if (u == null) {
            throw ApiException.auth("登录已过期，请重新登录。");
        }
        return u;
    }
}
