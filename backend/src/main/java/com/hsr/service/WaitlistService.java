package com.hsr.service;

import com.hsr.auth.JwtService;
import com.hsr.auth.UserContext;
import com.hsr.common.ApiException;
import com.hsr.constant.Domains;
import com.hsr.dto.OrderDtos;
import com.hsr.dto.WlDtos;
import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.PaxMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.mapper.UserMapper;
import com.hsr.mapper.WlMapper;
import com.hsr.model.OccRow;
import com.hsr.model.OrderRow;
import com.hsr.model.PaxRow;
import com.hsr.model.TrainAgg;
import com.hsr.model.UserRow;
import com.hsr.model.WlRow;
import com.hsr.rules.FulfillmentEngine;
import com.hsr.rules.Rules;
import com.hsr.service.OrderAssembler.PaxSnapshot;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 候补购票（PRD F7）：
 * - 登记时设截止时间；到点未兑现自动作废（sweep）。
 * - 有人退票/取消/超时释放区间时，按登记顺序自动把票配给排队的人，
 *   兑现即生成"待支付"订单（30 分钟支付窗口）。
 * 匹配决策在 FulfillmentEngine（纯函数，可单测）；本类负责事务与落库。
 */
@Service
public class WaitlistService {

    private final WlMapper wlMapper;
    private final TrainMapper trainMapper;
    private final OccMapper occMapper;
    private final OrderFactory factory;
    private final OrderAssembler assembler;
    private final PaxMapper paxMapper;
    private final UserMapper userMapper;
    private final OpMapper opMapper;
    private final TrainLoader loader;

    public WaitlistService(WlMapper wlMapper, TrainMapper trainMapper, OccMapper occMapper,
                           OrderFactory factory, OrderAssembler assembler, PaxMapper paxMapper,
                           UserMapper userMapper, OpMapper opMapper, TrainLoader loader) {
        this.wlMapper = wlMapper;
        this.trainMapper = trainMapper;
        this.occMapper = occMapper;
        this.factory = factory;
        this.assembler = assembler;
        this.paxMapper = paxMapper;
        this.userMapper = userMapper;
        this.opMapper = opMapper;
        this.loader = loader;
    }

    /* ============ 登记与查询 ============ */

    public List<WlDtos.WlDto> mine() {
        UserRow me = mustGetUser(UserContext.requireLogin());
        return withPos(wlMapper.findByUser(me.getId()));
    }

    /** OBS-06：站名三段校验——没填 / 不在演示线路 / 顺序反，各返对应文案（从 submit 抽出便于单测） */
    static void checkStations(String from, String to) {
        if (from == null || from.isBlank() || to == null || to.isBlank()) {
            throw ApiException.badQuery("请填写出发站和到达站。");
        }
        int a = Domains.stationIndex(from);
        int b = Domains.stationIndex(to);
        if (a < 0 || b < 0) {
            throw ApiException.badQuery("暂时只支持\"北京→济南→南京→上海\"方向的候补（演示数据）");
        }
        if (a >= b) {
            throw ApiException.badQuery("出发站必须在到达站之前");
        }
    }

    /** BUG-22：正式候补号 = HB + 4 位零填充 id（6 字符 ≤ VARCHAR(12)；与旧两位号段 HB18/HB21/HB22 形状不同，永不撞 uk_code） */
    static String wlCode(long id) {
        return "HB" + String.format("%04d", id);
    }

    @Transactional
    public WlDtos.WlDto submit(WlDtos.WlReq req) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        checkStations(req.from(), req.to());
        int a = Domains.stationIndex(req.from());
        int b = Domains.stationIndex(req.to());
        TrainService.checkCls(req.cls());
        long dl;
        try {
            dl = LocalDate.parse(req.deadline()).atTime(LocalTime.of(23, 59))
                    .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        } catch (Exception e) {
            throw ApiException.badDeadline("候补截止日期格式不正确。");
        }
        long now = System.currentTimeMillis();
        if (dl <= now) {
            throw ApiException.badDeadline("候补截止时间已过，请重新选择。");
        }

