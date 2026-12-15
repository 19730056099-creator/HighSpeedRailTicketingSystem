package com.hsr.service;

import com.hsr.constant.Domains;
import com.hsr.dto.AdminDtos;
import com.hsr.dto.OrderDtos;
import com.hsr.mapper.OrderMapper;
import com.hsr.mapper.TrainMapper;
import com.hsr.mapper.WlMapper;
import com.hsr.model.OrderRow;
import com.hsr.model.TrainAgg;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 运营看板（PRD F8，管理员辅助统计）：
 * - KPI：今日销售额 / 今日订单数 / 今日平均上座率 / 候补兑现率（全部真实口径）
 * - 热力图：运营中车次 × 未来 7 天（含今天）的上座率百分比（已支付+已乘车口径）
 * - 热门线路前五：按订单区间统计
 * 演示量级（几十条订单）全部内存计算，性能无压力。
 */
@Service
public class DashboardService {

    private final OrderMapper orderMapper;
    private final TrainMapper trainMapper;
    private final TrainLoader loader;
    private final WlMapper wlMapper;
    private final OrderAssembler assembler;

    public DashboardService(OrderMapper orderMapper, TrainMapper trainMapper,
                            TrainLoader loader, WlMapper wlMapper, OrderAssembler assembler) {
        this.orderMapper = orderMapper;
        this.trainMapper = trainMapper;
        this.loader = loader;
        this.wlMapper = wlMapper;
        this.assembler = assembler;
    }

    public AdminDtos.DashboardDto dashboard() {
        List<OrderRow> all = orderMapper.findAdmin(null, null, null, null);
        LocalDate today = LocalDate.now();
        ZoneId zone = ZoneId.systemDefault();
        long dayStart = today.atStartOfDay(zone).toInstant().toEpochMilli();
        long dayEnd = dayStart + 86400_000L;

        List<OrderRow> todayOrders = all.stream()
                .filter(o -> o.getCreatedAt() >= dayStart && o.getCreatedAt() < dayEnd)
                .sorted((x, y) -> Long.compare(y.getCreatedAt(), x.getCreatedAt()))
                .toList();
        List<OrderRow> paid = all.stream()
                .filter(o -> "已支付".equals(o.getStatus()) || "已乘车".equals(o.getStatus()))
                .toList();

        /* ---- KPI ---- */
        double todaySales = todayOrders.stream()
                .filter(o -> "已支付".equals(o.getStatus()) || "已乘车".equals(o.getStatus()))
                .mapToDouble(OrderRow::getAmount).sum();
        double yesterdaySales = all.stream()
                .filter(o -> o.getCreatedAt() >= dayStart - 86400_000L && o.getCreatedAt() < dayStart)
                .filter(o -> "已支付".equals(o.getStatus()) || "已乘车".equals(o.getStatus()))
                .mapToDouble(OrderRow::getAmount).sum();

        List<AdminDtos.Kpi> kpis = new ArrayList<>();
        String delta = yesterdaySales <= 0 ? "昨日暂无销售"
                : String.format("较昨日 %+.1f%%", (todaySales - yesterdaySales) / yesterdaySales * 100);
        kpis.add(new AdminDtos.Kpi("今日销售额", String.format("¥%.2f", todaySales), delta));
        long paidToday = todayOrders.stream().filter(o -> "已支付".equals(o.getStatus())).count();
        kpis.add(new AdminDtos.Kpi("今日订单数", todayOrders.size() + " 笔", "已支付 " + paidToday + " 笔"));

        double todayLoad = avgLoadRate(all, today.toString(), null);
        kpis.add(new AdminDtos.Kpi("今日平均上座率",
                String.format("%.1f%%", todayLoad), highestLoadText(all, today.toString())));
        kpis.add(new AdminDtos.Kpi("候补兑现率", wlRate(), "超时作废 " + voidedCount() + " 单"));

        /* ---- 热力图：运营中车次 × 7 天 ---- */
        List<String> trains = new ArrayList<>();
        for (TrainAgg t : loader.loadAll()) {
            if ("运营中".equals(t.getStatus())) trains.add(t.getNo());
        }
        List<String> days = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            days.add(today.plusDays(i).toString());
        }
        int[][] rows = new int[trains.size()][7];
        for (int ti = 0; ti < trains.size(); ti++) {
            for (int di = 0; di < 7; di++) {
                rows[ti][di] = (int) Math.round(loadRate(all, trains.get(ti), days.get(di)));
            }
        }

