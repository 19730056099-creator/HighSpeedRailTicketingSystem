package com.hsr.model;

import com.hsr.rules.Rules;
import com.hsr.service.TrainLoader;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * v4 缺陷修复回归单测（纯逻辑，不连库 —— PRD A5）：
 * - BUG-11：车次停站覆盖判定（站数不足 / 正好覆盖 / 首尾相接 / 中途上车），
 *   与 TrainService.search、RebookService.options/rebook 的跳过/拒绝条件同一口径。
 * - BUG-17：开车时间 = 乘车日期 + 时刻表发车时刻（种子与改签同源算法）。
 */
class TrainCoverageTest {

    /** 构造演示车次：首站 dep 08:00（与 G1 同口径），其余站 dep 随意 */
    private static TrainAgg train(String... stopNames) {
        TrainAgg t = new TrainAgg();
        t.setNo("TEST");
        List<TrainAgg.Stop> stops = new ArrayList<>();
        for (String n : stopNames) {
            stops.add(new TrainAgg.Stop(n, null, "08:00"));
        }
        t.setStops(stops);
        return t;
    }

    @Test
    @DisplayName("BUG-11 站数不足：2 站短途车不覆盖 北京→上海，应跳过而非数组越界")
    void shortTrainNotCover() {
        TrainAgg t = train("北京", "济南");
        int la = t.stopIndex("北京");
        int lb = t.stopIndex("上海");
        assertEquals(-1, lb);                              // 到站不在该车停站里
        assertTrue(la < 0 || lb < 0 || la >= lb);          // search/options 据此 continue
    }

    @Test
    @DisplayName("BUG-11 正好覆盖：2 站车 北京→济南 按局部站序 [0,1) 计价")
    void exactCover() {
        TrainAgg t = train("北京", "济南");
        int la = t.stopIndex("北京");
        int lb = t.stopIndex("济南");
        assertEquals(0, la);
        assertEquals(1, lb);
        assertEquals(184.5, Rules.priceOf(new double[]{184.5}, la, lb));
    }

    @Test
    @DisplayName("BUG-11 首尾相接：[0,1) 被占不影响 [1,2) 可售（分段复用不误杀）")
    void backToBackStillFree() {
        TrainAgg t = train("北京", "济南", "南京");
        int la = t.stopIndex("济南");
        int lb = t.stopIndex("南京");
        assertEquals(1, la);
        assertEquals(2, lb);
        OccRow occupied = new OccRow();
        occupied.setA(0);
        occupied.setB(1);
        occupied.setStatus("已支付");
        assertFalse(Rules.intervalConflict(0, 1, la, lb));
        assertTrue(Rules.seatFree(List.of(occupied), la, lb));
    }

    @Test
    @DisplayName("BUG-11 中途上车：济南→南京→上海 的车查 济南→上海 映射局部 [0,2)；查 北京→上海 应跳过")
    void midRouteCover() {
        TrainAgg t = train("济南", "南京", "上海");
        int la = t.stopIndex("济南");
        int lb = t.stopIndex("上海");
        assertEquals(0, la);
        assertEquals(2, lb);
        assertEquals(484.0, Rules.priceOf(new double[]{259.0, 225.0}, la, lb));
        assertEquals(-1, t.stopIndex("北京"));
    }

    @Test
    @DisplayName("BUG-17 开车时间 = 乘车日期 + 时刻表发车时刻（不是种子写入时刻）")
    void departAtFromTimetable() {
        TrainAgg t = train("北京", "济南", "南京", "上海");   // 首站 dep 08:00，同 G1
        long ms = TrainLoader.departAt("2026-12-10", t, 0);
        long expect = LocalDate.parse("2026-12-10").atTime(8, 0)
                .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli();
        assertEquals(expect, ms);
    }
}
