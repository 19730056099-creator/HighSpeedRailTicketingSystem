package com.hsr.service;

import com.hsr.constant.Domains;
import com.hsr.dto.AdminDtos;
import com.hsr.mapper.OpMapper;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.mapper.WlMapper;
import com.hsr.model.OpRow;
import com.hsr.model.OrderPaxRow;
import com.hsr.model.OrderRow;
import com.hsr.model.TrainAgg;
import com.hsr.model.WlRow;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * 看板数值单测（BUG-20 回归）。
 * v5 只验“字段存在”漏掉了数值，v6 发现“今日平均上座率”恒 0.0%——
 * 根因是 avgLoadRate / highestLoadText 把 loadRate(all, trainNo, date) 传反成 (all, date, trainNo)。
 * 本测试用假 Mapper 直构 DashboardService，核对 KPI 卡片与热力图今日列口径一致且非零。
 *
 * 场景：1 趟运营中的 G1（4 站），今天 1 笔已支付订单 × 1 名乘车人。
 * 容量 = 二等24 + 一等16 + 商务9 = 49 座 → 上座率 1/49 ≈ 2.0%。
 */
class DashboardTest {

    private static final List<TrainAgg.Stop> G1_STOPS = List.of(
            new TrainAgg.Stop("北京", null, "08:00"),
            new TrainAgg.Stop("济南", "09:32", "09:35"),
            new TrainAgg.Stop("南京", "11:58", "12:02"),
            new TrainAgg.Stop("上海", "13:28", null));

    private static TrainAgg g1() {
        TrainAgg t = new TrainAgg();
        t.setId(1L);
        t.setNo("G1");
        t.setStatus("运营中");
        return t;
    }

    private static List<Map<String, Object>> g1Prices() {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (String cls : Domains.CLASSES) {
            for (int seg = 0; seg < 3; seg++) {
                rows.add(Map.of("cls", cls, "seg", seg, "price", 100.0));
            }
        }
        return rows;
    }

    private static OrderRow paidOrder(String date) {
        OrderRow o = new OrderRow();
        o.setId(100L);
        o.setCode("HTTEST010023");
        o.setUserId(9L);
        o.setTrainId(1L);
        o.setTrainNo("G1");
        o.setCls("二等座");
        o.setA(0);
        o.setB(2);
        o.setAmount(100.0);
        o.setStatus("已支付");
        o.setDepartAt(0L);
        o.setTravelDate(date);
        o.setCreatedAt(System.currentTimeMillis());
        o.setExpireAt(System.currentTimeMillis() + 30 * 60_000L);
        o.setUsername("passenger");
        return o;
    }

    private DashboardService newService(List<OrderRow> orders, Map<Long, List<OrderPaxRow>> paxes) {
        TrainMapper trainMapper = new FakeTrainMapper();
        OrderMapper orderMapper = new FakeOrderMapper(orders, paxes);
        TrainLoader loader = new TrainLoader(trainMapper);
        OrderAssembler assembler = new OrderAssembler(orderMapper, new FakeOpMapper());
        return new DashboardService(orderMapper, trainMapper, loader, new FakeWlMapper(), assembler);
    }

    private AdminDtos.DashboardDto dashboardWithOnePaidOrderToday() {
        String today = LocalDate.now().toString();
        return newService(
                List.of(paidOrder(today)),
                Map.of(100L, List.of(new OrderPaxRow(100L, 1L, "张三", "330102199001011234", "05A"))))
                .dashboard();
    }

    @Test
    @DisplayName("KPI“今日平均上座率”与热力图今日列一致且非零（BUG-20：修复前恒 0.0%）")
    void todayLoadKpiMatchesHeat() {
        AdminDtos.DashboardDto d = dashboardWithOnePaidOrderToday();
        double expected = 100.0 / 49; // 1 人 / 49 座 ≈ 2.04%

        AdminDtos.Kpi kpi = d.kpis().stream()
                .filter(k -> "今日平均上座率".equals(k.k())).findFirst().orElseThrow();
        assertEquals(String.format("%.1f%%", expected), kpi.v());
        assertEquals(Math.round(expected), d.heat().rows()[0][0]);
        assertEquals(0, d.heat().rows()[0][1], "明天无占用应为 0");
        assertEquals("G1", d.heat().trains().get(0));
        assertEquals(LocalDate.now().toString(), d.heat().days().get(0));
    }