        /* ---- 热门线路前五 ---- */
        Map<String, Integer> lineCount = new LinkedHashMap<>();
        for (OrderRow o : all) {
            TrainAgg t = loader.loadById(o.getTrainId());
            if (t == null) continue;
            String line = t.stopName(o.getA()) + " → " + t.stopName(o.getB());
            lineCount.merge(line, 1, Integer::sum);
        }
        List<List<Object>> top = lineCount.entrySet().stream()
                .sorted((x, y) -> Integer.compare(y.getValue(), x.getValue()))
                .limit(5)
                .map(e -> List.<Object>of(e.getKey(), e.getValue()))
                .toList();

        /* ---- 今日订单 5 条 ---- */
        List<OrderRow> shown = todayOrders.isEmpty() ? all.stream()
                .sorted((x, y) -> Long.compare(y.getCreatedAt(), x.getCreatedAt()))
                .limit(5).toList() : todayOrders.subList(0, Math.min(5, todayOrders.size()));
        List<OrderDtos.OrderDto> todayDtos = new ArrayList<>();
        for (OrderRow o : shown) {
            todayDtos.add(assembler.toDto(o, loader.loadById(o.getTrainId()), false));
        }

        return new AdminDtos.DashboardDto(kpis,
                new AdminDtos.Heat(trains, days, rows), top, todayDtos);
    }

    /* ---------------- 上座率：已支付+已乘车人数 / 该车该席别座位容量 ---------------- */

    private double loadRate(List<OrderRow> all, String trainNo, String date) {
        TrainAgg t = null;
        for (TrainAgg x : loader.loadAll()) {
            if (x.getNo().equals(trainNo)) { t = x; break; }
        }
        if (t == null) return 0;
        int capacity = 0;
        for (String cls : Domains.CLASSES) {
            capacity += Domains.seatCount(cls);
        }
        long used = all.stream()
                .filter(o -> o.getTrainNo().equals(trainNo) && date.equals(o.getTravelDate()))
                .filter(o -> "已支付".equals(o.getStatus()) || "已乘车".equals(o.getStatus()))
                .mapToLong(o -> orderMapper.findPaxes(o.getId()).size())
                .sum();
        return capacity == 0 ? 0 : used * 100.0 / capacity;
    }

    private double avgLoadRate(List<OrderRow> all, String date, String trainNo) {
        List<TrainAgg> list = loader.loadAll();
        double sum = 0;
        int n = 0;
        for (TrainAgg t : list) {
            if (!"运营中".equals(t.getStatus())) continue;
            if (trainNo != null && !t.getNo().equals(trainNo)) continue;
            sum += loadRate(all, t.getNo(), date);
            n++;
        }
        return n == 0 ? 0 : sum / n;
    }

    private String highestLoadText(List<OrderRow> all, String date) {
        double best = 0;
        String bestNo = "—";
        for (TrainAgg t : loader.loadAll()) {
            if (!"运营中".equals(t.getStatus())) continue;
            double r = loadRate(all, t.getNo(), date);
            if (r > best) { best = r; bestNo = t.getNo(); }
        }
        return bestNo + " 最高 " + String.format("%.0f%%", best);
    }

    private String wlRate() {
        long fulfilled = 0, done = 0;
        for (com.hsr.model.WlRow w : allWl()) {
            if ("已兑现".equals(w.getStatus())) fulfilled++;
            if ("已作废".equals(w.getStatus())) done++;
        }
        long total = fulfilled + done;
        return total == 0 ? "—" : String.format("%.1f%%", fulfilled * 100.0 / total);
    }

    private List<com.hsr.model.WlRow> allWl() {
        return wlMapper.findAll();
    }

    private long voidedCount() {
        return allWl().stream().filter(w -> "已作废".equals(w.getStatus())).count();
    }
}
