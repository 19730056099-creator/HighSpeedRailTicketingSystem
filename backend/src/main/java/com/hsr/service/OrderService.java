package com.hsr.service;

import com.hsr.auth.JwtService;
import com.hsr.auth.UserContext;
import com.hsr.common.ApiException;
import com.hsr.constant.Domains;
import com.hsr.dto.OrderDtos;
import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.PaxMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.mapper.UserMapper;
import com.hsr.model.OccRow;
import com.hsr.model.OrderRow;
import com.hsr.model.PaxRow;
import com.hsr.model.TrainAgg;
import com.hsr.model.UserRow;
import com.hsr.rules.Rules;
import com.hsr.service.OrderAssembler.PaxSnapshot;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 下单 / 支付 / 取消 / 查询。
 *
 * ⭐⭐ 并发防超卖（答辩核心，两级锁）⭐⭐
 * 事务顺序：
 *   1) SELECT ... FOR UPDATE 锁 train 行 —— 把"这趟车的售票窗口"关起来（第一级：车次级）
 *   2) SELECT ... FOR UPDATE 锁目标座位的已有占用行 —— 读出"谁在坐"（第二级：座位区间级）
 *   3) 逐座校验区间冲突（intervalConflict）→ 冲突即 SEAT_CONFLICT（点名座位+区间+订单号）
 *   4) 插入订单 / 乘车人 / 区间占用，一并提交
 * 同一车次的并发购票被第一级锁串行化，第 3 步校验读到的必然是已提交的最新占用，
 * 不存在"两个事务同时通过校验"的窗口期 —— 100 人抢最后 1 张票只成功一单（PRD A2/A3）。
 */
@Service
public class OrderService {

    private final TrainLoader loader;
    private final TrainService trainService;
    private final TrainMapper trainMapper;
    private final OccMapper occMapper;
    private final OrderMapper orderMapper;
    private final OpMapper opMapper;
    private final PaxMapper paxMapper;
    private final UserMapper userMapper;
    private final OrderFactory factory;
    private final OrderAssembler assembler;
    private final WaitlistService waitlistService;
    private final OrderLifecycleHandler lifecycle;

    public OrderService(TrainLoader loader, TrainService trainService, TrainMapper trainMapper,
                        OccMapper occMapper, OrderMapper orderMapper, OpMapper opMapper,
                        PaxMapper paxMapper, UserMapper userMapper,
                        OrderFactory factory, OrderAssembler assembler,
                        WaitlistService waitlistService, OrderLifecycleHandler lifecycle) {
        this.loader = loader;
        this.trainService = trainService;
        this.trainMapper = trainMapper;
        this.occMapper = occMapper;
        this.orderMapper = orderMapper;
        this.opMapper = opMapper;
        this.paxMapper = paxMapper;
        this.userMapper = userMapper;
        this.factory = factory;
        this.assembler = assembler;
        this.waitlistService = waitlistService;
        this.lifecycle = lifecycle;
    }

    /* ============ 下单 ============ */