        WlRow w = new WlRow();
        // BUG-12：临时号必须 ≤ waitlist.code VARCHAR(12)（"TW-" + UUID 前 9 位 = 12 字符），事务内回填 HB 正式号
        w.setCode("TW-" + UUID.randomUUID().toString().substring(0, 9));
        w.setUserId(me.getId());
        w.setFromName(req.from());
        w.setToName(req.to());
        w.setA(a);
        w.setB(b);
        w.setTravelDate(req.date());
        w.setCls(req.cls());
        w.setDeadline(dl);
        w.setCreatedAt(now);
        w.setStatus("排队中");
        wlMapper.insert(w);
        // 回填正式候补号。BUG-22：4 位零填充，与种子/旧库的两位号段永不撞 uk_code
        String code = wlCode(w.getId());
        wlMapper.updateCodeById(w.getId(), code);
        w.setCode(code);

        opMapper.insert(new com.hsr.model.OpRow(null, me.getId(), "WL",
                "登记候补：" + req.from() + "→" + req.to() + " " + req.date() + " " + req.cls(), now));
        return withPos(List.of(w)).get(0);
    }

    @Transactional
    public WlDtos.WlDto cancel(String code) {
        UserRow me = mustGetUser(UserContext.requireLogin());
        WlRow w = findMine(code, me.getId());
        if (!"排队中".equals(w.getStatus())) {
            throw ApiException.badStatus("该候补不在排队中，无法取消。");
        }
        long now = System.currentTimeMillis();
        wlMapper.updateStatus(w.getId(), "已作废");
        opMapper.insert(new com.hsr.model.OpRow(null, me.getId(), "WL",
                "取消候补：" + w.getFromName() + "→" + w.getToName() + " " + w.getTravelDate(), now));
        w.setStatus("已作废");
        return withPos(List.of(w)).get(0);
    }

    /* ============ 核心兑现（调用方事务内执行） ============ */

    /**
     * 某车次某日期某席别释放了 [a,b) 区间（或 sweep 兜底扫描）后尝试兑现候补。
     * 前提：调用方已锁该车次 train 行（两级锁第一级）。
     * 事务传播 REQUIRED：加入调用方事务。
     */
    @Transactional(propagation = Propagation.REQUIRED)
    public List<OrderDtos.FulfilledDto> tryFulfill(Long trainId, String travelDate,
                                                   String cls, int a, int b) {
        TrainAgg t = loader.loadById(trainId);
        if (t == null) return List.of();
        String fromName = t.stopName(a);
        String toName = t.stopName(b);
        long now = System.currentTimeMillis();

        // 同区间同席别同日期、排队中、未过截止，按登记顺序加行锁
        List<WlRow> queued = wlMapper.lockQueuedForMatch(cls, travelDate, fromName, toName, now);
        if (queued.isEmpty()) return List.of();

        // 座位占用全量 → 喂给纯函数引擎决策
        List<OccRow> occs = occMapper.selectByTrainDate(trainId, travelDate, cls);
        Map<String, List<OccRow>> bySeat = new LinkedHashMap<>();
        for (String s : Domains.seatList(cls)) {
            bySeat.put(s, new ArrayList<>());
        }
        for (OccRow r : occs) {
            bySeat.computeIfAbsent(r.getSeat(), k -> new ArrayList<>()).add(r);
        }
        List<FulfillmentEngine.SeatOccs> seatOccs = new ArrayList<>();
        for (Map.Entry<String, List<OccRow>> e : bySeat.entrySet()) {
            seatOccs.add(new SeatOccsImpl(e.getKey(), e.getValue()));
        }
        List<FulfillmentEngine.Queued> queuedList = new ArrayList<>();
        for (WlRow w : queued) {
            queuedList.add(new QueuedImpl(w));
        }
        List<FulfillmentEngine.Match> matches = FulfillmentEngine.match(seatOccs, queuedList);
        if (matches.isEmpty()) return List.of();

        List<OrderDtos.FulfilledDto> out = new ArrayList<>();
        for (FulfillmentEngine.Match m : matches) {
            WlRow w = queued.stream().filter(x -> x.getCode().equals(m.wlCode())).findFirst().orElse(null);
            if (w == null) continue;

            // 乘车人：优先本人乘车人，否则账号姓名
            PaxRow selfPax = paxMapper.findByOwner(w.getUserId()).stream()
                    .filter(PaxRow::isSelf).findFirst().orElse(null);
            UserRow owner = userMapper.findById(w.getUserId());
            String paxName = selfPax != null ? selfPax.getName()
                    : (owner != null ? owner.getName() : "候补乘客");
            String paxIdno = selfPax != null ? selfPax.getIdno() : null;
            Long paxId = selfPax != null ? selfPax.getId() : null;

            double amount = Rules.priceOf(TrainService.segPrices(t, cls), a, b);
            long departAt = TrainLoader.departAt(travelDate, t, a);

            OrderRow o = factory.insert(w.getUserId(), t, cls, a, b,
                    List.of(new PaxSnapshot(paxId, paxName, paxIdno, m.seat())),
                    amount, "待支付", departAt, travelDate, now, null,
                    "候补兑现，系统自动生成订单", "WL_FULFILL");

            wlMapper.markFulfilled(w.getId(), "已兑现", o.getId());
            w.setStatus("已兑现");
            w.setFulfilledOrderId(o.getId());
            w.setFulfilledOrderCode(o.getCode());

            out.add(new OrderDtos.FulfilledDto(toWlDto(w, null),
                    assembler.toDto(o, t, false)));
        }
        return out;
    }

    /* ---------------- 内部 ---------------- */

    private record SeatOccsImpl(String seat, List<OccRow> occs) implements FulfillmentEngine.SeatOccs {}

    private record QueuedImpl(WlRow w) implements FulfillmentEngine.Queued {
        public String code() { return w.getCode(); }
        public int a() { return w.getA(); }
        public int b() { return w.getB(); }
    }

    private UserRow mustGetUser(JwtService.Claims c) {
        UserRow u = userMapper.findById(c.userId());
        if (u == null) {
            throw ApiException.auth("登录已过期，请重新登录。");
        }
        return u;
    }

    private WlRow findMine(String code, Long userId) {
        // code 形如 HB21；也支持直接传数据库 id
        WlRow w = null;
        try {
            w = wlMapper.findById(Long.parseLong(code));
        } catch (NumberFormatException ignored) {
            // 走 code 查询
        }
        if (w == null) {
            w = wlMapper.findByCode(code);
        }
        if (w == null) {
            throw ApiException.notFound("候补不存在：" + code);
        }
        if (!w.getUserId().equals(userId)) {
            throw ApiException.forbidden();
        }
        return w;
    }

    private List<WlDtos.WlDto> withPos(List<WlRow> rows) {
        // 全部排队中的按登记顺序编号（全局位次，与前端口径一致）
        List<WlRow> queued = wlMapper.findQueuedAll();
        List<Integer> ids = new ArrayList<>();
        for (WlRow q : queued) {
            ids.add(q.getId() == null ? -1 : q.getId().intValue());
        }
        List<WlDtos.WlDto> out = new ArrayList<>();
        for (WlRow w : rows) {
            Integer pos = null;
            if ("排队中".equals(w.getStatus())) {
                pos = ids.indexOf(w.getId() == null ? -1 : w.getId().intValue()) + 1;
            }
            out.add(toWlDto(w, pos));
        }
        return out;
    }

    private WlDtos.WlDto toWlDto(WlRow w, Integer pos) {
        UserRow u = w.getUserId() == null ? null : userMapper.findById(w.getUserId());
        return new WlDtos.WlDto(
                w.getCode(),
                u == null ? null : u.getUsername(),
                w.getFromName(),
                w.getToName(),
                w.getTravelDate(),
                w.getCls(),
                w.getDeadline(),
                w.getCreatedAt(),
                w.getStatus(),
                w.getFulfilledOrderCode(),
                pos);
    }
}
