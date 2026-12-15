package com.hsr.service;

import com.hsr.common.ApiException;
import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.model.OccRow;
import com.hsr.model.OpRow;
import com.hsr.model.OrderPaxRow;
import com.hsr.model.OrderRow;
import com.hsr.model.TrainAgg;
import com.hsr.service.OrderAssembler.PaxSnapshot;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

/**
 * 订单创建工厂（无业务校验，只负责落库）：
 * 由"乘客下单"和"候补兑现"两条路径共用，保证两边生成的订单结构完全一致。
 *
 * 订单号规则：HT + yyyyMMdd + 4位id + 23。
 * 先用短临时号插入拿到自增 id，再回填正式号（同一事务内原子）。
 * 临时号必须 ≤ orders.code VARCHAR(20)："TMP-" + UUID 前 12 位 = 16 字符（BUG-12 修复）。
 * 不用固定占位值：code 有唯一索引，常量临时号会让并发下单互相阻塞甚至死锁。
 *
 * 事务传播 REQUIRED：加入调用方事务（下单事务 / 候补兑现事务）。
 */
@Component
public class OrderFactory {

    private final OrderMapper orderMapper;
    private final OccMapper occMapper;
    private final OpMapper opMapper;

    public OrderFactory(OrderMapper orderMapper, OccMapper occMapper, OpMapper opMapper) {
        this.orderMapper = orderMapper;
        this.occMapper = occMapper;
        this.opMapper = opMapper;
    }

    @Transactional(propagation = Propagation.REQUIRED)
    public OrderRow insert(Long userId, TrainAgg t, String cls, int a, int b,
                           List<PaxSnapshot> paxes, double amount, String status,
                           long departAt, String travelDate, long createdAt,
                           Long paidAt, String opText, String opAction) {
        long expireAt = createdAt + 30 * 60_000L;   // 30 分钟支付窗口

        OrderRow o = new OrderRow();
        o.setCode("TMP-" + UUID.randomUUID().toString().substring(0, 12));   // 16 字符 ≤ VARCHAR(20)
        o.setUserId(userId);
        o.setTrainId(t.getId());
        o.setTrainNo(t.getNo());
        o.setCls(cls);
        o.setA(a);
        o.setB(b);
        o.setAmount(amount);
        o.setStatus(status);
        o.setDepartAt(departAt);
        o.setTravelDate(travelDate);
        o.setCreatedAt(createdAt);
        o.setExpireAt(expireAt);
        o.setPaidAt(paidAt);
        orderMapper.insert(o);

        // 回填正式订单号
        String date = LocalDate.ofInstant(java.time.Instant.ofEpochMilli(createdAt), ZoneId.systemDefault()).toString();
        orderMapper.updateCode(o.getId(), "HT" + date.replace("-", "") + String.format("%04d", o.getId()) + "23");
        o.setCode("HT" + date.replace("-", "") + String.format("%04d", o.getId()) + "23");

        // 乘车人快照（每人一座）
        for (PaxSnapshot p : paxes) {
            orderMapper.insertPax(new OrderPaxRow(o.getId(), p.paxId(), p.name(), p.idno(), p.seat()));
        }

        // 区间占用（与订单状态同步）
        for (PaxSnapshot p : paxes) {
            OccRow occ = new OccRow();
            occ.setTrainId(t.getId());
            occ.setTravelDate(travelDate);
            occ.setCls(cls);
            occ.setSeat(p.seat());
            occ.setA(a);
            occ.setB(b);
            occ.setOrderId(o.getId());
            occ.setStatus(status);
            occ.setCreatedAt(createdAt);
            occ.setPaxName(p.name());   // BUG-15：姓名快照随占用落库，改签后灰线不丢姓名
            occMapper.insert(occ);
        }

        opMapper.insert(new OpRow(o.getId(), userId, opAction, opText, createdAt));
        return o;
    }
}