    @Transactional
    public OrderDtos.OrderDto create(OrderDtos.CreateOrderReq req) {
        UserRow me = mustGetUser(UserContext.requireLogin());

        TrainAgg t = trainService.needTrain(req.trainNo());
        if (!"运营中".equals(t.getStatus())) {
            throw ApiException.trainStopped("该车次已停运，无法购票。");
        }
        TrainService.checkRange(t, req.a(), req.b());
        TrainService.checkCls(req.cls());

        List<String> seats = req.seats() == null ? List.of() : req.seats();
        List<Long> paxIds = new ArrayList<>();
        if (req.paxIds() != null) {
            for (String s : req.paxIds()) {
                try {
                    paxIds.add(Long.parseLong(s));
                } catch (NumberFormatException e) {
                    throw ApiException.badOrder("乘车人信息不正确，请重新选择。");
                }
            }
        }
        if (seats.isEmpty() || paxIds.isEmpty() || seats.size() != paxIds.size()) {
            throw ApiException.badOrder("请为每位乘车人各选一个座位。");
        }
        if (seats.size() != seats.stream().distinct().count()) {
            throw ApiException.badOrder("座位重复，请重新选择。");
        }
        List<String> validSeats = Domains.seatList(req.cls());
        for (String s : seats) {
            if (!validSeats.contains(s)) {
                throw ApiException.badOrder("座位号不合法：" + s);
            }
        }

        // 第一级：锁车次行（关售票窗口）
        trainMapper.lockById(t.getId());

        // 乘车人归属校验（只能为本人名下乘车人购票）
        List<PaxRow> mine = paxMapper.findByOwner(me.getId());
        List<PaxRow> chosen = new ArrayList<>();
        for (Long pid : paxIds) {
            PaxRow hit = mine.stream().filter(p -> p.getId().equals(pid)).findFirst().orElse(null);
            if (hit == null) {
                throw ApiException.badOrder("乘车人不存在或不属于当前账号，请重新选择。");
            }
            chosen.add(hit);
        }

        // 第二级：读座位现有占用（FOR UPDATE，拿到"谁在坐"明细）
        List<OccRow> recs = occMapper.selectForUpdate(t.getId(), req.date(), req.cls(), seats);
        for (String s : seats) {
            for (OccRow r : recs) {
                if (r.getSeat().equals(s)
                        && Rules.isActiveStatus(r.getStatus())
                        && Rules.intervalConflict(r.getA(), r.getB(), req.a(), req.b())) {
                    String code = r.getOrderCode() == null ? String.valueOf(r.getOrderId()) : r.getOrderCode();
                    throw ApiException.seatConflict(
                            Domains.fullSeat(req.cls(), s),
                            t.stopName(req.a()), t.stopName(req.b()),
                            "#" + code.substring(Math.max(0, code.length() - 4)));
                }
            }
        }

        double unit = Rules.priceOf(TrainService.segPrices(t, req.cls()), req.a(), req.b());
        double amount = Rules.round2(unit * chosen.size());
        long departAt = TrainLoader.departAt(req.date(), t, req.a());
        long now = System.currentTimeMillis();

        List<PaxSnapshot> snapshots = new ArrayList<>();
        for (int i = 0; i < chosen.size(); i++) {
            PaxRow p = chosen.get(i);
            snapshots.add(new PaxSnapshot(p.getId(), p.getName(), p.getIdno(), seats.get(i)));
        }

        OrderRow o = factory.insert(me.getId(), t, req.cls(), req.a(), req.b(),
                snapshots, amount, "待支付", departAt, req.date(), now, null,
                "提交订单", "CREATE");
        return assembler.toDto(o, t, false);
    }

    /* ============ 支付 ============ */

    @Transactional
    public OrderDtos.OrderDto pay(String code) {
        UserRow me = mustGetUser(UserContext.requireLogin());

        // 先无锁预检：超时订单走独立事务完成“取消+释放+候补”，再报 ORDER_EXPIRED
        // （若在同一事务里做完就抛错，回滚会把状态变更吞掉）
        OrderRow snapshot = myOrder(code, me.getId());
        if ("已支付".equals(snapshot.getStatus())) {
            throw new ApiException("ALREADY_PAID", 409, "该订单已支付，请勿重复支付。");
        }
        if (!"待支付".equals(snapshot.getStatus())) {
            throw new ApiException("ORDER_CANCELLED", 409, "该订单已取消，不能再支付。");
        }
        long now = System.currentTimeMillis();
        if (now >= snapshot.getExpireAt()) {
            List<OrderDtos.FulfilledDto> fulfilled = lifecycle.expireOne(code, now);
            throw new ApiException("ORDER_EXPIRED", 409, "订单已超时，无法支付",
                    java.util.Map.of("fulfilled", fulfilled));
        }

        // 正常路径：锁订单行，防并发重复支付
        OrderRow o = lockMyOrder(code, me.getId());
        if ("已支付".equals(o.getStatus())) {
            throw new ApiException("ALREADY_PAID", 409, "该订单已支付，请勿重复支付。");
        }
        if (!"待支付".equals(o.getStatus())) {
            throw new ApiException("ORDER_CANCELLED", 409, "该订单已取消，不能再支付。");
        }
        if (now >= o.getExpireAt()) {
            // 锁后才发现超时（与预检之间的窗口）：同上处理
            List<OrderDtos.FulfilledDto> fulfilled = lifecycle.expireOne(code, now);
            throw new ApiException("ORDER_EXPIRED", 409, "订单已超时，无法支付",
                    java.util.Map.of("fulfilled", fulfilled));
        }
        orderMapper.updatePay(o.getId(), now, "已支付");
        occMapper.updateStatusByOrder(o.getId(), "待支付", "已支付", o.getTrainId());
        opMapper.insert(new com.hsr.model.OpRow(o.getId(), me.getId(), "PAY", "模拟支付成功", now));
        return assembler.toDto(orderMapper.findByCode(o.getCode()),
                loader.loadById(o.getTrainId()), false);
    }

