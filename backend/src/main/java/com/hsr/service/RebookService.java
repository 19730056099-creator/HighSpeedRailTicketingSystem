package com.hsr.service;

import com.hsr.auth.JwtService;
import com.hsr.auth.UserContext;
import com.hsr.common.ApiException;
import com.hsr.constant.Domains;
import com.hsr.dto.OrderDtos;
import com.hsr.dto.TrainDtos;
import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.model.OrderPaxRow;
import com.hsr.model.OrderRow;
import com.hsr.model.OccRow;
import com.hsr.model.TrainAgg;
import com.hsr.model.UserRow;
import com.hsr.mapper.UserMapper;
import com.hsr.rules.Rules;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * 改签（PRD 5.4）：重新选座、释放原车次区间、占用新车次区间，差价多退少补，
 * 订单保持"已支付"，记录改签历史。原区间释放为"已改签"状态（占用表显示灰色删除线）。
 * 注：与前端演示口径一致，改签释放的区间不触发候补兑现。
 */
@Service
public class RebookService {

    private final OrderService orderService;
    private final TrainService trainService;
    private final TrainLoader loader;
    private final TrainMapper trainMapper;
    private final OrderMapper orderMapper;
    private final OccMapper occMapper;
    private final OpMapper opMapper;
    private final UserMapper userMapper;
    private final OrderAssembler assembler;

    public RebookService(OrderService orderService, TrainService trainService, TrainLoader loader,
                         TrainMapper trainMapper, OrderMapper orderMapper, OccMapper occMapper,
                         OpMapper opMapper, UserMapper userMapper, OrderAssembler assembler) {
        this.orderService = orderService;
        this.trainService = trainService;
        this.loader = loader;
        this.trainMapper = trainMapper;
        this.orderMapper = orderMapper;
        this.occMapper = occMapper;
        this.opMapper = opMapper;
        this.userMapper = userMapper;
        this.assembler = assembler;
    }

