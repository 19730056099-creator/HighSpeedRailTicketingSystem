package com.hsr.service;

import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.WlMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/**
 * 定时巡检（替代前端演示层的 sweep，后端每 30 秒执行一次）：
 * 1) 支付超时：待支付订单过期 → 已取消，释放区间，触发候补兑现（OrderLifecycleHandler 独立事务）
 * 2) 候补截止：排队中且过截止时间 → 已作废
 * 3) 已乘车：已支付且开车超过 1 小时 → 已乘车
 */
@Service
public class SweepService {

    private static final Logger log = LoggerFactory.getLogger(SweepService.class);

    private final OrderMapper orderMapper;
    private final WlMapper wlMapper;
    private final OrderLifecycleHandler lifecycle;

    public SweepService(OrderMapper orderMapper, WlMapper wlMapper,
                        OrderLifecycleHandler lifecycle) {
        this.orderMapper = orderMapper;
        this.wlMapper = wlMapper;
        this.lifecycle = lifecycle;
    }

    @Scheduled(fixedDelay = 30_000, initialDelay = 5_000)
    public void sweep() {
        long now = System.currentTimeMillis();
        try {
            for (com.hsr.model.OrderRow o : orderMapper.findExpiredPending(now)) {
                try {
                    lifecycle.expireOne(o.getCode(), now);
                } catch (Exception e) {
                    log.warn("超时取消失败 {}: {}", o.getCode(), e.getMessage());
                }
            }
            wlMapper.expireDue(now);
            for (com.hsr.model.OrderRow o : orderMapper.findRideDue(now)) {
                try {
                    lifecycle.rideOne(o.getCode(), now);
                } catch (Exception e) {
                    log.warn("已乘车流转失败 {}: {}", o.getCode(), e.getMessage());
                }
            }
        } catch (Exception e) {
            log.error("sweep 执行异常", e);
        }
    }
}
