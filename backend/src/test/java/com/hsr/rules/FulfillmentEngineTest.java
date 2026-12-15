package com.hsr.rules;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/**
 * 候补匹配引擎单元测试（PRD A5）：
 * 按登记顺序逐条尝试、兑现后占用立即可见（同批不撞车）、无空座跳过。
 */
class FulfillmentEngineTest {

    /** 简单占用记录 */
    private record Rec(int a, int b, String status) implements Rules.Occ {}

    private record Seat(String seat, List<Rec> occs) implements FulfillmentEngine.SeatOccs {}

    private record Wl(String code, int a, int b) implements FulfillmentEngine.Queued {}

    @Test
    @DisplayName("队首候补区间有空座 → 兑现该座位")
    void fulfillHead() {
        List<Seat> seats = List.of(
                new Seat("05A", new ArrayList<>(List.of(new Rec(0, 1, "已支付")))),
                new Seat("05B", new ArrayList<>(List.of())));
        List<Wl> queued = List.of(new Wl("HB01", 1, 2));

        List<FulfillmentEngine.Match> out = FulfillmentEngine.match(seats, queued);

        assertEquals(1, out.size());
        // 05A 在 [1,2) 与 [0,1) 首尾相接可卖——按顺序先命中 05A
        assertEquals("HB01", out.get(0).wlCode());
        assertEquals("05A", out.get(0).seat());
    }

    @Test
    @DisplayName("队首区间无空座 → 跳过队首，第二条候补兑现")
    void skipHeadWhenNoSeat() {
        List<Seat> seats = List.of(
                new Seat("05A", new ArrayList<>(List.of(new Rec(0, 3, "已支付")))),  // 全程占用
                new Seat("05B", new ArrayList<>(List.of(new Rec(0, 2, "已支付"))))); // [0,2) 占用
        // 队首要 [0,3)：没戏；第二条要 [2,3)：05B 空闲
        List<Wl> queued = List.of(new Wl("HB01", 0, 3), new Wl("HB02", 2, 3));

        List<FulfillmentEngine.Match> out = FulfillmentEngine.match(seats, queued);

        assertEquals(1, out.size());
        assertEquals("HB02", out.get(0).wlCode());
        assertEquals("05B", out.get(0).seat());
    }

    @Test
    @DisplayName("同批兑现互不撞车：两条候补同区间，只有 1 个空座 → 只兑现队首")
    void oneSeatTwoWaiters() {
        List<Seat> seats = List.of(new Seat("05A", new ArrayList<>(List.of())));
        List<Wl> queued = List.of(new Wl("HB01", 0, 1), new Wl("HB02", 0, 1));

        List<FulfillmentEngine.Match> out = FulfillmentEngine.match(seats, queued);

        assertEquals(1, out.size());
        assertEquals("HB01", out.get(0).wlCode());
        assertEquals("05A", out.get(0).seat());
    }

    @Test
    @DisplayName("两个空座两条候补同区间 → 按登记顺序各得一座")
    void twoSeatsTwoWaiters() {
        List<Seat> seats = List.of(
                new Seat("05A", new ArrayList<>(List.of())),
                new Seat("05B", new ArrayList<>(List.of())));
        List<Wl> queued = List.of(new Wl("HB01", 0, 1), new Wl("HB02", 0, 1));

        List<FulfillmentEngine.Match> out = FulfillmentEngine.match(seats, queued);

        assertEquals(2, out.size());
        assertEquals("05A", out.get(0).seat());
        assertEquals("05B", out.get(1).seat());
    }

    @Test
    @DisplayName("已退票记录不挡道：座位仍有释放区间可售")
    void releasedRecordNotBlocking() {
        List<Seat> seats = List.of(
                new Seat("05A", new ArrayList<>(List.of(new Rec(0, 1, "已退票")))));
        List<Wl> queued = List.of(new Wl("HB01", 0, 1));

        List<FulfillmentEngine.Match> out = FulfillmentEngine.match(seats, queued);

        assertEquals(1, out.size());
        assertEquals("05A", out.get(0).seat());
    }

    @Test
    @DisplayName("空队列 / 空座位 → 无匹配")
    void emptyInputs() {
        assertTrue(FulfillmentEngine.match(List.of(), List.of(new Wl("HB01", 0, 1))).isEmpty());
        assertTrue(FulfillmentEngine.match(List.of(new Seat("05A", new ArrayList<>())), List.of()).isEmpty());
    }
}