    /** GET /api/orders/{id}/rebook-options：其他运营车次 + 差价 */
    public OrderDtos.RebookOptionsDto options(String code) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        OrderRow o = orderService.myOrder(code, me.getId());
        if (!"已支付".equals(o.getStatus())) {
            throw ApiException.badStatus("只有已支付订单可以改签。");
        }
        int count = orderMapper.findPaxes(o.getId()).size();
        TrainAgg ot = loader.loadById(o.getTrainId());
        String fromName = ot.stopName(o.getA());
        String toName = ot.stopName(o.getB());
        List<OrderDtos.RebookAltDto> alts = new java.util.ArrayList<>();
        for (TrainAgg t : loader.loadAll()) {
            if (!"运营中".equals(t.getStatus()) || t.getNo().equals(o.getTrainNo())) continue;
            // BUG-11：按站名映射局部站序，不覆盖原乘车区间的车次不进候选（不再数组越界 500）
            int na = t.stopIndex(fromName);
            int nb = t.stopIndex(toName);
            if (na < 0 || nb < 0 || na >= nb) continue;
            double price = Rules.priceOf(TrainService.segPrices(t, o.getCls()), na, nb);
            alts.add(new OrderDtos.RebookAltDto(
                    new TrainDtos.TrainItem(t.getNo(), t.getStatus(),
                            TrainService.stops(t), t.getPrice(), null, null),
                    price, Rules.round2(price * count - o.getAmount())));
        }
        return new OrderDtos.RebookOptionsDto(
                assembler.toDto(o, loader.loadById(o.getTrainId()), false), alts);
    }

    /** POST /api/orders/{id}/rebook：事务内 释放原区间 → 占用新区间 → 更新订单 */
    @Transactional
    public OrderDtos.RebookResultDto rebook(String code, OrderDtos.RebookReq req) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        OrderRow o = orderService.lockMyOrder(code, me.getId());
        if (!"已支付".equals(o.getStatus())) {
            throw ApiException.badStatus("只有已支付订单可以改签。");
        }
        TrainAgg nt = trainService.needTrain(req.trainNo());
        if (!"运营中".equals(nt.getStatus())) {
            throw ApiException.trainStopped("新车次已停运，无法改签。");
        }
        // BUG-11：新车次必须覆盖原乘车区间（按站名映射新车次局部站序），否则 400 而非越界 500
        TrainAgg ot = loader.loadById(o.getTrainId());
        String fromName = ot.stopName(o.getA());
        String toName = ot.stopName(o.getB());
        int na = nt.stopIndex(fromName);
        int nb = nt.stopIndex(toName);
        if (na < 0 || nb < 0 || na >= nb) {
            throw ApiException.badOrder("新车次 " + nt.getNo() + " 不覆盖您的乘车区间（"
                    + fromName + "→" + toName + "），无法改签。");
        }
        List<OrderPaxRow> paxes = orderMapper.findPaxes(o.getId());
        List<String> seats = req.seats() == null ? List.of() : req.seats();
        if (seats.isEmpty() || seats.size() != paxes.size()
                || seats.size() != seats.stream().distinct().count()) {
            throw ApiException.badOrder("请为每位乘车人各选一个座位。");
        }
        List<String> validSeats = Domains.seatList(o.getCls());
        for (String s : seats) {
            if (!validSeats.contains(s)) {
                throw ApiException.badOrder("座位号不合法：" + s);
            }
        }

        // 两级锁：先按 id 升序锁原车次、新车次（固定顺序防死锁）
        if (ot.getId() < nt.getId()) {
            trainMapper.lockById(ot.getId());
            trainMapper.lockById(nt.getId());
        } else {
            trainMapper.lockById(nt.getId());
            trainMapper.lockById(ot.getId());
        }

        // 新座位区间冲突校验（FOR UPDATE）
        List<OccRow> recs = occMapper.selectForUpdate(nt.getId(), o.getTravelDate(),
                o.getCls(), seats);
        for (String s : seats) {
            for (OccRow r : recs) {
                if (r.getSeat().equals(s)
                        && Rules.isActiveStatus(r.getStatus())
                        && Rules.intervalConflict(r.getA(), r.getB(), na, nb)) {
                    String rc = r.getOrderCode() == null ? String.valueOf(r.getOrderId()) : r.getOrderCode();
                    throw ApiException.seatConflict(
                            Domains.fullSeat(o.getCls(), s),
                            nt.stopName(na), nt.stopName(nb),
                            "#" + rc.substring(Math.max(0, rc.length() - 4)));
                }
            }
        }

        long now = System.currentTimeMillis();
        double newAmount = Rules.round2(
                Rules.priceOf(TrainService.segPrices(nt, o.getCls()), na, nb) * paxes.size());
        double diff = Rules.round2(newAmount - o.getAmount());
        long newDepartAt = TrainLoader.departAt(o.getTravelDate(), nt, na);
        String oldNo = o.getTrainNo();

        // 1) 释放原车次区间（状态=已改签，占用表灰色删除线）
        occMapper.updateStatusByOrder(o.getId(), null, "已改签", ot.getId());

        // 2) 占用新车次区间（已支付；站序用新车次局部索引 na/nb）
        for (int i = 0; i < seats.size(); i++) {
            OccRow occ = new OccRow();
            occ.setTrainId(nt.getId());
            occ.setTravelDate(o.getTravelDate());
            occ.setCls(o.getCls());
            occ.setSeat(seats.get(i));
            occ.setA(na);
            occ.setB(nb);
            occ.setOrderId(o.getId());
            occ.setStatus("已支付");
            occ.setCreatedAt(now);
            occ.setPaxName(paxes.get(i).getName());   // BUG-15：姓名快照，与乘车人换座一一对应
            occMapper.insert(occ);
        }

        // 3) 更新订单（车次/站序/金额/开车时间/改签历史，状态保持已支付）
        orderMapper.updateRebook(o.getId(), nt.getId(), nt.getNo(), na, nb, newAmount, newDepartAt,
                o.getTravelDate(), oldNo, diff, now, "已支付");

        // 4) 乘车人换座位（行序与新座位一一对应）
        List<OrderPaxRow> fresh = orderMapper.findPaxes(o.getId());
        for (int i = 0; i < fresh.size(); i++) {
            orderMapper.updatePaxSeat(fresh.get(i).getId(), seats.get(i));
        }

        // 5) 差价文案与操作日志
        String diffText = diff > 0 ? "补差价 ¥" + String.format("%.2f", diff)
                : diff < 0 ? "退还差价 ¥" + String.format("%.2f", -diff) : "无差价";
        opMapper.insert(new com.hsr.model.OpRow(o.getId(), me.getId(), "REBOOK",
                "改签成功：" + oldNo + " → " + nt.getNo() + "，" + diffText + "（模拟支付）", now));

        return new OrderDtos.RebookResultDto(
                assembler.toDto(orderMapper.findByCode(o.getCode()), nt, false), diff);
    }

    private UserRow mustGetUser(JwtService.Claims c) {
        UserRow u = userMapper.findById(c.userId());
        if (u == null) {
            throw ApiException.auth("登录已过期，请重新登录。");
        }
        return u;
    }
}
