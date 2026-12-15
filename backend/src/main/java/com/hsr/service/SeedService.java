package com.hsr.service;

import com.hsr.mapper.OccMapper;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.PaxMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.mapper.UserMapper;
import com.hsr.mapper.WlMapper;
import com.hsr.model.OccRow;
import com.hsr.model.OpRow;
import com.hsr.model.OrderPaxRow;
import com.hsr.model.OrderRow;
import com.hsr.model.PaxRow;
import com.hsr.model.TrainAgg;
import com.hsr.model.UserRow;
import com.hsr.model.WlRow;
import com.hsr.rules.Rules;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;

/**
 * 课程演示种子数据（与前端 mock.js freshSeed 同口径）：
 * - 3 个运营车次 + 1 个停运车次（G1/G9/D3/G2）
 * - 演示乘客 8 单（待支付/已支付/已乘车/已退票/已取消 各状态齐备）
 * - 其他乘客 11 单 —— 管理端座位区间占用表"分段复用"的证据来源
 * - 候补 2 条（排队中 / 已作废）
 * orders 表为空时才执行（不覆盖真实数据）；重置方式见 RUNBOOK.md。
 */
@Component
public class SeedService implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(SeedService.class);

    private final UserMapper userMapper;
    private final PaxMapper paxMapper;
    private final TrainMapper trainMapper;
    private final TrainLoader loader;
    private final OrderMapper orderMapper;
    private final OccMapper occMapper;
    private final OpMapper opMapper;
    private final WlMapper wlMapper;
    private final JdbcTemplate jdbc;

    public SeedService(UserMapper userMapper, PaxMapper paxMapper, TrainMapper trainMapper,
                       TrainLoader loader, OrderMapper orderMapper, OccMapper occMapper,
                       OpMapper opMapper, WlMapper wlMapper, JdbcTemplate jdbc) {
        this.userMapper = userMapper;
        this.paxMapper = paxMapper;
        this.trainMapper = trainMapper;
        this.loader = loader;
        this.orderMapper = orderMapper;
        this.occMapper = occMapper;
        this.opMapper = opMapper;
        this.wlMapper = wlMapper;
        this.jdbc = jdbc;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        // BUG-15：老库自动升级 —— seat_occupancy 补姓名快照列（幂等；新库 schema.sql 已含）
        Integer hasCol = jdbc.queryForObject(
                "SELECT COUNT(*) FROM information_schema.COLUMNS"
                + " WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'seat_occupancy' AND COLUMN_NAME = 'pax_name'",
                Integer.class);
        if (hasCol != null && hasCol == 0) {
            jdbc.execute("ALTER TABLE seat_occupancy ADD COLUMN pax_name VARCHAR(32) NULL"
                    + " COMMENT '乘车人姓名快照（下单/改签时写入）' AFTER status");
            log.info("seat_occupancy 升级：新增 pax_name 列（改签灰线不再丢姓名）");
        }

        if (orderMapper.countAll() > 0) {
            log.info("检测到已有订单数据，跳过种子初始化");
            return;
        }
        log.info("开始写入课程演示种子数据 ...");
        long now = System.currentTimeMillis();
        String today = LocalDate.now().toString();

        /* ---- 用户（密码均为 123456，BCrypt 加盐哈希） ---- */
        BCryptPasswordEncoder enc = new BCryptPasswordEncoder();
        Long passengerId = insertUser("passenger", "张晓", "passenger", enc, now);
        Long adminId = insertUser("admin", "王管理", "admin", enc, now);
        Long otherId = insertUser("other", "李乘客", "passenger", enc, now);

        /* ---- 常用乘车人 ---- */
        Long p1 = insertPax(passengerId, "张晓", "330102199805121234", "13800138000", true);
        Long p2 = insertPax(passengerId, "李梅", "320102199911083456", "13912345678", false);
        insertPax(passengerId, "王强", "110105200103074321", "13600001111", false);

        /* ---- 车次 ---- */
        insertTrain("G1", "运营中",
                new String[]{null, "08:00"}, new String[]{"09:32", "09:35"},
                new String[]{"11:58", "12:02"}, new String[]{"13:28", null},
                new double[][]{{184.5, 259.0, 219.0}, {295.0, 414.0, 350.0}, {553.0, 776.5, 656.5}});
        insertTrain("G9", "运营中",
                new String[]{null, "09:15"}, new String[]{"10:48", "10:52"},
                new String[]{"13:20", "13:25"}, new String[]{"14:40", null},
                new double[][]{{188.0, 262.0, 225.0}, {300.0, 420.0, 352.0}, {560.0, 780.0, 660.0}});
        insertTrain("D3", "运营中",
                new String[]{null, "10:05"}, new String[]{"11:52", "11:58"},
                new String[]{"14:20", "14:26"}, new String[]{"16:20", null},
                new double[][]{{152.0, 214.0, 180.0}, {240.0, 338.0, 285.0}, {440.0, 620.0, 520.0}});
        insertTrain("G2", "已停运",
                new String[]{null, "14:00"}, new String[]{"15:33", "15:36"},
                new String[]{"18:02", "18:06"}, new String[]{"19:30", null},
                new double[][]{{184.5, 259.0, 219.0}, {295.0, 414.0, 350.0}, {553.0, 776.5, 656.5}});

        /* ---- 其他乘客订单（管理端可见；占用表"分段复用"证据） ---- */
        String[][] others = {
                // code, train, cls, seat, a, b, status, name
                {"1023", "G1", "二等座", "05A", "0", "1", "已支付", "张三"},
                {"1024", "G1", "二等座", "05A", "1", "2", "已支付", "李四"},
                {"1025", "G1", "二等座", "05A", "2", "3", "已支付", "王五"},
                {"1026", "G1", "二等座", "05B", "1", "3", "已支付", "赵六"},
                {"1027", "G1", "二等座", "05C", "0", "1", "已退票", "刘七"},
                {"1028", "G1", "二等座", "06A", "2", "3", "已支付", "陈八"},
                {"1029", "G1", "二等座", "07B", "0", "2", "已支付", "周九"},
                {"1030", "G1", "一等座", "02A", "1", "3", "已支付", "吴十"},
                {"1031", "G1", "商务座", "01B", "0", "2", "已支付", "郑一"},
                {"1032", "G9", "二等座", "05A", "0", "2", "已支付", "孙二"},
                {"1033", "D3", "二等座", "06C", "1", "3", "已支付", "马三"},
        };
        for (String[] r : others) {
            TrainAgg t = loader.loadByNo(r[1]);
            int a = Integer.parseInt(r[4]);
            int b = Integer.parseInt(r[5]);
            long departAt = TrainLoader.departAt(today, t, a);
            long createdAt = now - 86400_000L;   // 昨天创建
            double amount = Rules.priceOf(t.getPrice().get(r[2]), a, b);
            String code = "HT" + today.replace("-", "") + r[0];
            long expireAt = createdAt + 30 * 60_000L;

            OrderRow o = insertOrder(code, otherId, t, r[2], a, b, r[6], amount,
                    departAt, today, createdAt, expireAt, createdAt + 180_000L);
            orderMapper.insertPax(new OrderPaxRow(o.getId(), null, r[7], null, r[3]));
            insertOcc(t, today, r[2], r[3], a, b, o.getId(), r[6], r[7], createdAt);
            insertOp(o.getId(), otherId, "CREATE", "提交订单", createdAt);
            insertOp(o.getId(), otherId, "PAY", "模拟支付成功", createdAt + 180_000L);
            if ("已退票".equals(r[6])) {
                Rules.RefundTier tier = Rules.refundTier(departAt, createdAt + 40 * 60_000L);
                double fee = Rules.round2(amount * tier.rate());
                orderMapper.updateRefund(o.getId(), "已退票", fee, Rules.round2(amount - fee), tier.label());
                occMapper.updateStatusByOrder(o.getId(), null, "已退票", t.getId());
                insertOp(o.getId(), otherId, "REFUND", "退票成功，区间已释放", createdAt + 40 * 60_000L);
            }
        }

        /* ---- 演示乘客本人订单 ---- */
        Object[][] mine = {
                // train, cls, seat, a, b, status, 距开车小时, 创建偏移分钟, paxName, paxId
                {"G1", "二等座", "05D", 0, 2, "待支付", 52, -5, "张晓", 1},
                {"G1", "二等座", "05A", 0, 1, "已支付", 264, null, "张晓", 1},
                {"G9", "一等座", "03B", 0, 3, "已支付", 100, null, "李梅", 2},
                {"D3", "二等座", "07C", 0, 2, "已支付", 40, null, "张晓", 1},
                {"G1", "商务座", "01A", 2, 3, "已支付", 12, null, "李梅", 2},
                {"G1", "二等座", "08B", 0, 3, "已乘车", -72, null, "张晓", 1},
                {"G9", "二等座", "09A", 0, 1, "已退票", 30, null, "李梅", 2},
                {"G1", "二等座", "10C", 1, 3, "已取消", 60, null, "张晓", 1},
        };
        int i = 0;
        for (Object[] r : mine) {
            TrainAgg t = loader.loadByNo((String) r[0]);
            // BUG-17：先按“距现在小时数”定乘车日期，再按该车时刻表算当日发车时间（与查票/改签同源）
            String travelDate = TrainLoader.dateOf(now + ((Integer) r[6]) * 3600_000L);
            long departAt = TrainLoader.departAt(travelDate, t, (Integer) r[3]);
            long createdAt = now + (r[7] == null ? -2880 : (Integer) r[7]) * 60_000L;
            double amount = Rules.priceOf(t.getPrice().get((String) r[1]), (Integer) r[3], (Integer) r[4]);
            String code = "HT" + today.replace("-", "") + String.format("%02d", i + 1) + "23";
            long expireAt = createdAt + 30 * 60_000L;

            OrderRow o = insertOrder(code, passengerId, t, (String) r[1], (Integer) r[3], (Integer) r[4],
                    (String) r[5], amount, departAt, travelDate, createdAt, expireAt, null);
            Long paxId = ((Integer) r[9]) == 1 ? p1 : p2;
            orderMapper.insertPax(new OrderPaxRow(o.getId(), paxId, (String) r[8],
                    paxId.equals(p1) ? "330102199805121234" : "320102199911083456", (String) r[2]));
            insertOcc(t, travelDate, (String) r[1], (String) r[2], (Integer) r[3], (Integer) r[4],
                    o.getId(), (String) r[5], (String) r[8], createdAt);

            insertOp(o.getId(), passengerId, "CREATE", "提交订单", createdAt);
            if (!"待支付".equals(r[5])) {
                insertOp(o.getId(), passengerId, "PAY", "模拟支付成功", createdAt + 3 * 60_000L);
            }
            if ("已退票".equals(r[5])) {
                Rules.RefundTier tier = Rules.refundTier(departAt, createdAt + 40 * 60_000L);
                double fee = Rules.round2(amount * tier.rate());
                orderMapper.updateRefund(o.getId(), "已退票", fee, Rules.round2(amount - fee), tier.label());
                occMapper.updateStatusByOrder(o.getId(), null, "已退票", t.getId());
                insertOp(o.getId(), passengerId, "REFUND", "退票成功，区间已释放", createdAt + 40 * 60_000L);
            }
            if ("已取消".equals(r[5])) {
                insertOp(o.getId(), passengerId, "TIMEOUT", "订单超时未支付，自动取消", expireAt);
            }
            if ("已乘车".equals(r[5])) {
                insertOp(o.getId(), passengerId, "RIDE", "已乘车", departAt + 3600_000L);
            }
            i++;
        }

        /* ---- 候补 ----（BUG-22：种子号与正式发号同规则 HB+4位，不再写死两位号 HB21/HB22 撞 uk_code） */
        insertWl("HB0001", passengerId, "北京", "上海", 0, 3,
                TrainLoader.dateOf(now + 48 * 3600_000L), "二等座",
                now + 24 * 3600_000L, now - 2 * 3600_000L, "排队中", null);
        insertWl("HB0002", passengerId, "济南", "南京", 1, 2,
                TrainLoader.dateOf(now + 72 * 3600_000L), "一等座",
                now + 36 * 3600_000L, now - 8 * 3600_000L, "已作废", null);

        insertOp(null, adminId, "SEED", "写入课程演示种子数据", now);
        log.info("种子数据完成：3 个演示账号（passenger/admin/other，密码 123456）+ 19 笔订单 + 2 条候补");
    }

    /* ---------------- 插入辅助 ---------------- */

    private Long insertUser(String username, String name, String role,
                            BCryptPasswordEncoder enc, long now) {
        UserRow u = new UserRow();
        u.setUsername(username);
        u.setName(name);
        u.setRole(role);
        u.setPwdHash(enc.encode("123456"));
        u.setCreatedAt(now);
        userMapper.insert(u);
        return u.getId();
    }

    private Long insertPax(Long ownerId, String name, String idno, String phone, boolean self) {
        PaxRow p = new PaxRow();
        p.setOwnerId(ownerId);
        p.setName(name);
        p.setType("居民身份证");
        p.setIdno(idno);
        p.setPhone(phone);
        p.setSelf(self);
        paxMapper.insert(p);
        return p.getId();
    }

    private void insertTrain(String no, String status, String[] stop0, String[] stop1,
                             String[] stop2, String[] stop3, double[][] prices) {
        trainMapper.insertTrain(no, status);
        TrainAgg t = loader.loadByNo(no);
        trainMapper.insertStop(t.getId(), 0, "北京", stop0[0], stop0[1]);
        trainMapper.insertStop(t.getId(), 1, "济南", stop1[0], stop1[1]);
        trainMapper.insertStop(t.getId(), 2, "南京", stop2[0], stop2[1]);
        trainMapper.insertStop(t.getId(), 3, "上海", stop3[0], stop3[1]);
        String[] classes = {"二等座", "一等座", "商务座"};
        for (int c = 0; c < 3; c++) {
            for (int seg = 0; seg < 3; seg++) {
                trainMapper.insertPrice(t.getId(), classes[c], seg, prices[c][seg]);
            }
        }
    }

    private OrderRow insertOrder(String code, Long userId, TrainAgg t, String cls, int a, int b,
                                 String status, double amount, long departAt, String travelDate,
                                 long createdAt, long expireAt, Long paidAt) {
        OrderRow o = new OrderRow();
        o.setCode(code);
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
        return o;
    }

    private void insertOcc(TrainAgg t, String travelDate, String cls, String seat,
                           int a, int b, Long orderId, String status, String paxName, long createdAt) {
        OccRow occ = new OccRow();
        occ.setTrainId(t.getId());
        occ.setTravelDate(travelDate);
        occ.setCls(cls);
        occ.setSeat(seat);
        occ.setA(a);
        occ.setB(b);
        occ.setOrderId(orderId);
        occ.setStatus(status);
        occ.setPaxName(paxName);
        occ.setCreatedAt(createdAt);
        occMapper.insert(occ);
    }

    private void insertOp(Long orderId, Long userId, String action, String text, long at) {
        opMapper.insert(new OpRow(orderId, userId, action, text, at));
    }

    private void insertWl(String code, Long userId, String from, String to, int a, int b,
                          String travelDate, String cls, long deadline, long createdAt,
                          String status, Long fulfilledOrderId) {
        WlRow w = new WlRow();
        w.setCode(code);
        w.setUserId(userId);
        w.setFromName(from);
        w.setToName(to);
        w.setA(a);
        w.setB(b);
        w.setTravelDate(travelDate);
        w.setCls(cls);
        w.setDeadline(deadline);
        w.setCreatedAt(createdAt);
        w.setStatus(status);
        w.setFulfilledOrderId(fulfilledOrderId);
        wlMapper.insert(w);
    }
}
