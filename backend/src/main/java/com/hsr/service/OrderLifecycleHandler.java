package com.hsr.service;

import com.hsr.dto.OrderDtos;
import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.model.OrderRow;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * 订单生命周期处理器（超时取消 / 已乘车流转）。
 *
 * 为什么独立成一个 bean + REQUIRES_NEW？
 * 1) 支付接口发现超时时要"先把取消/释放/候补兑现持久化，再向前端报 ORDER_EXPIRED"。
 *    若在支付事务内做完直接抛错，回滚会把状态变更一起吞掉 —— 所以必须独立事务先提交。
 * 2) SweepService 与 OrderService 都要调它：跨 bean 走 Spring 代理，
 *    REQUIRES_NEW 才真正开启新事务（同类内部调用注解不生效）。
 * 3) 每笔订单独立事务：一笔失败不拖累其他订单（sweep 批量场景）。
 */
@Service
public class OrderLifecycleHandler {

    private static final Logger log = LoggerFactory.getLogger(OrderLifecycleHandler.class);

    private final OrderMapper orderMapper;
    private final OccMapper occMapper;
    private final OpMapper opMapper;
    private final TrainMapper trainMapper;
    private final WaitlistService waitlistService;

    public OrderLifecycleHandler(OrderMapper orderMapper, OccMapper occMapper, OpMapper opMapper,
                                 TrainMapper trainMapper, WaitlistService waitlistService) {
        this.orderMapper = orderMapper;
        this.occMapper = occMapper;
        this.opMapper = opMapper;
        this.trainMapper = trainMapper;
        this.waitlistService = waitlistService;
    }

    /**
     * 单笔超时取消（独立事务提交）：
     * 待支付 + 过期 → 已取消，释放区间，触发候补兑现，写操作日志。
     * 幂等：状态已变（并发支付成功等）直接跳过。
     * 返回触发的候补兑现结果（供 ORDER_EXPIRED 的 data 使用）。
     */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public List<OrderDtos.FulfilledDto> expireOne(String code, long now) {
        OrderRow o = orderMapper.lockByCode(code);
        if (o == null || !"待支付".equals(o.getStatus()) || o.getExpireAt() > now) {
            return List.of();
        }
        trainMapper.lockById(o.getTrainId());
        orderMapper.updateStatus(o.getId(), "已取消");
        occMapper.updateStatusByOrder(o.getId(), null, "已取消", o.getTrainId());
        opMapper.insert(new com.hsr.model.OpRow(o.getId(), o.getUserId(), "TIMEOUT",
                "订单超时未支付，自动取消", now));
        List<OrderDtos.FulfilledDto> fulfilled =
                waitlistService.tryFulfill(o.getTrainId(), o.getTravelDate(), o.getCls(),
                        o.getA(), o.getB());
        log.info("订单超时取消并释放区间：{}", o.getCode());
        return fulfilled;
    }

    /** 单笔已乘车流转（独立事务）：已支付且开车超过 1 小时 → 已乘车 */
    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void rideOne(String code, long now) {
        OrderRow o = orderMapper.lockByCode(code);
        if (o == null || !"已支付".equals(o.getStatus()) || o.getDepartAt() + 3600_000L > now) {
            return;
        }
        orderMapper.updateStatus(o.getId(), "已乘车");
        occMapper.updateStatusByOrder(o.getId(), "已支付", "已乘车", o.getTrainId());
        opMapper.insert(new com.hsr.model.OpRow(o.getId(), o.getUserId(), "RIDE",
                "已乘车", now));
        log.info("订单流转为已乘车：{}", o.getCode());
    }
}