    /* ============ 取消 ============ */

    @Transactional
    public OrderDtos.CancelResultDto cancel(String code) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        OrderRow o = lockMyOrder(code, me.getId());
        if (!"待支付".equals(o.getStatus())) {
            throw ApiException.badStatus("只有待支付订单可以取消。");
        }
        long now = System.currentTimeMillis();
        trainMapper.lockById(o.getTrainId());
        doExpire(o, "用户取消订单，区间已释放");
        List<OrderDtos.FulfilledDto> fulfilled = releaseAndFulfill(o);
        opMapper.insert(new com.hsr.model.OpRow(o.getId(), me.getId(), "CANCEL",
                "用户取消订单，区间已释放", now));
        return new OrderDtos.CancelResultDto(
                assembler.toDto(orderMapper.findByCode(o.getCode()),
                        loader.loadById(o.getTrainId()), false), fulfilled);
    }

    /* ============ 查询 ============ */

    public OrderDtos.OrderDto get(String code) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        /* INT-01：管理员可只读查看任意订单详情（API_Spec §7 订单管理/看板下钻）；
           乘客仍仅限本人，写操作路径（pay/cancel/refund/rebook）不受影响 */
        OrderRow o = orderMapper.findByCode(code);
        if (o == null) {
            throw ApiException.notFound("订单不存在：" + code);
        }
        if (!o.getUserId().equals(me.getId()) && !"admin".equals(me.getRole())) {
            throw ApiException.forbidden();
        }
        return assembler.toDto(o, loader.loadById(o.getTrainId()), true);
    }

    public List<OrderDtos.OrderDto> mine(String status, String from, String to) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        List<OrderRow> rows = orderMapper.findMine(me.getId(), status, from, to);
        List<OrderDtos.OrderDto> out = new ArrayList<>();
        for (OrderRow o : rows) {
            out.add(assembler.toDto(o, loader.loadById(o.getTrainId()), false));
        }
        return out;
    }

    /* ============ 供退票 / 改签 / 定时任务复用的公共流转 ============ */

    /** 订单转已取消并释放区间（不触发候补；调用方随后调 releaseAndFulfill） */
    void doExpire(OrderRow o, String reason) {
        orderMapper.updateStatus(o.getId(), "已取消");
        occMapper.updateStatusByOrder(o.getId(), null, "已取消", o.getTrainId());
        o.setStatus("已取消");
    }

    /** 释放区间后触发候补兑现（调用方必须已持有该车次的 train 行锁） */
    List<OrderDtos.FulfilledDto> releaseAndFulfill(OrderRow o) {
        return waitlistService.tryFulfill(o.getTrainId(), o.getTravelDate(), o.getCls(),
                o.getA(), o.getB());
    }

    /* ============ 归属校验 ============ */

    private UserRow mustGetUser(JwtService.Claims c) {
        UserRow u = userMapper.findById(c.userId());
        if (u == null) {
            throw ApiException.auth("登录已过期，请重新登录。");
        }
        return u;
    }

    OrderRow myOrder(String code, Long userId) {
        OrderRow o = orderMapper.findByCode(code);
        if (o == null) {
            throw ApiException.notFound("订单不存在：" + code);
        }
        if (!o.getUserId().equals(userId)) {
            throw ApiException.forbidden();
        }
        return o;
    }

    OrderRow lockMyOrder(String code, Long userId) {
        OrderRow o = orderMapper.lockByCode(code);
        if (o == null) {
            throw ApiException.notFound("订单不存在：" + code);
        }
        if (!o.getUserId().equals(userId)) {
            throw ApiException.forbidden();
        }
        return o;
    }
}