    @Test
    @DisplayName("KPI 副文案给出最高车次与百分比（BUG-20：修复前恒为“— 最高 0%”）")
    void highestLoadTextNamesTrain() {
        AdminDtos.DashboardDto d = dashboardWithOnePaidOrderToday();
        AdminDtos.Kpi kpi = d.kpis().stream()
                .filter(k -> "今日平均上座率".equals(k.k())).findFirst().orElseThrow();
        assertEquals(String.format("G1 最高 %.0f%%", 100.0 / 49), kpi.s());
    }

    @Test
    @DisplayName("同场景其他 KPI 不受影响：今日销售额 ¥100.00、今日订单数 1 笔")
    void otherKpisStillCorrect() {
        AdminDtos.DashboardDto d = dashboardWithOnePaidOrderToday();
        AdminDtos.Kpi sales = d.kpis().stream()
                .filter(k -> "今日销售额".equals(k.k())).findFirst().orElseThrow();
        AdminDtos.Kpi count = d.kpis().stream()
                .filter(k -> "今日订单数".equals(k.k())).findFirst().orElseThrow();
        assertEquals("¥100.00", sales.v());
        assertEquals("1 笔", count.v());
    }

    /* ================= 假 Mapper（只实现看板路径用到的方法，其余空实现） ================= */

    private static class FakeTrainMapper implements TrainMapper {
        public List<TrainAgg> selectAll() { return List.of(g1()); }
        public TrainAgg selectByNo(String no) { return "G1".equals(no) ? g1() : null; }
        public TrainAgg selectById(Long id) { return Long.valueOf(1L).equals(id) ? g1() : null; }
        public List<TrainAgg.Stop> selectStops(Long trainId) { return G1_STOPS; }
        public List<Map<String, Object>> selectPrices(Long trainId) { return g1Prices(); }
        public Long lockById(Long id) { return id; }
        public void insertTrain(String no, String status) {}
        public void insertStop(Long trainId, int seq, String name, String arr, String dep) {}
        public void insertPrice(Long trainId, String cls, int seg, double price) {}
        public void updateStatus(String no, String status) {}
        public void deleteStops(Long trainId) {}
        public void deletePrices(Long trainId) {}
    }

    private static class FakeOrderMapper implements OrderMapper {
        private final List<OrderRow> orders;
        private final Map<Long, List<OrderPaxRow>> paxes;
        FakeOrderMapper(List<OrderRow> orders, Map<Long, List<OrderPaxRow>> paxes) {
            this.orders = orders;
            this.paxes = paxes;
        }
        public List<OrderRow> findAdmin(String q, String status, Long dayStart, Long dayEnd) { return orders; }
        public List<OrderPaxRow> findPaxes(Long orderId) { return paxes.getOrDefault(orderId, List.of()); }
        public int countAll() { return orders.size(); }
        public void insert(OrderRow order) {}
        public OrderRow lockByCode(String code) { return null; }
        public OrderRow findByCode(String code) { return null; }
        public List<OrderRow> findMine(Long userId, String status, String from, String to) { return List.of(); }
        public void insertPax(OrderPaxRow pax) {}
        public void updatePaxSeat(Long id, String seat) {}
        public void updateStatus(Long id, String status) {}
        public void updatePay(Long id, Long paidAt, String status) {}
        public void updateRefund(Long id, String status, Double refundFee, Double refundBack, String refundTierLabel) {}
        public void updateRebook(Long id, Long trainId, String trainNo, int a, int b, double amount,
                                 Long departAt, String travelDate, String rebookFromTrain,
                                 Double rebookDiff, Long rebookAt, String status) {}
        public void updateCode(Long id, String code) {}
        public List<OrderRow> findExpiredPending(long now) { return List.of(); }
        public List<OrderRow> findRideDue(long now) { return List.of(); }
    }

    private static class FakeOpMapper implements OpMapper {
        public void insert(OpRow op) {}
        public List<OpRow> findByOrder(Long orderId) { return List.of(); }
    }

    private static class FakeWlMapper implements WlMapper {
        public List<WlRow> findAll() { return List.of(); }
        public void insert(WlRow wl) {}
        public List<WlRow> findByUser(Long userId) { return List.of(); }
        public WlRow findById(Long id) { return null; }
        public WlRow findByCode(String code) { return null; }
        public void updateCodeById(Long id, String code) {}
        public List<WlRow> findQueuedAll() { return List.of(); }
        public List<WlRow> lockQueuedForMatch(String cls, String travelDate, String fromName, String toName, long now) { return List.of(); }
        public void updateStatus(Long id, String status) {}
        public void markFulfilled(Long id, String status, Long fulfilledOrderId) {}
        public int expireDue(long now) { return 0; }
    }
}
